// ==========================================================================
// FEM core — modal analysis kernel (basic version).
//
// Lowest eigenpairs of a symmetric positive definite CSR matrix via
// simultaneous inverse iteration with Rayleigh–Ritz projection:
//
//   K·Φ = M-ish?  No — the STANDARD problem K·φ = λ·φ. For structural
//   modal analysis on a *constrained* stiffness matrix this is the
//   ω²-per-unit-mass spectrum; a generalized (K, M) driver is a follow-up.
//
// Each outer iteration solves K·Y = X column-wise with the existing f64 CG
// kernel, re-orthonormalizes, and rotates the subspace with the small dense
// symmetric eigenproblem of the projected K (Jacobi sweeps). Convergence is
// measured on the relative eigenresidual ‖K·φ − λ·φ‖ / ‖K·φ‖.
// ==========================================================================

import { CsrMatrix, csrMulVec } from '../assemble/stiffness';
import { conjugateGradient } from './cg';

export interface EigenOptions {
  /** Number of lowest eigenpairs requested (default 5). */
  count?: number;
  /** Relative eigenresidual target (default 1e-8). */
  tol?: number;
  /** Outer iteration cap (default 200). */
  maxIter?: number;
  /** CG tolerance for the inner inverse solves (default 1e-12). */
  cgTol?: number;
  /** Deterministic start basis seed (default 42). */
  seed?: number;
  /** Lanczos only: maximum Krylov dimension per restart cycle. */
  maxDim?: number;
  /** Lanczos only: restart cycles (default 4). */
  maxRestarts?: number;
}

export interface EigenResult {
  /** Eigenvalues ascending (length = requested count). */
  eigenvalues: Float64Array;
  /** Eigenvectors, column k matches eigenvalues[k] (n × count, row-major). */
  eigenvectors: Float64Array;
  iterations: number;
  /** Largest relative eigenresidual across the returned pairs. */
  residual: number;
  converged: boolean;
}

/**
 * Lowest eigenpairs of an SPD CSR matrix. K must be positive definite —
 * constrain the system first (free-free structures have a zero mode that
 * inverse iteration cannot resolve).
 */
export function lowestEigenpairs(K: CsrMatrix, options: EigenOptions = {}): EigenResult {
  const n = K.rows;
  const count = Math.max(1, Math.min(options.count ?? 5, n));
  const tol = options.tol ?? 1e-8;
  const maxIter = options.maxIter ?? 200;
  const cgTol = options.cgTol ?? 1e-12;
  // Extra subspace dimensions accelerate the small-λ convergence.
  const p = Math.min(n, count + 3);

  // Deterministic random orthonormal start basis (fixed-seed LCG).
  let s = (options.seed ?? 42) | 0 || 1;
  const random = (): number => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  let X = new Float64Array(n * p);
  for (let i = 0; i < X.length; i += 1) X[i] = random() - 0.5;
  X = orthonormalize(X, n, p);

  const scratch = new Float64Array(n);
  const eigenvalues = new Float64Array(count);
  const eigenvectors = new Float64Array(n * count);
  let iterations = 0;
  let residual = Number.POSITIVE_INFINITY;
  let converged = false;

  for (let iter = 0; iter < maxIter && !converged; iter += 1) {
    iterations += 1;
    // Inverse iteration: solve K·Y = X column-wise with CG.
    const Y = new Float64Array(n * p);
    for (let col = 0; col < p; col += 1) {
      const b = X.subarray(col * n, (col + 1) * n);
      const result = conjugateGradient(K, b, { tol: cgTol, maxIter: 4 * n + 1000 });
      Y.set(result.converged ? result.solution : b, col * n);
    }
    X = orthonormalize(Y, n, p);

    // Rayleigh–Ritz on the subspace: A_s = Xᵀ·K·X (p × p, symmetric).
    const As = new Float64Array(p * p);
    const KX = new Float64Array(n * p);
    for (let col = 0; col < p; col += 1) {
      csrMulVec(K, X.subarray(col * n, (col + 1) * n), scratch);
      KX.set(scratch, col * n);
    }
    for (let i = 0; i < p; i += 1) {
      for (let j = i; j < p; j += 1) {
        let dot = 0;
        for (let k = 0; k < n; k += 1) dot += X[i * n + k]! * KX[j * n + k]!;
        As[i * p + j] = dot;
        As[j * p + i] = dot;
      }
    }
    const dense = jacobiEigen(As, p);
    // Sort the DIAGONAL (the Ritz values) ascending.
    const order = Array.from({ length: p }, (_, i) => i).sort(
      (a, b) => dense.values[a * p + a]! - dense.values[b * p + b]!,
    );
    for (let k = 0; k < count; k += 1) {
      const src = order[k]!;
      eigenvalues[k] = dense.values[src * p + src]!;
        // Eigenvector k of A is column k of the accumulated rotation V.
        for (let row = 0; row < n; row += 1) {
          let dot = 0;
          for (let c = 0; c < p; c += 1) dot += dense.vectors[c * p + src]! * X[c * n + row]!;
          eigenvectors[k * n + row] = dot;
        }
    }
    // Largest relative eigenresidual over the requested pairs.
    residual = 0;
    for (let k = 0; k < count; k += 1) {
      const phi = eigenvectors.subarray(k * n, (k + 1) * n);
      csrMulVec(K, phi, scratch);
      let num = 0;
      let den = 0;
      for (let i = 0; i < n; i += 1) {
        const d = scratch[i]! - eigenvalues[k]! * phi[i]!;
        num += d * d;
        den += scratch[i]! * scratch[i]!;
      }
      residual = Math.max(residual, Math.sqrt(num) / Math.sqrt(Math.max(den, Number.MIN_VALUE)));
    }
    converged = residual <= tol;
  }

  return { eigenvalues, eigenvectors, iterations, residual, converged };
}

// ==========================================================================
// Generalized modal analysis: K·φ = λ·M·φ with M symmetric positive definite.
//
// Same simultaneous-inverse-iteration + Rayleigh–Ritz machinery as the
// standard driver, but every inner solve becomes K·Y = M·X and the subspace
// basis is M-orthonormalized. Because the Ritz basis X satisfies XᵀM X = I,
// the projected problem is the standard symmetric eigenproblem of XᵀKX, whose
// Ritz values are the generalized eigenvalues λ = ω² (structural modal
// analysis: K stiffness, M mass).
// ==========================================================================

export interface GeneralizedEigenOptions extends EigenOptions {
  /** CG tolerance for the inner K-solve (default 1e-12). */
  cgTol?: number;
}

/**
 * Lowest generalized eigenpairs of (K, M): K·φ = λ·M·φ, both SPD. `K` must be
 * constrained (positive definite — free-free structures have a zero mode that
 * inverse iteration cannot resolve). Eigenvectors are returned M-normalized
 * (φᵀ·M·φ = 1), which is the modal-analysis mass-normalization convention.
 */
export function generalizedEigenpairs(
  K: CsrMatrix,
  M: CsrMatrix,
  options: GeneralizedEigenOptions = {},
): EigenResult {
  const n = K.rows;
  if (M.rows !== n) throw new Error('fem: K and M must have the same size for generalized eigen analysis');
  const count = Math.max(1, Math.min(options.count ?? 5, n));
  const tol = options.tol ?? 1e-8;
  const maxIter = options.maxIter ?? 200;
  const cgTol = options.cgTol ?? 1e-12;
  const p = Math.min(n, count + 3);

  let s = (options.seed ?? 42) | 0 || 1;
  const random = (): number => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  let X = new Float64Array(n * p);
  for (let i = 0; i < X.length; i += 1) X[i] = random() - 0.5;
  X = orthonormalizeM(X, M, n, p);

  const scratch = new Float64Array(n);
  const mx = new Float64Array(n);
  const eigenvalues = new Float64Array(count);
  const eigenvectors = new Float64Array(n * count);
  let iterations = 0;
  let residual = Number.POSITIVE_INFINITY;
  let converged = false;

  for (let iter = 0; iter < maxIter && !converged; iter += 1) {
    iterations += 1;
    // Generalized inverse iteration: solve K·Y = M·X column-wise.
    const Y = new Float64Array(n * p);
    for (let col = 0; col < p; col += 1) {
      const x = X.subarray(col * n, (col + 1) * n);
      csrMulVec(M, x, mx);
      const result = conjugateGradient(K, mx, { tol: cgTol, maxIter: 4 * n + 1000 });
      // Fall back to the previous M·X direction when a column fails to solve.
      Y.set(result.converged ? result.solution : mx, col * n);
    }
    X = orthonormalizeM(Y, M, n, p);

    // Projected operator: A_s = Xᵀ·K·X (p × p, symmetric).
    const As = new Float64Array(p * p);
    const KX = new Float64Array(n * p);
    for (let col = 0; col < p; col += 1) {
      csrMulVec(K, X.subarray(col * n, (col + 1) * n), scratch);
      KX.set(scratch, col * n);
    }
    for (let i = 0; i < p; i += 1) {
      for (let j = i; j < p; j += 1) {
        let dot = 0;
        for (let k = 0; k < n; k += 1) dot += X[i * n + k]! * KX[j * n + k]!;
        As[i * p + j] = dot;
        As[j * p + i] = dot;
      }
    }
    const dense = jacobiEigen(As, p);
    const order = Array.from({ length: p }, (_, i) => i).sort(
      (a, b) => dense.values[a * p + a]! - dense.values[b * p + b]!,
    );
    for (let k = 0; k < count; k += 1) {
      const src = order[k]!;
      eigenvalues[k] = dense.values[src * p + src]!;
      for (let row = 0; row < n; row += 1) {
        let dot = 0;
        for (let c = 0; c < p; c += 1) dot += dense.vectors[c * p + src]! * X[c * n + row]!;
        eigenvectors[k * n + row] = dot;
      }
      // Re-normalize in the M inner product (numerical drift over iterations).
      const phi = eigenvectors.subarray(k * n, (k + 1) * n);
      csrMulVec(M, phi, scratch);
      let norm2 = 0;
      for (let i = 0; i < n; i += 1) norm2 += phi[i]! * scratch[i]!;
      const inv = norm2 > 0 ? 1 / Math.sqrt(norm2) : 1;
      for (let i = 0; i < n; i += 1) phi[i] = phi[i]! * inv;
    }
    // Relative generalized eigenresidual ‖K·φ − λ·M·φ‖ / ‖K·φ‖.
    residual = 0;
    for (let k = 0; k < count; k += 1) {
      const phi = eigenvectors.subarray(k * n, (k + 1) * n);
      csrMulVec(K, phi, scratch);
      csrMulVec(M, phi, mx);
      let num = 0;
      let den = 0;
      for (let i = 0; i < n; i += 1) {
        const d = scratch[i]! - eigenvalues[k]! * mx[i]!;
        num += d * d;
        den += scratch[i]! * scratch[i]!;
      }
      residual = Math.max(residual, Math.sqrt(num) / Math.sqrt(Math.max(den, Number.MIN_VALUE)));
    }
    converged = residual <= tol;
  }

  return { eigenvalues, eigenvectors, iterations, residual, converged };
}

/**
 * M-orthonormalize p column vectors (row-major n×p) with the M inner product
 * ⟨a, b⟩_M = aᵀ·M·b (modified Gram–Schmidt, two passes for stability).
 */
function orthonormalizeM(X: Float64Array, M: CsrMatrix, n: number, p: number): Float64Array {
  const col = new Float64Array(n);
  const prev = new Float64Array(n);
  for (let c = 0; c < p; c += 1) {
    // Two re-orthogonalization passes remove the loss of M-orthogonality.
    for (let pass = 0; pass < 2; pass += 1) {
      for (let q = 0; q < c; q += 1) {
        // dot = <X_c, X_q>_M = X_cᵀ · (M·X_q)
        for (let r = 0; r < n; r += 1) prev[r] = X[q * n + r]!;
        csrMulVec(M, prev, col);
        let dot = 0;
        for (let r = 0; r < n; r += 1) dot += X[c * n + r]! * col[r]!;
        for (let r = 0; r < n; r += 1) X[c * n + r] = X[c * n + r]! - dot * prev[r]!;
      }
    }
    for (let r = 0; r < n; r += 1) col[r] = X[c * n + r]!;
    // norm² = X_cᵀ·M·X_c
    const tmp = new Float64Array(n);
    csrMulVec(M, col, tmp);
    let norm2 = 0;
    for (let r = 0; r < n; r += 1) norm2 += col[r]! * tmp[r]!;
    if (norm2 < 1e-24) {
      // Degenerate column: replace with a fixed unit vector e_c.
      X.fill(0, c * n, (c + 1) * n);
      X[c * n + (c % n)] = 1;
    } else {
      const inv = 1 / Math.sqrt(norm2);
      for (let r = 0; r < n; r += 1) X[c * n + r] = X[c * n + r]! * inv;
    }
  }
  return X;
}

/** Modified Gram–Schmidt orthonormalization of p column vectors (row-major n×p). */
function orthonormalize(X: Float64Array, n: number, p: number): Float64Array {
  for (let col = 0; col < p; col += 1) {
    for (let prev = 0; prev < col; prev += 1) {
      let dot = 0;
      for (let row = 0; row < n; row += 1) dot += X[col * n + row]! * X[prev * n + row]!;
      for (let row = 0; row < n; row += 1) X[col * n + row] = X[col * n + row]! - dot * X[prev * n + row]!;
    }
    let norm = 0;
    for (let row = 0; row < n; row += 1) norm += X[col * n + row]! * X[col * n + row]!;
    norm = Math.sqrt(norm);
    if (norm < 1e-12) {
      // Degenerate column: replace with a fixed unit vector e_col.
      X.fill(0, col * n, (col + 1) * n);
      X[col * n + (col % n)] = 1;
    } else {
      for (let row = 0; row < n; row += 1) X[col * n + row] = X[col * n + row]! / norm;
    }
  }
  return X;
}

/**
 * Symmetric dense eigensolver via cyclic Jacobi rotations. Returns
 * unsorted eigenvalues with eigenvectors as COLUMNS (vectors[k*p + c] is
 * the c-th component of the k-th eigenvector). Exported for reuse by the
 * Lanczos solver (solve/lanczos.ts).
 */
export function jacobiEigen(A: Float64Array, p: number): { values: Float64Array; vectors: Float64Array } {
  const vectors = new Float64Array(p * p);
  for (let i = 0; i < p; i += 1) vectors[i * p + i] = 1;
  const values = Float64Array.from(A);
  for (let sweep = 0; sweep < 50; sweep += 1) {
    let off = 0;
    for (let i = 0; i < p; i += 1) {
      for (let j = i + 1; j < p; j += 1) off += values[i * p + j]! * values[i * p + j]!;
    }
    if (off < 1e-30) break;
    for (let i = 0; i < p; i += 1) {
      for (let j = i + 1; j < p; j += 1) {
        const aij = values[i * p + j]!;
        if (Math.abs(aij) < 1e-300) continue;
        const theta = (values[j * p + j]! - values[i * p + i]!) / (2 * aij);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const sn = t * c;
        for (let k = 0; k < p; k += 1) {
          const aik = values[i * p + k]!;
          const ajk = values[j * p + k]!;
          values[i * p + k] = c * aik - sn * ajk;
          values[j * p + k] = sn * aik + c * ajk;
        }
        for (let k = 0; k < p; k += 1) {
          const aki = values[k * p + i]!;
          const akj = values[k * p + j]!;
          values[k * p + i] = c * aki - sn * akj;
          values[k * p + j] = sn * aki + c * akj;
        }
        for (let k = 0; k < p; k += 1) {
          const vki = vectors[k * p + i]!;
          const vkj = vectors[k * p + j]!;
          vectors[k * p + i] = c * vki - sn * vkj;
          vectors[k * p + j] = sn * vki + c * vkj;
        }
      }
    }
  }
  // Symmetrize numerical drift.
  for (let i = 0; i < p; i += 1) {
    for (let j = i + 1; j < p; j += 1) {
      const avg = (values[i * p + j]! + values[j * p + i]!) / 2;
      values[i * p + j] = avg;
      values[j * p + i] = avg;
    }
  }
  return { values, vectors };
}
