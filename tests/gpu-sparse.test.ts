// ==========================================================================
// GPU sparse CG facade: WASM routing, null-fallback contract, and input
// validation — driven by a fake wasm module (no real WebGPU / WASM needed).
//
// Each test re-imports the modules after vi.resetModules() so the wasm
// module cache starts clean, mirroring tests/wasm.test.ts.
// ==========================================================================

import { describe, expect, it, vi } from 'vitest';
import type { GpuCgSolveResult } from '@/core/gpu-sparse';

const fakeDevice = { label: 'fake' } as unknown as GPUDevice;

function csr(rows = 3): {
  rows: number;
  cols: number;
  rowPtr: Uint32Array;
  colIdx: Uint32Array;
  values: Float32Array;
} {
  // Diagonal 3×3: rowPtr [0,1,2,3], colIdx [0,1,2], values [2,2,2].
  return {
    rows,
    cols: rows,
    rowPtr: Uint32Array.from([0, 1, 2, 3].slice(0, rows + 1)),
    colIdx: Uint32Array.from([0, 1, 2].slice(0, rows)),
    values: Float32Array.from([2, 2, 2].slice(0, rows)),
  };
}

interface Harness {
  gpuCgSolve: (
    matrix: ReturnType<typeof csr>,
    b: Float32Array,
    options?: Record<string, unknown>,
  ) => Promise<GpuCgSolveResult | null>;
  gpuSparseAvailable: () => boolean;
}

/** Re-import the facade with a wasm loader faked to the given mode. */
async function setup(
  mode: 'solve' | 'reject' | 'absent',
): Promise<Harness> {
  vi.resetModules();
  const { gpuCgSolve, gpuSparseAvailable } = await import('@/core/gpu-sparse');
  const { __setWasmLoader } = await import('@/core/wasm');
  if (mode === 'absent') {
    __setWasmLoader(async () => ({ core_version: () => 'fake' }));
    return { gpuCgSolve, gpuSparseAvailable };
  }
  __setWasmLoader(async () => ({
    core_version: () => 'fake',
    GpuCsrMatrix: class {
      constructor(
        device: unknown,
        rows: number,
        cols: number,
        rowPtr: Uint32Array,
        colIdx: Uint32Array,
        values: Float32Array,
      ) {
        if (device === null) throw new Error('no device');
        if (rowPtr.length !== rows + 1) throw new Error('bad rowPtr');
        if (colIdx.length !== values.length) throw new Error('bad nnz');
        if (cols !== rows) throw new Error('must be square');
      }
    },
    GpuConjugateGradient: class {
      constructor(_matrix: unknown, b: Float32Array) {
        if (b.some((v) => !Number.isFinite(v))) throw new Error('non-finite b');
      }
      async solve(tolerance: number, maxIterations: number): Promise<unknown> {
        if (mode === 'reject') throw new Error('GPU validation error');
        void tolerance;
        void maxIterations;
        return {
          iterations: 7,
          residual: 1e-9,
          converged: true,
          solution: () => new Float32Array([1, 2, 3]),
        };
      }
      free(): void {}
    },
  }));
  return { gpuCgSolve, gpuSparseAvailable };
}

describe('gpuCgSolve', () => {
  it('returns null when the wasm module lacks the sparse surface', async () => {
    const { gpuCgSolve, gpuSparseAvailable } = await setup('absent');
    const result = await gpuCgSolve(csr(), Float32Array.from([1, 1, 1]), { device: fakeDevice });
    expect(result).toBeNull();
    expect(gpuSparseAvailable()).toBe(false);
  });

  it('routes through the WASM solver and maps the result', async () => {
    const { gpuCgSolve } = await setup('solve');
    const result = await gpuCgSolve(csr(), Float32Array.from([1, 1, 1]), {
      device: fakeDevice,
      tolerance: 1e-8,
      maxIterations: 500,
    });
    expect(result).not.toBeNull();
    expect(Array.from(result!.solution)).toEqual([1, 2, 3]);
    expect(result!.iterations).toBe(7);
    expect(result!.converged).toBe(true);
  });

  it('maps GPU-side failures to null (CPU fallback contract)', async () => {
    const { gpuCgSolve } = await setup('reject');
    const result = await gpuCgSolve(csr(), Float32Array.from([1, 1, 1]), { device: fakeDevice });
    expect(result).toBeNull();
  });

  it('rejects invalid CSR inputs without touching the GPU', async () => {
    const { gpuCgSolve } = await setup('solve');
    const bad = csr();
    bad.rowPtr = Uint32Array.from([0, 1]); // wrong length
    const result = await gpuCgSolve(bad, Float32Array.from([1, 1, 1]), { device: fakeDevice });
    expect(result).toBeNull();
  });

  it('returns null with mismatched b length', async () => {
    const { gpuCgSolve } = await setup('solve');
    const result = await gpuCgSolve(csr(), Float32Array.from([1, 1]), { device: fakeDevice });
    expect(result).toBeNull();
  });
});
