// ==========================================================================
// FEM core — R2.3 parallel assembly and hybrid solve verification.
//
//   - chunked Hex8 assembly equals the direct CsrBuilder path element by
//     element (same sparsity pattern and summation order);
//   - simulated asynchronous workers (queueMicrotask) and a throwing worker
//     both converge to the serial result;
//   - COO duplicate merging in tripletsToCsr;
//   - GPU warm start / failure fallback in solveHybrid.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import { rectHexMesh, hexNodeCount } from '@ergalics/sci-kernels/fem/mesh/hex';
import { addHex8Stiffness } from '@ergalics/sci-kernels/fem/physics/elasticity3d';
import { CsrBuilder, type CsrMatrix } from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { conjugateGradient as cg } from '@ergalics/sci-kernels/fem/solve/cg';
import {
  assembleParallel,
  assembleParallelHex8Stiffness,
  tripletsToCsr,
} from '@ergalics/sci-kernels/fem/assemble/parallel';
import type {
  AssemblyWorker,
  ChunkRequest,
  Triplets,
  WorkerFactory,
} from '@ergalics/sci-kernels/fem/assemble/parallel';
import { solveHybrid } from '@ergalics/sci-kernels/fem/solve/hybrid';

function expectCsrEqual(actual: { rows: number; cols: number; rowPtr: Int32Array; colIdx: Int32Array; values: Float64Array }, expected: typeof actual): void {
  expect(actual.rows).toBe(expected.rows);
  expect(actual.cols).toBe(expected.cols);
  expect(Array.from(actual.rowPtr)).toEqual(Array.from(expected.rowPtr));
  expect(Array.from(actual.colIdx)).toEqual(Array.from(expected.colIdx));
  let maxDiff = 0;
  for (let i = 0; i < expected.values.length; i += 1) {
    maxDiff = Math.max(maxDiff, Math.abs(actual.values[i]! - expected.values[i]!));
  }
  expect(maxDiff).toBeLessThan(1e-12);
}

describe('R2.3: parallel Hex8 stiffness assembly', () => {
  it('serial chunks match the direct CsrBuilder assembly', () => {
    const mesh = rectHexMesh(1, 1, 1, 3, 2, 2);
    const ndof = 3 * hexNodeCount(mesh);
    const E = 2.1e5;
    const nu = 0.3;
    const builder = new CsrBuilder(ndof, ndof);
    addHex8Stiffness(mesh, E, nu, builder);
    const direct = builder.toCsr();

    const parallel = assembleParallelHex8Stiffness(mesh, E, nu, { chunkSize: 2 });
    expectCsrEqual(parallel, direct);
    // The operation order is identical, so equality is bit-exact here.
    expect(Array.from(parallel.values)).toEqual(Array.from(direct.values));
  });

  it('honours per-tag material functions', () => {
    const mesh = rectHexMesh(1, 1, 1, 2, 2, 2);
    const ndof = 3 * hexNodeCount(mesh);
    const E = (tag: number): number => (tag === 0 ? 1e5 : 2e5);
    const nu = (tag: number): number => (tag === 0 ? 0.2 : 0.35);
    const builder = new CsrBuilder(ndof, ndof);
    addHex8Stiffness(mesh, E, nu, builder);
    expectCsrEqual(assembleParallelHex8Stiffness(mesh, E, nu, { chunkSize: 1 }), builder.toCsr());
  });
});

// Synthetic element mesh: element e writes a small block with duplicates
// across neighbouring elements. Keeps the worker-protocol test independent
// of the Hex8 physics covered above.
interface FakeMesh {
  elements: number[];
}

function fakeComputeChunk(mesh: FakeMesh, chunk: number[]): Triplets {
  void mesh;
  const rows: number[] = [];
  const cols: number[] = [];
  const values: number[] = [];
  for (const e of chunk) {
    rows.push(e % 5, (e + 1) % 5, e % 5);
    cols.push(e % 5, (e + 1) % 5, e % 5);
    values.push(1, 0.5, 0.25);
  }
  return { rows: Int32Array.from(rows), cols: Int32Array.from(cols), values: Float64Array.from(values) };
}

function makeWorkerFactory(
  computeChunk: (mesh: FakeMesh, chunk: number[]) => Triplets,
  fail: (id: number) => 'throw' | 'reply' | null,
): { factory: WorkerFactory; created: number[] } {
  const created: number[] = [];
  const factory: WorkerFactory = (index: number): AssemblyWorker => {
    created.push(index);
    const worker: AssemblyWorker = {
      onmessage: null,
      postMessage(message: unknown): void {
        const request = message as ChunkRequest<FakeMesh>;
        if (request.type !== 'chunk') return;
        const mode = fail(request.id);
        if (mode === 'throw') throw new Error(`simulated worker throw on chunk ${request.id}`);
        // Simulate an asynchronous worker reply with a microtask.
        queueMicrotask((): void => {
          if (mode === 'reply') {
            worker.onmessage?.({ data: { type: 'error', id: request.id, message: 'simulated error reply' } });
            return;
          }
          const triplets = computeChunk(request.mesh, request.chunk);
          worker.onmessage?.({ data: { type: 'result', id: request.id, triplets } });
        });
      },
      terminate(): void { /* no real thread to stop */ },
    };
    return worker;
  };
  return { factory, created };
}

describe('R2.3: worker-pool protocol', () => {
  it('asynchronous worker results equal the serial assembly', async () => {
    const mesh: FakeMesh = { elements: Array.from({ length: 12 }, (_, i) => i) };
    const serial = assembleParallel(mesh, 4, { computeChunk: fakeComputeChunk });
    const { factory, created } = makeWorkerFactory(fakeComputeChunk, () => null);
    const parallel = assembleParallel(mesh, 4, { workers: 4, workerFactory: factory, computeChunk: fakeComputeChunk });
    // Let the queued worker replies land before materialising the lazy CSR.
    await Promise.resolve();
    expectCsrEqual(parallel, serial);
    expect(created).toEqual([0, 1, 2, 3]);
  });

  it('recomputes a failed chunk serially and keeps the result identical', async () => {
    const mesh: FakeMesh = { elements: Array.from({ length: 12 }, (_, i) => i) };
    const serial = assembleParallel(mesh, 4, { computeChunk: fakeComputeChunk });
    const { factory } = makeWorkerFactory(fakeComputeChunk, (id) => (id === 1 ? 'throw' : null));
    const recovered = assembleParallel(mesh, 4, { workers: 4, workerFactory: factory, computeChunk: fakeComputeChunk });
    await Promise.resolve();
    expectCsrEqual(recovered, serial);

    const { factory: errorFactory } = makeWorkerFactory(fakeComputeChunk, (id) => (id === 2 ? 'reply' : null));
    const recoveredFromReply = assembleParallel(mesh, 4, {
      workers: 4,
      workerFactory: errorFactory,
      computeChunk: fakeComputeChunk,
    });
    await Promise.resolve();
    expectCsrEqual(recoveredFromReply, serial);
  });
});

describe('R2.3: COO to CSR duplicate merging', () => {
  it('sums repeated (row, col) entries and preserves zero entries', () => {
    const csr = tripletsToCsr(3, 3, [
      {
        rows: Int32Array.from([0, 0, 1]),
        cols: Int32Array.from([1, 1, 2]),
        values: Float64Array.from([1, 2, 3]),
      },
      {
        rows: Int32Array.from([0, 1, 2]),
        cols: Int32Array.from([1, 2, 0]),
        values: Float64Array.from([4, -1, 0]),
      },
    ]);
    expect(Array.from(csr.rowPtr)).toEqual([0, 1, 2, 3]);
    expect(Array.from(csr.colIdx)).toEqual([1, 2, 0]);
    // Row 0: 1 + 2 + 4 = 7; row 1: 3 - 1 = 2; row 2: explicit zero kept.
    expect(Array.from(csr.values)).toEqual([7, 2, 0]);
  });
});

describe('R2.3: hybrid GPU / CPU solve', () => {
  function problem(): { K: CsrMatrix; b: Float64Array; exact: Float64Array } {
    const builder = new CsrBuilder(3, 3);
    const A = [[4, 1, 0], [1, 3, 1], [0, 1, 2]];
    for (let i = 0; i < 3; i += 1) {
      for (let j = 0; j < 3; j += 1) builder.add(i, j, A[i]![j]!);
    }
    const K = builder.toCsr();
    const b = Float64Array.from([1, 2, 3]);
    const exact = cg(K, b).solution;
    expect(cg(K, b).converged).toBe(true);
    return { K, b, exact };
  }

  it('falls back to CPU CG when no GPU channel is supplied', async () => {
    const { K, b, exact } = problem();
    const result = await solveHybrid(K, b, {});
    expect(result.backend).toBe('cpu-fallback');
    expect(result.residual).toBeLessThan(1e-10);
    expect(Array.from(result.solution)).toEqual(Array.from(exact));
  });

  it('refines an imprecise GPU warm start to f64 tolerance', async () => {
    const { K, b, exact } = problem();
    const gpuSolve = async (): Promise<{ solution: Float64Array } | null> => ({
      solution: Float64Array.from([exact[0]! + 1e-3, exact[1]! - 2e-3, exact[2]! + 3e-3]),
    });
    const result = await solveHybrid(K, b, { gpuSolve });
    expect(result.backend).toBe('gpu');
    expect(result.residual).toBeLessThan(1e-10);
    expect(Math.abs(result.solution[0]! - exact[0]!)).toBeLessThan(1e-10);
  });

  it('falls back to CPU CG on a null or throwing GPU channel', async () => {
    const { K, b, exact } = problem();
    const nullResult = await solveHybrid(K, b, { gpuSolve: async () => null });
    expect(nullResult.backend).toBe('cpu-fallback');
    expect(nullResult.residual).toBeLessThan(1e-10);

    const throwingResult = await solveHybrid(K, b, {
      gpuSolve: async () => { throw new Error('device lost'); },
    });
    expect(throwingResult.backend).toBe('cpu-fallback');
    expect(throwingResult.residual).toBeLessThan(1e-10);
    expect(Array.from(throwingResult.solution)).toEqual(Array.from(exact));
  });
});
