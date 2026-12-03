// ==========================================================================
// Async engineering solve facade.
//
// `solveEngineeringStudy` is synchronous and CPU-bound (assembly + CG); on
// large meshes it freezes the main thread for hundreds of milliseconds or
// more. This facade routes the identical computation into a dedicated
// module worker when the runtime supports it and the mesh is large enough
// to justify the structured-clone round trip, and falls back to the inline
// synchronous solve everywhere else (Node tests, no Worker, small meshes).
//
// Results and EngineeringSolveError semantics are byte-identical between
// both paths — the worker re-uses the same pure kernel code.
// ==========================================================================

import { logger } from '@ergalics/plugin-sdk';
import {
  EngineeringSolveError,
  solveEngineeringStudyAsync as solveCoreAsync,
  type SolveEngineeringOptions,
} from './solve';
import { getGpuWarmStartProvider } from './gpu-warm-start';
import type {
  EngineeringSolveResult,
  EngineeringStep,
  EngineeringStudy,
} from './types';
import type { SolveWorkerRequest, SolveWorkerResponse, SolveWorkerSuccess, SolveWorkerFailure } from './solve-worker';

/** Below this element count the clone round trip costs more than the solve. */
const WORKER_ELEMENT_THRESHOLD = 20000;

/** Live CG convergence sink (store subscribes while a solve is in flight). */
let progressListener: ((iteration: number, relativeResidual: number) => void) | null = null;

/** Subscribe to streaming CG convergence updates (single listener contract). */
export function setEngineeringSolveProgressListener(
  listener: ((iteration: number, relativeResidual: number) => void) | null,
): void {
  progressListener = listener;
}

/**
 * Abort the in-flight solve, if any. The worker path terminates the worker
 * (the only reliable way to stop a CPU-bound loop) and rejects the pending
 * promise; inline solves are synchronous on the main thread and finish before
 * a cancel click can be processed. Returns true when something was cancelled.
 */
export function cancelEngineeringSolve(): boolean {
  if (pending.size === 0) return false;
  for (const [, entry] of pending) {
    entry.reject(new EngineeringSolveError('solve cancelled by user'));
  }
  pending.clear();
  try {
    worker?.terminate();
  } catch {
    // already gone
  }
  worker = null;
  return true;
}

/** Worker constructor injection point (tests fake the worker protocol). */
type WorkerCtor = new (url: URL, options?: WorkerOptions) => Worker;
let workerCtor: WorkerCtor | null =
  typeof Worker === 'function' ? (Worker as unknown as WorkerCtor) : null;

let worker: Worker | null = null;
let workerBroken = false;
let nextRequestId = 1;
const pending = new Map<
  number,
  { resolve: (result: EngineeringSolveResult) => void; reject: (err: Error) => void }
>();

/** Test hook: replace/restore the worker constructor used for solves. */
export function __setSolveWorkerCtor(ctor: WorkerCtor | null): void {
  workerCtor = ctor;
  workerBroken = false;
  disposeEngineeringSolveWorker();
}

/** Dispose the persistent worker (tests, session teardown). */
export function disposeEngineeringSolveWorker(): void {
  try {
    worker?.terminate();
  } catch {
    // already gone
  }
  worker = null;
  for (const [, entry] of pending) {
    entry.reject(new Error('engineering solve worker disposed'));
  }
  pending.clear();
}

function attachHandlers(active: Worker): void {
  active.onmessage = (ev: MessageEvent<SolveWorkerResponse>) => {
    const msg = ev.data;
    if ('kind' in msg && msg.kind === 'progress') {
      progressListener?.(msg.iteration, msg.relativeResidual);
      return;
    }
    const settled = msg as SolveWorkerSuccess | SolveWorkerFailure;
    const entry = pending.get(settled.id);
    if (!entry) return;
    pending.delete(settled.id);
    if (settled.ok) {
      entry.resolve(settled.result);
    } else {
      entry.reject(
        settled.error.name === 'EngineeringSolveError'
          ? new EngineeringSolveError(settled.error.message)
          : new Error(settled.error.message),
      );
    }
  };
  active.onerror = (ev) => {
    // A failed worker (script load error, unhandled exception) must not
    // poison future solves: fail the in-flight request and fall back to
    // inline solving for the rest of the session.
    logger.warn('engineering', 'solve worker failed, falling back to inline', ev.message);
    const failure = new Error(ev.message || 'engineering solve worker crashed');
    for (const [, entry] of pending) entry.reject(failure);
    pending.clear();
    workerBroken = true;
    try {
      worker?.terminate();
    } catch {
      // already gone
    }
    worker = null;
  };
}

function meshElementCount(study: EngineeringStudy): number {
  return study.mesh.elements.length;
}

/**
 * Solve one engineering step without blocking the main thread (when the
 * environment allows it). Same inputs, same results, same errors as
 * `solveEngineeringStudy`.
 */
export async function solveEngineeringStudyAsync(
  study: EngineeringStudy,
  options: SolveEngineeringOptions = {},
): Promise<EngineeringSolveResult> {
  const eligible =
    workerCtor !== null && !workerBroken && meshElementCount(study) >= WORKER_ELEMENT_THRESHOLD;
  if (!eligible) {
    // Inline path: still off the hot frame via the async core, which consults
    // the GPU warm-start provider for large systems (null → plain CPU solve).
    const provider = getGpuWarmStartProvider();
    return solveCoreAsync(study, { ...options, ...(provider ? { warmStart: provider } : {}) });
  }
  if (!worker) {
    try {
      worker = new workerCtor!(new URL('./solve-worker.ts', import.meta.url), {
        type: 'module',
        name: 'ergalics-engineering-solve',
      });
      attachHandlers(worker);
    } catch (err) {
      logger.warn('engineering', 'solve worker creation failed', err);
      workerBroken = true;
      worker = null;
      const provider = getGpuWarmStartProvider();
      return solveCoreAsync(study, { ...options, ...(provider ? { warmStart: provider } : {}) });
    }
  }
  const id = nextRequestId++;
  const request: SolveWorkerRequest = {
    id,
    kind: 'solve',
    study,
    reportProgress: true,
    ...(options.step ? { step: options.step as EngineeringStep } : {}),
    ...(options.initialTemperature !== undefined || options.source !== undefined
      ? {
          options: {
            ...(options.initialTemperature !== undefined
              ? { initialTemperature: options.initialTemperature }
              : {}),
            ...(options.source !== undefined ? { source: options.source } : {}),
          },
        }
      : {}),
  };
  return new Promise<EngineeringSolveResult>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker!.postMessage(request);
  });
}
