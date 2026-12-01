// ==========================================================================
// Engineering solve worker facade: worker protocol, error mapping, and
// inline fallback thresholds — all against a fake Worker so no real
// module-worker runtime is required.
// ==========================================================================

import { afterEach, describe, expect, it } from 'vitest';
import {
  __setSolveWorkerCtor,
  disposeEngineeringSolveWorker,
  solveEngineeringStudyAsync,
} from '@/core/engineering/solveAsync';
import { solveEngineeringStudy } from '@/core/engineering/solve';
import { rectStructuredMesh } from '@ergalics/sci-kernels/fem/mesh/domain';
import { ENGINEERING_MODEL_SCHEMA, type EngineeringStudy } from '@/core/engineering/types';
import type { SolveWorkerRequest, SolveWorkerResponse } from '@/core/engineering/solve-worker';

/** Build a valid static-structural study from a structured rectangle mesh. */
function studyFromMesh(divisions: number, name: string): EngineeringStudy {
  const mesh = rectStructuredMesh(1, 1, divisions, divisions);
  const nodeCount = mesh.nodes.length / 2;
  const left: number[] = [];
  const right: number[] = [];
  for (let i = 0; i < nodeCount; i += 1) {
    const x = mesh.nodes[i * 2]!;
    if (x === 0) left.push(i);
    if (x === 1) right.push(i);
  }
  return {
    schema: ENGINEERING_MODEL_SCHEMA,
    name,
    sourceFormat: 'internal',
    mesh: {
      nodes: Array.from({ length: nodeCount }, (_, i) => ({
        id: i,
        x: mesh.nodes[i * 2]!,
        y: mesh.nodes[i * 2 + 1]!,
        z: 0,
      })),
      elements: mesh.elements.map((el, index) => ({
        id: index,
        type: 'tri3' as const,
        nodes: [el.a, el.b, el.c],
        group: el.tag,
      })),
      groups: [
        { dimension: 0, tag: 1, name: 'left', members: left },
        { dimension: 0, tag: 2, name: 'right', members: right },
      ],
      bounds: [0, 0, 0, 1, 1, 0],
    },
    materials: [],
    boundaryConditions: [
      {
        id: 'bc-fixed',
        name: 'left fixed',
        kind: 'displacement' as const,
        target: { dimension: 0, tag: 1 },
        components: { 0: 0, 1: 0 },
      },
      {
        id: 'bc-load',
        name: 'right pull',
        kind: 'force' as const,
        target: { dimension: 0, tag: 2 },
        components: { 0: 10, 1: 0 },
      },
    ],
    fields: [],
    metadata: {},
  } as unknown as EngineeringStudy;
}

interface FakeHarness {
  sent: SolveWorkerRequest[];
  respond: (fn: (req: SolveWorkerRequest) => SolveWorkerResponse | Promise<SolveWorkerResponse>) => void;
  dispatchError: (message: string) => void;
}

/** Fake Worker: captures postMessage, lets the test drive responses. */
function installFakeWorker(): FakeHarness {
  const sent: SolveWorkerRequest[] = [];
  let latest: FakeWorkerInstance | null = null;
  interface FakeWorkerInstance {
    onmessage: ((ev: MessageEvent<SolveWorkerResponse>) => void) | null;
    onerror: ((ev: ErrorEvent) => void) | null;
    postMessage(msg: SolveWorkerRequest): void;
    terminate(): void;
  }
  class FakeWorker implements FakeWorkerInstance {
    onmessage: ((ev: MessageEvent<SolveWorkerResponse>) => void) | null = null;
    onerror: ((ev: ErrorEvent) => void) | null = null;
    constructor() {
      // eslint-disable-next-line @typescript-eslint/no-this-alias -- capture the constructed fake worker for the harness
      latest = this;
    }
    postMessage(msg: SolveWorkerRequest): void {
      sent.push(msg);
    }
    terminate(): void {}
  }
  const harness: FakeHarness = {
    sent,
    respond: (fn) => {
      void Promise.resolve().then(async () => {
        const req = sent[sent.length - 1]!;
        const response = await fn(req);
        latest!.onmessage?.({ data: response } as MessageEvent<SolveWorkerResponse>);
      });
    },
    dispatchError: (message) => {
      latest!.onerror?.({ message } as unknown as ErrorEvent);
    },
  };
  __setSolveWorkerCtor(FakeWorker as unknown as typeof Worker);
  return harness;
}

describe('solveEngineeringStudyAsync', () => {
  afterEach(() => {
    disposeEngineeringSolveWorker();
    __setSolveWorkerCtor(null);
  });

  it('small meshes solve inline (identical to the synchronous kernel)', async () => {
    const study = studyFromMesh(8, 'tiny');
    const reference = solveEngineeringStudy(structuredClone(study) as EngineeringStudy);
    const result = await solveEngineeringStudyAsync(study);
    expect(result.metrics.nodeCount).toBe(reference.metrics.nodeCount);
    expect(result.metrics.elementCount).toBe(reference.metrics.elementCount);
    expect(result.iterations).toBe(reference.iterations);
    expect(Array.from(result.fields[0]!.values)).toEqual(
      Array.from(reference.fields[0]!.values),
    );
  });

  it('large meshes route through the worker and return identical results', async () => {
    const harness = installFakeWorker();
    const study = studyFromMesh(160, 'large'); // 25921 nodes / 51200 tri3 ≥ threshold
    const promise = solveEngineeringStudyAsync(study);
    expect(harness.sent.length).toBe(1);
    harness.respond((req) => {
      const reference = solveEngineeringStudy(req.study, { step: req.step });
      return { id: req.id, ok: true, result: reference };
    });
    const result = await promise;
    expect(result.fields.length).toBeGreaterThan(0);
    expect(result.metrics.nodeCount).toBe(161 * 161);
  });

  it('worker errors map back to EngineeringSolveError', async () => {
    const harness = installFakeWorker();
    const study = studyFromMesh(160, 'broken');
    const promise = solveEngineeringStudyAsync(study);
    harness.respond((req) => ({
      id: req.id,
      ok: false,
      error: { name: 'EngineeringSolveError', message: 'boom: invalid input' },
    }));
    await expect(promise).rejects.toMatchObject({
      name: 'EngineeringSolveError',
      message: 'boom: invalid input',
    });
  });

  it('a crashed worker rejects in-flight solves and falls back inline', async () => {
    const harness = installFakeWorker();
    const study = studyFromMesh(160, 'crash');
    const first = solveEngineeringStudyAsync(study);
    expect(harness.sent.length).toBe(1);
    harness.dispatchError('worker script failed to load');
    await expect(first).rejects.toThrow('worker script failed to load');
    // The next call must take the inline path (workerBroken) with the same
    // result contract as the synchronous kernel.
    const reference = solveEngineeringStudy(structuredClone(study) as EngineeringStudy);
    const inline = await solveEngineeringStudyAsync(study);
    expect(inline.metrics.nodeCount).toBe(reference.metrics.nodeCount);
  });
});
