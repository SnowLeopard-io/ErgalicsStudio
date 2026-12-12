// ==========================================================================
// Ergalics Studio — research-grade helpers for the visualisation plugins
// (插件科研化需求清单 · 科研套件联动总表)
//
// Every PL4-V chart in the research-upgrade spec carries the same cross-cutting
// duties: a recorded `seed`, a deterministic fingerprint of the source data,
// and seeded resampling for intervals that have no closed form. The host's
// uncertainty / data-quality suites live in apps/studio and cannot be imported
// here (tests/architecture/plugin-isolation.test.ts), so the pieces a plugin
// needs are pure TypeScript and live in this file.
//
// Deterministic numerics only — no Math.random(), no DOM.
// ==========================================================================

import type { NumberParam } from '@ergalics/plugin-sdk';
import { hashString, mulberry32 } from '@ergalics/plugin-sdk';
import { meanOf, quantileSorted, sdOf, tQuantile } from './chartStats';

/** Largest value the 32-bit seeded generators accept. */
export const MAX_SEED = 4294967295;

/** Seed the research-grade charts start from. */
export const DEFAULT_SEED = 42;

/** Resamples per bootstrap interval (the spec's default for error bands). */
export const BOOTSTRAP_RESAMPLES = 2000;

/**
 * The standard `seed` parameter. `zh` selects the hint language: param hints
 * are plain strings resolved when `getParams()` runs.
 */
export function seedParam(value: number, zh: boolean): NumberParam {
  return {
    key: 'seed',
    label: 'Seed',
    labelI18n: { 'zh-CN': '随机种子', 'en-US': 'Seed' },
    type: 'number',
    min: 0,
    max: MAX_SEED,
    step: 1,
    value,
    hint: zh
      ? '固定种子后，重抽样与抖动逐项可复现。'
      : 'A fixed seed keeps resampling and jitter reproducible.',
  };
}

/** Normalise a `seed` arriving through updateParams() or a restored project. */
export function readSeed(raw: unknown, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.min(MAX_SEED, Math.max(0, Math.floor(raw)));
}

/**
 * Clamp a numeric parameter to [min, max]. Anything that is not a finite
 * number keeps `fallback`, so a corrupt project file cannot poison a run.
 */
export function clampNumber(raw: unknown, min: number, max: number, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, raw));
}

/** FNV-1a with a caller-chosen offset basis; returns 8 lowercase hex digits. */
function fnv1a(text: string, basis: number, reverse: boolean): string {
  let h = basis >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(reverse ? text.length - 1 - i : i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Deterministic fingerprint of the source data: the SDK's FNV-1a hash of the
 * text followed by an independent re-seeded pass over the reversed text (16
 * hex digits). Synchronous and platform-stable, so a published figure can be
 * traced back to its input rows; the host's ResultRecord keeps the
 * authoritative SHA-256 of the input bytes.
 */
export function dataFingerprint(text: string): string {
  return hashString(text) + fnv1a(text, 0x24b93860, true);
}

/** Independent generator per (seed, cell): adding a series never shifts another cell's stream. */
export function cellRng(seed: number, ...cell: number[]): () => number {
  let h = ((seed >>> 0) ^ 0x9e3779b9) >>> 0;
  for (const c of cell) h = (Math.imul(h ^ (c + 1), 0x85ebca6b) ^ (h >>> 13)) >>> 0;
  return mulberry32(h);
}

// ---- intervals --------------------------------------------------------------

export interface Interval {
  low: number;
  high: number;
  /** How the interval was obtained; 'none' when there is nothing to draw. */
  method: 'analytic' | 'bootstrap' | 'none';
}

export type Statistic = (sample: readonly number[]) => number;

/**
 * Two-sided Student-t interval for the mean of `scale · x̄`:
 * centre ± t_{1−α/2, n−1} · sd / √n. A single observation carries no
 * dispersion estimate, so the interval collapses onto the mean.
 */
export function studentInterval(values: readonly number[], alpha: number, scale = 1): Interval {
  const n = values.length;
  const centre = scale * meanOf(values);
  if (n < 2) return { low: centre, high: centre, method: 'none' };
  const half = (scale * tQuantile(1 - alpha / 2, n - 1) * sdOf(values)) / Math.sqrt(n);
  return { low: centre - half, high: centre + half, method: 'analytic' };
}

/**
 * Seeded percentile bootstrap: resample `values` with replacement, evaluate
 * `statistic` on every resample and read off the α/2 and 1−α/2 percentiles.
 * Deterministic for a given generator (callers seed it from the recorded
 * `seed`). Undefined — method 'none' — for fewer than two observations.
 */
export function bootstrapInterval(
  values: readonly number[],
  statistic: Statistic,
  alpha: number,
  resamples: number,
  rng: () => number,
): Interval {
  const n = values.length;
  if (n < 2 || resamples < 1) return { low: NaN, high: NaN, method: 'none' };
  const sample = new Array<number>(n);
  const draws: number[] = [];
  for (let r = 0; r < resamples; r += 1) {
    for (let i = 0; i < n; i += 1) {
      sample[i] = values[Math.min(n - 1, Math.floor(rng() * n))]!;
    }
    const draw = statistic(sample);
    if (Number.isFinite(draw)) draws.push(draw);
  }
  if (draws.length < 2) return { low: NaN, high: NaN, method: 'none' };
  draws.sort((a, b) => a - b);
  return {
    low: quantileSorted(draws, alpha / 2),
    high: quantileSorted(draws, 1 - alpha / 2),
    method: 'bootstrap',
  };
}

// ---- multiple comparisons -----------------------------------------------------

/**
 * Holm step-down adjusted p-values: sort ascending, multiply the k-th by
 * (m − k), keep the running maximum and cap at 1. NaN inputs stay NaN and do
 * not count towards the family size.
 */
export function holmAdjust(pValues: readonly number[]): number[] {
  const family = pValues
    .map((p, i) => ({ p, i }))
    .filter((entry) => Number.isFinite(entry.p))
    .sort((a, b) => a.p - b.p);
  const out = pValues.map(() => NaN);
  let running = 0;
  family.forEach(({ p, i }, k) => {
    running = Math.max(running, (family.length - k) * p);
    out[i] = Math.min(1, running);
  });
  return out;
}

/** Significance stars for an adjusted p: `***` < 0.001, `**` < 0.01, `*` < alpha. */
export function starsFor(adjusted: number, alpha: number): string {
  if (!Number.isFinite(adjusted)) return '';
  if (adjusted < 0.001) return '***';
  if (adjusted < 0.01) return '**';
  return adjusted < alpha ? '*' : '';
}
