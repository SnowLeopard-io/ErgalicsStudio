// ==========================================================================
// FEM core — nonsymmetric solver verification: ILU(0) + restarted GMRES.
//
// Reference: 1-D steady convection–diffusion  −εu″ + b·u′ = f  discretized
// with first-order upwind on a uniform grid (classically nonsymmetric). The
// exact field is chosen as u(x) = sin(πx) and the RHS built as A·u so the
// discrete solution is known exactly.
//
// ILU(0) on a tridiagonal operator has zero fill, so it is the EXACT LU
// factorization — the preconditioned GMRES must converge to roundoff, and the
// preconditioned iteration count must beat plain GMRES.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import { CsrBuilder } from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { ilu0Factor, ilu0Solve } from '@ergalics/sci-kernels/fem/solve/precond';
import { gmres } from '@ergalics/sci-kernels/fem/solve/gmres';
import { conjugateGradient } from '@ergalics/sci-kernels/fem/solve/cg';

/** 1-D upwind convection–diffusion operator on n interior nodes. */
function convectionDiffusion(n: number, eps: number, conv: number) {
  const h = 1 / (n + 1);
  const builder = new CsrBuilder(n, n);
  for (let i = 0; i < n; i += 1) {
    builder.add(i, i, (2 * eps) / (h * h) + conv / h);
    if (i > 0) builder.add(i, i - 1, -eps / (h * h) - conv / h);
    if (i < n - 1) builder.add(i, i + 1, -eps / (h * h));
  }
  return { A: builder.toCsr(), h };
}

describe('fem nonsymmetric: GMRES + ILU(0)', () => {
  it('solves a 1-D convection–diffusion system to the exact discrete field', () => {
    const n = 60;
    const { A, h } = convectionDiffusion(n, 0.02, 1);
    const exact = new Float64Array(n);
    for (let i = 0; i < n; i += 1) exact[i] = Math.sin(Math.PI * (i + 1) * h);
    // b = A·exact.
    const b = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      let s = 0;
      for (let k = A.rowPtr[i]!; k < A.rowPtr[i + 1]!; k += 1) s += A.values[k]! * exact[A.colIdx[k]!]!;
      b[i] = s;
    }
    const r = gmres(A, b, { tol: 1e-11, restart: 30, maxIter: 2000 });
    expect(r.converged).toBe(true);
    let maxErr = 0;
    for (let i = 0; i < n; i += 1) maxErr = Math.max(maxErr, Math.abs(r.solution[i]! - exact[i]!));
    expect(maxErr).toBeLessThan(1e-8);
  });

  it('ILU(0) preconditioning cuts the GMRES iteration count sharply', () => {
    const n = 60;
    const { A, h } = convectionDiffusion(n, 0.02, 1);
    const exact = new Float64Array(n);
    for (let i = 0; i < n; i += 1) exact[i] = Math.sin(Math.PI * (i + 1) * h);
    const b = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      let s = 0;
      for (let k = A.rowPtr[i]!; k < A.rowPtr[i + 1]!; k += 1) s += A.values[k]! * exact[A.colIdx[k]!]!;
      b[i] = s;
    }
    const plain = gmres(A, b, { tol: 1e-10, restart: 30, maxIter: 2000 });
    const factors = ilu0Factor(A);
    const pre = gmres(A, b, { tol: 1e-10, restart: 30, maxIter: 2000, precond: factors });
    expect(plain.converged).toBe(true);
    expect(pre.converged).toBe(true);
    // Tridiagonal → ILU(0) is exact → at most a couple of iterations.
    expect(pre.iterations).toBeLessThan(plain.iterations);
    expect(pre.iterations).toBeLessThanOrEqual(3);
  });

  it('ILU(0) is the exact LU on a symmetric tridiagonal SPD matrix', () => {
    const n = 25;
    const builder = new CsrBuilder(n, n);
    for (let i = 0; i < n; i += 1) {
      builder.add(i, i, 2);
      if (i > 0) builder.add(i, i - 1, -1);
      if (i < n - 1) builder.add(i, i + 1, -1);
    }
    const A = builder.toCsr();
    const b = new Float64Array(n);
    for (let i = 0; i < n; i += 1) b[i] = (i + 1) / n;
    const factors = ilu0Factor(A);
    const x = new Float64Array(n);
    ilu0Solve(factors, b, x);
    const reference = conjugateGradient(A, b, { tol: 1e-13, maxIter: 5000 }).solution;
    let maxErr = 0;
    for (let i = 0; i < n; i += 1) maxErr = Math.max(maxErr, Math.abs(x[i]! - reference[i]!));
    expect(maxErr).toBeLessThan(1e-9);

    // Direct residual check ‖A·x − b‖.
    let res = 0;
    for (let i = 0; i < n; i += 1) {
      let s = 0;
      for (let k = A.rowPtr[i]!; k < A.rowPtr[i + 1]!; k += 1) s += A.values[k]! * x[A.colIdx[k]!]!;
      res = Math.max(res, Math.abs(s - b[i]!));
    }
    expect(res).toBeLessThan(1e-10);
  });
});
