// ==========================================================================
// FEM core — 2-D linear elasticity (plane stress / plane strain), P1
// triangles, displacement DOFs interleaved [ux0, uy0, ux1, uy1, ...].
//
//   ε = B·a (3 components: εx, εy, γxy),  σ = D·B·a,
//   ke = ∫ Bᵀ·D·B dV = Bᵀ·D·B·(A·t)  (constant over a P1 triangle).
//
// Analytic reference case (uniaxial tension of a rectangular bar, plane
// stress): σx = σ0 ⇒ u = (σ0·x/E, −ν·σ0·y/E). P1 reproduces this exactly.
// ==========================================================================

import { CsrBuilder, CsrMatrix, Coefficient, coefficientAt } from '../assemble/stiffness';
import { assembleEdgeLoad, assemblePressureLoad, EdgeSelector, selectBoundaryEdges } from '../assemble/load';
import { DofValue, applyDirichlet, enforceDirichletValues } from '../bc/dirichlet';
import { PlanarMesh, elementArea, nodeCount, nodeX, nodeY } from '../mesh/types';
import { CgOptions } from '../solve/cg';
import { solveStationarySystem, solveStationarySystemAsync, StationarySolveStats, WarmStartProvider } from '../solve/stationary';
import { FemElasticityResult } from './types';
import { recoverElementStrain, recoverElementStress, nodalVonMises } from '../post/stress';

export type PlaneState = 'plane-stress' | 'plane-strain';

/** Constitutive matrix D (3×3, flat) for the given elastic constants. */
export function constitutiveMatrix(E: number, nu: number, state: PlaneState): Float64Array {
  const D = new Float64Array(9);
  if (state === 'plane-stress') {
    const f = E / (1 - nu * nu);
    D[0] = f;        // D11
    D[1] = f * nu;   // D12
    D[3] = f * nu;   // D21
    D[4] = f;        // D22
    D[8] = (f * (1 - nu)) / 2; // D33 (shear)
  } else {
    const f = E / ((1 + nu) * (1 - 2 * nu));
    D[0] = f * (1 - nu);
    D[1] = f * nu;
    D[3] = f * nu;
    D[4] = f * (1 - nu);
    D[8] = (f * (1 - 2 * nu)) / 2;
  }
  return D;
}

export interface DisplacementConstraint {
  /** Node indices to constrain. */
  nodes: number[];
  /** Preset ux (undefined = free). */
  ux?: number;
  /** Preset uy (undefined = free). */
  uy?: number;
}

export interface TractionSpec {
  edges: EdgeSelector;
  /** Traction components (constant or point-evaluated). */
  tx?: number | ((x: number, y: number) => number);
  ty?: number | ((x: number, y: number) => number);
}

export interface PressureSpec {
  edges: EdgeSelector;
  /** Scalar pressure (force per unit area). Positive is compressive: it acts
   *  inward, along −n_outward (Nastran PLOAD2 / Ansys SF/SFE convention). */
  p: number;
}

export interface ElasticityProblem {
  mesh: PlanarMesh;
  /** Young's modulus (constant | per-tag record | tag → E). */
  E?: Coefficient;
  /** Poisson ratio (same selector forms). */
  nu?: Coefficient;
  state?: PlaneState;
  /** Out-of-plane thickness (default 1). */
  thickness?: number;
  /** Displacement constraints (nodes with fixed ux and/or uy). */
  constraints?: DisplacementConstraint[];
  /** Surface tractions on boundary edge tags. */
  tractions?: TractionSpec[];
  /** Normal pressure on boundary edge tags. */
  pressures?: PressureSpec[];
  /** Constant body force per unit volume. */
  bodyForce?: { fx?: number; fy?: number };
  /** Point loads applied at nodes. */
  pointLoads?: Array<{ node: number; fx: number; fy: number }>;
  cg?: CgOptions;
}

/**
 * Reject physically invalid elastic constants before assembly. A negative E
 * or ν outside (−1, ½) makes D indefinite, so CG can still "converge" to a
 * sign-flipped field; a zero/negative thickness silently zeroes the stiffness.
 */
function validateElasticInputs(
  mesh: PlanarMesh,
  E: Coefficient,
  nu: Coefficient,
  thickness: number,
  state: PlaneState,
): void {
  if (!Number.isFinite(thickness) || thickness <= 0) {
    throw new Error('fem: thickness must be a positive finite number');
  }
  if (state !== 'plane-stress' && state !== 'plane-strain') {
    throw new Error(`fem: unknown plane state "${String(state)}"`);
  }
  const checked = new Set<number>();
  for (const el of mesh.elements) {
    if (checked.has(el.tag)) continue;
    checked.add(el.tag);
    const e = coefficientAt(E, el.tag);
    if (!Number.isFinite(e) || e <= 0) {
      throw new Error(`fem: Young's modulus must be positive and finite (element tag ${el.tag})`);
    }
    const v = coefficientAt(nu, el.tag);
    if (!Number.isFinite(v) || v <= -1 || v >= 0.5) {
      throw new Error(`fem: Poisson ratio must lie in (-1, 0.5) (element tag ${el.tag})`);
    }
  }
}

/** Validated + assembled elasticity system (Dirichlet already eliminated). */
interface AssembledElasticity {
  mesh: PlanarMesh;
  n: number;
  state: PlaneState;
  thickness: number;
  E: Coefficient;
  nu: Coefficient;
  K: CsrMatrix;
  load: Float64Array;
  dofs: DofValue[];
}

/** Validate inputs and assemble the constrained elasticity system. */
function assembleElasticitySystem(problem: ElasticityProblem): AssembledElasticity {
  const { mesh } = problem;
  const n = nodeCount(mesh);
  const ndof = 2 * n;
  const state = problem.state ?? 'plane-stress';
  const thickness = problem.thickness ?? 1;
  const E = problem.E ?? 1;
  const nu = problem.nu ?? 0.3;
  validateElasticInputs(mesh, E, nu, thickness, state);
  // A zero/NaN-area triangle assembles a NaN stiffness row. With an all-zero
  // load vector CG would otherwise declare "converged" without ever touching
  // the matrix, returning a plausible zero field for a broken mesh.
  for (let e = 0; e < mesh.elements.length; e += 1) {
    const area = elementArea(mesh, mesh.elements[e]!);
    if (!Number.isFinite(area) || area <= 0) {
      throw new Error(`fem: degenerate element ${e}: zero or non-finite area`);
    }
  }

  const builder = new CsrBuilder(ndof, ndof);
  addElasticityStiffness(mesh, E, nu, state, thickness, builder);

  // Load vector (blocked, stride 2).
  const load = new Float64Array(ndof);
  const nodes = mesh.nodes;
  if (problem.bodyForce) {
    const fx = problem.bodyForce.fx ?? 0;
    const fy = problem.bodyForce.fy ?? 0;
    for (const el of mesh.elements) {
      const area = Math.abs(
        0.5 * ((nodes[el.b * 2]! - nodes[el.a * 2]!) * (nodes[el.c * 2 + 1]! - nodes[el.a * 2 + 1]!) -
          (nodes[el.c * 2]! - nodes[el.a * 2]!) * (nodes[el.b * 2 + 1]! - nodes[el.a * 2 + 1]!)),
      );
      const share = (area * thickness) / 3;
      load[2 * el.a] = load[2 * el.a]! + fx * share;
      load[2 * el.a + 1] = load[2 * el.a + 1]! + fy * share;
      load[2 * el.b] = load[2 * el.b]! + fx * share;
      load[2 * el.b + 1] = load[2 * el.b + 1]! + fy * share;
      load[2 * el.c] = load[2 * el.c]! + fx * share;
      load[2 * el.c + 1] = load[2 * el.c + 1]! + fy * share;
    }
  }
  if (problem.tractions) {
    for (const tr of problem.tractions) {
      const selected = selectBoundaryEdges(mesh, tr.edges);
      // Edge tractions are force per unit area on the edge surface, so the
      // integrated load scales with the out-of-plane thickness like K does.
      const lx = assembleEdgeLoad(mesh, selected, tr.tx ?? 0, 2, 0, thickness);
      const ly = assembleEdgeLoad(mesh, selected, tr.ty ?? 0, 2, 1, thickness);
      for (let i = 0; i < ndof; i += 1) load[i] = load[i]! + lx[i]! + ly[i]!;
    }
  }
  if (problem.pressures) {
    for (const pr of problem.pressures) {
      const selected = selectBoundaryEdges(mesh, pr.edges);
      const contribution = assemblePressureLoad(mesh, selected, pr.p, thickness);
      for (let i = 0; i < ndof; i += 1) load[i] = load[i]! + contribution[i]!;
    }
  }
  if (problem.pointLoads) {
    for (const pl of problem.pointLoads) {
      load[2 * pl.node] = load[2 * pl.node]! + pl.fx;
      load[2 * pl.node + 1] = load[2 * pl.node + 1]! + pl.fy;
    }
  }

  // Constraints: map node → (ux?, uy?) into DOF list.
  const dofs: DofValue[] = [];
  for (const c of problem.constraints ?? []) {
    for (const node of c.nodes) {
      if (c.ux !== undefined) dofs.push({ dof: 2 * node, value: c.ux });
      if (c.uy !== undefined) dofs.push({ dof: 2 * node + 1, value: c.uy });
    }
  }

  const K = builder.toCsr();
  applyDirichlet(K, load, dofs);
  return { mesh, n, state, thickness, E, nu, K, load, dofs };
}

/** Displacement field → strain/stress/von Mises recovery + diagnostics. */
function finishElasticity(assembled: AssembledElasticity, solved: StationarySolveStats): FemElasticityResult {
  const { mesh, n, state, E, nu, dofs } = assembled;
  enforceDirichletValues(solved.solution, dofs);

  const displacement = solved.solution;
  const elementStrain = recoverElementStrain(mesh, displacement);
  const elementStress = recoverElementStress(mesh, elementStrain, E, nu, state);
  const nodalVonMisesValues = nodalVonMises(mesh, elementStress);

  let maxDisp = 0;
  for (let i = 0; i < n; i += 1) {
    maxDisp = Math.max(maxDisp, Math.hypot(displacement[2 * i]!, displacement[2 * i + 1]!));
  }

  return {
    mesh,
    displacement,
    elementStress,
    elementStrain,
    nodalVonMises: nodalVonMisesValues,
    maxDisplacement: maxDisp,
    iterations: solved.iterations,
    residual: solved.residual,
  };
}

/**
 * Solve the 2-D plane elasticity problem. Returns nodal displacements plus
 * per-element strain/stress and nodal von Mises (via the post module).
 */
export function solveElasticity(problem: ElasticityProblem): FemElasticityResult {
  const assembled = assembleElasticitySystem(problem);
  const solved = solveStationarySystem(assembled.K, assembled.load, problem.cg);
  return finishElasticity(assembled, solved);
}

export interface ElasticityAsyncProblem extends ElasticityProblem {
  /** Optional fast pre-solve (e.g. f32 GPU CG) producing the initial iterate. */
  warmStart?: WarmStartProvider;
}

/**
 * Async elasticity solve: consults the optional warm-start provider after
 * assembly (so it can size-gate on the true system), then refines with the
 * f64 CPU CG. Results and errors are identical to `solveElasticity`.
 */
export async function solveElasticityAsync(problem: ElasticityAsyncProblem): Promise<FemElasticityResult> {
  const assembled = assembleElasticitySystem(problem);
  const solved = await solveStationarySystemAsync(assembled.K, assembled.load, {
    ...problem.cg,
    warmStart: problem.warmStart,
  });
  return finishElasticity(assembled, solved);
}

/**
 * Add the 6×6-per-element elasticity stiffness into a CSR builder.
 * ke = Bᵀ·D·B·(A·t) with the P1 strain-displacement matrix B.
 */
export function addElasticityStiffness(
  mesh: PlanarMesh,
  E: Coefficient,
  nu: Coefficient,
  state: PlaneState,
  thickness: number,
  builder: CsrBuilder,
): void {
  // Constitutive entries (D is symmetric with D13 = D23 = 0 for both plane
  // states), hoisted out of the element loop. Per-tag materials still resolve
  // per element below — but as scalars, with no intermediate arrays.
  const dof = [0, 0, 0, 0, 0, 0];
  for (const el of mesh.elements) {
    const x0 = nodeX(mesh, el.a);
    const y0 = nodeY(mesh, el.a);
    const x1 = nodeX(mesh, el.b);
    const y1 = nodeY(mesh, el.b);
    const x2 = nodeX(mesh, el.c);
    const y2 = nodeY(mesh, el.c);
    const signed = 0.5 * ((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0));
    const area = Math.abs(signed);
    if (area === 0) continue;
    const det = 2 * signed;
    // ∇λi = ((y_j − y_k), (x_k − x_j)) / det, cyclic over (i, j, k).
    const gx0 = (y1 - y2) / det, gy0 = (x2 - x1) / det;
    const gx1 = (y2 - y0) / det, gy1 = (x0 - x2) / det;
    const gx2 = (y0 - y1) / det, gy2 = (x1 - x0) / det;
    const D = constitutiveMatrix(coefficientAt(E, el.tag), coefficientAt(nu, el.tag), state);
    const d11 = D[0]!, d12 = D[1]!, d22 = D[4]!, d33 = D[8]!;
    // ke = Bᵀ·D·B·(A·t), expanded over the 3×3 block of B with the zeros
    // stripped (each node column of B carries exactly two nonzero rows).
    const gxs = [gx0, gx1, gx2];
    const gys = [gy0, gy1, gy2];
    const weight = area * thickness;
    dof[0] = 2 * el.a; dof[1] = 2 * el.a + 1;
    dof[2] = 2 * el.b; dof[3] = 2 * el.b + 1;
    dof[4] = 2 * el.c; dof[5] = 2 * el.c + 1;
    for (let i = 0; i < 6; i += 1) {
      const ni = i >> 1;              // node index 0..2
      const xi = (i & 1) === 0;       // true = ux dof
      const gxI = gxs[ni]!;
      const gyI = gys[ni]!;
      // Row factors of B for this column: x-dofs carry (εx, γxy), y-dofs
      // carry (εy, γxy) — with the γxy entry being gy for x and gx for y.
      const exI = xi ? gxI : 0;
      const eyI = xi ? 0 : gyI;
      const gxyI = xi ? gyI : gxI;
      for (let j = 0; j < 6; j += 1) {
        const nj = j >> 1;
        const xj = (j & 1) === 0;
        const gxJ = gxs[nj]!;
        const gyJ = gys[nj]!;
        const exJ = xj ? gxJ : 0;
        const eyJ = xj ? 0 : gyJ;
        const gxyJ = xj ? gyJ : gxJ;
        // ke = Bᵀ·D·B: D is symmetric with D13 = D23 = 0, so only the
        // (εx,εx)·d11, (εx,εy)/(εy,εx)·d12, (εy,εy)·d22 and (γxy,γxy)·d33
        // pairs survive.
        const value =
          (exI * d11 * exJ + exI * d12 * eyJ + eyI * d12 * exJ +
            eyI * d22 * eyJ + gxyI * d33 * gxyJ) * weight;
        builder.add(dof[i]!, dof[j]!, value);
      }
    }
  }
}

/** Analytic uniaxial-tension case constants (plane stress). */
export const UNIAXIAL_BAR_CASE = {
  /** σ0 = 100, E = 200000, ν = 0.3 (consistent units). */
  sigma0: 100,
  E: 200000,
  nu: 0.3,
  /** ux = σ0·x / E. */
  exactUx: (x: number, E = 200000, sigma0 = 100): number => (sigma0 * x) / E,
  /** uy = −ν·σ0·y / E. */
  exactUy: (y: number, E = 200000, nu = 0.3, sigma0 = 100): number => (-nu * sigma0 * y) / E,
};

export type { CsrMatrix };
