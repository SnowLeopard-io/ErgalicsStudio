// ==========================================================================
// Host-side replay executor (v2.6 R3.1/R3.2)
//
// Reuses the KernelAdapter protocol so a reviewer's replay runs through the
// same runtime path as the author's original cell. Only observable output
// text feeds the fingerprint — never ids, timestamps or durations.
// ==========================================================================

import { executeOnKernel, recommendKernel } from '@/core/kernels';
import { replayFingerprint, type ReplayExecutor, type ReplayOutput } from './replay';
import type { ErgReplayStep } from './ergalicsFile';

export function createHostReplayExecutor(options: {
  files?: Record<string, string>;
  signal?: AbortSignal;
} = {}): ReplayExecutor {
  return async (step: ErgReplayStep) => {
    const kernel = step.kernel === 'auto' ? recommendKernel(step.source).kernel : step.kernel;
    const execution = await executeOnKernel(kernel, {
      code: step.source,
      ...(options.files ? { files: options.files } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const outputs: ReplayOutput[] = [];
    if (execution.stdout) outputs.push({ kind: 'stdout', text: execution.stdout });
    if (execution.stderr) outputs.push({ kind: 'stderr', text: execution.stderr });
    if (execution.error) outputs.push({ kind: 'error', text: execution.error });
    return {
      ok: execution.ok,
      fingerprint: replayFingerprint(outputs),
      ...(execution.error ? { error: execution.error } : {}),
    };
  };
}
