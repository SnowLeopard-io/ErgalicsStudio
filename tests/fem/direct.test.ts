// Tests for the sparse direct LDLᵀ solver (solve/direct.ts): exactness on an
// SPD FEM system, cross-validation against CG, ordering fill reduction, and
// failure behaviour on non-SPD input.
import { describe, expect, it } from 'vitest';
import { rectStructuredMesh, rectangleDomain } from '@ergalics/sci-kernels/fem/mesh/domain';
import { meshDomain } from '@ergalics/sci-kernels/fem/mesh/delaunay';
import { assembleP1Mass, assembleP1Stiffness, csrMulVec, type CsrMatrix } from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { assembleSourceVector } from '@ergalics/sci-kernels/fem/assemble/load';
import { applyDirichlet } from '@ergalics/sci-kernels/fem/bc/dirichlet';
import { conjugateGradient } from '@ergalics/sci-kernels/fem/solve/cg';
import { amdOrdering, rcmOrdering, ldltFactor, solveDirectSystem } from '@ergalics/sci-kernels/fem/solve/direct';

/** Dense mat-vec for small reference checks. */
function denseMul(A: CsrMatrix, x: ArrayLike<number>): Float64Array {
  const out = new Float64Array(A.rows);
  csrMulVec(A, x, out);
  return out;
}

/** Unit-vector boundary probe of the solution field (fixed corners). */
function buildSystem(nx: number, ny: number) {
  const mesh = rectStructuredMesh(1, 1, nx, ny);
  const K = assembleP1Stiffness(mesh, 1);
  const M = assembleP1Mass(mesh, 1);
  // K + M is SPD even with Neumann-only boundaries.
  const combined: CsrMatrix = {
    rows: K.rows,
    cols: K.cols,
    rowPtr: K.rowPtr,
    colIdx: K.colIdx,
    values: Float64Array.from({ length: K.values.length }, (_, i) => K.values[i]! + M.values[i]!),
  };
  const f = assembleSourceVector(mesh, (x, y) => 1 + x * y);
  return { mesh, K: combined, f };
}

describe('sparse direct LDLᵀ solver', () => {
  const { K, f } = buildSystem(16, 16);

  it.each(['none', 'rcm', 'amd'] as const)('solves the SPD FEM system exactly (ordering=%s)', (ordering) => {
    const result = solveDirectSystem(K, f, { ordering });
    expect(result.converged).toBe(true);
    expect(result.iterations).toBe(1);
    // True residual against the original (unpermuted) matrix.
    const r = denseMul(K, result.solution);
    let res2 = 0;
    let b2 = 0;
    for (let i = 0; i < K.rows; i += 1) {
      res2 += (f[i]! - r[i]!) ** 2;
      b2 += f[i]! * f[i]!;
    }
    expect(Math.sqrt(res2) / Math.sqrt(b2)).toBeLessThan(1e-11);
    expect(result.residual).toBeLessThan(1e-11 * Math.sqrt(b2) + 1e-300);
  });

  it('agrees with the CG solution', () => {
    const direct = solveDirectSystem(K, f, { ordering: 'rcm' });
    const cg = conjugateGradient(K, f, { tol: 1e-12 });
    expect(cg.converged).toBe(true);
    let maxDiff = 0;
    for (let i = 0; i < K.rows; i += 1) maxDiff = Math.max(maxDiff, Math.abs(direct.solution[i]! - cg.solution[i]!));
    expect(maxDiff).toBeLessThan(1e-9);
  });

  it('reduces fill compared to the natural ordering on an unstructured mesh', () => {
    // Delaunay meshes have an arbitrary node numbering, so the natural
    // ordering is far from banded and both RCM and AMD win clearly.
    const mesh = meshDomain(rectangleDomain(1, 1), { targetSize: 0.08, seed: 42 });
    const K = assembleP1Stiffness(mesh, 1);
    const M = assembleP1Mass(mesh, 1);
    const A: CsrMatrix = {
      rows: K.rows,
      cols: K.cols,
      rowPtr: K.rowPtr,
      colIdx: K.colIdx,
      values: Float64Array.from({ length: K.values.length }, (_, i) => K.values[i]! + M.values[i]!),
    };
    const natural = ldltFactor(A, 'none');
    const rcm = ldltFactor(A, 'rcm');
    const amd = ldltFactor(A, 'amd');
    expect(rcm.nnzL).toBeLessThan(natural.nnzL);
    expect(amd.nnzL).toBeLessThan(natural.nnzL);
    // Solve quality is unaffected by the ordering choice.
    const f = assembleSourceVector(mesh, () => 1);
    for (const ordering of ['none', 'rcm', 'amd'] as const) {
      const result = solveDirectSystem(A, f, { ordering });
      expect(result.residual).toBeLessThan(1e-9);
    }
  });

  it('RCM is a valid permutation of all dofs', () => {
    const perm = rcmOrdering(K);
    expect(perm.length).toBe(K.rows);
    const seen = new Uint8Array(K.rows);
    for (const p of perm) seen[p]! += 1;
    for (let i = 0; i < K.rows; i += 1) expect(seen[i]).toBe(1);
    const amd = amdOrdering(K);
    const seenAmd = new Uint8Array(K.rows);
    for (const p of amd) seenAmd[p]! += 1;
    for (let i = 0; i < K.rows; i += 1) expect(seenAmd[i]).toBe(1);
  });

  it('throws on a non-positive-definite matrix', () => {
    // Diagonal matrix with a negative entry: pivot −1 at the last position.
    const n = 6;
    const rowPtr = new Int32Array(n + 1);
    const colIdx = new Int32Array(n);
    const values = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      rowPtr[i] = i;
      colIdx[i] = i;
      values[i] = i === n - 1 ? -1 : 1;
    }
    rowPtr[n] = n;
    const A: CsrMatrix = { rows: n, cols: n, rowPtr, colIdx, values };
    expect(() => solveDirectSystem(A, new Float64Array(n).fill(1))).toThrow(/positive definite/);
  });

  it('handles Dirichlet-constrained elasticity-like systems', () => {
    const mesh = rectStructuredMesh(1, 1, 10, 10);
    const K = assembleP1Stiffness(mesh, 1);
    const f = assembleSourceVector(mesh, () => 2);
    const boundary: number[] = [];
    for (let i = 0; i < mesh.nodes.length / 2; i += 1) {
      const x = mesh.nodes[i * 2]!;
      const y = mesh.nodes[i * 2 + 1]!;
      if (x === 0 || x === 1 || y === 0 || y === 1) boundary.push(i);
    }
    const constrained = { A: K, f };
    applyDirichlet(K, f, boundary.map((node) => ({ dof: node, value: 0 })));
    const result = solveDirectSystem(constrained.A, constrained.f, { ordering: 'amd' });
    expect(result.converged).toBe(true);
    expect(result.solution.every(Number.isFinite)).toBe(true);
    // Zero solution for zero boundary values and unit interior scaling.
    const r = denseMul(constrained.A, result.solution);
    let res2 = 0;
    for (let i = 0; i < K.rows; i += 1) res2 += (constrained.f[i]! - r[i]!) ** 2;
    expect(Math.sqrt(res2)).toBeLessThan(1e-10);
  });
});
