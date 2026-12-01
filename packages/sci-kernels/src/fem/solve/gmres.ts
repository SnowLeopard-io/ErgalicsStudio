// ==========================================================================
// FEM core — restarted GMRES(m) for nonsymmetric sparse systems, with an
// optional ILU(0) right preconditioner (solve/precond.ts).
//
// GMRES builds an Arnoldi basis V_j of the Krylov space of A·M⁻¹ and minimizes
// the residual ‖b − A·M⁻¹·(V y)‖ over y (Givens-rotated least squares). The
// outer loop restarts every `restart` steps to bound memory. This is the
// solver of choice for convection–diffusion (nonsymmetric) operators where
// conjugate gradients does not apply.
// ==========================================================================

import { CsrMatrix, csrMulVec } from '../assemble/stiffness';
import { Ilu0Factors, ilu0Solve } from './precond';

export interface GmresOptions {
  /** Relative residual tolerance ‖r‖ / ‖b‖ (default 1e-10). */
  tol?: number;
  /** Total Arnoldi iteration cap (default min(10·n, 20000)). */
  maxIter?: number;
  /** Krylov subspace size before restart (default min(30, n)). */
  restart?: number;
  /** Optional ILU(0) right preconditioner. */
  precond?: Ilu0Factors | null;
  /** Optional initial iterate. */
  initialGuess?: ArrayLike<number>;
}

export interface GmresResult {
  solution: Float64Array;
  iterations: number;
  /** Final true residual ‖b − A·x‖. */
  residual: number;
  converged: boolean;
}

function dot(a: Float64Array, b: Float64Array, n: number): number {
  let s = 0;
  for (let i = 0; i < n; i += 1) s += a[i]! * b[i]!;
  return s;
}

function norm(a: Float64Array, n: number): number {
  return Math.sqrt(dot(a, a, n));
}

/**
 * Solve A·x = b with restarted GMRES(m). A need not be symmetric.
 */
export function gmres(A: CsrMatrix, b: ArrayLike<number>, options: GmresOptions = {}): GmresResult {
  const n = A.rows;
  const tol = options.tol ?? 1e-10;
  const maxIter = options.maxIter ?? Math.min(n * 10, 20000);
  const restart = Math.max(1, Math.min(options.restart ?? Math.min(30, n), n));
  const precond = options.precond ?? null;

  const x = new Float64Array(n);
  if (options.initialGuess && options.initialGuess.length === n) {
    for (let i = 0; i < n; i += 1) x[i] = options.initialGuess[i]!;
  }
  const r = new Float64Array(n);
  csrMulVec(A, x, r);
  const bnormRaw = (() => {
    let s = 0;
    for (let i = 0; i < n; i += 1) s += b[i]! * b[i]!;
    return Math.sqrt(s);
  })();
  for (let i = 0; i < n; i += 1) r[i] = b[i]! - r[i]!;
  let beta = norm(r, n);
  const bnorm = bnormRaw > 0 ? bnormRaw : 1;
  if (beta <= tol * bnorm) {
    return { solution: x, iterations: 0, residual: beta, converged: true };
  }

  const V = new Float64Array((restart + 1) * n);
  const w = new Float64Array(n);
  const z = new Float64Array(n);
  const vy = new Float64Array(n);
  const tmp = new Float64Array(n);

  let total = 0;
  let converged = false;
  while (total < maxIter && !converged) {
    const m = Math.min(restart, maxIter - total);
    const H = new Float64Array((m + 1) * m); // column-major (row i, col j) → i*m + j
    const cs = new Float64Array(m);
    const sn = new Float64Array(m);
    const g = new Float64Array(m + 1);
    g[0] = beta;
    for (let i = 0; i < n; i += 1) V[i] = r[i]! / beta;

    let used = 0;
    for (let j = 0; j < m; j += 1) {
      const vj = V.subarray(j * n, (j + 1) * n);
      // w = A · M⁻¹ · v_j
      if (precond) {
        ilu0Solve(precond, vj, z);
        csrMulVec(A, z, w);
      } else {
        csrMulVec(A, vj, w);
      }
      // Modified Gram–Schmidt with one re-orthogonalization pass.
      for (let pass = 0; pass < 2; pass += 1) {
        for (let i = 0; i <= j; i += 1) {
          const vi = V.subarray(i * n, (i + 1) * n);
          const h = dot(w, vi, n);
          H[i * m + j] = H[i * m + j]! + h;
          for (let k = 0; k < n; k += 1) w[k] = w[k]! - h * vi[k]!;
        }
      }
      const hnext = norm(w, n);
      H[(j + 1) * m + j] = hnext;
      if (hnext > 0) {
        const vnext = V.subarray((j + 1) * n, (j + 2) * n);
        for (let k = 0; k < n; k += 1) vnext[k] = w[k]! / hnext;
      }
      // Apply previous Givens rotations to the new column.
      for (let i = 0; i < j; i += 1) {
        const aij = H[i * m + j]!;
        const ai1j = H[(i + 1) * m + j]!;
        H[i * m + j] = cs[i]! * aij + sn[i]! * ai1j;
        H[(i + 1) * m + j] = -sn[i]! * aij + cs[i]! * ai1j;
      }
      // New Givens rotation to annihilate H(j+1, j).
      const a = H[j * m + j]!;
      const bb = H[(j + 1) * m + j]!;
      const rr = Math.hypot(a, bb);
      if (rr === 0) {
        cs[j] = 1;
        sn[j] = 0;
      } else {
        cs[j] = a / rr;
        sn[j] = bb / rr;
      }
      H[j * m + j] = rr;
      H[(j + 1) * m + j] = 0;
      const gj = g[j]!;
      const gj1 = g[j + 1]!;
      g[j] = cs[j]! * gj + sn[j]! * gj1;
      g[j + 1] = -sn[j]! * gj + cs[j]! * gj1;

      total += 1;
      used = j + 1;
      if (Math.abs(g[j + 1]!) <= tol * bnorm) break;
    }

    // Least-squares solution in the Arnoldi basis: H(0:used,0:used)·y = g(0:used).
    const y = new Float64Array(used);
    for (let i = used - 1; i >= 0; i -= 1) {
      let sum = g[i]!;
      for (let jj = i + 1; jj < used; jj += 1) sum -= H[i * m + jj]! * y[jj]!;
      const diag = H[i * m + i]!;
      y[i] = diag !== 0 ? sum / diag : 0;
    }
    // x += M⁻¹·(V·y).
    vy.fill(0);
    for (let c = 0; c < used; c += 1) {
      const yc = y[c]!;
      const vc = V.subarray(c * n, (c + 1) * n);
      for (let i = 0; i < n; i += 1) vy[i] = vy[i]! + yc * vc[i]!;
    }
    if (precond) {
      ilu0Solve(precond, vy, tmp);
      for (let i = 0; i < n; i += 1) x[i] = x[i]! + tmp[i]!;
    } else {
      for (let i = 0; i < n; i += 1) x[i] = x[i]! + vy[i]!;
    }

    // True residual of the restarted iterate.
    csrMulVec(A, x, r);
    for (let i = 0; i < n; i += 1) r[i] = b[i]! - r[i]!;
    beta = norm(r, n);
    if (beta <= tol * bnorm) converged = true;
  }

  return { solution: x, iterations: total, residual: beta, converged };
}
