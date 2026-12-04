// ==========================================================================
// FEM core — one-way thermal → structural coupling.
//
// The coupling is a strict two-step sequence:
//
//   1. thermal step — the temperature field T is computed with the existing
//      planar channels (`physics/heat.ts` for the θ-scheme transient problem,
//      `physics/poisson.ts` for the steady-state problem). The planar field is
//      mapped onto the nodes of the 3-D structure mesh by a piecewise-linear
//      interpolation in the (x, y) plane, or by an explicit mapping
//      function.
//
//   2. structural step — the temperature change ΔT = T − T_ref drives an
//      isotropic thermal strain ε_th = α·ΔT, which enters the equilibrium
//      equation of the 3-D linear elastic body as an initial strain:
//
//          f_th = ∫ Bᵀ·D·ε_th dV,   K·u = f_ext + f_th.
//
// The structural step is delegated to `solveElasticity3DWithThermalLoad`
// (`physics/structural3dLoads.ts`), which reuses the existing Hex8 kernels.
//
// Consequences of the formulation
// -------------------------------
//   - a free body expands by α·ΔT·L and carries no stress;
//   - a fully restrained body develops the compressive hydrostatic stress
//     −E·α·ΔT/(1 − 2ν);
//   - the reported stress is the mechanical one, σ = D·(ε − ε_th).
//
// The thermal step uses the planar channels of the kernel; a 3-D conduction
// model is not part of the current kernel and would have to provide its own
// nodal temperature field through `temperature`.
// ==========================================================================

import { PlanarMesh, nodeCount } from '../mesh/types';
import { hexNodeCount } from '../mesh/hex';import { HeatProblem, solveHeat } from './heat';
import { PoissonProblem, solvePoisson } from './poisson';
import {
  Elasticity3DThermalResult,
  Elasticity3DThermalLoadProblem,
  Structural3DLoadsProblem,
  solveElasticity3DWithThermalLoad,
} from './structural3dLoads';

/** The thermal step of the coupling. */
export interface Thermal2DSpec {
  /** Transient heat problem solved with the planar θ-scheme channel. */
  heat?: HeatProblem;
  /** Steady-state conduction problem solved with the planar Poisson channel. */
  poisson?: PoissonProblem;
  /**
   * Explicit mapping from the planar coordinates to the temperature. When it
   * is omitted the planar nodal field is interpolated piecewise-linearly.
   */
  map?: (x: number, y: number) => number;
}

/** A 3-D structure driven by a temperature field. */
export interface ThermalStructuralProblem extends Structural3DLoadsProblem {
  /** Coefficient of thermal expansion (constant | per-element tag). */
  alpha?: number | ((tag: number) => number);
  /** Reference temperature (default 0). */
  referenceTemperature?: number;
  /**
   * Nodal temperature on the 3-D structure mesh. When given it is used
   * directly and the thermal step is skipped.
   */
  temperature?: ArrayLike<number>;
  /** Thermal step producing the temperature field. */
  thermal?: Thermal2DSpec;
}

/** Result of the coupled thermal → structural solve. */
export interface ThermalStructuralResult extends Elasticity3DThermalResult {
  /** Nodal temperature on the structure mesh. */
  temperature: Float64Array;
  /** Energy / diagnostics of the thermal step, when one was run. */
  thermalIterations?: number;
  thermalResidual?: number;
}

/**
 * Evaluate a piecewise-linear nodal field of a planar mesh at (x, y).
 *
 * The containing triangle is located by a linear scan and the value is
 * obtained from the barycentric coordinates. Points outside the mesh fall
 * back to the value of the nearest node (a clamped extrapolation). A spatial
 * index would be required for large meshes — the scan is O(nTri) per query.
 */
export function interpolatePlanarField(
  mesh: PlanarMesh,
  values: ArrayLike<number>,
  x: number,
  y: number,
): number {
  const nodes = mesh.nodes;
  const eps = 1e-10;
  for (const el of mesh.elements) {
    const ax = nodes[el.a * 2]!, ay = nodes[el.a * 2 + 1]!;
    const bx = nodes[el.b * 2]!, by = nodes[el.b * 2 + 1]!;
    const cx = nodes[el.c * 2]!, cy = nodes[el.c * 2 + 1]!;
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-18) continue;
    const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det;
    const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
    const l3 = 1 - l1 - l2;
    if (l1 < -eps || l2 < -eps || l3 < -eps) continue;
    return l1 * values[el.a]! + l2 * values[el.b]! + l3 * values[el.c]!;
  }
  // Outside the thermal mesh: clamp to the nearest node value.
  let best = Infinity;
  let bestValue = 0;
  for (let i = 0; i < nodeCount(mesh); i += 1) {
    const dx = nodes[i * 2]! - x;
    const dy = nodes[i * 2 + 1]! - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < best) {
      best = d2;
      bestValue = values[i]!;
    }
  }
  return bestValue;
}

/** Resolve the nodal temperature field of the structure mesh. */
function resolveTemperature(
  problem: ThermalStructuralProblem,
): { temperature: Float64Array; iterations?: number; residual?: number } {
  const mesh = problem.mesh;
  const n = hexNodeCount(mesh);
  if (problem.temperature) {
    if (problem.temperature.length < n) {
      throw new Error(
        `fem: temperature field too short (${problem.temperature.length} < ${n} entries)`,
      );
    }
    const temperature = new Float64Array(n);
    for (let i = 0; i < n; i += 1) temperature[i] = problem.temperature[i]!;
    return { temperature };
  }
  const thermal = problem.thermal;
  if (!thermal) {
    throw new Error('fem: thermal-structural coupling needs a temperature field or a thermal step');
  }
  let planarMesh: PlanarMesh;
  let planarValues: ArrayLike<number>;
  let iterations: number | undefined;
  let residual: number | undefined;
  if (thermal.heat) {
    const result = solveHeat(thermal.heat);
    planarMesh = thermal.heat.mesh;
    planarValues = result.values;
    iterations = result.iterations;
    residual = result.residual;
  } else if (thermal.poisson) {
    const result = solvePoisson(thermal.poisson);
    planarMesh = thermal.poisson.mesh;
    planarValues = result.values;
    iterations = result.iterations;
    residual = result.residual;
  } else {
    throw new Error('fem: the thermal step needs either a heat or a poisson problem');
  }

  const temperature = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const x = mesh.nodes[i * 3]!;
    const y = mesh.nodes[i * 3 + 1]!;
    temperature[i] = thermal.map
      ? thermal.map(x, y)
      : interpolatePlanarField(planarMesh, planarValues, x, y);
  }
  return { temperature, iterations, residual };
}

/**
 * Run the two-step thermal → structural coupling and return the temperature
 * field together with the structural response.
 */
export function solveThermalStructuralCoupling(
  problem: ThermalStructuralProblem,
): ThermalStructuralResult {
  const { temperature, iterations, residual } = resolveTemperature(problem);
  const structural: Elasticity3DThermalLoadProblem = {
    ...problem,
    temperature,
    alpha: problem.alpha ?? 0,
    referenceTemperature: problem.referenceTemperature ?? 0,
  };
  const solved = solveElasticity3DWithThermalLoad(structural);
  return {
    ...solved,
    temperature,
    thermalIterations: iterations,
    thermalResidual: residual,
  };
}

/**
 * Convenience entry point of the coupling workflow, meant for the "thermal
 * step → structural step" pipeline of the studio. It is a thin wrapper around
 * `solveThermalStructuralCoupling`, which already performs both steps.
 */
export function solveCoupledThermalStructural(
  problem: ThermalStructuralProblem,
): ThermalStructuralResult {
  return solveThermalStructuralCoupling(problem);
}
