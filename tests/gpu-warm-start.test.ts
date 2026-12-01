// ==========================================================================
// GPU warm-start provider: threshold gating, f32 CSR conversion, null
// fallback on every failure mode, and the solveEngineeringStudyAsync wiring
// (steady-heat warm start produces results identical to the sync kernel).
//
// Driven by a fake wasm module + device injection (no real WebGPU), mirroring
// tests/gpu-sparse.test.ts.
// ==========================================================================

import { afterEach, describe, expect, it, vi } from 'vitest';
import { rectStructuredMesh } from '@ergalics/sci-kernels/fem/mesh/domain';
import type { CsrMatrix } from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { GPU_WARM_START_MIN_DOFS, __setGpuWarmStartProvider, __setGpuWarmStartDevice } from '@/core/engineering/gpu-warm-start';
import { solveEngineeringStudy, solveEngineeringStudyAsync } from '@/core/engineering/solve';
import {
  makeStudy,
  type EngineeringStudy,
} from '@/core/engineering/types';
import { makeStep } from '@/core/engineering/cases';

const fakeDevice = { label: 'fake' } as unknown as GPUDevice;

/** Diagonal identity-like CSR (n×n, value 2) in sci-kernels layout. */
function diagCsr(n: number): CsrMatrix {
  const rowPtr = new Int32Array(n + 1);
  const colIdx = new Int32Array(n);
  const values = new Float64Array(n).fill(2);
  for (let i = 0; i <= n; i += 1) rowPtr[i] = i;
  for (let i = 0; i < n; i += 1) colIdx[i] = i;
  return { rows: n, cols: n, rowPtr, colIdx, values };
}

/** Re-import the provider with a wasm loader faked to the given mode. */
async function setupProvider(mode: 'solve' | 'reject' | 'absent') {
  vi.resetModules();
  const { __setWasmLoader } = await import('@/core/wasm');
  const mod = await import('@/core/engineering/gpu-warm-start');
  if (mode === 'absent') {
    __setWasmLoader(async () => ({ core_version: () => 'fake' }));
  } else {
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
          if (!(rowPtr instanceof Uint32Array)) throw new Error('rowPtr must be u32');
          if (!(colIdx instanceof Uint32Array)) throw new Error('colIdx must be u32');
          if (!(values instanceof Float32Array)) throw new Error('values must be f32');
          void cols;
        }
      },
      GpuConjugateGradient: class {
        rows: number;
        constructor(_matrix: unknown, b: Float32Array) {
          this.rows = b.length;
        }
        async solve(): Promise<unknown> {
          if (mode === 'reject') throw new Error('GPU validation error');
          const solution = new Float32Array(this.rows).fill(2);
          return {
            iterations: 7,
            residual: 1e-9,
            converged: true,
            solution: () => solution,
          };
        }
        free(): void {}
      },
    }));
  }
  return mod;
}

describe('createGpuWarmStartProvider', () => {
  afterEach(() => {
    __setGpuWarmStartProvider(null);
    __setGpuWarmStartDevice(null);
  });

  it('returns null below the DOF threshold without touching the GPU', async () => {
    const mod = await setupProvider('solve');
    const provider = mod.createGpuWarmStartProvider();
    const small = diagCsr(GPU_WARM_START_MIN_DOFS - 1);
    await expect(provider(small, new Float64Array(small.rows))).resolves.toBeNull();
  });

  it('returns an f64 guess from the GPU pre-solve above the threshold', async () => {
    const mod = await setupProvider('solve');
    mod.__setGpuWarmStartDevice(fakeDevice);
    const provider = mod.createGpuWarmStartProvider();
    const K = diagCsr(GPU_WARM_START_MIN_DOFS + 1);
    const guess = await provider(K, new Float64Array(K.rows).fill(1));
    expect(guess).not.toBeNull();
    expect(guess!.length).toBe(K.rows);
    for (const v of guess!) expect(v).toBe(2);
  });

  it('maps GPU failures and absent surfaces to null', async () => {
    const mod = await setupProvider('reject');
    const provider = mod.createGpuWarmStartProvider();
    const K = diagCsr(GPU_WARM_START_MIN_DOFS + 1);
    await expect(provider(K, new Float64Array(K.rows))).resolves.toBeNull();

    const modAbsent = await setupProvider('absent');
    await expect(modAbsent.createGpuWarmStartProvider()(K, new Float64Array(K.rows))).resolves.toBeNull();
  });
});

// ---- solveEngineeringStudyAsync wiring -------------------------------------

/** 2-D steady-heat study on a structured rectangle (small — inline path). */
function heatStudy(divisions: number): EngineeringStudy {
  const planar = rectStructuredMesh(1, 1, divisions, divisions);
  const nodeCountTotal = planar.nodes.length / 2;
  const left: number[] = [];
  const right: number[] = [];
  for (let i = 0; i < nodeCountTotal; i += 1) {
    const x = planar.nodes[i * 2]!;
    if (x === 0) left.push(i);
    if (x === 1) right.push(i);
  }
  const mesh = {
    nodes: Array.from({ length: nodeCountTotal }, (_, i) => ({
      id: i, x: planar.nodes[i * 2]!, y: planar.nodes[i * 2 + 1]!, z: 0,
    })),
    elements: planar.elements.map((el, index) => ({
      id: index, type: 'tri3' as const, nodes: [el.a, el.b, el.c], group: el.tag,
    })),
    groups: [
      { dimension: 0, tag: 1, name: 'cold', members: left },
      { dimension: 0, tag: 2, name: 'hot', members: right },
    ],
    bounds: [0, 0, 0, 1, 1, 0],
  };
  return makeStudy('warm-start-verify', 'internal', mesh, {
    materials: [{ name: 'steel', properties: { k: 45 } }],
    boundaryConditions: [
      { id: 'bc-cold', name: 'cold edge', kind: 'temperature', target: { dimension: 0, tag: 1 }, components: { 0: 0 } },
      { id: 'bc-hot', name: 'hot edge', kind: 'temperature', target: { dimension: 0, tag: 2 }, components: { 0: 100 } },
    ],
    cases: [{ name: 'case-1', steps: [makeStep('Heat', 'steady-heat')], design: { parameters: [], points: [] } }],
  });
}

describe('solveEngineeringStudyAsync warm-start wiring', () => {
  afterEach(() => {
    __setGpuWarmStartProvider(null);
  });

  it('steady-heat with a GPU-grade warm start matches the sync kernel', async () => {
    const study = heatStudy(8);
    const sync = solveEngineeringStudy(study);
    const reference = sync.fields.find((f) => f.name === 'temperature')!;
    // Simulate the GPU: round the exact field through f32 and hand it back.
    const guess = new Float64Array(reference.values.length);
    for (let i = 0; i < guess.length; i += 1) guess[i] = Math.fround(reference.values[i]!);
    const warmStart = vi.fn(async () => guess);
    const asyncResult = await solveEngineeringStudyAsync(study, { warmStart });
    expect(warmStart).toHaveBeenCalledTimes(1);
    const temperature = asyncResult.fields.find((f) => f.name === 'temperature')!;
    expect(temperature.values.length).toBe(reference.values.length);
    for (let i = 0; i < temperature.values.length; i += 1) {
      expect(temperature.values[i]!).toBeCloseTo(reference.values[i]!, 9);
    }
    expect(asyncResult.metrics.nodeCount).toBe(sync.metrics.nodeCount);
    expect(asyncResult.metrics.min_temperature).toBeCloseTo(sync.metrics.min_temperature, 9);
    expect(asyncResult.metrics.max_temperature).toBeCloseTo(sync.metrics.max_temperature, 9);
  });

  it('non-steady-heat kinds delegate to the sync kernel unchanged', async () => {
    __setGpuWarmStartProvider(async () => {
      throw new Error('must not be consulted for structural solves');
    });
    const planar = rectStructuredMesh(1, 1, 8, 8);
    const nodeCountTotal = planar.nodes.length / 2;
    const left: number[] = [];
    const right: number[] = [];
    for (let i = 0; i < nodeCountTotal; i += 1) {
      const x = planar.nodes[i * 2]!;
      if (x === 0) left.push(i);
      if (x === 1) right.push(i);
    }
    const study = makeStudy('static-verify', 'internal', {
      nodes: Array.from({ length: nodeCountTotal }, (_, i) => ({
        id: i, x: planar.nodes[i * 2]!, y: planar.nodes[i * 2 + 1]!, z: 0,
      })),
      elements: planar.elements.map((el, index) => ({
        id: index, type: 'tri3' as const, nodes: [el.a, el.b, el.c], group: el.tag,
      })),
      groups: [
        { dimension: 0, tag: 1, name: 'left', members: left },
        { dimension: 0, tag: 2, name: 'right', members: right },
      ],
      bounds: [0, 0, 0, 1, 1, 0],
    }, {
      materials: [{ name: 'steel', properties: { E: 2e11, nu: 0.3 } }],
      boundaryConditions: [
        { id: 'bc-fix', name: 'fix', kind: 'displacement', target: { dimension: 0, tag: 1 }, components: { 0: 0, 1: 0 } },
        { id: 'bc-pull', name: 'pull', kind: 'force', target: { dimension: 0, tag: 2 }, components: { 0: 10, 1: 0 } },
      ],
      cases: [{ name: 'c', steps: [makeStep('Static', 'static-structural')], design: { parameters: [], points: [] } }],
    });
    const sync = solveEngineeringStudy(study);
    const asyncResult = await solveEngineeringStudyAsync(study);
    expect(asyncResult.iterations).toBe(sync.iterations);
    expect(Array.from(asyncResult.fields[0]!.values)).toEqual(Array.from(sync.fields[0]!.values));
  });
});
