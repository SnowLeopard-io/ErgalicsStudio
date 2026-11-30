// ==========================================================================
// GPU sparse conjugate-gradient facade.
//
// Bridges the native-core sparse layer (`GpuCsrMatrix` / 
// `GpuConjugateGradient`, f32) into the studio compute surface. The
// orchestration prefers the WASM module when it carries the sparse symbols
// (production `build:wasm` output) and a live WebGPU device; every other
// environment returns `null` so callers fall back to the f64 CPU kernel.
//
// Precision contract (mirrors solver.rs): the GPU solve is f32 with
// max-|b| RHS scaling; for f64-grade results use the returned solution as
// the first guess of a CPU iterative-refinement round.
// ==========================================================================

import { logger } from '@ergalics/plugin-sdk';
import { getGpuBackend } from './gpu';
import { getWasm, loadWasm } from './wasm';

export interface GpuCsrInput {
  rows: number;
  cols: number;
  /** Length rows+1. */
  rowPtr: Uint32Array;
  colIdx: Uint32Array;
  values: Float32Array;
}

export interface GpuCgOptions {
  /** Relative residual tolerance (default 1e-6 — f32-appropriate). */
  tolerance?: number;
  /** Iteration cap (default 20000). */
  maxIterations?: number;
  /** Device override (tests inject a fake; defaults to the live backend). */
  device?: GPUDevice;
}

export interface GpuCgSolveResult {
  solution: Float32Array;
  iterations: number;
  residual: number;
  converged: boolean;
}

/**
 * Solve `A·x = b` on the GPU. Returns `null` when the sparse surface is
 * unavailable (CI stub, no WebGPU device, no WASM module) — callers must
 * treat that as "use the CPU kernel", never as an error.
 */
export async function gpuCgSolve(
  matrix: GpuCsrInput,
  b: Float32Array,
  options: GpuCgOptions = {},
): Promise<GpuCgSolveResult | null> {
  // Self-priming: boot.ts loads the module eagerly, but a facade call before
  // that (or in tests) still gets a module via the shared loader promise.
  const wasm = getWasm() ?? (await loadWasm());
  const CsrCtor = wasm?.GpuCsrMatrix;
  const SolverCtor = wasm?.GpuConjugateGradient;
  const device = options.device ?? getGpuBackend().device;
  if (!CsrCtor || !SolverCtor || !device) return null;
  if (b.length !== matrix.rows) return null;
  if (matrix.rowPtr.length !== matrix.rows + 1) return null;
  if (matrix.colIdx.length !== matrix.values.length) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const csr = new CsrCtor(
      device,
      matrix.rows,
      matrix.cols,
      matrix.rowPtr,
      matrix.colIdx,
      matrix.values,
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const solver = new SolverCtor(csr, b);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result = await solver.solve(
        options.tolerance ?? 1e-6,
        options.maxIterations ?? 20000,
      );
      return {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        solution: result.solution(),
        iterations: result.iterations,
        residual: result.residual,
        converged: result.converged,
      };
    } finally {
      try {
        solver.free();
      } catch {
        /* double-free guard */
      }
    }
  } catch (err) {
    // Any GPU-side failure (validation, OOM, lost device) must degrade to
    // the CPU kernel, never fail the computation.
    logger.warn('gpu-sparse', 'GPU CG solve failed; caller should fall back to CPU', err);
    return null;
  }
}

/** True when the sparse GPU surface is present (native build + live device). */
export function gpuSparseAvailable(): boolean {
  const wasm = getWasm();
  return Boolean(wasm?.GpuCsrMatrix && wasm?.GpuConjugateGradient && getGpuBackend().device);
}
