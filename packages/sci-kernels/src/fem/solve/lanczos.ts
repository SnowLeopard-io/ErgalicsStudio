// ==========================================================================
// FEM core — Lanczos eigensolver for large sparse symmetric matrices.
//
// Builds a Krylov basis with the three-term recurrence, full
// reorthogonalization against every previous basis vector (two passes —
// cheap for moderate m, immune to the classic loss-of-orthogonality
// breakdown), and projects the operator onto the tridiagonal matrix T.
// Ritz pairs come from the small dense Jacobi eigensolver; convergence is
// measured on the relative eigenresidual ‖A·φ − θ·B·φ‖ / ‖A·φ‖.
//
// Two drivers share the core:
//   - lanczosEigenpairs(A):           standard problem A·φ = λ·φ (B = I);
//   - generalizedLanczosEigenpairs:   K·φ = λ·M·φ. The Lanczos operator is
//     B⁻¹A (self-adjoint in the B inner product), so each step applies K and
//     then solves M·z = K·v with the sparse LDLᵀ direct solver (factored
//     once). The basis is M-orthonormal and the Ritz vectors come out
//     M-normalized (φᵀ·M·φ = 1), the modal-analysis convention.
//
// Restart: when the requested count does not converge in one run, the next
// run starts from a random vector deflated against the best Ritz vectors of
// all previous cycles, and the Krylov dimension grows with every cycle
// (a fixed-size restart of a truncated space reproduces the same Ritz
// values — progress requires enlarging the space).
// ==========================================================================

import { CsrMatrix, csrMulVec } from '../assemble/stiffness';
import { ldltFactor, ldltSolve } from './direct';
import { jacobiEigen } from './eigen';
import type { EigenOptions, EigenResult } from './eigen';

interface LanczosOptions {
  count: number;
  tol: number;
  /** Maximum Krylov dimension of the first restart cycle. */
  maxDim?: number;
  /** Restart cycles (default 4). */
  maxRestarts?: number;
  seed: number;
}

interface LanczosRun {
  /** Ritz values ascending (length = m). */
  values: Float64Array;
  /** Ritz vectors, row-major n × m (row k matches values[k]). */
  vectors: Float64Array;
  m: number;
}

/**
 * Core Lanczos run. `applyA` computes A·x, `solveB` solves B·z = r (identity
 * for the standard problem), and `innerB` is the B inner product in which the
 * basis is orthonormal. The tridiagonal coefficients are the Euclidean
 * projections v_jᵀ·(A·v_j), which equal the B-inner-product projections of
 * the B⁻¹A operator.
 */
function lanczosRun(
  n: number,
  applyA: (x: ArrayLike<number>, out: Float64Array) => void,
  solveB: (r: ArrayLike<number>, out: Float64Array) => void,
  innerB: (a: ArrayLike<number>, b: ArrayLike<number>) => number,
  start: Float64Array,
  maxDim: number,
): LanczosRun {
  const basis = new Float64Array((maxDim + 1) * n);
  const alphas: number[] = [];
  const betas: number[] = [];
  const wRaw = new Float64Array(n); // A·v_j
  const w = new Float64Array(n); // B⁻¹·A·v_j, then the orthogonalized residual

  // Normalize the start vector in the B inner product.
  const nrm = Math.sqrt(innerB(start, start));
  for (let i = 0; i < n; i += 1) basis[i] = start[i]! / (nrm > 0 ? nrm : 1);

  let m = 0;
  for (let j = 0; j < maxDim; j += 1) {
    m = j + 1;
    const v = basis.subarray(j * n, (j + 1) * n);
    applyA(v, wRaw);
    let alpha = 0;
    for (let i = 0; i < n; i += 1) alpha += v[i]! * wRaw[i]!; // vᵀ·A·v (Euclidean)
    alphas.push(alpha);
    solveB(wRaw, w); // w = B⁻¹·A·v_j
    // w ← w − α·v_j − β·v_{j−1}, then full reorthogonalization (two passes).
    for (let i = 0; i < n; i += 1) w[i] = w[i]! - alpha * v[i]!;
    if (j > 0) {
      const beta = betas[j - 1]!;
      const vPrev = basis.subarray((j - 1) * n, j * n);
      for (let i = 0; i < n; i += 1) w[i] = w[i]! - beta * vPrev[i]!;
    }
    for (let pass = 0; pass < 2; pass += 1) {
      for (let q = 0; q < m; q += 1) {
        const vq = basis.subarray(q * n, (q + 1) * n);
        const dot = innerB(w, vq);
        for (let i = 0; i < n; i += 1) w[i] = w[i]! - dot * vq[i]!;
      }
    }
    // β_j = ‖w‖_B; tiny → invariant subspace, the Krylov space is exhausted.
    const wNorm = Math.sqrt(innerB(w, w));
    if (wNorm < 1e-10) break;
    betas.push(wNorm);
    const vNext = basis.subarray((j + 1) * n, (j + 2) * n);
    for (let i = 0; i < n; i += 1) vNext[i] = w[i]! / wNorm;
  }

  // Tridiagonal T (m × m) → dense symmetric eigenproblem.
  const T = new Float64Array(m * m);
  for (let j = 0; j < m; j += 1) {
    T[j * m + j] = alphas[j]!;
    if (j + 1 < m && j < betas.length) {
      T[j * m + (j + 1)] = betas[j]!;
      T[(j + 1) * m + j] = betas[j]!;
    }
  }
  const dense = jacobiEigen(T, m);
  const order = Array.from({ length: m }, (_, i) => i).sort(
    (a, b) => dense.values[a * m + a]! - dense.values[b * m + b]!,
  );
  const values = new Float64Array(m);
  const vectors = new Float64Array(n * m);
  for (let k = 0; k < m; k += 1) {
    const src = order[k]!;
    values[k] = dense.values[src * m + src]!;
    // Ritz vector = V · s (column src of the accumulated rotations).
    for (let row = 0; row < n; row += 1) {
      let dot = 0;
      for (let c = 0; c < m; c += 1) dot += dense.vectors[c * m + src]! * basis[c * n + row]!;
      vectors[k * n + row] = dot;
    }
  }
  return { values, vectors, m };
}

/** Deterministic LCG used for the start vectors. */
function makeRandom(seed: number): () => number {
  let s = seed | 0 || 1;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

/**
 * Driver with deflation restarts. `projectOut(vec, basis, count)` removes the
 * components of `vec` along the first `count` rows of `basis` in the B inner
 * product (the Ritz vectors are B-orthonormal).
 */
function lanczosDriver(
  n: number,
  applyA: (x: ArrayLike<number>, out: Float64Array) => void,
  solveB: (r: ArrayLike<number>, out: Float64Array) => void,
  innerB: (a: ArrayLike<number>, b: ArrayLike<number>) => number,
  projectOut: (vec: Float64Array, basis: ArrayLike<number>, count: number) => void,
  /** Right-hand side operator B of the residual A·φ − θ·B·φ (null = identity). */
  rhsOp: ((x: ArrayLike<number>, out: Float64Array) => void) | null,
  options: LanczosOptions,
): EigenResult {
  const { count, tol } = options;
  const baseDim = Math.min(n, Math.max(options.maxDim ?? 6 * count + 20, count + 4));
  const random = makeRandom(options.seed);
  const eigenvalues = new Float64Array(count);
  const eigenvectors = new Float64Array(n * count);
  const scratch = new Float64Array(n);
  const scratchB = rhsOp ? new Float64Array(n) : null;
  let accepted: ArrayLike<number> = new Float64Array(0);
  let acceptedCount = 0;
  let residual = Number.POSITIVE_INFINITY;
  let converged = false;
  let cycles = 0;

  const maxCycles = options.maxRestarts ?? 4;
  while (cycles < maxCycles && !converged) {
    cycles += 1;
    // Krylov dimension grows with each restart cycle (capped at n).
    const maxDim = Math.min(n, baseDim + (cycles - 1) * Math.max(10, baseDim));
    // Start vector: random, deflated against previous Ritz vectors.
    const start = new Float64Array(n);
    for (let i = 0; i < n; i += 1) start[i] = random() - 0.5;
    if (acceptedCount > 0) projectOut(start, accepted, acceptedCount);
    let nrm = Math.sqrt(innerB(start, start));
    if (nrm < 1e-8) {
      // Fully deflated (small space): fall back to a coordinate direction.
      start.fill(0);
      start[cycles % n] = 1;
      nrm = 1;
    }
    for (let i = 0; i < n; i += 1) start[i] = start[i]! / nrm;

    const run = lanczosRun(n, applyA, solveB, innerB, start, maxDim);
    // Accept the lowest Ritz pairs and compute their true residuals.
    const k = Math.min(count, run.m);
    residual = 0;
    for (let q = 0; q < k; q += 1) {
      const phi = run.vectors.subarray(q * n, (q + 1) * n);
      applyA(phi, scratch);
      // Residual A·φ − θ·B·φ: B = I (standard) or B = M (generalized).
      let bVec: ArrayLike<number> = phi;
      if (rhsOp && scratchB) {
        rhsOp(phi, scratchB);
        bVec = scratchB;
      }
      let num = 0;
      let den = 0;
      for (let i = 0; i < n; i += 1) {
        const d = scratch[i]! - run.values[q]! * bVec[i]!;
        num += d * d;
        den += scratch[i]! * scratch[i]!;
      }
      residual = Math.max(residual, Math.sqrt(num) / Math.sqrt(Math.max(den, Number.MIN_VALUE)));
      eigenvalues[q] = run.values[q]!;
      eigenvectors.set(phi, q * n);
    }
    converged = k === count && residual <= tol;
    if (!converged && run.m > acceptedCount) {
      accepted = run.vectors; // grow the deflation set with the new Ritz vectors
      acceptedCount = run.m;
    }
  }
  return { eigenvalues, eigenvectors, iterations: cycles, residual, converged };
}

/**
 * Lowest eigenpairs of a large sparse symmetric positive definite matrix via
 * Lanczos iteration with full reorthogonalization and deflation restarts.
 * `A` must be positive definite (constrain the system first — free-free
 * structures have a zero mode that Krylov methods cannot resolve without a
 * shift).
 */
export function lanczosEigenpairs(A: CsrMatrix, options: EigenOptions = {}): EigenResult {
  const n = A.rows;
  const count = Math.max(1, Math.min(options.count ?? 5, n));
  return lanczosDriver(
    n,
    (x, out) => csrMulVec(A, x, out),
    (r, out) => out.set(r), // B = I
    (a, b) => {
      let dot = 0;
      for (let i = 0; i < n; i += 1) dot += a[i]! * b[i]!;
      return dot;
    },
    (vec, basis, k) => {
      // Euclidean projection out of the Ritz vectors (rows of `basis`).
      for (let q = 0; q < k; q += 1) {
        let dot = 0;
        for (let i = 0; i < n; i += 1) dot += vec[i]! * basis[q * n + i]!;
        for (let i = 0; i < n; i += 1) vec[i] = vec[i]! - dot * basis[q * n + i]!;
      }
    },
    null, // B = I: the residual uses the Ritz vector itself
    { count, tol: options.tol ?? 1e-8, maxDim: options.maxDim, maxRestarts: options.maxRestarts, seed: options.seed ?? 42 },
  );
}

/**
 * Lowest generalized eigenpairs of (K, M): K·φ = λ·M·φ, both SPD, via
 * Lanczos with an M-orthonormal Krylov basis. Each step solves M·z = K·v
 * with the sparse LDLᵀ direct solver (M is factored once). Eigenvectors are
 * returned M-normalized (φᵀ·M·φ = 1). `K` must be positive definite.
 */
export function generalizedLanczosEigenpairs(
  K: CsrMatrix,
  M: CsrMatrix,
  options: EigenOptions = {},
): EigenResult {
  const n = K.rows;
  if (M.rows !== n) throw new Error('fem: K and M must have the same size for generalized eigen analysis');
  const count = Math.max(1, Math.min(options.count ?? 5, n));
  // Factor M once; every Lanczos step reuses the factorization to solve
  // M·z = K·v (the B⁻¹A operator of the M-inner-product Lanczos).
  const Mfac = ldltFactor(M, 'rcm');
  const kx = new Float64Array(n);
  // ldltSolve works in the factorization's permutation space: permute the RHS
  // in, solve, then unpermute so the operator stays M⁻¹ in original numbering.
  const permuted = new Float64Array(n);
  const solveM = (r: ArrayLike<number>): Float64Array => {
    for (let k = 0; k < n; k += 1) permuted[k] = r[Mfac.perm[k]!]!;
    const y = ldltSolve(Mfac, permuted);
    const z = new Float64Array(n);
    for (let k = 0; k < n; k += 1) z[Mfac.perm[k]!] = y[k]!;
    return z;
  };
  return lanczosDriver(
    n,
    (x, out) => csrMulVec(K, x, out),
    (r, out) => out.set(solveM(r)),
    (a, b) => {
      csrMulVec(M, b, kx);
      let dot = 0;
      for (let i = 0; i < n; i += 1) dot += a[i]! * kx[i]!;
      return dot;
    },
    (vec, basis, k) => {
      // M-inner-product projection out of the Ritz vectors.
      const phi = new Float64Array(n);
      for (let q = 0; q < k; q += 1) {
        for (let i = 0; i < n; i += 1) phi[i] = basis[q * n + i]!;
        csrMulVec(M, phi, kx);
        let dot = 0;
        for (let i = 0; i < n; i += 1) dot += vec[i]! * kx[i]!;
        for (let i = 0; i < n; i += 1) vec[i] = vec[i]! - dot * phi[i]!;
      }
    },
    (x, out) => csrMulVec(M, x, out), // residual right-hand side B = M
    { count, tol: options.tol ?? 1e-8, maxDim: options.maxDim, maxRestarts: options.maxRestarts, seed: options.seed ?? 42 },
  );
}
