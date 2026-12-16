// ==========================================================================
// bootstrap — seeded resampling with interval estimation.
//
// A point estimate without an interval is not a research result. This module
// provides the resampling machinery the kernels need, with two properties
// that matter for reproducibility:
//
//   - the resampling is driven by an explicit seed, so the same data and the
//     same seed always produce the same interval;
//   - a replicate that cannot produce a finite statistic is counted, not
//     silently dropped, so the effective sample size of the interval is known.
//
// Pure TypeScript — no DOM, no clock, no Math.random().
// ==========================================================================

import { mulberry32 } from '@ergalics/plugin-sdk';
import { quantile } from './numericGuards';

export interface BootstrapOptions {
  /** Number of resamples. 0 disables the interval entirely. */
  replicates: number;
  /** Seed for the resampling RNG. */
  seed: number;
  /** Confidence level of the percentile interval (e.g. 0.95). */
  confidenceLevel?: number;
}

export interface BootstrapResult<T> {
  /** The statistic computed on the original sample. */
  estimate: T;
  /** Lower bound of the percentile interval. */
  ciLower: number;
  /** Upper bound of the percentile interval. */
  ciUpper: number;
  /** Bootstrap standard error (the standard deviation of the replicates). */
  stdError: number;
  /** Replicates that produced a finite statistic. */
  validReplicates: number;
  /** Replicates that failed (degenerate resample). */
  failedReplicates: number;
  /** True when an interval was actually computed. */
  ok: boolean;
}

const EMPTY: BootstrapResult<number> = {
  estimate: NaN,
  ciLower: NaN,
  ciUpper: NaN,
  stdError: NaN,
  validReplicates: 0,
  failedReplicates: 0,
  ok: false,
};

/**
 * Percentile bootstrap for a statistic computed on an array of values.
 *
 * `statistic` receives the resampled values and returns a number; a NaN or
 * infinite return marks the replicate as failed.
 */
export function bootstrapValues(
  values: readonly number[],
  statistic: (sample: number[]) => number,
  options: BootstrapOptions,
): BootstrapResult<number> {
  const n = values.length;
  const estimate = statistic([...values]);
  if (n < 2 || options.replicates < 1) {
    return { ...EMPTY, estimate, validReplicates: 0, failedReplicates: 0 };
  }
  const confidence = Math.min(0.9999, Math.max(0.5, options.confidenceLevel ?? 0.95));
  const rng = mulberry32(options.seed >>> 0);
  const draws: number[] = [];
  let failed = 0;
  for (let r = 0; r < options.replicates; r += 1) {
    const sample = new Array<number>(n);
    for (let i = 0; i < n; i += 1) sample[i] = values[Math.floor(rng() * n)]!;
    const value = statistic(sample);
    if (Number.isFinite(value)) draws.push(value);
    else failed += 1;
  }
  if (draws.length < 2) {
    return { ...EMPTY, estimate, validReplicates: draws.length, failedReplicates: failed };
  }
  const mean = draws.reduce((s, v) => s + v, 0) / draws.length;
  const variance = draws.reduce((s, v) => s + (v - mean) ** 2, 0) / (draws.length - 1);
  const alpha = (1 - confidence) / 2;
  return {
    estimate,
    ciLower: quantile(draws, alpha),
    ciUpper: quantile(draws, 1 - alpha),
    stdError: Math.sqrt(variance),
    validReplicates: draws.length,
    failedReplicates: failed,
    ok: true,
  };
}

/**
 * Percentile bootstrap for a statistic computed on ROWS.
 *
 * This is the form most causal / cluster analyses need: the whole row is
 * resampled, so the correlation between columns is preserved.
 */
export function bootstrapRows(
  rows: readonly (readonly number[])[],
  statistic: (sample: number[][]) => number,
  options: BootstrapOptions,
): BootstrapResult<number> {
  const n = rows.length;
  const estimate = statistic(rows.map((r) => [...r]));
  if (n < 2 || options.replicates < 1) {
    return { ...EMPTY, estimate, validReplicates: 0, failedReplicates: 0 };
  }
  const confidence = Math.min(0.9999, Math.max(0.5, options.confidenceLevel ?? 0.95));
  const rng = mulberry32(options.seed >>> 0);
  const draws: number[] = [];
  let failed = 0;
  for (let r = 0; r < options.replicates; r += 1) {
    const sample: number[][] = new Array(n);
    for (let i = 0; i < n; i += 1) sample[i] = [...rows[Math.floor(rng() * n)]!];
    const value = statistic(sample);
    if (Number.isFinite(value)) draws.push(value);
    else failed += 1;
  }
  if (draws.length < 2) {
    return { ...EMPTY, estimate, validReplicates: draws.length, failedReplicates: failed };
  }
  const mean = draws.reduce((s, v) => s + v, 0) / draws.length;
  const variance = draws.reduce((s, v) => s + (v - mean) ** 2, 0) / (draws.length - 1);
  const alpha = (1 - confidence) / 2;
  return {
    estimate,
    ciLower: quantile(draws, alpha),
    ciUpper: quantile(draws, 1 - alpha),
    stdError: Math.sqrt(variance),
    validReplicates: draws.length,
    failedReplicates: failed,
    ok: true,
  };
}
