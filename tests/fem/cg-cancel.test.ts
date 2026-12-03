// ==========================================================================
// CG cooperative cancellation + per-iteration convergence hooks
// ==========================================================================

import { describe, expect, it } from 'vitest';
import { csrFromTriplets } from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { CgCancelledError, conjugateGradient } from '@ergalics/sci-kernels/fem/solve/cg';

/** 2×2 SPD test matrix [[4,1],[1,3]]. */
function smallSystem(): { A: ReturnType<typeof csrFromTriplets>; b: Float64Array } {
  const row = Int32Array.from([0, 0, 1, 1]);
  const col = Int32Array.from([0, 1, 0, 1]);
  const val = Float64Array.from([4, 1, 1, 3]);
  const A = csrFromTriplets(2, 2, row, col, val);
  return { A, b: Float64Array.from([1, 1]) };
}

describe('CG cancellation and convergence hooks', () => {
  it('throws CgCancelledError when shouldCancel fires', () => {
    const { A, b } = smallSystem();
    expect(() =>
      conjugateGradient(A, b, { tol: 1e-12, maxIter: 100, shouldCancel: () => true }),
    ).toThrow(CgCancelledError);
  });

  it('never cancels when the probe stays false', () => {
    const { A, b } = smallSystem();
    const result = conjugateGradient(A, b, { tol: 1e-12, maxIter: 100, shouldCancel: () => false });
    expect(result.converged).toBe(true);
  });

  it('reports decreasing relative residuals through onIteration', () => {
    const { A, b } = smallSystem();
    const trace: Array<[number, number]> = [];
    const result = conjugateGradient(A, b, {
      tol: 1e-12,
      maxIter: 100,
      onIteration: (iteration, relativeResidual) => trace.push([iteration, relativeResidual]),
    });
    expect(result.converged).toBe(true);
    expect(trace.length).toBe(result.iterations);
    expect(trace[0]![0]).toBe(1);
    // Relative residual must be monotonically non-increasing for CG.
    for (let i = 1; i < trace.length; i += 1) {
      expect(trace[i]![1]).toBeLessThanOrEqual(trace[i - 1]![1]! + 1e-15);
    }
  });
});
