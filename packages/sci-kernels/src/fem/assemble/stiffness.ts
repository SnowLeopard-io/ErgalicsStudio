// ==========================================================================
// FEM core — sparse matrix (COO → CSR) and P1 stiffness / mass assembly.
// ==========================================================================

import { p1Basis } from './basis';
import { PlanarMesh, nodeCount } from '../mesh/types';

/** Compressed sparse row matrix (square unless stated otherwise). */
export interface CsrMatrix {
  rows: number;
  cols: number;
  /** Length `rows + 1`; row i occupies `[rowPtr[i], rowPtr[i+1])`. */
  rowPtr: Int32Array;
  /** Column indices, ascending within each row. */
  colIdx: Int32Array;
  values: Float64Array;
}

/** Sparse accumulator: triplets merged on conversion. */
export class CsrBuilder {
  private r: number[] = [];
  private c: number[] = [];
  private v: number[] = [];

  constructor(public rows: number, public cols = rows) {}

  /**
   * Add `value` to entry (row, col). Zero values are kept on purpose so two
   * matrices assembled over the same mesh share an identical sparsity
   * pattern (the θ-scheme relies on that).
   */
  add(row: number, col: number, value: number): void {
    this.r.push(row);
    this.c.push(col);
    this.v.push(value);
  }

  get entryCount(): number {
    return this.v.length;
  }

  /** Merge triplets (summing duplicates) into a CSR matrix. */
  toCsr(): CsrMatrix {
    // The old path did a generic sort with a comparator closure over a JS
    // number[] index array — O(nnz·log nnz) with heavy per-comparison
    // overhead. The counting-sort path below is O(nnz) for the row pass and
    // O(entries-per-row²) for the (tiny) within-row sorts, typically 10-30×
    // faster on production meshes.
    const rowIdx = Int32Array.from(this.r);
    const colIdx = Int32Array.from(this.c);
    const values = Float64Array.from(this.v);
    return csrFromTriplets(this.rows, this.cols, rowIdx, colIdx, values);
    // Triplets are consumed above; the JS arrays stay for any later `add`
    // calls (the builder is single-shot in every current caller).
  }
}

/**
 * Build a CSR matrix from a flat COO triplet stream (any order, duplicates
 * allowed — they are summed, zero values preserved so matrices assembled
 * over the same mesh keep an identical sparsity pattern).
 *
 * Two phases:
 *  1. counting sort by row — O(nnz), produces row-major triplet order;
 *  2. per-row insertion sort by column with duplicate merge — FEM rows are
 *     small (P1 tri: ≤ 9 entries per element contribution), so insertion
 *     sort beats a generic sort by a wide margin.
 */
export function csrFromTriplets(
  rows: number,
  cols: number,
  rowIdx: Int32Array,
  colIdx: Int32Array,
  values: Float64Array,
): CsrMatrix {
  const nnz = rowIdx.length;
  // Phase 1a: count entries per row.
  const rowPtr = new Int32Array(rows + 1);
  for (let t = 0; t < nnz; t += 1) rowPtr[rowIdx[t]! + 1] = rowPtr[rowIdx[t]! + 1]! + 1;
  // Phase 1b: prefix sum into row start offsets.
  for (let row = 0; row < rows; row += 1) rowPtr[row + 1] = rowPtr[row + 1]! + rowPtr[row]!;
  // Phase 1c: scatter triplets into row-major order (stable within a row).
  const cursor = Int32Array.from(rowPtr.subarray(0, rows));
  const rowCol = new Int32Array(nnz);
  const rowVal = new Float64Array(nnz);
  for (let t = 0; t < nnz; t += 1) {
    const row = rowIdx[t]!;
    const slot = cursor[row]!;
    rowCol[slot] = colIdx[t]!;
    rowVal[slot] = values[t]!;
    cursor[row] = slot + 1;
  }
  // Phase 2: sort each row segment by column and merge duplicate entries.
  const outCol = new Int32Array(nnz);
  const outVal = new Float64Array(nnz);
  let w = 0;
  for (let row = 0; row < rows; row += 1) {
    const start = rowPtr[row]!;
    const end = rowPtr[row + 1]!;
    // Insertion sort on the (col, val) pairs of this row.
    for (let i = start + 1; i < end; i += 1) {
      const c = rowCol[i]!;
      const v = rowVal[i]!;
      let j = i - 1;
      while (j >= start && rowCol[j]! > c) {
        rowCol[j + 1] = rowCol[j]!;
        rowVal[j + 1] = rowVal[j]!;
        j -= 1;
      }
      rowCol[j + 1] = c;
      rowVal[j + 1] = v;
    }
    // Merge runs of equal columns (duplicates from overlapping elements).
    rowPtr[row] = w;
    let m = start;
    while (m < end) {
      const c = rowCol[m]!;
      let v = rowVal[m]!;
      let k = m + 1;
      while (k < end && rowCol[k] === c) {
        v += rowVal[k]!;
        k += 1;
      }
      outCol[w] = c;
      outVal[w] = v;
      w += 1;
      m = k;
    }
  }
  rowPtr[rows] = w;
  return {
    rows,
    cols,
    rowPtr,
    colIdx: outCol.subarray(0, w) as Int32Array,
    values: outVal.subarray(0, w) as Float64Array,
  };
}

/** y = A·x. */
export function csrMulVec(A: CsrMatrix, x: ArrayLike<number>, y: Float64Array): void {
  for (let i = 0; i < A.rows; i += 1) {
    let sum = 0;
    for (let k = A.rowPtr[i]!; k < A.rowPtr[i + 1]!; k += 1) {
      sum += A.values[k]! * x[A.colIdx[k]!]!;
    }
    y[i] = sum;
  }
}

/** Diagonal entries of A (missing diagonals count as 0). */
export function csrDiagonal(A: CsrMatrix): Float64Array {
  const d = new Float64Array(A.rows);
  for (let i = 0; i < A.rows; i += 1) {
    for (let k = A.rowPtr[i]!; k < A.rowPtr[i + 1]!; k += 1) {
      if (A.colIdx[k] === i) d[i] = A.values[k]!;
    }
  }
  return d;
}

/** Selector for a piecewise-constant coefficient: constant | per-tag map | fn. */
export type Coefficient =
  | number
  | Record<number, number>
  | ((tag: number) => number);

export function coefficientAt(k: Coefficient, tag: number): number {
  if (typeof k === 'number') return k;
  if (typeof k === 'function') return k(tag);
  return k[tag] ?? k[0] ?? 0;
}

/**
 * Assemble the P1 stiffness matrix K_ij = ∫ k ∇λi·∇λj dΩ for
 * −∇·(k∇u) = f. `k` may vary per element physical tag (multi-material).
 * The result is symmetric positive (semi-)definite for k > 0.
 */
export function assembleP1Stiffness(mesh: PlanarMesh, k: Coefficient = 1): CsrMatrix {
  const n = nodeCount(mesh);
  const nE = mesh.elements.length;
  // Fill a flat typed-array COO stream directly (9 triplets per element) —
  // no JS number[] growth, no boxing, no per-entry function call.
  const rowIdx = new Int32Array(nE * 9);
  const colIdx = new Int32Array(nE * 9);
  const values = new Float64Array(nE * 9);
  const nodes = mesh.nodes;
  let t = 0;
  for (const el of mesh.elements) {
    const basis = p1Basis(
      nodes[el.a * 2]!, nodes[el.a * 2 + 1]!,
      nodes[el.b * 2]!, nodes[el.b * 2 + 1]!,
      nodes[el.c * 2]!, nodes[el.c * 2 + 1]!,
    );
    const ke = coefficientAt(k, el.tag);
    const g = basis.grad;
    const area = basis.area;
    const a = el.a, b = el.b, c = el.c;
    for (let i = 0; i < 3; i += 1) {
      const gi = i * 2;
      const row = i === 0 ? a : i === 1 ? b : c;
      for (let j = 0; j < 3; j += 1) {
        const gj = j * 2;
        const gradDot = g[gi]! * g[gj]! + g[gi + 1]! * g[gj + 1]!;
        rowIdx[t] = row;
        colIdx[t] = j === 0 ? a : j === 1 ? b : c;
        values[t] = ke * area * gradDot;
        t += 1;
      }
    }
  }
  return csrFromTriplets(n, n, rowIdx, colIdx, values);
}

/**
 * Assemble the consistent P1 mass matrix M_ij = ∫ λi λj dΩ
 * (diag = A/6, off-diag = A/12).
 */
export function assembleP1Mass(mesh: PlanarMesh): CsrMatrix {
  const n = nodeCount(mesh);
  const nE = mesh.elements.length;
  const rowIdx = new Int32Array(nE * 9);
  const colIdx = new Int32Array(nE * 9);
  const values = new Float64Array(nE * 9);
  const nodes = mesh.nodes;
  let t = 0;
  for (const el of mesh.elements) {
    const ax = nodes[el.a * 2]!;
    const ay = nodes[el.a * 2 + 1]!;
    const bx = nodes[el.b * 2]!;
    const by = nodes[el.b * 2 + 1]!;
    const cx = nodes[el.c * 2]!;
    const cy = nodes[el.c * 2 + 1]!;
    const area = Math.abs(
      0.5 * ((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)),
    );
    const a = el.a, b = el.b, c = el.c;
    for (let i = 0; i < 3; i += 1) {
      const row = i === 0 ? a : i === 1 ? b : c;
      for (let j = 0; j < 3; j += 1) {
        rowIdx[t] = row;
        colIdx[t] = j === 0 ? a : j === 1 ? b : c;
        values[t] = area * (i === j ? 1 / 6 : 1 / 12);
        t += 1;
      }
    }
  }
  return csrFromTriplets(n, n, rowIdx, colIdx, values);
}
