// ==========================================================================
// FEM core — hybrid (GPU / WASM first, CPU fallback) linear solve.
//
// R2.3: the fast f32 GPU/WASM channel supplies an initial iterate; the f64
// CPU conjugate gradient then refines the residual until its own tolerance
// is met, so the returned solution keeps full CPU precision. A missing,
// failed or malformed GPU result degrades to a plain CPU CG solve.
//
// The function is async by design (the GPU channel is promise-based) and is
// intentionally separate from the synchronous `solveStationarySystem` /
// `conjugateGradient` entry points.
// ==========================================================================

import { CsrMatrix } from '../assemble/stiffness';
import { CgOptions, CgResult, conjugateGradient } from './cg';

export interface HybridSolveOptions {
  /** Fast channel; `null` or a throw means "use the CPU kernel". */
  gpuSolve?: (K: CsrMatrix, b: ArrayLike<number>) => Promise<{ solution: Float64Array } | null>;
  /** CPU refinement options (tolerance, preconditioner, iteration cap, ...). */
  cg?: CgOptions;
  /** Maximum CG refinement rounds (default 3); each round solves to `cg.tol`. */
  refineIterations?: number;
}

export interface HybridSolveResult {
  solution: Float64Array;
  backend: 'gpu' | 'cpu-fallback';
  /** Total CPU CG iterations across refinement rounds. */
  iterations: number;
  /** Final absolute residual ‖b − K·x‖. */
  residual: number;
}

/** Accept a warm start only when it has the right length and is all finite. */
function validWarmStart(solution: ArrayLike<number> | undefined, n: number): Float64Array | null {
  if (!solution || solution.length !== n) return null;
  for (let i = 0; i < n; i += 1) {
    if (!Number.isFinite(solution[i]!)) return null;
  }
  return Float64Array.from(solution);
}

/**
 * Solve `K·x = b` through the GPU/WASM channel with an f64 CPU refinement.
 *
 * Every GPU failure mode (no provider, `null` reply, rejection, malformed
 * solution) falls back to CPU CG from zero and reports `cpu-fallback`.
 * A usable GPU solution is used as the initial iterate, and refinement
 * rounds restart from the previous iterate until `cg.tol` is reached.
 */
export async function solveHybrid(
  K: CsrMatrix,
  b: ArrayLike<number>,
  options: HybridSolveOptions,
): Promise<HybridSolveResult> {
  let warm: Float64Array | null = null;
  if (options.gpuSolve !== undefined) {
    try {
      const reply = await options.gpuSolve(K, b);
      warm = reply ? validWarmStart(reply.solution, K.rows) : null;
    } catch {
      warm = null;
    }
  }

  const backend: HybridSolveResult['backend'] = warm !== null ? 'gpu' : 'cpu-fallback';
  const rounds = Math.max(1, Math.floor(options.refineIterations ?? 3));
  const cgOptions: CgOptions = { ...options.cg };
  if (warm !== null) cgOptions.initialGuess = warm;

  let result: CgResult | null = null;
  let iterations = 0;
  let guess: Float64Array | null = warm;
  for (let round = 0; round < rounds; round += 1) {
    if (guess !== null) cgOptions.initialGuess = guess;
    result = conjugateGradient(K, b, cgOptions);
    iterations += result.iterations;
    if (result.converged) break;
    guess = result.solution;
  }

  const final = result ?? conjugateGradient(K, b, cgOptions);
  return {
    solution: final.solution,
    backend,
    iterations,
    residual: final.residual,
  };
}
