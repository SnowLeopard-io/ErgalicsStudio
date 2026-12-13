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
import { mannWhitney } from '@ergalics/sci-kernels/stats/tests';
import { meanOf, quantileSorted, rankAverage, sdOf, tQuantile } from './chartStats';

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

// ---- cell parsing --------------------------------------------------------------

const NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const MISSING_RE = /^(?:|[-–—?.]+|#n\/a|n\/?a|nan|null|none|nil|missing)$/i;

/**
 * A cell that carries no observation: blank, a bare dash or question mark,
 * `NA`, `N/A`, `NaN`, `null`, … Such cells are counted per group and left out
 * of every statistic instead of being dropped without a trace.
 */
export function isMissingToken(token: string): boolean {
  return MISSING_RE.test(token.trim());
}

/**
 * Numeric cell read strictly as a decimal literal, or null. `Number()` alone
 * would silently accept `0x10`, `Infinity` and whitespace-only strings.
 */
export function readNumericToken(token: string): number | null {
  const text = token.trim();
  return NUMBER_RE.test(text) ? Number(text) : null;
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

// ---- two-sample rank test -------------------------------------------------------

/** Seeded permutations for samples too large to enumerate exactly. */
export const MONTE_CARLO_DRAWS = 10_000;

/** Group splits enumerated exactly before an approximation takes over. */
export const EXACT_SPLIT_LIMIT = 50_000;

/** Pooled sample size from which the normal approximation is used (as in R). */
export const NORMAL_APPROX_MIN_N = 50;

export interface MannWhitneyResult {
  /** The smaller of the two U statistics. */
  u: number;
  p: number;
  method: 'exact' | 'normal' | 'montecarlo';
  /** Permutations behind a Monte Carlo p; 0 for the other methods. */
  draws: number;
}

/**
 * C(n, k) by the exact multiplicative recurrence, cut off as soon as the
 * running product passes `limit` (returned as Infinity). Lets callers test
 * whether a split can be enumerated without forming astronomically large
 * numbers.
 */
export function choose(n: number, k: number, limit = Number.MAX_SAFE_INTEGER): number {
  if (k < 0 || k > n) return 0;
  let value = 1;
  for (let i = 1; i <= Math.min(k, n - k); i += 1) {
    value = (value * (n - k + i)) / i;
    if (value > limit) return Infinity;
  }
  return value;
}

/**
 * Mann–Whitney U of `a` against `b` from mid-ranks: one point per pair with
 * a > b, half a point per tie. Null when a group is empty.
 */
export function mannWhitneyU(a: readonly number[], b: readonly number[]): number | null {
  const n1 = a.length;
  if (n1 === 0 || b.length === 0) return null;
  const ranks = rankAverage([...a, ...b]);
  let r1 = 0;
  for (let i = 0; i < n1; i += 1) r1 += ranks[i]!;
  return r1 - (n1 * (n1 + 1)) / 2;
}

/** Index of the first element of an ascending array that is not below `value`. */
function lowerBound(sorted: readonly number[], value: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Distribution of 2·U over all C(N, n1) ways of picking the first group from
 * a pooled ascending sample: Map from 2·U to the number of splits giving it.
 * A value placed in the first group scores two points per second-group member
 * already seen below it and one per tie, so tied observations get their
 * mid-rank share without a special case.
 */
export function rankSumDistribution(sorted: readonly number[], n1: number): Map<number, number> {
  const n = sorted.length;
  const n2 = n - n1;
  if (n1 < 0 || n2 < 0) return new Map();
  const memo = new Map<number, Map<number, number>>();
  // `aBelow`: first-group members strictly below the tie group of sorted[i].
  const walk = (i: number, a: number, aBelow: number): Map<number, number> => {
    const out = new Map<number, number>();
    if (i === n) {
      if (a === n1) out.set(0, 1);
      return out;
    }
    const key = (i * (n + 1) + a) * (n + 1) + aBelow;
    const hit = memo.get(key);
    if (hit) return hit;
    const below = lowerBound(sorted, sorted[i]!);
    const ties = i - below;
    const add = (shift: number, tail: Map<number, number>): void => {
      for (const [u2, count] of tail) out.set(u2 + shift, (out.get(u2 + shift) ?? 0) + count);
    };
    // A new tie group starts at i + 1: everything placed so far is below it.
    const enters = i + 1 < n && sorted[i + 1] !== sorted[i];
    if (a < n1) {
      const secondBelow = below - aBelow;
      const secondTied = ties - (a - aBelow);
      add(2 * secondBelow + secondTied, walk(i + 1, a + 1, enters ? a + 1 : aBelow));
    }
    // A second-group value ties with every first-group member already placed in its group.
    if (i - a < n2) add(a - aBelow, walk(i + 1, a, enters ? a : aBelow));
    memo.set(key, out);
    return out;
  };
  return walk(0, 0, 0);
}

/**
 * Two-sided Mann–Whitney p-value by the route R's wilcox.test() would take
 * where that is affordable:
 *   exact      — every C(n1+n2, n1) split is enumerated, ties included;
 *   normal     — continuity- and tie-corrected normal approximation once the
 *                pooled sample holds ≥ NORMAL_APPROX_MIN_N observations;
 *   montecarlo — fewer observations but too many splits to enumerate: seeded
 *                permutations, so the reported p-value is reproducible.
 * Null when a group is empty.
 */
export function mannWhitneyP(
  a: readonly number[],
  b: readonly number[],
  options: { seed?: number; rng?: () => number; exactLimit?: number; draws?: number } = {},
): MannWhitneyResult | null {
  const n1 = a.length;
  const n2 = b.length;
  const u1 = mannWhitneyU(a, b);
  if (u1 === null) return null;
  const u = Math.min(u1, n1 * n2 - u1);
  const exactLimit = options.exactLimit ?? EXACT_SPLIT_LIMIT;
  if (choose(n1 + n2, n1, exactLimit) <= exactLimit) {
    let total = 0;
    let atOrBelow = 0;
    for (const [u2, count] of rankSumDistribution([...a, ...b].sort((x, y) => x - y), n1)) {
      total += count;
      if (u2 <= 2 * u) atOrBelow += count;
    }
    return { u, p: Math.min(1, (2 * atOrBelow) / total), method: 'exact', draws: 0 };
  }
  if (n1 + n2 >= NORMAL_APPROX_MIN_N) {
    return { u, p: mannWhitney([...a], [...b]).pValue, method: 'normal', draws: 0 };
  }
  const draws = options.draws ?? MONTE_CARLO_DRAWS;
  const rng = options.rng ?? cellRng(options.seed ?? DEFAULT_SEED, n1, n2);
  const ranks = rankAverage([...a, ...b]);
  const small = Math.min(n1, n2);
  const centre = (n1 * n2) / 2;
  const distance = Math.abs(u1 - centre);
  let atLeast = 0;
  for (let d = 0; d < draws; d += 1) {
    // Partial Fisher–Yates: the first `small` ranks stand for the smaller group.
    let sum = 0;
    for (let i = 0; i < small; i += 1) {
      const j = i + Math.floor(rng() * (ranks.length - i));
      [ranks[i], ranks[j]] = [ranks[j]!, ranks[i]!];
      sum += ranks[i]!;
    }
    if (Math.abs(sum - (small * (small + 1)) / 2 - centre) >= distance - 1e-9) atLeast += 1;
  }
  return { u, p: (atLeast + 1) / (draws + 1), method: 'montecarlo', draws };
}
