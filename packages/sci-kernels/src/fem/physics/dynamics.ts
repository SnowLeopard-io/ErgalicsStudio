// ==========================================================================
// FEM core — 2-D structural dynamics (plane stress / plane strain) on P1
// triangles: assembles the consistent mass M, stiffness K and Rayleigh damping
// C = α·M + β·K, then integrates M·ü + C·u̇ + K·u = f(t) with the Newmark-β
// scheme (solve/newmark.ts).
//
// DOF ordering matches elasticity: [ux0, uy0, ux1, uy1, ...].
// ==========================================================================

import { CsrBuilder, Coefficient, coefficientAt } from '../assemble/stiffness';
import { addP1VectorMass } from '../assemble/mass';
import { DofValue } from '../bc/dirichlet';
import { PlanarMesh, nodeCount } from '../mesh/types';
import { CgOptions } from '../solve/cg';
import { newmarkSolve, rayleighDamping } from '../solve/newmark';
import { addElasticityStiffness, DisplacementConstraint, PlaneState } from './elasticity';

export interface StructuralDynamicsProblem {
  mesh: PlanarMesh;
  E?: Coefficient;
  nu?: Coefficient;
  state?: PlaneState;
  /** Out-of-plane thickness (default 1). */
  thickness?: number;
  /** Mass density ρ per unit volume (default 1). */
  density?: Coefficient;
  /** Rayleigh damping coefficients (C = α·M + β·K). Default zero. */
  rayleigh?: { alpha: number; beta: number };
  /** Fixed displacement supports. */
  constraints?: DisplacementConstraint[];
  /** Constant body force, scaled by `loadScale(t)`. */
  bodyForce?: { fx?: number; fy?: number };
  /** Nodal point loads, scaled by `loadScale(t)`. */
  pointLoads?: Array<{ node: number; fx: number; fy: number }>;
  /** Time scaling applied to all external loads (default 1). */
  loadScale?: (t: number) => number;
  /** Initial displacement field u(x, y) → [ux, uy]. */
  initialDisplacement?: (x: number, y: number) => [number, number];
  /** Initial velocity field v(x, y) → [vx, vy]. */
  initialVelocity?: (x: number, y: number) => [number, number];
  /** Time step, number of steps. */
  dt: number;
  steps: number;
  gamma?: number;
  beta?: number;
  cg?: CgOptions;
}

export interface FemDynamicsResult {
  mesh: PlanarMesh;
  /** Displacement at the final time, interleaved [ux0, uy0, ...]. */
  displacement: Float64Array;
  velocity: Float64Array;
  acceleration: Float64Array;
  /** Displacement snapshots after every step (incl. t = 0). */
  history: Float64Array[];
  /** Snapshot times aligned with `history`. */
  times: number[];
  iterations: number;
  residual: number;
}

/** Assemble the structural (K, M, C) operators shared by the integration. */
export function assembleStructuralOperators(problem: StructuralDynamicsProblem): {
  K: ReturnType<CsrBuilder['toCsr']>;
  M: ReturnType<CsrBuilder['toCsr']>;
  C: ReturnType<CsrBuilder['toCsr']> | null;
  ndof: number;
} {
  const { mesh } = problem;
  const n = nodeCount(mesh);
  const ndof = 2 * n;
  const state = problem.state ?? 'plane-stress';
  const thickness = problem.thickness ?? 1;
  const E = problem.E ?? 1;
  const nu = problem.nu ?? 0.3;
  const density = problem.density ?? 1;

  const kb = new CsrBuilder(ndof, ndof);
  addElasticityStiffness(mesh, E, nu, state, thickness, kb);
  const K = kb.toCsr();

  const mb = new CsrBuilder(ndof, ndof);
  // ρ·thickness so the mass per unit area matches the t-scaled stiffness.
  const massDensity: Coefficient = (tag: number) => coefficientAt(density, tag) * thickness;
  addP1VectorMass(mesh, massDensity, mb);
  const M = mb.toCsr();

  const C = problem.rayleigh ? rayleighDamping(M, K, problem.rayleigh.alpha, problem.rayleigh.beta) : null;
  return { K, M, C, ndof };
}

/**
 * Solve a 2-D structural-dynamics problem. Returns the final displacement,
 * velocity and acceleration plus the full displacement history.
 */
export function solveStructuralDynamics(problem: StructuralDynamicsProblem): FemDynamicsResult {
  const { mesh, dt, steps } = problem;
  if (!Number.isFinite(dt) || dt <= 0) throw new Error('fem: dynamics dt must be a positive finite number');
  if (!Number.isInteger(steps) || steps < 1) throw new Error('fem: dynamics steps must be an integer ≥ 1');
  const { K, M, C, ndof } = assembleStructuralOperators(problem);
  const n = nodeCount(mesh);

  // Supports.
  const dofs: DofValue[] = [];
  for (const c of problem.constraints ?? []) {
    for (const node of c.nodes) {
      if (c.ux !== undefined) dofs.push({ dof: 2 * node, value: c.ux });
      if (c.uy !== undefined) dofs.push({ dof: 2 * node + 1, value: c.uy });
    }
  }

  // Base (time-independent) load vector from body force + point loads.
  const baseLoad = new Float64Array(ndof);
  if (problem.bodyForce) {
    const fx = problem.bodyForce.fx ?? 0;
    const fy = problem.bodyForce.fy ?? 0;
    const nodes = mesh.nodes;
    const t = problem.thickness ?? 1;
    for (const el of mesh.elements) {
      const area = Math.abs(
        0.5 * ((nodes[el.b * 2]! - nodes[el.a * 2]!) * (nodes[el.c * 2 + 1]! - nodes[el.a * 2 + 1]!) -
          (nodes[el.c * 2]! - nodes[el.a * 2]!) * (nodes[el.b * 2 + 1]! - nodes[el.a * 2 + 1]!)),
      );
      const share = (area * t) / 3;
      for (const nd of [el.a, el.b, el.c] as const) {
        baseLoad[2 * nd] = baseLoad[2 * nd]! + fx * share;
        baseLoad[2 * nd + 1] = baseLoad[2 * nd + 1]! + fy * share;
      }
    }
  }
  for (const pl of problem.pointLoads ?? []) {
    baseLoad[2 * pl.node] = baseLoad[2 * pl.node]! + pl.fx;
    baseLoad[2 * pl.node + 1] = baseLoad[2 * pl.node + 1]! + pl.fy;
  }
  const hasLoad = problem.loadScale !== undefined || baseLoad.some((value) => value !== 0);
  const loadAt = hasLoad
    ? (t: number): Float64Array => {
        const scale = problem.loadScale ? problem.loadScale(t) : 1;
        const out = new Float64Array(ndof);
        for (let i = 0; i < ndof; i += 1) out[i] = baseLoad[i]! * scale;
        return out;
      }
    : undefined;

  // Initial fields.
  const u0 = new Float64Array(ndof);
  const v0 = new Float64Array(ndof);
  if (problem.initialDisplacement) {
    for (let i = 0; i < n; i += 1) {
      const [ux, uy] = problem.initialDisplacement(mesh.nodes[i * 2]!, mesh.nodes[i * 2 + 1]!);
      u0[2 * i] = ux;
      u0[2 * i + 1] = uy;
    }
  }
  if (problem.initialVelocity) {
    for (let i = 0; i < n; i += 1) {
      const [vx, vy] = problem.initialVelocity(mesh.nodes[i * 2]!, mesh.nodes[i * 2 + 1]!);
      v0[2 * i] = vx;
      v0[2 * i + 1] = vy;
    }
  }

  const history: Float64Array[] = [Float64Array.from(u0)];
  const times: number[] = [0];
  const result = newmarkSolve(M, C, K, {
    dt,
    steps,
    gamma: problem.gamma,
    beta: problem.beta,
    loadAt,
    dirichlet: dofs,
    initialDisplacement: u0,
    initialVelocity: v0,
    cg: problem.cg,
    onStep: (u, _v, _a, t) => {
      history.push(Float64Array.from(u));
      times.push(t);
    },
  });

  return {
    mesh,
    displacement: result.displacement,
    velocity: result.velocity,
    acceleration: result.acceleration,
    history,
    times,
    iterations: result.iterations,
    residual: result.residual,
  };
}
