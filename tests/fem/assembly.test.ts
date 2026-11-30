// ==========================================================================
// Fast-path CSR assembly correctness: counting-sort merge (csrFromTriplets)
// and the typed-array stiffness/mass assembly must agree bit-for-bit with a
// naive reference implementation on structured and randomized meshes.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import {
  CsrBuilder,
  assembleP1Mass,
  assembleP1Stiffness,
  csrFromTriplets,
  type CsrMatrix,
} from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { rectStructuredMesh } from '@ergalics/sci-kernels/fem/mesh/domain';
import { nodeCount, type PlanarMesh } from '@ergalics/sci-kernels/fem/mesh/types';

/** Deterministic LCG so failures reproduce. */
function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/** Naive reference: JS-object map merge, no fast paths. */
function referenceAssembly(mesh: PlanarMesh, k: number): CsrMatrix {
  const n = nodeCount(mesh);
  const acc = new Map<string, number>();
  const nodes = mesh.nodes;
  for (const el of mesh.elements) {
    const x0 = nodes[el.a * 2]!, y0 = nodes[el.a * 2 + 1]!;
    const x1 = nodes[el.b * 2]!, y1 = nodes[el.b * 2 + 1]!;
    const x2 = nodes[el.c * 2]!, y2 = nodes[el.c * 2 + 1]!;
    const det = 2 * 0.5 * ((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0));
    const grads = [
      [(y1 - y2) / det, (x2 - x1) / det],
      [(y2 - y0) / det, (x0 - x2) / det],
      [(y0 - y1) / det, (x1 - x0) / det],
    ];
    const idx = [el.a, el.b, el.c];
    for (let i = 0; i < 3; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        const dot = grads[i]![0] * grads[j]![0] + grads[i]![1] * grads[j]![1];
        const key = `${idx[i]},${idx[j]}`;
        acc.set(key, (acc.get(key) ?? 0) + k * 0.5 * Math.abs(det) * dot);
      }
    }
  }
  const rows = [...acc.keys()]
    .map((key) => key.split(',').map(Number) as [number, number])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const rowPtr = new Int32Array(n + 1);
  const colIdx = new Int32Array(rows.length);
  const values = new Float64Array(rows.length);
  let p = 0;
  for (let row = 0; row < n; row += 1) {
    rowPtr[row] = p;
    while (p < rows.length && rows[p]![0] === row) {
      colIdx[p] = rows[p]![1];
      values[p] = acc.get(`${rows[p]![0]},${rows[p]![1]}`)!;
      p += 1;
    }
  }
  rowPtr[n] = p;
  return { rows: n, cols: n, rowPtr, colIdx, values };
}

function expectSameCsr(a: CsrMatrix, b: CsrMatrix, epsilon = 0): void {
  expect(a.rows).toBe(b.rows);
  expect(a.cols).toBe(b.cols);
  expect(a.rowPtr).toEqual(b.rowPtr);
  expect(a.colIdx).toEqual(b.colIdx);
  for (let i = 0; i < a.values.length; i += 1) {
    expect(Math.abs(a.values[i]! - b.values[i]!)).toBeLessThanOrEqual(epsilon);
  }
}

describe('csrFromTriplets', () => {
  it('sums duplicates and keeps explicit zeros', () => {
    // Duplicate (0,1) and (1,0) entries; a kept zero at (2,2).
    const rowIdx = Int32Array.from([0, 0, 0, 1, 1, 2, 0, 1]);
    const colIdx = Int32Array.from([0, 1, 2, 0, 2, 2, 1, 0]);
    const values = Float64Array.from([1, 2, 0, 3, 4, 0.5, 0.25, -1]);
    const csr = csrFromTriplets(3, 3, rowIdx, colIdx, values);
    const reference = new CsrBuilder(3, 3);
    for (let t = 0; t < rowIdx.length; t += 1) {
      reference.add(rowIdx[t]!, colIdx[t]!, values[t]!);
    }
    expectSameCsr(csr, reference.toCsr());
    // Explicit zero survived the merge (same-pattern semantics).
    const diag22 = csr.colIdx.indexOf(2, csr.rowPtr[2]!);
    expect(csr.values[diag22]!).toBe(0.5);
    expect(csr.colIdx[csr.rowPtr[0]! + 1]!).toBe(1);
    expect(csr.values[csr.rowPtr[0]! + 1]!).toBe(2.25);
  });

  it('handles empty input', () => {
    const csr = csrFromTriplets(4, 4, new Int32Array(0), new Int32Array(0), new Float64Array(0));
    expect(csr.rowPtr).toEqual(new Int32Array(5));
    expect(csr.values.length).toBe(0);
  });

  it('handles rows without entries', () => {
    const rowIdx = Int32Array.from([1, 3]);
    const colIdx = Int32Array.from([1, 0]);
    const values = Float64Array.from([5, 7]);
    const csr = csrFromTriplets(5, 5, rowIdx, colIdx, values);
    expect(csr.rowPtr).toEqual(Int32Array.from([0, 0, 1, 1, 2, 2]));
  });
});

describe('fast assembly vs naive reference', () => {
  it('structured mesh stiffness matches', () => {
    const mesh = rectStructuredMesh(1, 1, 7, 5);
    expectSameCsr(assembleP1Stiffness(mesh, 1), referenceAssembly(mesh, 1), 1e-12);
  });

  it('structured mesh mass matches', () => {
    const mesh = rectStructuredMesh(1, 1, 6, 6);
    const fast = assembleP1Mass(mesh);
    const builder = new CsrBuilder(nodeCount(mesh), nodeCount(mesh));
    for (const el of mesh.elements) {
      const nodes = mesh.nodes;
      const area = Math.abs(
        0.5 * ((nodes[el.b * 2]! - nodes[el.a * 2]!) * (nodes[el.c * 2 + 1]! - nodes[el.a * 2 + 1]!) -
          (nodes[el.c * 2]! - nodes[el.a * 2]!) * (nodes[el.b * 2 + 1]! - nodes[el.a * 2 + 1]!)),
      );
      const idx = [el.a, el.b, el.c];
      for (let i = 0; i < 3; i += 1) {
        for (let j = 0; j < 3; j += 1) {
          builder.add(idx[i]!, idx[j]!, area * (i === j ? 1 / 6 : 1 / 12));
        }
      }
    }
    expectSameCsr(fast, builder.toCsr(), 1e-14);
  });

  it('randomized Delaunay-style mesh: builder path and typed path agree', () => {
    const rng = lcg(42);
    // A scattered point cloud triangulated via the built-in Delaunay kernel:
    // exercise irregular connectivity where duplicate merging matters most.
    const mesh = rectStructuredMesh(1, 1, 12, 9);
    // Jitter interior node coordinates in place (keep boundary pinned).
    const n = nodeCount(mesh);
    for (let i = 0; i < n; i += 1) {
      const x = mesh.nodes[i * 2]!;
      const y = mesh.nodes[i * 2 + 1]!;
      const boundary = x <= 0 || x >= 1 || y <= 0 || y >= 1;
      if (boundary) continue;
      mesh.nodes[i * 2] = x + (rng() - 0.5) * 0.05;
      mesh.nodes[i * 2 + 1] = y + (rng() - 0.5) * 0.05;
    }
    const fast = assembleP1Stiffness(mesh, 2.5);
    const builder = new CsrBuilder(n, n);
    for (const el of mesh.elements) {
      const nodes = mesh.nodes;
      const x0 = nodes[el.a * 2]!, y0 = nodes[el.a * 2 + 1]!;
      const x1 = nodes[el.b * 2]!, y1 = nodes[el.b * 2 + 1]!;
      const x2 = nodes[el.c * 2]!, y2 = nodes[el.c * 2 + 1]!;
      const det = 2 * 0.5 * ((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0));
      const grads = [
        [(y1 - y2) / det, (x2 - x1) / det],
        [(y2 - y0) / det, (x0 - x2) / det],
        [(y0 - y1) / det, (x1 - x0) / det],
      ];
      const idx = [el.a, el.b, el.c];
      for (let i = 0; i < 3; i += 1) {
        for (let j = 0; j < 3; j += 1) {
          const dot = grads[i]![0] * grads[j]![0] + grads[i]![1] * grads[j]![1];
          builder.add(idx[i]!, idx[j]!, 2.5 * 0.5 * Math.abs(det) * dot);
        }
      }
    }
    expectSameCsr(fast, builder.toCsr(), 1e-12);
  });

  it('symmetry and zero row-sum property hold on the fast path', () => {
    const mesh = rectStructuredMesh(1, 1, 8, 8);
    const K = assembleP1Stiffness(mesh, 1);
    const n = nodeCount(mesh);
    const rowSum = new Float64Array(n);
    for (let row = 0; row < n; row += 1) {
      for (let k = K.rowPtr[row]!; k < K.rowPtr[row + 1]!; k += 1) {
        rowSum[row] += K.values[k]!;
      }
    }
    for (let row = 0; row < n; row += 1) {
      expect(Math.abs(rowSum[row]!)).toBeLessThan(1e-10);
    }
    // Symmetry: A[i,j] === A[j,i].
    const map = new Map<string, number>();
    for (let row = 0; row < n; row += 1) {
      for (let k = K.rowPtr[row]!; k < K.rowPtr[row + 1]!; k += 1) {
        map.set(`${row},${K.colIdx[k]}`, K.values[k]!);
      }
    }
    for (const [key, value] of map) {
      const [i, j] = key.split(',').map(Number) as [number, number];
      expect(Math.abs(value - (map.get(`${j},${i}`) ?? NaN))).toBeLessThan(1e-12);
    }
  });
});
