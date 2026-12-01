// ==========================================================================
// FEM core — Newmark-β structural dynamics integrator.
//
// Semi-discrete equation of motion:
//     M·ü + C·u̇ + K·u = f(t)
//
// The Newmark family (γ, β) advances (u, u̇, ü) by
//     u_{n+1} = u_n + Δt·u̇_n + Δt²·[(½−β)ü_n + β·ü_{n+1}]
//     u̇_{n+1} = u̇_n + Δt·[(1−γ)ü_n + γ·ü_{n+1}]
// and, substituting ü_{n+1}, reduces each step to a linear solve with the
// constant effective stiffness
//     Â = K + a₀·M + a₁·C,   a₀ = 1/(βΔt²),  a₁ = γ/(βΔt).
// (γ, β) = (½, ¼) is the unconditionally-stable, 2nd-order average-acceleration
// scheme; (½, ⅙) is the linear-acceleration scheme.
//
// Dirichlet supports are imposed on Â exactly (rows/columns eliminated) and
// the constrained DOFs are held at their prescribed displacement with zero
// velocity/acceleration (fixed-support convention).
// ==========================================================================

import { CsrMatrix, csrFromTriplets, csrMulVec } from '../assemble/stiffness';
import { CgOptions, conjugateGradient } from './cg';
import { DofValue, applyDirichlet, enforceDirichletValues } from '../bc/dirichlet';

export interface NewmarkOptions {
  /** Time step (must be > 0). */
  dt: number;
  /** Number of steps to take. */
  steps: number;
  /** Newmark γ (default ½). */
  gamma?: number;
  /** Newmark β (default ¼, average acceleration). */
  beta?: number;
  /** External load vector at time t. Zero when omitted. */
  loadAt?: (t: number) => Float64Array | null;
  /** Displacement supports (fixed value, constant in time). */
  dirichlet?: DofValue[];
  /** Initial displacement field (default zero). */
  initialDisplacement?: ArrayLike<number>;
  /** Initial velocity field (default zero). */
  initialVelocity?: ArrayLike<number>;
  /** Called after each completed step with (u, v, a, t). */
  onStep?: (u: Float64Array, v: Float64Array, a: Float64Array, t: number) => void;
  /** CG options for the per-step effective-stiffness solve. */
  cg?: CgOptions;
}

export interface NewmarkResult {
  /** Displacement at the final time. */
  displacement: Float64Array;
  /** Velocity at the final time. */
  velocity: Float64Array;
  /** Acceleration at the final time. */
  acceleration: Float64Array;
  /** Total CG iterations across all steps. */
  iterations: number;
  /** Residual of the last linear solve. */
  residual: number;
  /** Time after the last step (steps·Δt). */
  time: number;
}

/**
 * Linear combination `scale·A` of several CSR matrices, merged into a fresh
 * CSR with the union sparsity pattern (duplicates summed by csrFromTriplets).
 */
export function combineSparse(terms: Array<{ A: CsrMatrix; scale: number }>, rows: number): CsrMatrix {
  let total = 0;
  for (const { A } of terms) total += A.rowPtr[A.rows]!;
  const rowIdx = new Int32Array(total);
  const colIdx = new Int32Array(total);
  const values = new Float64Array(total);
  let t = 0;
  for (const { A, scale } of terms) {
    if (scale === 0) continue;
    for (let row = 0; row < A.rows; row += 1) {
      for (let k = A.rowPtr[row]!; k < A.rowPtr[row + 1]!; k += 1) {
        rowIdx[t] = row;
        colIdx[t] = A.colIdx[k]!;
        values[t] = scale * A.values[k]!;
        t += 1;
      }
    }
  }
  return csrFromTriplets(rows, rows, rowIdx.subarray(0, t), colIdx.subarray(0, t), values.subarray(0, t));
}

/**
 * Integrate M·ü + C·u̇ + K·u = f(t) with the Newmark-β scheme. `C` may be
 * omitted (zero damping). All three matrices must be `n × n`; `n` is taken
 * from `M`. Requires M SPD and Â SPD after Dirichlet elimination.
 */
export function newmarkSolve(
  M: CsrMatrix,
  C: CsrMatrix | null,
  K: CsrMatrix,
  options: NewmarkOptions,
): NewmarkResult {
  const n = M.rows;
  if (K.rows !== n || (C && C.rows !== n)) {
    throw new Error('fem: Newmark M, C, K must have the same size');
  }
  const { dt } = options;
  if (!Number.isFinite(dt) || dt <= 0) throw new Error('fem: Newmark dt must be a positive finite number');
  if (!Number.isInteger(options.steps) || options.steps < 1) {
    throw new Error('fem: Newmark steps must be an integer ≥ 1');
  }
  const gamma = options.gamma ?? 0.5;
  const beta = options.beta ?? 0.25;
  if (!(beta > 0) || !(gamma >= 0.5)) {
    throw new Error('fem: Newmark requires β > 0 and γ ≥ ½ for unconditional stability');
  }
  const a0 = 1 / (beta * dt * dt);
  const a1 = gamma / (beta * dt);
  const a2 = 1 / (beta * dt);
  const a3 = 1 / (2 * beta) - 1;
  const a4 = gamma / beta - 1;
  const a5 = dt * (gamma / (2 * beta) - 1);
  const a6 = dt * (1 - gamma);
  const a7 = gamma * dt;

  // Effective stiffness Â = K + a0·M + a1·C (built once, pristine kept).
  const terms = [{ A: K, scale: 1 }, { A: M, scale: a0 }];
  if (C) terms.push({ A: C, scale: a1 });
  const pristine = combineSparse(terms, n);
  const Aeff: CsrMatrix = {
    rows: n,
    cols: n,
    rowPtr: pristine.rowPtr,
    colIdx: pristine.colIdx,
    values: Float64Array.from(pristine.values),
  };

  const dofs = options.dirichlet ?? [];
  const constraintValues = new Map<number, number>();
  for (const d of dofs) constraintValues.set(d.dof, d.value);
  // Eliminate the supports once on the working matrix.
  const zeroLoad = new Float64Array(n);
  applyDirichlet(Aeff, zeroLoad, dofs);

  const u = new Float64Array(n);
  const v = new Float64Array(n);
  const acc = new Float64Array(n);
  if (options.initialDisplacement) {
    for (let i = 0; i < n; i += 1) u[i] = options.initialDisplacement[i] ?? 0;
  }
  if (options.initialVelocity) {
    for (let i = 0; i < n; i += 1) v[i] = options.initialVelocity[i] ?? 0;
  }
  for (const { dof, value } of dofs) {
    u[dof] = value;
    v[dof] = 0;
    acc[dof] = 0;
  }

  // Initial acceleration from the equation of motion:
  //   M·a₀ = f(0) − C·v₀ − K·u₀   (M is SPD, so solve with CG).
  const scratch = new Float64Array(n);
  const scratch2 = new Float64Array(n);
  {
    const f0 = options.loadAt?.(0) ?? null;
    csrMulVec(K, u, scratch);
    if (C) csrMulVec(C, v, scratch2);
    const rhs0 = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      rhs0[i] = (f0 ? f0[i]! : 0) - scratch[i]! - (C ? scratch2[i]! : 0);
    }
    const a0solve = conjugateGradient(M, rhs0, { tol: 1e-12, maxIter: Math.min(n * 10, 20000) });
    if (a0solve.converged) acc.set(a0solve.solution);
    for (const { dof } of dofs) acc[dof] = 0;
  }

  const rhs = new Float64Array(n);
  const Mterm = new Float64Array(n);
  const Cterm = new Float64Array(n);
  const dofList: DofValue[] = dofs;

  let iterations = 0;
  let residual = 0;
  for (let step = 0; step < options.steps; step += 1) {
    const tNext = (step + 1) * dt;
    // Effective RHS (Bathe's form, using the CURRENT u_n, v_n, a_n):
    //   f̂ = f_{n+1} + M·(a0 u_n + a2 v_n + a3 a_n) + C·(a1 u_n + a4 v_n + a5 a_n).
    for (let i = 0; i < n; i += 1) {
      scratch[i] = a0 * u[i]! + a2 * v[i]! + a3 * acc[i]!;
      scratch2[i] = a1 * u[i]! + a4 * v[i]! + a5 * acc[i]!;
    }
    csrMulVec(M, scratch, Mterm);
    if (C) csrMulVec(C, scratch2, Cterm);
    const f = options.loadAt?.(tNext) ?? null;
    for (let i = 0; i < n; i += 1) {
      rhs[i] = (f ? f[i]! : 0) + Mterm[i]! + (C ? Cterm[i]! : 0);
    }
    // Subtract the eliminated support coupling using the pristine matrix:
    // rhs_i −= Σ_d Â_{i,d}·g_d, then set rhs_d = g_d.
    subtractSupportCoupling(pristine, constraintValues, rhs);
    for (const { dof, value } of dofList) rhs[dof] = value;

    const solved = conjugateGradient(Aeff, rhs, options.cg);
    if (!solved.converged) {
      throw new Error(
        `fem: Newmark step ${step + 1}/${options.steps} did not converge after ${solved.iterations} iterations ` +
          `(residual ${solved.residual}); reduce dt or increase maxIter`,
      );
    }
    const uNext = solved.solution;
    enforceDirichletValues(uNext, dofList);
    // a_{n+1} = a0(u_{n+1} − u_n) − a2 v_n − a3 a_n;  v_{n+1} = v_n + a6 a_n + a7 a_{n+1}.
    for (let i = 0; i < n; i += 1) {
      const aNext = a0 * (uNext[i]! - u[i]!) - a2 * v[i]! - a3 * acc[i]!;
      const vNext = v[i]! + a6 * acc[i]! + a7 * aNext;
      acc[i] = aNext;
      v[i] = vNext;
      u[i] = uNext[i]!;
    }
    for (const { dof, value } of dofList) {
      u[dof] = value;
      v[dof] = 0;
      acc[dof] = 0;
    }
    iterations += solved.iterations;
    residual = solved.residual;
    options.onStep?.(u, v, acc, tNext);
  }

  return {
    displacement: u,
    velocity: v,
    acceleration: acc,
    iterations,
    residual,
    time: options.steps * dt,
  };
}

/** rhs_i −= Σ_d A_{i,d}·g_d over the (pristine) effective matrix. */
function subtractSupportCoupling(
  A: CsrMatrix,
  constrained: Map<number, number>,
  rhs: Float64Array,
): void {
  if (constrained.size === 0) return;
  for (let row = 0; row < A.rows; row += 1) {
    if (constrained.has(row)) continue;
    let corr = 0;
    for (let k = A.rowPtr[row]!; k < A.rowPtr[row + 1]!; k += 1) {
      const g = constrained.get(A.colIdx[k]!);
      if (g !== undefined) corr += A.values[k]! * g;
    }
    rhs[row] = rhs[row]! - corr;
  }
}

/** Rayleigh damping C = α·M + β·K. */
export function rayleighDamping(M: CsrMatrix, K: CsrMatrix, alpha: number, beta: number): CsrMatrix {
  return combineSparse([{ A: M, scale: alpha }, { A: K, scale: beta }], M.rows);
}
