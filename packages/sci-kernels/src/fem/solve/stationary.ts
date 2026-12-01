// ==========================================================================
// FEM core — stationary (steady-state) solve driver.
// Thin, physics-agnostic orchestration: constrained CSR system in,
// converged CG solution + diagnostics out.
// ==========================================================================

import { CsrMatrix } from '../assemble/stiffness';
import { CgOptions, CgResult, conjugateGradient } from './cg';

export interface StationarySolveStats extends CgResult {
  /** System size (number of DOFs). */
  size: number;
  /** Number of nonzero entries of the constrained matrix. */
  nonzeros: number;
}

/**
 * Provider of an initial iterate for the stationary solve. Receives the
 * assembled constrained system so the caller can decide by problem size
 * whether to run a GPU pre-solve at all. Returns the guess (physical units)
 * or `null` to start CG from zero.
 */
export type WarmStartProvider = (
  K: CsrMatrix,
  f: Float64Array,
) => Promise<ArrayLike<number> | null>;

export interface StationaryAsyncOptions extends CgOptions {
  /** Optional GPU (or other fast) pre-solve producing the initial iterate. */
  warmStart?: WarmStartProvider;
}

/**
 * Solve the stationary system K·u = f with conjugate gradients and report
 * solver diagnostics alongside the solution.
 */
export function solveStationarySystem(K: CsrMatrix, f: Float64Array, options: CgOptions = {}): StationarySolveStats {
  const result = conjugateGradient(K, f, options);
  // Never hand a non-converged iterate to physics/post-processing: it would
  // be reported as a valid field with a plausible-looking range. Fail loudly.
  if (!result.converged) {
    throw new Error(
      `fem: stationary solve did not converge after ${result.iterations} iterations ` +
        `(residual ${result.residual}); check constraints, material constants or maxIter`,
    );
  }
  let nonzeros = 0;
  for (let i = 0; i < K.rows; i += 1) nonzeros += K.rowPtr[i + 1]! - K.rowPtr[i]!;
  return {
    ...result,
    size: K.rows,
    nonzeros,
  };
}

/**
 * Async stationary solve: optionally consult a warm-start provider (e.g. an
 * f32 GPU CG pre-solve) before running the f64 CPU refinement. The provider
 * runs after assembly, so it sees the true constrained system size; a `null`
 * or failed warm start degrades to the plain zero-start CG. Diagnostics are
 * identical to `solveStationarySystem`.
 */
export async function solveStationarySystemAsync(
  K: CsrMatrix,
  f: Float64Array,
  options: StationaryAsyncOptions = {},
): Promise<StationarySolveStats> {
  let initialGuess: ArrayLike<number> | undefined;
  if (options.warmStart) {
    const guess = await options.warmStart(K, f);
    if (guess) initialGuess = guess;
  }
  return solveStationarySystem(K, f, { ...options, initialGuess });
}
