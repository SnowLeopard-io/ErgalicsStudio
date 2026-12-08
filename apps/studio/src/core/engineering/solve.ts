// ==========================================================================
// Engineering solver bridge (P2)
//
// Takes the neutral engineering model, converts the planar subset to the
// existing FEM core and runs one of four analyses:
//   static-structural  – plane stress / plane strain linear elasticity
//   steady-heat        – −∇·(k∇T) = q with temperature / flux BCs
//   transient-heat     – θ-scheme transient conduction
//   potential-flow     – Laplace potential, velocity = ∇φ (quick fluid)
// Results are returned as neutral EngineeringFields so post-processing never
// depends on which solver produced them.
// ==========================================================================

import {
  solveElasticity,
  type PlaneState,
} from '@ergalics/sci-kernels/fem/physics/elasticity';
import { solvePoisson, solvePoissonAsync, type PoissonProblem } from '@ergalics/sci-kernels/fem/physics/poisson';
import { solveHeat } from '@ergalics/sci-kernels/fem/physics/heat';
import type { FemScalarResult } from '@ergalics/sci-kernels/fem/physics/types';
import type { WarmStartProvider } from '@ergalics/sci-kernels/fem/solve/stationary';
import { CgCancelledError, type CgOptions } from '@ergalics/sci-kernels/fem/solve/cg';
import { rectStructuredMesh } from '@ergalics/sci-kernels/fem/mesh/domain';
import { coefficientAt } from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { assertEngineeringUnits } from '@/core/units/engineering';
import { nodeCount, triangleSignedArea, type EdgeElement, type PlanarMesh } from '@ergalics/sci-kernels/fem/mesh/types';
import { vonMises } from '@ergalics/sci-kernels/fem/post/stress';
import { toPlanarMesh } from './mesh';
import { coefficientByTag, materialProperty, resolveMaterial } from './materials';
import { ensureCase, normalizeStep } from './cases';
import { solve3DSteadyHeat } from './solve3d';
import { solveModalEngineering } from './modal';
import type {
  BoundaryCondition,
  EngineeringCase,
  EngineeringField,
  EngineeringMesh,
  EngineeringStep,
  EngineeringStepKind,
  EngineeringStudy,
  EngineeringSolveResult,
} from './types';

export class EngineeringSolveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineeringSolveError';
  }
}

export const SOLVER_NAME = 'ergalics-fem';
export const SOLVER_VERSION = '1.0.0';

export interface SolveEngineeringOptions {
  /** Step to run; defaults to the first step of the first case. */
  step?: EngineeringStep;
  /** Initial temperature for transient heat (default 0). */
  initialTemperature?: number;
  /** Volumetric source (heat / potential Poisson). */
  source?: number;
  /**
   * Cooperative cancel probe, consulted once per CG iteration. When it fires
   * the solve throws `EngineeringSolveError('solve cancelled by user')` from
   * the async facade (the raw `CgCancelledError` escapes the sync kernel).
   */
  shouldCancel?: () => boolean;
  /** Live convergence hook (CG iteration, relative residual ‖r‖/‖b‖). */
  onProgress?: (iteration: number, relativeResidual: number) => void;
}

/** CG options shared by every step kind: solver config + UI hooks. */
function cgFor(step: EngineeringStep, options: SolveEngineeringOptions): CgOptions {
  return {
    tol: step.solver.tolerance,
    maxIter: step.solver.maxIterations,
    ...(options.shouldCancel ? { shouldCancel: options.shouldCancel } : {}),
    ...(options.onProgress ? { onIteration: options.onProgress } : {}),
  };
}

export interface BoundaryConflict {
  dimension: number;
  tag: number;
  /** The condition prescribing a fixed value (displacement / temperature). */
  prescribed: BoundaryCondition;
  /** The condition applying a load to the same target. */
  load: BoundaryCondition;
}

/**
 * A group cannot both prescribe a field value and carry an external load: the
 * reaction absorbs the load, so the solve succeeds but the result is not what
 * the user asked for. Detect that contradiction early and report both names
 * instead of silently producing a misleading field.
 */
export function findBoundaryConflicts(
  conditions: readonly BoundaryCondition[],
  kind: EngineeringStepKind,
): BoundaryConflict[] {
  const prescribedKinds: readonly BoundaryCondition['kind'][] =
    kind === 'static-structural'
      ? ['displacement']
      : kind === 'steady-heat' || kind === 'transient-heat'
        ? ['temperature']
        : [];
  const loadKinds: readonly BoundaryCondition['kind'][] =
    kind === 'static-structural'
      ? ['force', 'traction', 'pressure']
      : kind === 'steady-heat' || kind === 'transient-heat'
        ? ['heat-flux']
        : [];
  if (prescribedKinds.length === 0 || loadKinds.length === 0) return [];

  const byTarget = new Map<string, { prescribed?: BoundaryCondition; loads: BoundaryCondition[] }>();
  for (const condition of conditions) {
    const key = `${condition.target.dimension}:${condition.target.tag}`;
    const entry = byTarget.get(key) ?? { loads: [] };
    if (prescribedKinds.includes(condition.kind)) entry.prescribed ??= condition;
    if (loadKinds.includes(condition.kind)) entry.loads.push(condition);
    byTarget.set(key, entry);
  }

  const conflicts: BoundaryConflict[] = [];
  for (const [key, entry] of byTarget) {
    if (!entry.prescribed) continue;
    const [dimension, tag] = key.split(':').map(Number) as [number, number];
    for (const load of entry.loads) {
      conflicts.push({ dimension, tag, prescribed: entry.prescribed, load });
    }
  }
  return conflicts;
}

/** Reject non-finite BC values and solver controls before they reach the
 *  kernels. Empty number inputs can produce NaN in some browsers / imported
 *  decks, and a single NaN silently poisons the whole linear system. */
function validateSolveInputs(study: EngineeringStudy, step: EngineeringStep): void {
  for (const condition of study.boundaryConditions) {
    for (const [component, value] of Object.entries(condition.components)) {
      if (!Number.isFinite(value)) {
        throw new EngineeringSolveError(
          `boundary condition "${condition.name}" has a non-finite value in component ${component}`,
        );
      }
    }
  }
  const { tolerance, maxIterations } = step.solver;
  if (!Number.isFinite(tolerance) || tolerance <= 0) {
    throw new EngineeringSolveError('tolerance must be a positive finite number');
  }
  if (!Number.isInteger(maxIterations) || maxIterations < 1) {
    throw new EngineeringSolveError('maxIterations must be an integer ≥ 1');
  }
  const conflict = findBoundaryConflicts(study.boundaryConditions, step.kind)[0];
  if (conflict) {
    throw new EngineeringSolveError(
      `boundary condition "${conflict.load.name}" applies a load to group ` +
        `${conflict.dimension}:${conflict.tag}, which already has prescribed ` +
        `${conflict.prescribed.kind} by "${conflict.prescribed.name}" — ` +
        `split them onto different groups`,
    );
  }
}

/** Nodes addressed by a BC target. Dimension 0 groups store node indices;
 *  higher dimensions store element indices, expanded to their nodes. */
export function targetNodeIndices(
  mesh: EngineeringMesh,
  target: { dimension: number; tag: number },
): number[] {
  const group = mesh.groups.find(
    (candidate) => candidate.dimension === target.dimension && candidate.tag === target.tag,
  );
  if (!group) return [];
  if (target.dimension === 0) return [...group.members];
  const nodes = new Set<number>();
  for (const elementIndex of group.members) {
    const element = mesh.elements[elementIndex];
    if (!element) continue;
    for (const node of element.nodes) nodes.add(node);
  }
  return [...nodes].sort((a, b) => a - b);
}

/** Boundary edges selected by a BC target: by edge tag when the planar mesh
 *  carries one, otherwise (element-group targets) the boundary edges whose
 *  endpoints all belong to the target elements. */
function boundaryEdgesForTarget(
  planar: PlanarMesh,
  mesh: EngineeringMesh,
  target: { dimension: number; tag: number },
): EdgeElement[] {
  // Gmsh allows the same tag on entities of different dimensions, so a tag
  // match is only meaningful for dimension-1 (edge) targets. Tag 0 means
  // "untagged" rather than "every boundary edge", so it must not match by tag.
  if (target.dimension === 1 && target.tag !== 0) {
    const tagged = planar.boundaryEdges.filter((edge) => edge.tag === target.tag);
    if (tagged.length > 0) return tagged;
  }
  if (target.dimension < 1) return [];
  const members = new Set(targetNodeIndices(mesh, target));
  return planar.boundaryEdges.filter((edge) => members.has(edge.a) && members.has(edge.b));
}

/** Von Mises invariant for the active plane state. Plane stress has σz = 0;
 *  plane strain has σz = ν(σx + σy), which must be included in the invariant. */
function vonMisesInvariant(
  sx: number,
  sy: number,
  txy: number,
  state: PlaneState,
  nu: number,
): number {
  if (state === 'plane-strain') {
    const sz = nu * (sx + sy);
    return Math.sqrt(
      sx * sx - sx * sy + sy * sy + 3 * txy * txy + sz * sz - sx * sz - sy * sz,
    );
  }
  return vonMises(sx, sy, txy);
}

function coordinateKey(x: number, y: number): string {
  return `${x.toFixed(9)},${y.toFixed(9)}`;
}

function combinedDirichlet(
  mesh: EngineeringMesh,
  conditions: BoundaryCondition[],
  fallback: number,
): { nodes: number[]; value: (x: number, y: number) => number } | null {
  const valueByKey = new Map<string, number>();
  const nodes = new Set<number>();
  for (const condition of conditions) {
    const value = condition.components[0] ?? fallback;
    for (const index of targetNodeIndices(mesh, condition.target)) {
      const node = mesh.nodes[index];
      if (!node) continue;
      nodes.add(index);
      valueByKey.set(coordinateKey(node.x, node.y), value);
    }
  }
  if (nodes.size === 0) return null;
  return {
    nodes: [...nodes].sort((a, b) => a - b),
    value: (x, y) => valueByKey.get(coordinateKey(x, y)) ?? fallback,
  };
}

function fieldRange(
  name: string,
  values: Float64Array,
  components: number,
): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < values.length; i += 1) {
    // Magnitude for vectors, scalar value otherwise.
    let value = values[i]!;
    if (components > 1) {
      value = 0;
      for (let c = 0; c < components; c += 1) {
        const component = values[i + c] ?? 0;
        value += component * component;
      }
      value = Math.sqrt(value);
      i += components - 1;
    }
    // A non-finite entry means the solve diverged (typically a degenerate
    // element): propagate the failure instead of masking it, so a NaN field
    // can never be reported as a valid result.
    if (!Number.isFinite(value)) {
      throw new EngineeringSolveError(
        `${name} field contains non-finite values — the mesh is likely degenerate or the solve diverged`,
      );
    }
    if (value < min) min = value;
    if (value > max) max = value;
  }
  // Empty arrays keep the legacy 0/0 display default.
  return { min: Number.isFinite(min) ? min : 0, max: Number.isFinite(max) ? max : 0 };
}

function addRangeMetrics(metrics: Record<string, number>, name: string, field: EngineeringField): void {
  const range = fieldRange(name, field.values, field.components);
  metrics[`min_${name}`] = range.min;
  metrics[`max_${name}`] = range.max;
}

/** Resolved steady-heat boundary conditions (shared by sync + async paths). */
interface Heat2DPrepared {
  k: ReturnType<typeof coefficientByTag>;
  dirichlet: { nodes: number[]; value: (x: number, y: number) => number };
  neumann: Array<{ edges: EdgeElement[]; flux: number }> | undefined;
}

/** Resolve the 2-D steady-heat material + BCs (throws EngineeringSolveError). */
function prepareHeat2D(study: EngineeringStudy, planar: PlanarMesh, tags: number[]): Heat2DPrepared {
  const k = coefficientByTag(study.materials, study.materialAssignment, 'k', 1, tags);
  const dirichlet = combinedDirichlet(
    study.mesh,
    study.boundaryConditions.filter((condition) => condition.kind === 'temperature'),
    0,
  );
  if (!dirichlet) {
    throw new EngineeringSolveError(
      'no temperature boundary condition: add a temperature BC on a node or edge group',
    );
  }
  // Heat-flux (Neumann) BCs: ∫ q N ds added to the RHS. A positive value is
  // the flux INTO the body, consistent with the Poisson natural condition
  // k·∂T/∂n = q and with a positive volumetric source heating the body.
  const heatFluxSpecs: Array<{ edges: EdgeElement[]; flux: number }> = [];
  for (const condition of study.boundaryConditions) {
    if (condition.kind !== 'heat-flux') continue;
    const edges = boundaryEdgesForTarget(planar, study.mesh, condition.target);
    if (edges.length === 0) {
      throw new EngineeringSolveError(
        `heat-flux boundary condition "${condition.name}" matches no boundary edges ` +
          `(group ${condition.target.dimension}:${condition.target.tag})`,
      );
    }
    heatFluxSpecs.push({ edges, flux: condition.components[0] ?? 0 });
  }
  return {
    k,
    dirichlet,
    neumann:
      heatFluxSpecs.length > 0
        ? heatFluxSpecs.map((spec) => ({ edges: spec.edges, flux: spec.flux }))
        : undefined,
  };
}

/** The Poisson problem solved for one steady-heat step. */
function steadyHeatProblem(
  prepared: Heat2DPrepared,
  planar: PlanarMesh,
  step: EngineeringStep,
  options: SolveEngineeringOptions,
): PoissonProblem {
  return {
    mesh: planar,
    k: prepared.k,
    source: () => options.source ?? 0,
    dirichlet: { nodes: prepared.dirichlet.nodes, value: prepared.dirichlet.value },
    neumann: prepared.neumann,
    cg: cgFor(step, options),
  };
}

/** Steady-heat result → temperature/heatFlux fields + range metrics. */
function finishSteadyHeat(
  result: FemScalarResult,
  planar: PlanarMesh,
): { fields: EngineeringField[]; metrics: Record<string, number>; iterations: number; residual: number } {
  const fields: EngineeringField[] = [];
  const metrics: Record<string, number> = {};
  fields.push({ name: 'temperature', location: 'node', components: 1, values: result.values, unit: 'K' });
  const nE = planar.elements.length;
  const fluxMagnitude = new Float64Array(nE);
  for (let e = 0; e < nE; e += 1) {
    fluxMagnitude[e] = Math.hypot(result.elementFlux[e * 2]!, result.elementFlux[e * 2 + 1]!);
  }
  fields.push({ name: 'heatFlux', location: 'element', components: 1, values: fluxMagnitude, unit: 'W/m²' });
  addRangeMetrics(metrics, 'temperature', fields[0]!);
  addRangeMetrics(metrics, 'heatFlux', fields[1]!);
  return { fields, metrics, iterations: result.iterations, residual: result.residual };
}

/** Run one solver step against a study. Throws EngineeringSolveError. */
export function solveEngineeringStudy(
  study: EngineeringStudy,
  options: SolveEngineeringOptions = {},
): EngineeringSolveResult {
  const step = normalizeStep(
    options.step ?? ensureCase(study.cases)[0]!.steps[0]!,
  );
  // R2.1: declared units are checked before any solver work begins.
  assertEngineeringUnits(study);
  validateSolveInputs(study, step);
  // 3-D tetrahedral steady heat: dispatch to the dedicated volume solver
  // (reuses the sparse CG kernel) before the 2-D planar conversion.
  const hasTet4 = study.mesh.elements.some((e) => e.type === 'tet4');
  if (hasTet4 && step.kind === 'steady-heat') {
    const result3d = solve3DSteadyHeat(study, {
      source: options.source ?? 0,
      tolerance: step.solver.tolerance,
      maxIterations: step.solver.maxIterations,
    });
    const threeDMetrics: Record<string, number> = {
      elementCount: study.mesh.elements.length,
      nodeCount: study.mesh.nodes.length,
      iterations: result3d.iterations,
      residual: result3d.residual,
    };
    // Same metric keys as the 2-D heat branch (a spread of the Float64Array
    // would overflow the call stack for large meshes).
    addRangeMetrics(threeDMetrics, 'temperature', result3d.field);
    return {
      schema: 'ergalics.engineering-result/v1',
      stepId: step.id,
      stepName: step.name,
      kind: step.kind,
      solvedAt: Date.now(),
      fields: [result3d.field],
      metrics: threeDMetrics,
      iterations: result3d.iterations,
      residual: result3d.residual,
      solver: { name: SOLVER_NAME, version: SOLVER_VERSION, algorithm: 'tet4-p1-cg', tolerance: step.solver.tolerance },
    } as EngineeringSolveResult;
  }
  if (step.kind === 'modal') {
    // Free vibration: loads are irrelevant, displacement BCs become supports.
    return solveModalEngineering(study, step);
  }
  const planar = toPlanarMesh(study.mesh);
  if (!planar) {
    throw new EngineeringSolveError(
      'mesh is not planarly solvable: only 2-D tri3/quad4 or 3-D tet4/steady-heat meshes are supported',
    );
  }
  // Degenerate elements (zero area / non-finite coordinates) silently produce
  // a singular system; reject them before assembly with a clear message
  // instead of returning a NaN field that looks like a valid result.
  for (let e = 0; e < planar.elements.length; e += 1) {
    const element = planar.elements[e]!;
    const area = Math.abs(triangleSignedArea(planar.nodes, element.a, element.b, element.c));
    if (!Number.isFinite(area) || area <= 0) {
      throw new EngineeringSolveError(
        `degenerate element ${e}: zero or non-finite area — check for duplicate or collinear nodes`,
      );
    }
  }
  // Element physical tags present in the mesh — per-tag materials are only
  // meaningful for tags that actually exist in the mesh.
  const elementTags = new Set<number>();
  for (const element of study.mesh.elements) {
    if (typeof element.group === 'number') elementTags.add(element.group);
  }
  const tags = elementTags.size > 0 ? [...elementTags] : [0];
  const fields: EngineeringField[] = [];
  const metrics: Record<string, number> = {};
  let iterations = 0;
  let residual = 0;

  if (step.kind === 'static-structural') {
    const E = coefficientByTag(study.materials, study.materialAssignment, 'E', 2.1e11, tags);
    const nu = coefficientByTag(study.materials, study.materialAssignment, 'nu', 0.3, tags);
    const constraints = new Map<number, { ux?: number; uy?: number }>();
    const tractions: Array<{ tags: number[]; tx: number; ty: number }> = [];
    const pressures: Array<{ edges: EdgeElement[]; p: number }> = [];
    const pointLoads: Array<{ node: number; fx: number; fy: number }> = [];

    for (const condition of study.boundaryConditions) {
      // A pressure on an edge/face group is resolved from the boundary-edge
      // set, independent of its node expansion — an empty set would otherwise
      // contribute a silently zero load.
      if (condition.kind === 'pressure' && condition.target.dimension >= 1) {
        const edges = boundaryEdgesForTarget(planar, study.mesh, condition.target);
        if (edges.length === 0) {
          throw new EngineeringSolveError(
            `pressure boundary condition "${condition.name}" matches no boundary edges ` +
              `(group ${condition.target.dimension}:${condition.target.tag})`,
          );
        }
        pressures.push({ edges, p: condition.components[0] ?? 0 });
        continue;
      }
      const nodes = targetNodeIndices(study.mesh, condition.target);
      if (nodes.length === 0) continue;
      if (condition.kind === 'displacement') {
        for (const node of nodes) {
          const current = constraints.get(node) ?? {};
          if (condition.components[0] !== undefined) current.ux = condition.components[0];
          if (condition.components[1] !== undefined) current.uy = condition.components[1];
          constraints.set(node, current);
        }
      } else if (condition.kind === 'force' || condition.kind === 'traction') {
        const fx = condition.components[0] ?? 0;
        const fy = condition.components[1] ?? 0;
        if (condition.target.dimension >= 1) {
          tractions.push({ tags: [condition.target.tag], tx: fx, ty: fy });
        } else {
          // Point force: the component values are total nodal loads.
          for (const node of nodes) pointLoads.push({ node, fx, fy });
        }
      } else if (condition.kind === 'pressure') {
        // Dimension-0 pressure targets are nodal loads (handled above).
        const fx = condition.components[0] ?? 0;
        const fy = condition.components[1] ?? 0;
        for (const node of nodes) pointLoads.push({ node, fx, fy });
      }
    }

    if (constraints.size === 0) {
      throw new EngineeringSolveError(
        'no displacement constraint: add a displacement boundary condition on a node group',
      );
    }

    const planeState = (step.solver.planeState ?? 'plane-stress') as PlaneState;
    const result = solveElasticity({
      mesh: planar,
      E,
      nu,
      state: planeState,
      thickness: step.solver.thickness ?? 1,
      constraints: [...constraints.entries()].map(([node, values]) => ({
        nodes: [node],
        ...(values.ux !== undefined ? { ux: values.ux } : {}),
        ...(values.uy !== undefined ? { uy: values.uy } : {}),
      })),
      tractions: tractions.map((traction) => ({
        edges: traction.tags,
        tx: traction.tx,
        ty: traction.ty,
      })),
      pressures: pressures.map((pressure) => ({ edges: pressure.edges, p: pressure.p })),
      pointLoads,
      cg: cgFor(step, options),
    });
    iterations = result.iterations;
    residual = result.residual;

    const n = nodeCount(planar);
    const displacement = new Float64Array(n * 3);
    for (let i = 0; i < n; i += 1) {
      displacement[i * 3] = result.displacement[i * 2]!;
      displacement[i * 3 + 1] = result.displacement[i * 2 + 1]!;
      displacement[i * 3 + 2] = 0;
    }
    fields.push({ name: 'displacement', location: 'node', components: 3, values: displacement, unit: 'm' });
    fields.push({ name: 'vonMises', location: 'node', components: 1, values: result.nodalVonMises, unit: 'Pa' });
    fields.push({ name: 'stress', location: 'element', components: 3, values: result.elementStress, unit: 'Pa' });
    fields.push({ name: 'strain', location: 'element', components: 3, values: result.elementStrain, unit: '-' });
    metrics.maxDisplacement = result.maxDisplacement;
    addRangeMetrics(metrics, 'vonMises', fields[1]!);
    // min_stress / max_stress are the element von Mises invariant, selected by
    // the plane-stress / plane-strain constitutive state. The raw `stress`
    // field is a 3-component tensor [σx, σy, τxy], so these scalar metrics must
    // not be read as a component of that vector (the key is kept for UI labels).
    const elementVonMises = new Float64Array(planar.elements.length);
    for (let e = 0; e < elementVonMises.length; e += 1) {
      elementVonMises[e] = vonMisesInvariant(
        result.elementStress[e * 3]!,
        result.elementStress[e * 3 + 1]!,
        result.elementStress[e * 3 + 2]!,
        planeState,
        coefficientAt(nu, planar.elements[e]!.tag),
      );
    }
    const stressRange = fieldRange('stress', elementVonMises, 1);
    metrics.min_stress = stressRange.min;
    metrics.max_stress = stressRange.max;
  } else if (step.kind === 'steady-heat' || step.kind === 'transient-heat') {
    const prepared = prepareHeat2D(study, planar, tags);

    if (step.kind === 'steady-heat') {
      const fin = finishSteadyHeat(
        solvePoisson(steadyHeatProblem(prepared, planar, step, options)),
        planar,
      );
      fields.push(...fin.fields);
      Object.assign(metrics, fin.metrics);
      iterations = fin.iterations;
      residual = fin.residual;
    } else {
      const result = solveHeat({
        mesh: planar,
        k: prepared.k,
        // ρc per element tag: resolve each tag's material directly (the
        // Coefficient function form). The old rho[0]/cp[0] lookup silently
        // fell back to 1 whenever tag 0 was absent from the per-tag record,
        // corrupting the heat capacity by orders of magnitude.
        heatCapacity: (tag: number) => {
          const material = resolveMaterial(study.materials, study.materialAssignment, tag);
          return materialProperty(material, 'rho', 1) * materialProperty(material, 'cp', 1);
        },
        initial: () => options.initialTemperature ?? 0,
        dirichlet: { nodes: prepared.dirichlet.nodes, value: prepared.dirichlet.value },
        neumann: prepared.neumann,
        dt: step.solver.dt ?? 0.01,
        steps: step.solver.timeSteps ?? 20,
        theta: step.solver.theta ?? 1,
        cg: cgFor(step, options),
      });
      iterations = result.iterations;
      residual = result.residual;
      fields.push({ name: 'temperature', location: 'node', components: 1, values: result.values, unit: 'K', time: result.times[result.times.length - 1] });
      fields.push({
        name: 'temperatureHistory',
        location: 'node',
        components: result.history.length,
        values: flattenHistory(result.history),
        unit: 'K',
      });
      metrics.finalTime = result.times[result.times.length - 1] ?? 0;
      metrics.totalEnergy = result.energyHistory[result.energyHistory.length - 1] ?? 0;
      addRangeMetrics(metrics, 'temperature', fields[0]!);
    }
  } else if (step.kind === 'potential-flow') {
    const dirichlet = combinedDirichlet(
      study.mesh,
      study.boundaryConditions.filter(
        (condition) => condition.kind === 'pressure' || condition.kind === 'displacement',
      ),
      0,
    );
    if (!dirichlet) {
      throw new EngineeringSolveError(
        'potential flow needs at least one pressure/potential boundary condition',
      );
    }
    const result = solvePoisson({
      mesh: planar,
      k: 1,
      source: () => options.source ?? 0,
      dirichlet: { nodes: dirichlet.nodes, value: dirichlet.value },
      cg: cgFor(step, options),
    });
    iterations = result.iterations;
    residual = result.residual;
    fields.push({ name: 'potential', location: 'node', components: 1, values: result.values, unit: 'm²/s' });
    const nE = planar.elements.length;
    const velocity = new Float64Array(nE * 3);
    const speed = new Float64Array(nE);
    for (let e = 0; e < nE; e += 1) {
      const vx = result.elementGradients[e * 2]!;
      const vy = result.elementGradients[e * 2 + 1]!;
      velocity[e * 3] = vx;
      velocity[e * 3 + 1] = vy;
      velocity[e * 3 + 2] = 0;
      speed[e] = Math.hypot(vx, vy);
    }
    fields.push({ name: 'velocity', location: 'element', components: 3, values: velocity, unit: 'm/s' });
    fields.push({ name: 'speed', location: 'element', components: 1, values: speed, unit: 'm/s' });
    addRangeMetrics(metrics, 'potential', fields[0]!);
    addRangeMetrics(metrics, 'speed', fields[2]!);
  } else {
    throw new EngineeringSolveError(`unsupported step kind: ${String(step.kind)}`);
  }

  metrics.iterations = iterations;
  metrics.residual = residual;
  metrics.nodeCount = study.mesh.nodes.length;
  metrics.elementCount = study.mesh.elements.length;

  return {
    schema: 'ergalics.engineering-result/v1',
    stepId: step.id,
    stepName: step.name,
    kind: step.kind,
    solvedAt: Date.now(),
    fields,
    metrics,
    iterations,
    residual,
    solver: {
      name: SOLVER_NAME,
      version: SOLVER_VERSION,
      algorithm: step.solver.algorithm,
      tolerance: step.solver.tolerance,
    },
  };
}

export interface SolveEngineeringAsyncOptions extends SolveEngineeringOptions {
  /**
   * Fast pre-solve provider producing an initial iterate (e.g. the f32 GPU
   * CG of gpu-warm-start.ts). Consulted after assembly with the true
   * constrained system; `null` degrades to the plain zero-start CPU solve.
   */
  warmStart?: WarmStartProvider;
}

/**
 * Async engineering solve: identical results and errors to
 * `solveEngineeringStudy`. The 2-D steady-heat step supports a GPU warm
 * start (f32 pre-solve + f64 CPU refinement); every other step kind and the
 * tet4 3-D path delegate to the synchronous kernel unchanged.
 */
export async function solveEngineeringStudyAsync(
  study: EngineeringStudy,
  options: SolveEngineeringAsyncOptions = {},
): Promise<EngineeringSolveResult> {
  const step = normalizeStep(options.step ?? ensureCase(study.cases)[0]!.steps[0]!);
  // R2.1: declared units are checked before any solver work begins.
  assertEngineeringUnits(study);
  validateSolveInputs(study, step);
  const hasTet4 = study.mesh.elements.some((e) => e.type === 'tet4');
  if (hasTet4 || step.kind !== 'steady-heat') {
    try {
      return solveEngineeringStudy(study, options);
    } catch (err) {
      // Interactive cancellation is a control-flow event, not a solver failure.
      if (err instanceof CgCancelledError) throw new EngineeringSolveError('solve cancelled by user');
      throw err;
    }
  }
  const planar = toPlanarMesh(study.mesh);
  if (!planar) {
    throw new EngineeringSolveError(
      'mesh is not planarly solvable: only 2-D tri3/quad4 or 3-D tet4/steady-heat meshes are supported',
    );
  }
  // Degenerate elements (zero area / non-finite coordinates) silently produce
  // a singular system; reject them before assembly with a clear message
  // instead of returning a NaN field that looks like a valid result.
  for (let e = 0; e < planar.elements.length; e += 1) {
    const element = planar.elements[e]!;
    const area = Math.abs(triangleSignedArea(planar.nodes, element.a, element.b, element.c));
    if (!Number.isFinite(area) || area <= 0) {
      throw new EngineeringSolveError(
        `degenerate element ${e}: zero or non-finite area — check for duplicate or collinear nodes`,
      );
    }
  }
  const elementTags = new Set<number>();
  for (const element of study.mesh.elements) {
    if (typeof element.group === 'number') elementTags.add(element.group);
  }
  const tags = elementTags.size > 0 ? [...elementTags] : [0];
  const prepared = prepareHeat2D(study, planar, tags);
  let asyncResult;
  try {
    asyncResult = await solvePoissonAsync({
      ...steadyHeatProblem(prepared, planar, step, options),
      warmStart: options.warmStart,
    });
  } catch (err) {
    if (err instanceof CgCancelledError) throw new EngineeringSolveError('solve cancelled by user');
    throw err;
  }
  const result = asyncResult;
  const fin = finishSteadyHeat(result, planar);
  const metrics: Record<string, number> = {
    ...fin.metrics,
    iterations: fin.iterations,
    residual: fin.residual,
    nodeCount: study.mesh.nodes.length,
    elementCount: study.mesh.elements.length,
  };
  return {
    schema: 'ergalics.engineering-result/v1',
    stepId: step.id,
    stepName: step.name,
    kind: step.kind,
    solvedAt: Date.now(),
    fields: fin.fields,
    metrics,
    iterations: fin.iterations,
    residual: fin.residual,
    solver: {
      name: SOLVER_NAME,
      version: SOLVER_VERSION,
      algorithm: step.solver.algorithm,
      tolerance: step.solver.tolerance,
    },
  };
}

function flattenHistory(history: Float64Array[]): Float64Array {
  const length = history.reduce((sum, snapshot) => sum + snapshot.length, 0);
  const out = new Float64Array(length);
  let offset = 0;
  for (const snapshot of history) {
    out.set(snapshot, offset);
    offset += snapshot.length;
  }
  return out;
}

// --------------------------------------------------------------------------
// Analytic benchmark (acceptance: toPlanarMesh mesh solves within threshold)
// --------------------------------------------------------------------------

export interface BenchmarkResult {
  name: string;
  /** Max |u_fe − u_exact| / max |u_exact| on the same mesh. */
  relativeError: number;
  maxDisplacement: number;
  expectedMaxDisplacement: number;
  order: number | null;
  meshSize: number;
}

export const UNIAXIAL_BENCHMARK = {
  E: 200000,
  nu: 0.3,
  sigma0: 100,
  width: 1,
  height: 1,
  exactUx: (x: number, E = 200000, sigma0 = 100): number => (sigma0 * x) / E,
  exactUy: (_y: number, _nu = 0.3, _sigma0 = 100): number => 0,
};

function benchmarkAt(n: number): { error: number; max: number; expected: number; nodes: number } {
  const mesh = rectStructuredMesh(UNIAXIAL_BENCHMARK.width, UNIAXIAL_BENCHMARK.height, n, n);
  const result = solveElasticity({
    mesh,
    E: UNIAXIAL_BENCHMARK.E,
    nu: UNIAXIAL_BENCHMARK.nu,
    state: 'plane-stress',
    thickness: 1,
    constraints: [
      // left edge (tag 4): ux = 0
      ...Array.from({ length: n + 1 }, (_, row) => ({
        nodes: [row * (n + 1)],
        ux: 0,
      })),
      // bottom edge (tag 1): uy = 0
      ...Array.from({ length: n + 1 }, (_, col) => ({
        nodes: [col],
        uy: 0,
      })),
    ],
    tractions: [{ edges: [2], tx: UNIAXIAL_BENCHMARK.sigma0 }],
    cg: { tol: 1e-12, maxIter: 5000 },
  });
  const nodes = nodeCount(mesh);
  let maxError = 0;
  let maxExpected = 0;
  for (let i = 0; i < nodes; i += 1) {
    const x = mesh.nodes[i * 2]!;
    const expected = UNIAXIAL_BENCHMARK.exactUx(x);
    maxExpected = Math.max(maxExpected, Math.abs(expected));
    const error = Math.abs(result.displacement[i * 2]! - expected);
    maxError = Math.max(maxError, error);
  }
  return {
    error: maxExpected > 0 ? maxError / maxExpected : 0,
    max: result.maxDisplacement,
    expected: maxExpected,
    nodes,
  };
}

/**
 * Run the uniaxial-tension benchmark at two resolutions and report the
 * relative error plus the observed convergence order.
 */
export function runUniaxialBenchmark(): BenchmarkResult {
  const coarse = benchmarkAt(8);
  const fine = benchmarkAt(16);
  const order =
    coarse.error > 0 && fine.error > 0
      ? Math.log(coarse.error / fine.error) / Math.log(2)
      : null;
  return {
    name: 'Uniaxial tension (plane stress)',
    relativeError: fine.error,
    maxDisplacement: fine.max,
    expectedMaxDisplacement: fine.expected,
    order,
    meshSize: fine.nodes,
  };
}

/** Snapshot form of a solve result for `.clproj` / workspace JSON. */
export interface EngineeringResultSnapshot {
  schema: EngineeringSolveResult['schema'];
  stepId: string;
  stepName: string;
  kind: EngineeringStepKind;
  solvedAt: number;
  fields: Array<Omit<EngineeringField, 'values'> & { values: number[] }>;
  metrics: Record<string, number>;
  iterations: number;
  residual: number;
  solver: EngineeringSolveResult['solver'];
}

export function toResultSnapshot(result: EngineeringSolveResult): EngineeringResultSnapshot {
  return {
    ...result,
    fields: result.fields.map((field) => ({ ...field, values: Array.from(field.values) })),
  };
}

export function fromResultSnapshot(raw: unknown): EngineeringSolveResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const snapshot = raw as Partial<EngineeringResultSnapshot>;
  if (!Array.isArray(snapshot.fields)) return null;
  return {
    schema: 'ergalics.engineering-result/v1',
    stepId: snapshot.stepId ?? '',
    stepName: snapshot.stepName ?? '',
    kind: snapshot.kind ?? 'static-structural',
    solvedAt: snapshot.solvedAt ?? 0,
    fields: snapshot.fields.map((field) => ({
      name: field.name,
      location: field.location ?? 'node',
      components: field.components ?? 1,
      values: Float64Array.from(field.values ?? []),
      ...(typeof field.time === 'number' ? { time: field.time } : {}),
      ...(field.unit ? { unit: field.unit } : {}),
    })),
    metrics: snapshot.metrics ?? {},
    iterations: snapshot.iterations ?? 0,
    residual: snapshot.residual ?? 0,
    solver: snapshot.solver ?? {
      name: SOLVER_NAME,
      version: SOLVER_VERSION,
      algorithm: 'cg',
      tolerance: 1e-10,
    },
  };
}

export type { EngineeringCase };
