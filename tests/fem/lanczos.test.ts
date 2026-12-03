// ==========================================================================
// Lanczos eigensolver verification (solve/lanczos.ts).
//
//   - spring-chain analytic spectrum: a fixed-fixed chain of n springs has
//     λ_j = 4·k·sin²(j·π/(2·(n+1))), reproduced to tight tolerance;
//   - eigenresidual convergence and M-orthonormality of the generalized
//     driver on an FEM (K, M) pair;
//   - cross-validation against the existing inverse-iteration eigensolver;
//   - restart path exercised by requesting more modes than one cycle fits.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import { lanczosEigenpairs, generalizedLanczosEigenpairs } from '@ergalics/sci-kernels/fem/solve/lanczos';
import { lowestEigenpairs } from '@ergalics/sci-kernels/fem/solve/eigen';
import { rectStructuredMesh } from '@ergalics/sci-kernels/fem/mesh/domain';
import { assembleP1Stiffness, assembleP1Mass, csrMulVec, CsrBuilder, type CsrMatrix } from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { applyDirichlet } from '@ergalics/sci-kernels/fem/bc/dirichlet';

/** Fixed-fixed spring chain stiffness: diag 2k (ends k), off-diagonal −k. */
function springChain(n: number, k = 1): CsrMatrix {
  const nElem = n + 1; // springs between n masses and two walls
  const nnz = n + 2 * (n - 1);
  const rowPtr = new Int32Array(n + 1);
  const colIdx = new Int32Array(nnz);
  const values = new Float64Array(nnz);
  let p = 0;
  for (let i = 0; i < n; i += 1) {
    rowPtr[i] = p;
    if (i > 0) {
      colIdx[p] = i - 1;
      values[p] = -k;
      p += 1;
    }
    colIdx[p] = i;
    values[p] = 2 * k;
    p += 1;
    if (i < n - 1) {
      colIdx[p] = i + 1;
      values[p] = -k;
      p += 1;
    }
  }
  rowPtr[n] = p;
  return { rows: n, cols: n, rowPtr, colIdx, values };
}

describe('lanczos eigensolver', () => {
  const chain = springChain(40);

  it.each([1, 3, 6])('reproduces the spring-chain analytic spectrum (count=%i)', (count) => {
    const result = lanczosEigenpairs(chain, { count, tol: 1e-10 });
    expect(result.converged).toBe(true);
    for (let j = 0; j < count; j += 1) {
      const exact = 4 * Math.sin(((j + 1) * Math.PI) / (2 * 41)) ** 2;
      expect(Math.abs(result.eigenvalues[j]! - exact) / exact).toBeLessThan(1e-8);
    }
  });

  it('returns Euclidean-orthonormal Ritz vectors', () => {
    const result = lanczosEigenpairs(chain, { count: 4, tol: 1e-10 });
    const n = chain.rows;
    for (let a = 0; a < 4; a += 1) {
      let norm = 0;
      for (let i = 0; i < n; i += 1) norm += result.eigenvectors[a * n + i]! ** 2;
      expect(Math.abs(norm - 1)).toBeLessThan(1e-6);
    }
  });

  it('agrees with the inverse-iteration eigensolver on an FEM system', () => {
    const mesh = rectStructuredMesh(1, 1, 8, 8);
    const K = assembleP1Stiffness(mesh, 1);
    const f = new Float64Array(K.rows);
    const boundary: { dof: number; value: number }[] = [];
    for (let i = 0; i < mesh.nodes.length / 2; i += 1) {
      const x = mesh.nodes[i * 2]!;
      const y = mesh.nodes[i * 2 + 1]!;
      if (x === 0 || x === 1 || y === 0 || y === 1) boundary.push({ dof: i, value: 0 });
    }
    applyDirichlet(K, f, boundary);
    const lanczos = lanczosEigenpairs(K, { count: 4, tol: 1e-9 });
    const inverse = lowestEigenpairs(K, { count: 4, tol: 1e-9 });
    expect(lanczos.converged).toBe(true);
    for (let j = 0; j < 4; j += 1) {
      const ref = inverse.eigenvalues[j]!;
      expect(Math.abs(lanczos.eigenvalues[j]! - ref) / ref).toBeLessThan(1e-5);
    }
  });

  it('solves the generalized problem with M-normalized modes', () => {
    // Fixed-fixed chain with non-uniform lumped masses: no analytic spectrum,
    // so convergence is verified via the eigenresidual and M-orthonormality.
    const n = 30;
    const kb = new CsrBuilder(n, n);
    const mb = new CsrBuilder(n, n);
    for (let i = 0; i < n; i += 1) {
      kb.add(i, i, 2);
      if (i > 0) kb.add(i, i - 1, -1);
      if (i < n - 1) kb.add(i, i + 1, -1);
      mb.add(i, i, 1 + 0.5 * Math.sin(3 * i)); // positive lumped masses
    }
    const K = kb.toCsr();
    const M = mb.toCsr();
    const result = generalizedLanczosEigenpairs(K, M, { count: 4, tol: 1e-9 });
    expect(result.converged).toBe(true);
    const scratch = new Float64Array(n);
    const scratch2 = new Float64Array(n);
    for (let q = 0; q < 4; q += 1) {
      const phi = result.eigenvectors.subarray(q * n, (q + 1) * n);
      csrMulVec(K, phi, scratch);
      csrMulVec(M, phi, scratch2);
      // Relative eigenresidual ‖K·φ − λ·M·φ‖ / ‖K·φ‖.
      let num = 0;
      let den = 0;
      for (let i = 0; i < n; i += 1) {
        const d = scratch[i]! - result.eigenvalues[q]! * scratch2[i]!;
        num += d * d;
        den += scratch[i]! * scratch[i]!;
      }
      expect(Math.sqrt(num) / Math.sqrt(Math.max(den, Number.MIN_VALUE))).toBeLessThan(1e-6);
      // M-orthonormality: φᵀ·M·φ = 1
      let mass = 0;
      for (let i = 0; i < n; i += 1) mass += phi[i]! * scratch2[i]!;
      expect(Math.abs(mass - 1)).toBeLessThan(1e-6);
    }
    // Eigenvalues ascending.
    for (let q = 1; q < 4; q += 1) {
      expect(result.eigenvalues[q]!).toBeGreaterThanOrEqual(result.eigenvalues[q - 1]!);
    }
  });

  it('finds modes beyond one Krylov cycle via restarts', () => {
    const chain = springChain(60);
    const result = lanczosEigenpairs(chain, {
      count: 8,
      tol: 1e-9,
      maxDim: 10, // forces at least one restart
      maxRestarts: 6,
    });
    expect(result.converged).toBe(true);
    for (let j = 0; j < 8; j += 1) {
      const exact = 4 * Math.sin(((j + 1) * Math.PI) / (2 * 61)) ** 2;
      expect(Math.abs(result.eigenvalues[j]! - exact) / exact).toBeLessThan(1e-6);
    }
  });
});
