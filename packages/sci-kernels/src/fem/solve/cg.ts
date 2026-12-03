// ==========================================================================
// FEM core — self-contained conjugate gradient solver for CSR matrices.
// (Deliberately independent of src/core/numerics: the FEM kernel ships its
// own tiny SPD solver so it stays a pure, dependency-free kernel.)
// ==========================================================================

import { CsrMatrix, csrMulVec } from '../assemble/stiffness';

export interface CgOptions {
  /** Relative residual tolerance ‖r‖ / ‖b‖ (default 1e-10). */
  tol?: number;
  /** Iteration cap (default min(10·n, 20000)). */
  maxIter?: number;
  /**
   * Preconditioner: `'none'` (default) or `'jacobi'` (diagonal scaling).
   * Jacobi cheaply cuts iteration counts on badly scaled multi-material
   * meshes at the cost of one extra vector recurrence.
   */
  precond?: 'none' | 'jacobi';
  /**
   * Custom SPD preconditioner: computes z = M⁻¹·r for the preconditioned
   * residual. Mutually exclusive with `precond: 'jacobi'` (jacobi wins only
   * when explicitly requested; a custom applier takes precedence over
   * `'none'`). Used by the geometric multigrid hierarchy; M⁻¹ must be
   * symmetric positive definite for CG to remain valid.
   */
  precondApply?: (r: Float64Array) => Float64Array;
  /**
   * Initial iterate (physical units, length n). Enables the GPU warm-start
   * contract: a fast f32 GPU solve produces x0 and this f64 CG refines the
   * correction to full precision. A non-finite or wrongly sized guess is
   * ignored (zero start), never propagated into the result.
   */
  initialGuess?: ArrayLike<number>;
  /**
   * Cooperative cancellation probe, consulted once per iteration. When it
   * returns true the solver throws `CgCancelledError` (the partial iterate is
   * discarded) so interactive hosts can abort long solves deterministically.
   */
  shouldCancel?: () => boolean;
  /**
   * Per-iteration convergence hook: (iteration, relative residual ‖r‖/‖b‖).
   * Called after every update; hosts use it for live convergence readouts.
   */
  onIteration?: (iteration: number, relativeResidual: number) => void;
}

/** Thrown from `conjugateGradient` when `shouldCancel` fires mid-solve. */
export class CgCancelledError extends Error {
  constructor() {
    super('fem: CG solve cancelled');
    this.name = 'CgCancelledError';
  }
}

export interface CgResult {
  solution: Float64Array;
  iterations: number;
  /** Final absolute residual ‖b − A x‖. */
  residual: number;
  converged: boolean;
}

/**
 * Conjugate gradient on a symmetric positive definite CSR matrix, optional
 * Jacobi preconditioning and optional GPU warm start.
 */
export function conjugateGradient(A: CsrMatrix, b: ArrayLike<number>, options: CgOptions = {}): CgResult {
  const n = A.rows;
  const tol = options.tol ?? 1e-10;
  const maxIter = options.maxIter ?? Math.min(n * 10, 20000);
  const jacobi = options.precond === 'jacobi';
  const customPrecond = !jacobi && options.precondApply !== undefined ? options.precondApply : null;
  const x = new Float64Array(n);
  const r = new Float64Array(n);
  const p = new Float64Array(n);
  const Ap = new Float64Array(n);
  const z = jacobi || customPrecond ? new Float64Array(n) : null;
  // Diagonal of A for the Jacobi preconditioner (rows without an explicit
  // diagonal entry fall back to 1 = no scaling for that dof).
  const diag = jacobi ? new Float64Array(n).fill(1) : null;
  if (jacobi && diag) {
    for (let row = 0; row < n; row += 1) {
      for (let idx = A.rowPtr[row]!; idx < A.rowPtr[row + 1]!; idx += 1) {
        if (A.colIdx[idx] === row) {
          const d = A.values[idx]!;
          if (Number.isFinite(d) && d !== 0) diag[row] = d;
          break;
        }
      }
    }
  }

  // Preconditioner application: z = M⁻¹·r, returns rr = r·z for the PCG
  // recurrence. Handles jacobi scaling, a custom applier and the identity.
  const applyPrecond = (src: Float64Array, out: Float64Array): number => {
    let rr = 0;
    if (jacobi && diag) {
      for (let i = 0; i < n; i += 1) {
        out[i] = src[i]! / diag[i]!;
        rr += src[i]! * out[i]!;
      }
    } else if (customPrecond) {
      out.set(customPrecond(src));
      for (let i = 0; i < n; i += 1) rr += src[i]! * out[i]!;
    } else {
      out.set(src);
      for (let i = 0; i < n; i += 1) rr += src[i]! * src[i]!;
    }
    return rr;
  };

  // Scale the RHS by max|b| before taking norms. This keeps ‖b‖² from
  // overflowing (1e200²) or underflowing to zero (1e-200²), which would
  // otherwise report a converged but completely wrong zero solution.
  let bScale = 0;
  for (let i = 0; i < n; i += 1) {
    const value = b[i]!;
    if (!Number.isFinite(value)) {
      return { solution: x, iterations: 0, residual: Number.NaN, converged: false };
    }
    bScale = Math.max(bScale, Math.abs(value));
  }
  if (bScale === 0) {
    return { solution: x, iterations: 0, residual: 0, converged: true };
  }
  // Warm start: accept the provided initial iterate only when it is the right
  // size and entirely finite — anything else silently degrades to x0 = 0.
  const guess = options.initialGuess;
  const guessValid =
    guess !== undefined && guess.length === n && (() => {
      for (let i = 0; i < n; i += 1) {
        if (!Number.isFinite(guess[i]!)) return false;
      }
      return true;
    })();

  // r = b − A·x (x = 0 ⇒ r = b / bScale); with a warm start x0, r starts as
  // the residual of the guess and CG refines the correction from there.
  let bNorm = 0;
  if (guessValid) {
    for (let i = 0; i < n; i += 1) {
      x[i] = guess[i]! / bScale;
    }
    csrMulVec(A, x, Ap);
    for (let i = 0; i < n; i += 1) {
      const bi = b[i]! / bScale;
      r[i] = bi - Ap[i]!;
      bNorm += bi * bi;
    }
  } else {
    for (let i = 0; i < n; i += 1) {
      r[i] = b[i]! / bScale;
      bNorm += r[i]! * r[i]!;
    }
  }
  bNorm = Math.sqrt(bNorm);
  // p = z = M⁻¹ r (z = r when unpreconditioned); rr = r·z is the PCG
  // coefficient, while the convergence test always uses the true ‖r‖.
  let rn = 0;
  let rr: number;
  for (let i = 0; i < n; i += 1) rn += r[i]! * r[i]!;
  if (z) {
    rr = applyPrecond(r, z);
    p.set(z);
  } else {
    p.set(r);
    rr = rn;
  }

  let iterations = 0;
  let converged = Math.sqrt(rn) <= tol * bNorm;
  // Degenerate systems (e.g. zero-area elements) can poison the recurrence
  // with NaN/Inf: detect it before/after every update and fail fast through
  // the normal non-converged return instead of spinning to maxIter.
  const allFinite = (values: Float64Array): boolean => {
    for (let i = 0; i < values.length; i += 1) {
      if (!Number.isFinite(values[i]!)) return false;
    }
    return true;
  };
  let valid = allFinite(x) && allFinite(r) && allFinite(p);
  while (!converged && iterations < maxIter && valid) {
    if (options.shouldCancel?.()) throw new CgCancelledError();
    csrMulVec(A, p, Ap);
    let pAp = 0;
    for (let i = 0; i < n; i += 1) pAp += p[i]! * Ap[i]!;
    if (pAp === 0) break; // breakdown (singular or inconsistent system)
    const alpha = rr / pAp;
    for (let i = 0; i < n; i += 1) {
      x[i] = x[i]! + alpha * p[i]!;
      r[i] = r[i]! - alpha * Ap[i]!;
    }
    let rnNew = 0;
    let rrNew: number;
    for (let i = 0; i < n; i += 1) rnNew += r[i]! * r[i]!;
    if (z) {
      rrNew = applyPrecond(r, z);
    } else {
      rrNew = rnNew;
    }
    const beta = rrNew / rr;
    for (let i = 0; i < n; i += 1) p[i] = (z ? z[i]! : r[i]!) + beta * p[i]!;
    rr = rrNew;
    rn = rnNew;
    iterations += 1;
    options.onIteration?.(iterations, Math.sqrt(rn) / bNorm);
    converged = Math.sqrt(rn) <= tol * bNorm;
    valid = allFinite(x) && allFinite(r) && allFinite(p);
  }
  if (!valid) {
    // Broken iterate: the true residual is meaningless (NaN) — report failure.
    const broken = new Float64Array(n);
    for (let i = 0; i < n; i += 1) broken[i] = x[i]! * bScale;
    return { solution: broken, iterations, residual: Number.NaN, converged: false };
  }
  // Undo the RHS scaling: x is the solution of A·y = b/bScale, so the
  // physical solution is bScale·y and the true residual is bScale·‖r_scaled‖.
  const solution = new Float64Array(n);
  for (let i = 0; i < n; i += 1) solution[i] = x[i]! * bScale;
  csrMulVec(A, x, Ap);
  let res = 0;
  for (let i = 0; i < n; i += 1) {
    const d = b[i]! / bScale - Ap[i]!;
    res += d * d;
  }
  return { solution, iterations, residual: Math.sqrt(res) * bScale, converged };
}
