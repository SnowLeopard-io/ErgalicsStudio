// ==========================================================================
// FEM core — sparse symmetric direct solver: fill-reducing ordering (RCM or
// minimum degree) followed by an LDLᵀ factorization of the permuted SPD
// matrix, then triangular solves. A structural or numeric breakdown (missing
// diagonal, non-positive pivot) throws instead of returning a silent garbage
// solution.
//
// The factorization is column-oriented right-looking: column k of L is final
// once all eliminations < k have been applied, so each pivot step reads its
// column and fans updates into the columns below (adding fill entries on the
// fly). Stamp-based membership markers make each update O(len(col_k)).
// ==========================================================================

import { CsrMatrix } from '../assemble/stiffness';
import { conjugateGradient, CgOptions, CgResult } from './cg';

export type DirectOrdering = 'none' | 'rcm' | 'amd';

export interface DirectSolveOptions extends CgOptions {
  /** Fill-reducing ordering (default `'rcm'`; `'amd'` for irregular graphs). */
  ordering?: DirectOrdering;
}

export interface LdltFactorization {
  n: number;
  /** perm[k] = original dof index of the k-th factorization position. */
  perm: Int32Array;
  /** iperm[original] = factorization position. */
  iperm: Int32Array;
  /** Diagonal D of the factorization (permuted order). */
  diag: Float64Array;
  /** Column k of strict-lower L: rowIdx[colPtr[k]..colPtr[k+1]) → values. */
  colPtr: Int32Array;
  rowIdx: Int32Array;
  values: Float64Array;
  /** Number of nonzeros in the strict lower triangle of L (fill included). */
  nnzL: number;
  /** Nonzeros of the strict lower triangle of the input matrix. */
  nnzA: number;
}

// ---------------------------------------------------------------------------
// Orderings
// ---------------------------------------------------------------------------

/** Symmetric adjacency lists from a (possibly triangular-stored) CSR matrix. */
function adjacencyLists(A: CsrMatrix): number[][] {
  const sets: Array<Set<number>> = Array.from({ length: A.rows }, () => new Set<number>());
  for (let i = 0; i < A.rows; i += 1) {
    for (let p = A.rowPtr[i]!; p < A.rowPtr[i + 1]!; p += 1) {
      const j = A.colIdx[p]!;
      if (j !== i) {
        sets[i]!.add(j);
        sets[j]!.add(i);
      }
    }
  }
  return sets.map((s) => [...s]);
}

/**
 * Reverse Cuthill–McKee: two BFS sweeps give a pseudo-peripheral start, then
 * the level structure is reversed. Neighbours are enqueued in increasing
 * degree order (the classic refinement) to keep the permuted bandwidth small.
 * Cheap and very effective for structured (grid-like) FEM graphs.
 */
export function rcmOrdering(A: CsrMatrix): Int32Array {
  const adj = adjacencyLists(A);
  const n = A.rows;
  if (n === 0) return new Int32Array(0);
  const degree = (v: number): number => adj[v]!.length;
  // BFS from `start` over unvisited nodes only, enqueueing neighbours by
  // increasing degree; marks visited nodes and returns the visit order.
  const bfs = (start: number, visited: Uint8Array): number[] => {
    const order: number[] = [];
    const queue = [start];
    visited[start] = 1;
    while (queue.length > 0) {
      const node = queue.shift()!;
      order.push(node);
      const next = adj[node]!.filter((v) => !visited[v]!);
      next.sort((a, b) => degree(a) - degree(b));
      for (const v of next) visited[v] = 1;
      queue.push(...next);
    }
    return order;
  };
  // Disconnected graphs (e.g. diagonal mass matrices): process each
  // component separately with a peripheral start and concatenate.
  const visited = new Uint8Array(n);
  const order: number[] = [];
  for (let s = 0; s < n; s += 1) {
    if (visited[s]!) continue;
    // Peripheral heuristic inside the component: farthest node, then BFS.
    const probe = bfs(s, visited);
    for (const v of probe) visited[v] = 0; // rewind, then redo from the end
    const mid = probe[probe.length - 1]!;
    const component = bfs(mid, visited);
    component.reverse();
    order.push(...component);
  }
  return Int32Array.from(order);
}

/**
 * Multiple minimum degree (greedy min-degree with exact fill tracking).
 * Slower than production AMD but produces the same quality ordering for FEM
 * graphs and keeps this kernel dependency-free.
 */
export function amdOrdering(A: CsrMatrix): Int32Array {
  const n = A.rows;
  const adj: Array<Set<number>> = Array.from({ length: n }, () => new Set<number>());
  const seen = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    seen.fill(0);
    for (let p = A.rowPtr[i]!; p < A.rowPtr[i + 1]!; p += 1) {
      const j = A.colIdx[p]!;
      if (j !== i && !seen[j]!) {
        seen[j] = 1;
        adj[i]!.add(j);
        adj[j]!.add(i);
      }
    }
  }
  const order = new Int32Array(n);
  const eliminated = new Uint8Array(n);
  let placed = 0;
  for (let step = 0; step < n; step += 1) {
    // Pick the active vertex of minimum degree (tie → lowest index).
    let best = -1;
    let bestDeg = Number.POSITIVE_INFINITY;
    for (let v = 0; v < n; v += 1) {
      if (eliminated[v]!) continue;
      const deg = adj[v]!.size;
      if (deg < bestDeg) {
        bestDeg = deg;
        best = v;
        if (deg === 0) break;
      }
    }
    order[placed++] = best!;
    eliminated[best!] = 1;
    const nb = [...adj[best!]!];
    for (const v of nb) adj[v]!.delete(best!);
    // Fill: connect all neighbours of `best` pairwise.
    for (let a = 0; a < nb.length; a += 1) {
      for (let b = a + 1; b < nb.length; b += 1) {
        adj[nb[a]!]!.add(nb[b]!);
        adj[nb[b]!]!.add(nb[a]!);
      }
    }
  }
  return order;
}

// ---------------------------------------------------------------------------
// LDLᵀ factorization (numeric, fill generated on the fly)
// ---------------------------------------------------------------------------

/** Column store used during factorization (growable per column). */
interface ColumnStore {
  rows: number[][];
  vals: number[][];
}

/**
 * Factor the SPD matrix `A` as P·A·Pᵀ = L·D·Lᵀ with the requested ordering.
 * Throws when a diagonal entry is missing (structurally singular) or a pivot
 * is non-positive (matrix not positive definite).
 */
export function ldltFactor(A: CsrMatrix, ordering: DirectOrdering = 'rcm'): LdltFactorization {
  const n = A.rows;
  const perm = ordering === 'amd' ? amdOrdering(A) : ordering === 'rcm' ? rcmOrdering(A) : Int32Array.from({ length: n }, (_, i) => i);
  const iperm = new Int32Array(n);
  for (let k = 0; k < n; k += 1) iperm[perm[k]!] = k;

  // Scatter the symmetric matrix into permuted columns (lower triangle).
  // CSR may store the full symmetric pattern (both (i,j) and (j,i)); only
  // entries with row ≥ col are consumed so each off-diagonal pair counts once
  // (also compatible with lower-triangular-only storage).
  const cols: ColumnStore = { rows: Array.from({ length: n }, () => []), vals: Array.from({ length: n }, () => []) };
  const diag = new Float64Array(n);
  let nnzA = 0;
  for (let i = 0; i < n; i += 1) {
    for (let p = A.rowPtr[i]!; p < A.rowPtr[i + 1]!; p += 1) {
      const j = A.colIdx[p]!;
      if (j > i) continue; // mirrored upper entry; handled from row i later
      const v = A.values[p]!;
      const ni = iperm[i]!;
      const nj = iperm[j]!;
      if (ni === nj) {
        diag[ni] = diag[ni]! + v;
        nnzA += 1;
      } else {
        // ni > nj after permutation (the triangle may flip under P).
        const col = Math.min(ni, nj);
        const row = Math.max(ni, nj);
        cols.rows[col]!.push(row);
        cols.vals[col]!.push(v);
        nnzA += 1;
      }
    }
  }

  // Stamp marker: membership of row r in column c is marker[r] === c. One
  // Int32Array of size n is reused per target column with the target column
  // id as the stamp value; stale stamps from other columns are harmless.
  const marker = new Int32Array(n).fill(-1);

  for (let k = 0; k < n; k += 1) {
    const d = diag[k]!;
    if (!(d > 0) || !Number.isFinite(d)) {
      throw new Error(
        `fem: LDLᵀ factorization failed at position ${k} (pivot ${d}); the matrix is not symmetric positive definite after ordering '${ordering}'`,
      );
    }
    const kRows = cols.rows[k]!;
    const kVals = cols.vals[k]!;
    // Sort the pivot column by row index: fill entries are appended in
    // arbitrary order during earlier updates, and the fan-out loop below
    // relies on every entry after position `a` having row > kRows[a] so each
    // unordered pair (i, r) is updated exactly once, in the lower column.
    const sorted = kRows
      .map((row, idx) => ({ row, val: kVals[idx]! }))
      .sort((p, q) => p.row - q.row);
    for (let t = 0; t < sorted.length; t += 1) {
      kRows[t] = sorted[t]!.row;
      kVals[t] = sorted[t]!.val;
    }
    // Original A[k, r] values (kVals is progressively overwritten with the
    // final L multipliers, so the update loop must read the saved copy).
    const kOrig = kVals.slice();
    const lenK = kRows.length;
    // Column k is final: its entries below the diagonal are L[:, k].
    // Fan the rank-1 update A[i, r] -= l·A[k, r] (r > i) into each column i.
    for (let a = 0; a < lenK; a += 1) {
      const i = kRows[a]!;
      const l = kVals[a]! / d;
      kVals[a] = l; // store the multiplier as the final L value
      diag[i] = diag[i]! - l * l * d;
      const iRows = cols.rows[i]!;
      const iVals = cols.vals[i]!;
      // Mark the target column for O(1) membership tests.
      for (let t = 0; t < iRows.length; t += 1) marker[iRows[t]!] = i;
      for (let b = a + 1; b < lenK; b += 1) {
        const r = kRows[b]!;
        const vr = kOrig[b]!; // original A[k, r] value
        const slot = marker[r]! === i ? markerIndexOf(iRows, r) : -1;
        if (slot >= 0) {
          iVals[slot] = iVals[slot]! - l * vr;
        } else {
          iRows.push(r); // fill-in
          iVals.push(-l * vr);
          marker[r] = i;
        }
      }
      // Restore stamps lazily: leave them; the per-column stamp check
      // (marker[r] === i) makes stale stamps from other columns harmless.
    }
  }

  // Flatten the dynamic columns into CSR-style column-major arrays.
  const colPtr = new Int32Array(n + 1);
  let nnzL = 0;
  for (let k = 0; k < n; k += 1) {
    colPtr[k] = nnzL;
    nnzL += cols.rows[k]!.length;
  }
  colPtr[n] = nnzL;
  const rowIdx = new Int32Array(nnzL);
  const values = new Float64Array(nnzL);
  for (let k = 0; k < n; k += 1) {
    const start = colPtr[k]!;
    for (let t = 0; t < cols.rows[k]!.length; t += 1) {
      rowIdx[start + t] = cols.rows[k]![t]!;
      values[start + t] = cols.vals[k]![t]!;
    }
  }
  return { n, perm, iperm, diag, colPtr, rowIdx, values, nnzL, nnzA };
}

/** Linear search of `row` in a column's row list (columns are unsorted). */
function markerIndexOf(rows: number[], row: number): number {
  for (let t = 0; t < rows.length; t += 1) {
    if (rows[t] === row) return t;
  }
  return -1;
}

/** Solve L·D·Lᵀ·x = b for the factorization produced by `ldltFactor`. */
export function ldltSolve(F: LdltFactorization, b: ArrayLike<number>): Float64Array {
  const { n, colPtr, rowIdx, values, diag } = F;
  const x = new Float64Array(n);
  for (let i = 0; i < n; i += 1) x[i] = b[i]!;
  // Forward: L·z = b (column-oriented: x starts as b; when column k is
  // reached, x[k] has already received all updates from columns < k).
  for (let k = 0; k < n; k += 1) {
    const zk = x[k]!;
    for (let p = colPtr[k]!; p < colPtr[k + 1]!; p += 1) {
      x[rowIdx[p]!] = x[rowIdx[p]!]! - values[p]! * zk;
    }
  }
  // Diagonal: z ← D⁻¹·z.
  for (let k = 0; k < n; k += 1) x[k] = x[k]! / diag[k]!;
  // Back: Lᵀ·x = z (column-oriented, rows processed high to low).
  for (let k = n - 1; k >= 0; k -= 1) {
    let sum = x[k]!;
    for (let p = colPtr[k]!; p < colPtr[k + 1]!; p += 1) {
      sum -= values[p]! * x[rowIdx[p]!]!;
    }
    x[k] = sum;
  }
  return x;
}

/**
 * Solve the SPD system K·u = f with the sparse direct LDLᵀ solver. The
 * returned `CgResult`-shaped object keeps the diagnostics contract: a direct
 * solve always "converges" unless factorization throws, and `residual` is the
 * computed true residual ‖f − K·u‖ so callers can cross-check against CG.
 */
export function solveDirectSystem(
  K: CsrMatrix,
  f: Float64Array,
  options: DirectSolveOptions = {},
): CgResult & { ordering: DirectOrdering; nnzL: number; nnzA: number } {
  if (f.length !== K.rows) throw new Error(`fem: RHS length ${f.length} does not match system size ${K.rows}`);
  const ordering = options.ordering ?? 'rcm';
  const F = ldltFactor(K, ordering);
  // Permute the RHS into factorization space: fp[k] = f[perm[k]].
  const fp = new Float64Array(K.rows);
  for (let k = 0; k < K.rows; k += 1) fp[k] = f[F.perm[k]!]!;
  const y = ldltSolve(F, fp);
  // Unpermute: u[original] = y[position].
  const u = new Float64Array(K.rows);
  for (let k = 0; k < K.rows; k += 1) u[F.perm[k]!] = y[k]!;
  // True residual in double precision.
  const Kx = new Float64Array(K.rows);
  mulVec(K, u, Kx);
  let res = 0;
  let bNorm = 0;
  for (let i = 0; i < K.rows; i += 1) {
    const d = f[i]! - Kx[i]!;
    res += d * d;
    bNorm += f[i]! * f[i]!;
  }
  return {
    solution: u,
    iterations: 1,
    residual: Math.sqrt(res),
    converged: true,
    ordering,
    nnzL: F.nnzL,
    nnzA: F.nnzA,
  };
}

/** Local CSR mat-vec (avoids importing cg's internal helpers). */
function mulVec(A: CsrMatrix, x: ArrayLike<number>, out: Float64Array): void {
  out.fill(0);
  for (let i = 0; i < A.rows; i += 1) {
    let sum = 0;
    for (let p = A.rowPtr[i]!; p < A.rowPtr[i + 1]!; p += 1) {
      sum += A.values[p]! * x[A.colIdx[p]!]!;
    }
    out[i] = sum;
  }
}

/** Cross-validation helper: solve with CG for comparison in tests/demos. */
export function solveCgForComparison(K: CsrMatrix, f: Float64Array, options: CgOptions = {}): CgResult {
  return conjugateGradient(K, f, options);
}
