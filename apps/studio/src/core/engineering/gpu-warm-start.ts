// ==========================================================================
// GPU warm-start bridge for the FEM stationary solvers.
//
// Contract (mirrors the native solver.rs precision note): the GPU runs one
// f32 CG solve to produce an initial iterate; the f64 CPU kernel then
// refines the correction, so reported results keep full CPU precision.
// Every failure mode (small system, no WebGPU, CI stub, GPU error,
// non-converged f32 run) degrades to `null` = "start CG from zero".
// ==========================================================================

import { gpuCgSolve, gpuSparseAvailable } from '../gpu-sparse';
import { getGpuBackend, initGpu } from '../gpu';
import type { WarmStartProvider } from '@ergalics/sci-kernels/fem/solve/stationary';
import type { CsrMatrix } from '@ergalics/sci-kernels/fem/assemble/stiffness';

/**
 * Minimum system size before the GPU round trip (upload + f32 solve +
 * readback) pays for itself. Below this, the f64 CPU CG is faster.
 */
export const GPU_WARM_START_MIN_DOFS = 10000;

/**
 * f32-appropriate relative residual for the GPU pre-solve. If the GPU run
 * does not reach it, the guess is discarded (the CPU kernel then just solves
 * from zero — never wrong, only unaccelerated).
 */
export const GPU_WARM_START_TOLERANCE = 1e-4;

/** Lazily-initialized provider singleton (settable for tests). */
let provider: WarmStartProvider | null = null;

/** Test hook: replace/restore the provider handed to the solve pipeline. */
export function __setGpuWarmStartProvider(next: WarmStartProvider | null): void {
  provider = next;
}

/** Test hook: inject a device for gpuCgSolve (tests fake the WebGPU device). */
let deviceOverride: GPUDevice | null = null;
export function __setGpuWarmStartDevice(device: GPUDevice | null): void {
  deviceOverride = device;
}

/** The warm-start provider wired into the engineering solve pipeline. */
export function getGpuWarmStartProvider(): WarmStartProvider | null {
  provider ??= createGpuWarmStartProvider();
  return provider;
}

/**
 * Build a warm-start provider that pre-solves the constrained system with
 * the f32 GPU CG and returns an f64 initial iterate (or `null`).
 */
export function createGpuWarmStartProvider(): WarmStartProvider {
  return async (K: CsrMatrix, f: Float64Array): Promise<Float64Array | null> => {
    try {
      if (K.rows < GPU_WARM_START_MIN_DOFS) return null;
      // The device lives per-thread: in a solve worker (or before boot.ts
      // initialized the main-thread device) acquire one lazily. In runtimes
      // without `navigator.gpu` this is a cheap feature check.
      if (!getGpuBackend().device && typeof navigator !== 'undefined' && 'gpu' in navigator) {
        await initGpu('auto');
      }
      if (!deviceOverride && !gpuSparseAvailable()) return null;
      const result = await gpuCgSolve(
        {
          rows: K.rows,
          cols: K.cols,
          rowPtr: Uint32Array.from(K.rowPtr),
          colIdx: Uint32Array.from(K.colIdx),
          values: Float32Array.from(K.values),
        },
        Float32Array.from(f),
        {
          tolerance: GPU_WARM_START_TOLERANCE,
          ...(deviceOverride ? { device: deviceOverride } : {}),
        },
      );
      if (!result || !result.converged) return null;
      return Float64Array.from(result.solution);
    } catch {
      // Any surprise must degrade to the plain CPU solve.
      return null;
    }
  };
}
