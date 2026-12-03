// ==========================================================================
// Engineering solve worker entry (runs inside a Web Worker module scope).
//
// Host → worker : { id, kind, study, step?, options? }
// Worker → host : { id, ok, result | error }
//
// `createSolveWorkerRuntime` is exported for unit testing: the tests drive
// the exact same message handler with a fake Worker (parse-worker pattern).
//
// The study payload is plain structured-clone data (nodes/elements are
// object arrays; result fields are Float64Arrays that clone natively), so
// no manual serialization is needed. Only the fields-free study is shipped —
// the worker never reads `study.fields`.
// ==========================================================================

import { EngineeringSolveError, solveEngineeringStudyAsync as solveCoreAsync, type SolveEngineeringOptions } from './solve';
import { getGpuWarmStartProvider } from './gpu-warm-start';
import type { EngineeringSolveResult, EngineeringStep, EngineeringStudy } from './types';

export interface SolveWorkerRequest {
  id: number;
  kind: 'solve';
  study: EngineeringStudy;
  step?: EngineeringStep;
  options?: Omit<SolveEngineeringOptions, 'step'>;
  /** When true the worker streams CG convergence progress messages to the host. */
  reportProgress?: boolean;
}

export interface SolveWorkerSuccess {
  id: number;
  ok: true;
  result: EngineeringSolveResult;
}

export interface SolveWorkerFailure {
  id: number;
  ok: false;
  error: { name: string; message: string };
}

/** Streaming convergence update (CG iteration / relative residual). */
export interface SolveWorkerProgress {
  id: number;
  kind: 'progress';
  iteration: number;
  relativeResidual: number;
}

export type SolveWorkerResponse = SolveWorkerSuccess | SolveWorkerFailure | SolveWorkerProgress;

export interface SolveWorkerRuntime {
  handleMessage(msg: unknown): void;
}

export function createSolveWorkerRuntime(postToHost: (message: unknown) => void): SolveWorkerRuntime {
  return {
    handleMessage(msg: unknown): void {
      const req = msg as SolveWorkerRequest;
      if (typeof req?.id !== 'number' || req.kind !== 'solve' || !req.study) return;
      // Async core: same results/errors as the sync kernel, plus a GPU
      // warm-start attempt on large systems (null/no device → plain CPU).
      const provider = getGpuWarmStartProvider();
      void solveCoreAsync(req.study, {
        ...(req.step ? { step: req.step } : {}),
        ...(req.options ?? {}),
        // Progress callbacks cannot cross structured clone, so the worker
        // builds its own onProgress from the request flag.
        ...(req.reportProgress
          ? {
              onProgress: (iteration: number, relativeResidual: number) => {
                postToHost({ id: req.id, kind: 'progress', iteration, relativeResidual } satisfies SolveWorkerProgress);
              },
            }
          : {}),
        ...(provider ? { warmStart: provider } : {}),
      }).then(
        (result: EngineeringSolveResult) => {
          postToHost({ id: req.id, ok: true, result } satisfies SolveWorkerSuccess);
        },
        (err: unknown) => {
          postToHost({
            id: req.id,
            ok: false,
            error: {
              name: err instanceof EngineeringSolveError ? 'EngineeringSolveError' : 'Error',
              message: err instanceof Error ? err.message : String(err),
            },
          } satisfies SolveWorkerFailure);
        },
      );
    },
  };
}

// Real worker bootstrap. Guarded so the module imports cleanly in test
// environments without a worker global (`self` undefined).
if (typeof self !== 'undefined') {
  const workerSelf = self as unknown as {
    postMessage(message: unknown): void;
    onmessage: ((ev: MessageEvent) => void) | null;
  };
  const runtime = createSolveWorkerRuntime((message) => workerSelf.postMessage(message));
  workerSelf.onmessage = (ev: MessageEvent) => {
    runtime.handleMessage(ev.data);
  };
}
