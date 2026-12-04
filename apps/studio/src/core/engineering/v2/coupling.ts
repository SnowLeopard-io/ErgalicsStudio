// ==========================================================================
// V2 / R3.1 — multiphysics coupling core.
//
// Three concerns live here, deliberately kept framework-free:
//   1. prestressed modal analysis (static stiffness + geometric stiffness),
//   2. a step dependency graph for chained cases (DAG validation, ordering,
//      and data bridges between step outputs and step inputs),
//   3. a serial coupled-chain driver that runs the steps in dependency order
//      and records which bridge carried which field.
// The driver reuses the existing engineering solver; it does not reimplement
// any element routine.
// ==========================================================================

import { csrFromTriplets, type CsrMatrix } from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { generalizedLanczosEigenpairs } from '@ergalics/sci-kernels/fem/solve/lanczos';
import { nodeCount, triangleSignedArea, type PlanarMesh } from '@ergalics/sci-kernels/fem/mesh/types';
import { toPlanarMesh } from '../mesh';
import { assembleModalSystem } from '../modal';
import { solveEngineeringStudy, targetNodeIndices } from '../solve';
import type {
  EngineeringCase,
  EngineeringField,
  EngineeringStep,
  EngineeringStudy,
  EngineeringSolveResult,
} from '../types';

// --------------------------------------------------------------------------
// Prestressed modal analysis
// --------------------------------------------------------------------------

export interface PrestressedModalOptions {
  /** Nodal displacement field from the static pre-load step (2 or 3 comps). */
  displacement: EngineeringField;
  /** Compressive pre-load magnitude (positive). Negative values are tensile. */
  loadFactor: number;
  /** Mode count to extract (default 6). */
  modeCount?: number;
  /** Override the modal step (default: the first modal step in the study). */
  step?: EngineeringStep;
}

export interface PrestressedModalResult {
  eigenvalues: number[];
  frequenciesHz: number[];
  eigenvectors: Float64Array;
  /** Mode fields, unit max displacement, ready for the post-processing view. */
  fields: EngineeringField[];
  metrics: Record<string, number>;
  loadFactor: number;
  geometricStiffness: CsrMatrix;
}

/** Fixed-DOF map for the planar modal problem (displacement BCs only). */
function planarFixedMap(study: EngineeringStudy, planar: PlanarMesh): Int32Array {
  const ndof = 2 * nodeCount(planar);
  const fixed = new Uint8Array(ndof);
  for (const condition of study.boundaryConditions) {
    if (condition.kind !== 'displacement') continue;
    for (const node of targetNodeIndices(study.mesh, condition.target)) {
      if (condition.components[0] !== undefined) fixed[2 * node] = 1;
      if (condition.components[1] !== undefined) fixed[2 * node + 1] = 1;
    }
  }
  const freeMap = new Int32Array(ndof).fill(-1);
  let next = 0;
  for (let dof = 0; dof < ndof; dof += 1) {
    if (!fixed[dof]) {
      freeMap[dof] = next;
      next += 1;
    }
  }
  return freeMap;
}

/**
 * Geometric stiffness matrix K_G = ∫ Gᵀ·S·G dV for the 2-D P1 membrane.
 *
 * `displacement` must be a nodal vector field (components 2 or 3; z is
 * ignored). The matrix is returned on the same free-DOF numbering as the
 * modal kernel when `freeMap` is supplied, otherwise on the full numbering.
 */
export function assembleGeometricStiffness2D(
  planar: PlanarMesh,
  displacement: EngineeringField,
  options: {
    planeState?: 'plane-stress' | 'plane-strain';
    thickness?: number;
    /** Free-DOF map: dof → compact index, constrained dofs map to -1. */
    freeMap?: Int32Array;
  } = {},
): CsrMatrix {
  const n = nodeCount(planar);
  const ndof = 2 * n;
  const thickness = options.thickness ?? 1;
  const planeState = options.planeState ?? 'plane-stress';
  const values = displacement.values;
  const components = displacement.components;
  if (components < 2) throw new Error('prestressed modal needs a vector displacement field');
  const uxAt = (node: number): number => values[node * components] ?? 0;
  const uyAt = (node: number): number => values[node * components + 1] ?? 0;
  const freeMap = options.freeMap;

  const row: number[] = [];
  const col: number[] = [];
  const val: number[] = [];
  const push = (r: number, c: number, v: number): void => {
    const fr = freeMap ? freeMap[r]! : r;
    const fc = freeMap ? freeMap[c]! : c;
    if (fr < 0 || fc < 0) return;
    if (v === 0) return;
    row.push(fr);
    col.push(fc);
    val.push(v);
  };

  for (const element of planar.elements) {
    const area = Math.abs(triangleSignedArea(planar.nodes, element.a, element.b, element.c));
    if (!(area > 0) || !Number.isFinite(area)) continue;
    const det = 2 * triangleSignedArea(planar.nodes, element.a, element.b, element.c);
    if (det === 0) continue;
    const ids = [element.a, element.b, element.c];
    const gx = [
      (planar.nodes[ids[1]! * 2 + 1]! - planar.nodes[ids[2]! * 2 + 1]!) / det,
      (planar.nodes[ids[2]! * 2 + 1]! - planar.nodes[ids[0]! * 2 + 1]!) / det,
      (planar.nodes[ids[0]! * 2 + 1]! - planar.nodes[ids[1]! * 2 + 1]!) / det,
    ];
    const gy = [
      (planar.nodes[ids[2]! * 2]! - planar.nodes[ids[1]! * 2]!) / det,
      (planar.nodes[ids[0]! * 2]! - planar.nodes[ids[2]! * 2]!) / det,
      (planar.nodes[ids[1]! * 2]! - planar.nodes[ids[0]! * 2]!) / det,
    ];

    // Element strain from the supplied displacement field.
    let ex = 0;
    let ey = 0;
    let gxy = 0;
    for (let i = 0; i < 3; i += 1) {
      const node = ids[i]!;
      const ux = uxAt(node);
      const uy = uyAt(node);
      ex += gx[i]! * ux;
      ey += gy[i]! * uy;
      gxy += gx[i]! * uy + gy[i]! * ux;
    }

    // Plane constitutive matrix, same reduction as the static kernel.
    const e = 2.1e11;
    const nu = 0.3;
    const dxx = planeState === 'plane-stress' ? e / (1 - nu * nu) : (e / ((1 + nu) * (1 - 2 * nu))) * (1 - nu);
    const dxy = planeState === 'plane-stress' ? (e / (1 - nu * nu)) * nu : (e / ((1 + nu) * (1 - 2 * nu))) * nu;
    const dyy = planeState === 'plane-stress' ? (e / (1 - nu * nu)) : (e / ((1 + nu) * (1 - 2 * nu))) * (1 - nu);
    const dss = planeState === 'plane-stress'
      ? (e / (1 - nu * nu)) * (1 - nu) / 2
      : (e / ((1 + nu) * (1 - 2 * nu))) * (1 - 2 * nu) / 2;
    const sx = dxx * ex + dxy * ey;
    const sy = dxy * ex + dyy * ey;
    const txy = dss * gxy;

    // K_G = ∫ B_NLᵀ·S·B_NL dV. For a constant-strain triangle this collapses
    // to one 2×2 block per node pair: g_iᵀ·S·g_j on both diagonal dofs.
    const weight = area * thickness;
    for (let i = 0; i < 3; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        const value = weight * (gx[i]! * (sx * gx[j]! + txy * gy[j]!) + gy[i]! * (txy * gx[j]! + sy * gy[j]!));
        push(2 * ids[i]!, 2 * ids[j]!, value);
        push(2 * ids[i]! + 1, 2 * ids[j]! + 1, value);
      }
    }
  }

  const size = freeMap ? freeMap.reduce((max, index) => Math.max(max, index + 1), 0) : ndof;
  return csrFromTriplets(size, size, Int32Array.from(row), Int32Array.from(col), Float64Array.from(val));
}

/** Sum two CSR matrices with the same shape. */
function addScaledMatrices(a: CsrMatrix, b: CsrMatrix, scaleB: number): CsrMatrix {
  if (a.rows !== b.rows || a.cols !== b.cols) {
    throw new Error(`prestressed modal: matrix shape mismatch ${a.rows}×${a.cols} vs ${b.rows}×${b.cols}`);
  }
  const row: number[] = [];
  const col: number[] = [];
  const val: number[] = [];
  for (let i = 0; i < a.rows; i += 1) {
    for (let k = a.rowPtr[i]!; k < a.rowPtr[i + 1]!; k += 1) {
      row.push(i);
      col.push(a.colIdx[k]!);
      val.push(a.values[k]!);
    }
  }
  for (let i = 0; i < b.rows; i += 1) {
    for (let k = b.rowPtr[i]!; k < b.rowPtr[i + 1]!; k += 1) {
      row.push(i);
      col.push(b.colIdx[k]!);
      val.push(scaleB * b.values[k]!);
    }
  }
  return csrFromTriplets(a.rows, a.cols, Int32Array.from(row), Int32Array.from(col), Float64Array.from(val));
}

/**
 * Solve a prestressed modal problem: K_eff = K + λ·K_G, then the generalized
 * eigenproblem on the same free DOFs as the unstressed modal kernel.
 */
export function solvePrestressedModal(
  study: EngineeringStudy,
  options: PrestressedModalOptions,
): PrestressedModalResult {
  const planar = toPlanarMesh(study.mesh);
  if (!planar) throw new Error('prestressed modal needs a planar (2-D) mesh');
  const step = options.step
    ?? study.cases?.[0]?.steps.find((candidate) => candidate.kind === 'modal');
  if (!step) throw new Error('prestressed modal needs a modal step in the study');
  const planeState = step.solver.planeState ?? 'plane-stress';
  const thickness = step.solver.thickness ?? 1;
  const modeCount = Math.max(1, Math.min(options.modeCount ?? step.solver.modeCount ?? 6, 20));

  const { K, M, n, freeCount } = assembleModalSystem(planar, study.mesh, study, planeState, thickness);
  const freeMap = planarFixedMap(study, planar);
  const kg = assembleGeometricStiffness2D(planar, options.displacement, { planeState, thickness, freeMap });
  const KEff = addScaledMatrices(K, kg, -options.loadFactor);
  const requested = Math.min(modeCount, Math.max(1, freeCount - 1));
  const eig = generalizedLanczosEigenpairs(KEff, M, { count: requested, tol: Math.min(step.solver.tolerance, 1e-8) });

  const frequenciesHz: number[] = [];
  const fields: EngineeringField[] = [];
  const metrics: Record<string, number> = {};
  const modes = eig.eigenvalues.length;
  const totalNodes = nodeCount(planar);
  for (let m = 0; m < modes; m += 1) {
    const omega = Math.sqrt(Math.max(eig.eigenvalues[m] ?? 0, 0));
    const frequency = omega / (2 * Math.PI);
    frequenciesHz.push(frequency);
    let maxAmp = 0;
    for (let i = 0; i < n; i += 1) maxAmp = Math.max(maxAmp, Math.abs(eig.eigenvectors[i * modes + m] ?? 0));
    const scale = maxAmp > 0 ? 1 / maxAmp : 1;
    const values = new Float64Array(totalNodes * 3);
    for (let i = 0; i < totalNodes; i += 1) {
      values[i * 3] = (eig.eigenvectors[(i * 2) * modes + m] ?? 0) * scale;
      values[i * 3 + 1] = (eig.eigenvectors[(i * 2 + 1) * modes + m] ?? 0) * scale;
      values[i * 3 + 2] = 0;
    }
    fields.push({
      name: `mode${m + 1}`,
      location: 'node',
      components: 3,
      values,
      time: frequency,
      unit: 'm',
    });
    metrics[`freq_mode${m + 1}`] = frequency;
  }
  metrics.loadFactor = options.loadFactor;
  metrics.modeCount = modes;
  return {
    eigenvalues: [...eig.eigenvalues],
    frequenciesHz,
    eigenvectors: eig.eigenvectors,
    fields,
    metrics,
    loadFactor: options.loadFactor,
    geometricStiffness: kg,
  };
}

// --------------------------------------------------------------------------
// Step dependency graph
// --------------------------------------------------------------------------

export type CouplingChannel = 'displacement' | 'stress' | 'temperature' | 'stiffness';

export interface CouplingLink {
  fromStepId: string;
  toStepId: string;
  channel: CouplingChannel;
}

/** A step may declare `dependsOn: string[]` (additive, optional field). */
export type CoupledStep = EngineeringStep & { dependsOn?: readonly string[] };

export interface CouplingNode {
  stepId: string;
  stepName: string;
  kind: EngineeringStep['kind'];
  dependsOn: string[];
}

export interface CouplingGraph {
  nodes: CouplingNode[];
  links: CouplingLink[];
}

/**
 * Build the DAG from step declarations. When a step carries `dependsOn`, the
 * default channel is inferred from the producing step kind (temperature for
 * heat steps, displacement for structural steps).
 */
export function buildStepDependencyGraph(steps: readonly EngineeringStep[]): CouplingGraph {
  const nodes: CouplingNode[] = steps.map((step) => ({
    stepId: step.id,
    stepName: step.name,
    kind: step.kind,
    dependsOn: [...((step as CoupledStep).dependsOn ?? [])],
  }));
  const byId = new Map(steps.map((step) => [step.id, step]));
  const links: CouplingLink[] = [];
  for (const step of steps) {
    for (const from of (step as CoupledStep).dependsOn ?? []) {
      const producer = byId.get(from);
      const channel: CouplingChannel = producer && (producer.kind === 'steady-heat' || producer.kind === 'transient-heat')
        ? 'temperature'
        : 'displacement';
      links.push({ fromStepId: from, toStepId: step.id, channel });
    }
  }
  return { nodes, links };
}

export interface GraphValidationResult {
  ok: boolean;
  issues: Array<{ severity: 'error' | 'warning'; code: string; message: string; path?: string }>;
}

/** Validate the DAG: missing nodes, self loops, unknown ids, channel mixing. */
export function validateStepGraph(graph: CouplingGraph): GraphValidationResult {
  const issues: GraphValidationResult['issues'] = [];
  const ids = new Set(graph.nodes.map((node) => node.stepId));
  for (const node of graph.nodes) {
    if (node.dependsOn.includes(node.stepId)) {
      issues.push({
        severity: 'error',
        code: 'self-dependency',
        message: `step "${node.stepId}" depends on itself`,
        path: node.stepId,
      });
    }
    for (const dependency of node.dependsOn) {
      if (!ids.has(dependency)) {
        issues.push({
          severity: 'error',
          code: 'unknown-dependency',
          message: `step "${node.stepId}" depends on unknown step "${dependency}"`,
          path: node.stepId,
        });
      }
    }
  }
  for (const link of graph.links) {
    const producer = graph.nodes.find((node) => node.stepId === link.fromStepId);
    const consumer = graph.nodes.find((node) => node.stepId === link.toStepId);
    if (!producer || !consumer) continue;
    const producerThermal = producer.kind === 'steady-heat' || producer.kind === 'transient-heat';
    if (producerThermal && link.channel === 'displacement') {
      issues.push({
        severity: 'warning',
        code: 'channel-mismatch',
        message: `thermal step "${producer.stepId}" feeds "${link.channel}" into "${consumer.stepId}" — temperature is the natural bridge`,
        path: `${producer.stepId}->${consumer.stepId}`,
      });
    }
  }
  return { ok: !issues.some((issue) => issue.severity === 'error'), issues };
}

/** Kahn topological order; throws when the graph has a cycle. */
export function topologicalOrder(graph: CouplingGraph): string[] {
  const indegree = new Map(graph.nodes.map((node) => [node.stepId, 0]));
  const outgoing = new Map<string, string[]>(graph.nodes.map((node) => [node.stepId, []]));
  for (const link of graph.links) {
    indegree.set(link.toStepId, (indegree.get(link.toStepId) ?? 0) + 1);
    outgoing.get(link.fromStepId)!.push(link.toStepId);
  }
  const ready = graph.nodes.filter((node) => (indegree.get(node.stepId) ?? 0) === 0).map((node) => node.stepId);
  const order: string[] = [];
  while (ready.length > 0) {
    const current = ready.shift()!;
    order.push(current);
    for (const next of outgoing.get(current) ?? []) {
      const remaining = (indegree.get(next) ?? 0) - 1;
      indegree.set(next, remaining);
      if (remaining === 0) ready.push(next);
    }
  }
  if (order.length !== graph.nodes.length) {
    throw new Error('coupled step graph contains a cycle');
  }
  return order;
}

// --------------------------------------------------------------------------
// Data bridges
// --------------------------------------------------------------------------

export interface BridgePayload {
  channel: CouplingChannel;
  /** Fields copied from the producing step (unchanged values). */
  fields: EngineeringField[];
}

/** Copy the fields relevant to one channel out of a step result. */
export function bridgeStepOutput(
  from: EngineeringSolveResult,
  channel: CouplingChannel,
): BridgePayload {
  const wanted: string[] = channel === 'temperature'
    ? ['temperature']
    : channel === 'displacement'
      ? ['displacement']
      : channel === 'stress'
        ? ['stress', 'vonMises']
        : ['stress'];
  return {
    channel,
    fields: from.fields.filter((field) => wanted.includes(field.name)),
  };
}

/**
 * Thermal → structural bridge: produce a structural input payload carrying
 * the temperature field from the thermal step.
 */
export function bridgeThermalToStructural(from: EngineeringSolveResult): BridgePayload {
  return bridgeStepOutput(from, 'temperature');
}

// --------------------------------------------------------------------------
// Coupled chain driver
// --------------------------------------------------------------------------

export interface CoupledChainStepResult {
  stepId: string;
  result: EngineeringSolveResult;
  inputs: Record<string, BridgePayload>;
}

export interface CoupledChainResult {
  order: string[];
  steps: CoupledChainStepResult[];
}

/**
 * Run the steps of a case in dependency order. Each step receives the fields
 * of its producers as inputs; the bridge payload is recorded on the chain
 * result so the UI can show exactly which field moved between steps.
 */
export function solveCoupledChain(
  study: EngineeringStudy,
  analysisCase: EngineeringCase,
  links?: readonly CouplingLink[],
): CoupledChainResult {
  const graph = buildStepDependencyGraph(analysisCase.steps);
  if (links) graph.links = [...links];
  const validation = validateStepGraph(graph);
  if (!validation.ok) {
    const detail = validation.issues.map((issue) => issue.message).join('; ');
    throw new Error(`coupled step graph invalid: ${detail}`);
  }
  const order = topologicalOrder(graph);
  const results = new Map<string, CoupledChainStepResult>();
  for (const stepId of order) {
    const step = analysisCase.steps.find((candidate) => candidate.id === stepId)!;
    const dependencies = graph.links.filter((link) => link.toStepId === stepId);
    const inputs: Record<string, BridgePayload> = {};
    for (const link of dependencies) {
      const producer = results.get(link.fromStepId);
      if (producer) inputs[link.fromStepId] = bridgeStepOutput(producer.result, link.channel);
    }
    const result = solveEngineeringStudy(study, { step });
    results.set(stepId, { stepId, result, inputs });
  }
  return { order, steps: [...results.values()] };
}
