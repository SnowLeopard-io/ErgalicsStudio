// ==========================================================================
// FEM core — ILU(0) incomplete factorization preconditioner for CSR matrices.
//
// ILU(0) computes L·U whose sparsity is a subset of A's: fill-in is simply
// discarded. The factors are stored IN PLACE in a copy of A (lower part = L
// multipliers with unit diagonal, upper part incl. diagonal = U). Applying the
// preconditioner solves L·U·z = r by one forward and one back substitution.
//
// This is the workhorse preconditioner for the nonsymmetric (convection-
// dominated) systems that CG cannot handle; pair it with solve/gmres.ts.
// ==========================================================================

import { CsrMatrix } from '../assemble/stiffness';

export interface Ilu0Factors {
  n: number;
  rowPtr: Int32Array;
  colIdx: Int32Array;
  /** Combined L/U values (L below diagonal, U on/above). */
  values: Float64Array;
  /** Position of the diagonal entry within each row of `values`. */
  diag: Int32Array;
}

/** Binary search for `col` within row `row`; returns the CSR index or -1. */
function findInRow(rowPtr: Int32Array, colIdx: Int32Array, row: number, col: number): number {
  let lo = rowPtr[row]!;
  let hi = rowPtr[row + 1]! - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = colIdx[mid]!;
    if (c === col) return mid;
    if (c < col) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/**
 * Compute an ILU(0) factorization of `A`. `A` is not modified. Throws when a
 * row is missing its diagonal entry (the factorization needs it), which only
 * happens for structurally singular matrices.
 */
export function ilu0Factor(A: CsrMatrix): Ilu0Factors {
  const n = A.rows;
  const rowPtr = A.rowPtr;
  const colIdx = A.colIdx;
  const values = Float64Array.from(A.values);
  const diag = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i += 1) {
    const d = findInRow(rowPtr, colIdx, i, i);
    if (d < 0) throw new Error(`fem: ILU(0) requires a structural diagonal (row ${i} is missing one)`);
    diag[i] = d;
  }

  for (let i = 1; i < n; i += 1) {
    const rowStart = rowPtr[i]!;
    const rowEnd = rowPtr[i + 1]!;
    for (let p = rowStart; p < rowEnd; p += 1) {
      const k = colIdx[p]!;
      if (k >= i) break; // remaining entries are upper-triangular
      const dk = diag[k]!;
      const uk = values[dk]!;
      const v = values[p]! / uk;
      values[p] = v;
      // U(k, j) for j > k, restricted to the existing pattern of row i.
      for (let q = rowPtr[k]!; q < rowPtr[k + 1]!; q += 1) {
        const j = colIdx[q]!;
        if (j <= k) continue;
        const target = findInRow(rowPtr, colIdx, i, j);
        if (target >= 0) values[target] = values[target]! - v * values[q]!;
      }
    }
  }
  return { n, rowPtr, colIdx, values, diag };
}

/** Solve L·U·x = r in place into `x` (forward then back substitution). */
export function ilu0Solve(factors: Ilu0Factors, r: ArrayLike<number>, x: Float64Array): void {
  const { n, rowPtr, colIdx, values, diag } = factors;
  // Forward: L·y = r, unit lower diagonal.
  const y = x; // reuse x as y; overwritten during back substitution
  for (let i = 0; i < n; i += 1) {
    let sum = r[i]!;
    for (let p = rowPtr[i]!; p < rowPtr[i + 1]!; p += 1) {
      const j = colIdx[p]!;
      if (j >= i) break;
      sum -= values[p]! * y[j]!;
    }
    y[i] = sum;
  }
  // Back: U·x = y.
  for (let i = n - 1; i >= 0; i -= 1) {
    let sum = y[i]!;
    for (let p = diag[i]! + 1; p < rowPtr[i + 1]!; p += 1) {
      sum -= values[p]! * x[colIdx[p]!]!;
    }
    x[i] = sum / values[diag[i]!]!;
  }
}

/** Convenience: allocate the preconditioned residual M⁻¹·r. */
export function ilu0Apply(factors: Ilu0Factors, r: ArrayLike<number>): Float64Array {
  const x = new Float64Array(factors.n);
  ilu0Solve(factors, r, x);
  return x;
}
