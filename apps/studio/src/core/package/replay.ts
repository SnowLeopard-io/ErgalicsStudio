// ==========================================================================
// Ergalics Studio — deterministic snapshot replay (v2.6 R3.1)
//
// Replay is executor-agnostic: the archive supplies the ordered kernel calls
// and their recorded fingerprints, the host supplies the actual KernelAdapter
// runner. A replayed cell only passes when its fingerprint matches the author's.
// ==========================================================================

import { sha256Text } from '@/core/result/hash';
import type { ErgReplayStep } from './ergalicsFile';

export interface ReplayOutput {
  kind: string;
  text?: string;
  entries?: Array<{ name: string; preview: string }>;
}

/** One fingerprint format for author-side snapshots and reviewer-side replay. */
export function replayFingerprint(outputs: readonly ReplayOutput[]): string {
  const text = outputs
    .map((output) => (output.text !== undefined
      ? output.text
      : (output.entries ?? []).map((entry) => `${entry.name}=${entry.preview}`).join('\n')))
    .join('');
  return sha256Text(text);
}

export interface ReplayStepResult {
  cellId: string;
  ok: boolean;
  fingerprint?: string;
  expected?: string;
  error?: string;
}

export interface ReplayReport {
  ok: boolean;
  steps: ReplayStepResult[];
  mismatches: number;
}

export interface ReplayExecution {
  ok: boolean;
  fingerprint?: string;
  error?: string;
}

export type ReplayExecutor = (
  step: ErgReplayStep,
  index: number,
) => Promise<ReplayExecution> | ReplayExecution;

export async function replaySnapshot(
  steps: readonly ErgReplayStep[],
  executor: ReplayExecutor,
  onProgress?: (done: number, total: number) => void,
): Promise<ReplayReport> {
  const results: ReplayStepResult[] = [];
  let mismatches = 0;
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]!;
    let outcome: ReplayExecution;
    try {
      outcome = await executor(step, index);
    } catch (err) {
      outcome = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    const mismatch = step.fingerprint !== undefined && outcome.fingerprint !== step.fingerprint;
    const ok = outcome.ok && !mismatch;
    if (!ok) mismatches += 1;
    results.push({
      cellId: step.cellId,
      ok,
      ...(outcome.fingerprint ? { fingerprint: outcome.fingerprint } : {}),
      ...(step.fingerprint ? { expected: step.fingerprint } : {}),
      ...(outcome.error ? { error: outcome.error } : {}),
      ...(mismatch && !outcome.error ? { error: 'fingerprint mismatch' } : {}),
    });
    onProgress?.(index + 1, steps.length);
  }
  return { ok: mismatches === 0, steps: results, mismatches };
}
