// GPU compute blocks — verify the high-level kernels are wired into the block
// catalog and that each produces the right result on the CPU fallback path.
// The `engine: cpu` override forces that path deterministically so assertions
// never depend on a WebGPU device being present in the test environment.
import { beforeEach, describe, expect, it } from 'vitest';
import { createBlockRegistry } from '@/blocks/registry';
import { registerBuiltinBlocks } from '@/blocks/catalog';
import {
  binningAsync,
  fftAsync,
  kmeansAsync,
  matmulAsync,
  spmvAsync,
} from '@/core/gpu-kernels';
import { clearKernelExecutions, kernelExecutions, recordKernelExecution } from '@/core/perf';

describe('GPU compute block catalog', () => {
  beforeEach(() => clearKernelExecutions());

  it('registers five GPU blocks with bilingual names and an engine selector', () => {
    const registry = createBlockRegistry();
    registerBuiltinBlocks(registry);
    const compute = registry.listByCategory('compute');
    expect(compute.map((m) => m.id)).toEqual(
      expect.arrayContaining([
        'gpu.matmul',
        'gpu.fft',
        'gpu.kmeans',
        'gpu.binning',
        'gpu.spmv',
      ]),
    );
    for (const meta of compute) {
      expect(meta.nameI18n?.['en-US'], meta.id).toBeTruthy();
      expect(meta.paramLabels?.engine, meta.id).toBeTruthy();
      expect(meta.gpuMode).toBe('auto');
    }
  });

  it('matmul computes C = A × B on the CPU fallback and records telemetry', async () => {
    // A = [[1,2],[3,4]]  B = [[5,6],[7,8]]  C = [[19,22],[43,50]]
    const c = await matmulAsync(
      Float32Array.from([1, 2, 3, 4]),
      Float32Array.from([5, 6, 7, 8]),
      2,
      2,
      2,
      { engine: 'cpu' },
    );
    expect(Array.from(c)).toEqual([19, 22, 43, 50]);
    const samples = kernelExecutions().filter((s) => s.kernel === 'matmul');
    expect(samples.length).toBeGreaterThan(0);
    expect(samples.at(-1)?.engine).toBe('cpu');
  });

  it('FFT returns the expected DC magnitude on the CPU fallback', async () => {
    const signal = new Float32Array(16);
    for (let i = 0; i < 4; i += 1) {
      signal[i * 2] = 1;
    }
    const out = await fftAsync(signal, 8, { engine: 'cpu' });
    expect(out.length).toBe(16);
    expect(Math.hypot(out[0]!, out[1]!)).toBeCloseTo(4, 6);
    expect(kernelExecutions().filter((s) => s.kernel === 'fft').at(-1)?.engine).toBe('cpu');
  });

  it('k-means separates two clusters on the CPU fallback', async () => {
    const points = Float32Array.from([0, 0, 0.1, 0.1, 10, 10, 10.1, 10]);
    const km = await kmeansAsync(points, 4, 2, 2, 20, 1, { engine: 'cpu' });
    expect(km.centroids.length).toBe(4);
    expect(km.assignments.length).toBe(4);
    expect(new Set(Array.from(km.assignments)).size).toBe(2);
  });

  it('binning sums values into the correct buckets', async () => {
    const bin = await binningAsync(
      Float32Array.from([0, 1, 2, 3, 4, 5]),
      Float32Array.from([1, 1, 1, 1, 1, 1]),
      2,
      0,
      5,
      'sum',
      { engine: 'cpu' },
    );
    expect(Array.from(bin.result)).toEqual([3, 3]);
    expect(Array.from(bin.counts)).toEqual([3, 3]);
  });

  it('SpMV multiplies a CSR matrix by a vector on the CPU fallback', async () => {
    // Dense [[1,2],[3,4]] in CSR; x = [1,1] → y = [3,7].
    const y = await spmvAsync(
      Uint32Array.from([0, 2, 4]),
      Uint32Array.from([0, 1, 0, 1]),
      Float32Array.from([1, 2, 3, 4]),
      Float32Array.from([1, 1]),
      2,
      { engine: 'cpu' },
    );
    expect(Array.from(y)).toEqual([3, 7]);
  });

  it('kernel telemetry records engine, duration and memory in a bounded ring', () => {
    for (let i = 0; i < 130; i += 1) {
      recordKernelExecution({ kernel: 'stress', engine: 'cpu', durationMs: i, memoryBytes: 0 });
    }
    expect(kernelExecutions()).toHaveLength(100);
    recordKernelExecution({ kernel: 'single', engine: 'gpu', durationMs: 1.25, memoryBytes: 64 });
    const samples = kernelExecutions();
    expect(samples.at(-1)).toMatchObject({ kernel: 'single', engine: 'gpu', durationMs: 1.25 });
  });
});
