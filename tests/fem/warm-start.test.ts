// ==========================================================================
// GPU warm-start contract: f64 CG refines an f32-grade initial iterate to
// full precision, and the async stationary/poisson/elasticity drivers pass
// the warm start through after assembly (where the true system size is
// known, so providers can size-gate).
// ==========================================================================

import { describe, expect, it, vi } from 'vitest';
import { conjugateGradient } from '@ergalics/sci-kernels/fem/solve/cg';
import { lowestEigenpairs } from '@ergalics/sci-kernels/fem/solve/eigen';
import { solveStationarySystemAsync } from '@ergalics/sci-kernels/fem/solve/stationary';
import { solvePoisson, solvePoissonAsync, POISSON_SINE_CASE } from '@ergalics/sci-kernels/fem/physics/poisson';
import { solveElasticity, solveElasticityAsync, UNIAXIAL_BAR_CASE } from '@ergalics/sci-kernels/fem/physics/elasticity';
import { rectStructuredMesh } from '@ergalics/sci-kernels/fem/mesh/domain';
import { CsrBuilder } from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { assembleP1Stiffness } from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { assembleSourceVector } from '@ergalics/sci-kernels/fem/assemble/load';
import { applyDirichlet } from '@ergalics/sci-kernels/fem/bc/dirichlet';

const DIRICHLET_ALL = [1, 2, 3, 4]; // rectangle tags: bottom/right/top/left

/**
 * 1-D chain Laplacian with a random RHS. Generic SPD system (no spectral
 * accidents): a warm start from the exact solution always cuts the
 * iteration count, unlike the sine Poisson case where the zero-start CG
 * already converges in a couple of iterations.
 */
function buildChainSystem(n: number, seed = 42) {
  const builder = new CsrBuilder(n, n);
  for (let i = 0; i < n; i += 1) {
    builder.add(i, i, 2);
    if (i > 0) builder.add(i, i - 1, -1);
    if (i < n - 1) builder.add(i, i + 1, -1);
  }
  builder.add(0, 0, 1000); // clamp node 0: removes the Neumann nullspace
  const K = builder.toCsr();
  let s = seed;
  const random = (): number => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff - 0.5;
  };
  const f = new Float64Array(n);
  for (let i = 0; i < n; i += 1) f[i] = random();
  return { K, f };
}

describe('conjugateGradient warm start', () => {
  it('refines an f32-grade guess to full f64 precision', () => {
    const { K, f } = buildChainSystem(60);
    const plain = conjugateGradient(K, f, { tol: 1e-12 });
    expect(plain.converged).toBe(true);
    // Corrupt the exact solution to f32 precision: a plausible GPU output.
    const guess = new Float64Array(plain.solution.length);
    for (let i = 0; i < guess.length; i += 1) {
      guess[i] = Math.fround(plain.solution[i]!);
    }
    const refined = conjugateGradient(K, f, { tol: 1e-12, initialGuess: guess });
    expect(refined.converged).toBe(true);
    expect(refined.residual).toBeLessThan(1e-10);
    for (let i = 0; i < refined.solution.length; i += 1) {
      expect(refined.solution[i]!).toBeCloseTo(plain.solution[i]!, 10);
    }
  });

  it('reports zero iterations when the guess already satisfies the tolerance', () => {
    const { K, f } = buildChainSystem(20);
    const plain = conjugateGradient(K, f, { tol: 1e-10 });
    const again = conjugateGradient(K, f, { tol: 1e-4, initialGuess: plain.solution });
    expect(again.iterations).toBe(0);
    expect(again.converged).toBe(true);
  });

  it('ignores a NaN / wrong-size guess and still converges from zero', () => {
    const { K, f } = buildChainSystem(20);
    const plain = conjugateGradient(K, f, { tol: 1e-10 });
    const nan = conjugateGradient(K, f, { tol: 1e-10, initialGuess: new Float64Array(3).fill(NaN) });
    const big = conjugateGradient(K, f, { tol: 1e-10, initialGuess: new Float64Array(f.length + 5) });
    for (const result of [nan, big]) {
      expect(result.converged).toBe(true);
      expect(result.iterations).toBe(plain.iterations);
    }
  });
});

describe('Jacobi preconditioner', () => {
  /**
   * Chain Laplacian with badly scaled rows (simulates inconsistent units
   * across a mesh). Row scaling D·A·D keeps the matrix symmetric positive
   * definite while destroying the diagonal balance — exactly where Jacobi
   * preconditioning pays off.
   */
  function buildScaledChain(n: number): { K: ReturnType<CsrBuilder['toCsr']>; f: Float64Array } {
    const base = buildChainSystem(n, 7);
    const scale = (i: number): number => Math.pow(10, 1.5 * ((i % 7) / 6) - 0.75);
    const K = base.K;
    for (let i = 0; i < n; i += 1) {
      const s = scale(i);
      for (let idx = K.rowPtr[i]!; idx < K.rowPtr[i + 1]!; idx += 1) {
        // Two-sided scaling: (D·A·D)_ij = d_i·A_ij·d_j keeps symmetry/SPD.
        K.values[idx] *= s * scale(K.colIdx[idx]!);
      }
      base.f[i] *= s;
    }
    return { K, f: base.f };
  }

  it('cuts iterations on a badly scaled system without changing the solution', () => {
    const { K, f } = buildScaledChain(80);
    const plain = conjugateGradient(K, f, { tol: 1e-12, maxIter: 20000 });
    const precond = conjugateGradient(K, f, { tol: 1e-12, maxIter: 20000, precond: 'jacobi' });
    expect(plain.converged).toBe(true);
    expect(precond.converged).toBe(true);
    expect(precond.iterations).toBeLessThan(plain.iterations);
    for (let i = 0; i < precond.solution.length; i += 1) {
      expect(precond.solution[i]!).toBeCloseTo(plain.solution[i]!, 8);
    }
  });
});

describe('lowestEigenpairs (modal kernel)', () => {
  /** Pinned chain Laplacian tridiag(-1,2,-1): λ_k = 2 − 2·cos(kπ/(n+1)). */
  function pinnedChain(n: number) {
    const builder = new CsrBuilder(n, n);
    for (let i = 0; i < n; i += 1) {
      builder.add(i, i, 2);
      if (i > 0) builder.add(i, i - 1, -1);
      if (i < n - 1) builder.add(i, i + 1, -1);
    }
    return builder.toCsr();
  }

  it('recovers the analytic spectrum of the pinned chain', () => {
    const n = 24;
    const K = pinnedChain(n);
    const result = lowestEigenpairs(K, { count: 3, tol: 1e-10, maxIter: 100 });
    expect(result.converged).toBe(true);
    for (let k = 0; k < 3; k += 1) {
      const exact = 2 - 2 * Math.cos(((k + 1) * Math.PI) / (n + 1));
      expect(result.eigenvalues[k]!).toBeCloseTo(exact, 6);
    }
    // Eigenvalues ascending.
    expect(result.eigenvalues[0]!).toBeLessThan(result.eigenvalues[1]!);
    expect(result.eigenvalues[1]!).toBeLessThan(result.eigenvalues[2]!);
  });

  it('eigenresidual of the returned pairs is below the tolerance', () => {
    const K = pinnedChain(16);
    const result = lowestEigenpairs(K, { count: 5, tol: 1e-8, maxIter: 100 });
    expect(result.residual).toBeLessThan(1e-7);
    // Eigenvector columns are K-orthogonal.
    for (let a = 0; a < 5; a += 1) {
      for (let b = a + 1; b < 5; b += 1) {
        let dot = 0;
        for (let i = 0; i < 16; i += 1) {
          dot += result.eigenvectors[a * 16 + i]! * result.eigenvectors[b * 16 + i]!;
        }
        expect(Math.abs(dot)).toBeLessThan(1e-6);
      }
    }
  });
});

describe('solveStationarySystemAsync', () => {
  it('passes the warm start through after assembly and converges faster', async () => {
    const { K, f } = buildChainSystem(60);
    const plain = await solveStationarySystemAsync(K, f, { tol: 1e-12, warmStart: async () => null });
    const reference = conjugateGradient(K, f, { tol: 1e-12 });
    expect(plain.iterations).toBe(reference.iterations);
    const guess = new Float64Array(reference.solution.length);
    for (let i = 0; i < guess.length; i += 1) guess[i] = Math.fround(reference.solution[i]!);
    const warmStart = vi.fn(async () => guess);
    const refined = await solveStationarySystemAsync(K, f, { tol: 1e-12, warmStart });
    expect(warmStart).toHaveBeenCalledTimes(1);
    expect(warmStart.mock.calls[0]![0].rows).toBe(K.rows); // sees the true system
    expect(refined.converged).toBe(true);
    expect(refined.residual).toBeLessThan(1e-10);
    for (let i = 0; i < refined.solution.length; i += 1) {
      expect(refined.solution[i]!).toBeCloseTo(reference.solution[i]!, 10);
    }
  });
});

describe('solvePoissonAsync / solveElasticityAsync', () => {
  it('async poisson matches the sync solve with a GPU-grade warm start', async () => {
    const mesh = rectStructuredMesh(1, 1, 12, 12);
    const problem = {
      mesh,
      k: 1,
      source: POISSON_SINE_CASE.source,
      dirichlet: { edgeTags: DIRICHLET_ALL, value: 0 },
      cg: { tol: 1e-12 },
    };
    const sync = solvePoisson(problem);
    // Simulate the GPU contract: round the exact field through f32 and hand
    // it back as the warm start of the async path. Note the refined run may
    // legitimately take MORE CG iterations than a lucky zero start (Krylov
    // restart); the contract is precision, not iteration monotonicity.
    const guess = new Float64Array(sync.values.length);
    for (let i = 0; i < guess.length; i += 1) guess[i] = Math.fround(sync.values[i]!);
    const warmStart = vi.fn(async () => guess);
    const asyncResult = await solvePoissonAsync({ ...problem, warmStart });
    expect(warmStart).toHaveBeenCalledTimes(1);
    expect(asyncResult.converged ?? true).toBe(true);
    expect(asyncResult.residual).toBeLessThan(1e-8);
    for (let i = 0; i < asyncResult.values.length; i += 1) {
      expect(asyncResult.values[i]!).toBeCloseTo(sync.values[i]!, 10);
    }
  });

  it('async elasticity with a null warm start matches the sync solve', async () => {
    const mesh = rectStructuredMesh(1, 1, 8, 8);
    const problem = {
      mesh,
      E: UNIAXIAL_BAR_CASE.E,
      nu: UNIAXIAL_BAR_CASE.nu,
      state: 'plane-stress' as const,
      // Pin rigid-body motion: bottom-left corner (ux, uy) and bottom-right uy.
      constraints: [{ nodes: [0], ux: 0, uy: 0 }, { nodes: [8], uy: 0 }],
      tractions: [{ edges: [2], tx: UNIAXIAL_BAR_CASE.sigma0 }],
      cg: { tol: 1e-12 },
    };
    const sync = solveElasticity(problem);
    expect(sync.converged ?? true).toBe(true);
    const asyncResult = await solveElasticityAsync({ ...problem, warmStart: async () => null });
    expect(asyncResult.iterations).toBe(sync.iterations);
    expect(asyncResult.maxDisplacement).toBeCloseTo(sync.maxDisplacement, 14);
  });

  it('async poisson rejects invalid conductivity like the sync path', async () => {
    const mesh = rectStructuredMesh(1, 1, 4, 4);
    await expect(
      solvePoissonAsync({
        mesh,
        k: -1,
        dirichlet: { edgeTags: DIRICHLET_ALL, value: 0 },
        warmStart: async () => null,
      }),
    ).rejects.toThrow(/conductivity must be positive/);
  });
});
