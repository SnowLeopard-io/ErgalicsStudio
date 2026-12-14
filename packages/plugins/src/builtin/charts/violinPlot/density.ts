// ==========================================================================
// Kernel density, bandwidth rules and group tests for the violin plot (021)
//
// The bandwidth is declared (Silverman, Scott or manual) and reported together
// with the tail rule that decides how far the density is evaluated past the
// data — so the reader can see whether the silhouette covers the whole mass.
// Group comparison is Mann–Whitney (all pairs, Holm-adjusted) or the
// Kruskal–Wallis omnibus test, and the bandwidth carries a seeded bootstrap
// interval from the uncertainty suite.
//
// Pure TypeScript: no DOM, no randomness outside the seeded helpers.
// ==========================================================================

import { meanOf, quantileSorted, sdOf, kruskalWallis, silvermanBw } from '../../shared/chartStats';
import { BOOTSTRAP_RESAMPLES, cellRng, dataFingerprint, holmAdjust, mannWhitneyP } from '../../shared/chartResearch';

export type BwMethod = 'silverman' | 'scott' | 'manual';
export type TailRule = '0' | 'max' | 'none';
export type GroupTest = 'none' | 'mannwhitney' | 'kruskal';

/** Bandwidths the tail rules add past the data range. */
export const TAIL_BANDWIDTHS: Record<TailRule, number> = { '0': 0, max: 1, none: 3 };

/** Scott's rule as SciPy defines it: σ·n^(−1/5). */
export function scottBandwidth(values: readonly number[]): number {
  const data = finite(values);
  const n = data.length;
  if (n < 2) return Number.NaN;
  return sdOf(data) * n ** -0.2;
}

/**
 * Silverman's rule as SciPy defines it: 0.9·min(σ, IQR/1.34)·n^(−1/5).
 * Delegates to the shared helper so the histogram's KDE uses the same rule.
 */
export function silvermanBandwidth(values: readonly number[]): number {
  const data = finite(values);
  if (data.length < 2) return Number.NaN;
  const rule = silvermanBw(data);
  return rule > 0 ? rule : Number.NaN;
}

function finite(values: readonly number[]): number[] {
  return values.filter((value) => Number.isFinite(value));
}

export interface BandwidthChoice {
  bw: number;
  method: BwMethod;
  /** True when the rule returned 0 (all values identical) and a floor was used. */
  fallback: boolean;
}

/**
 * Resolve the bandwidth the silhouette is drawn with. A rule that degenerates
 * (every value identical gives σ = IQR = 0) falls back to a fraction of the
 * data range, and says so instead of drawing a spike of zero width.
 */
export function resolveBandwidth(
  values: readonly number[],
  method: BwMethod,
  manual = 1,
): BandwidthChoice {
  const data = finite(values);
  if (method === 'manual') {
    const bw = Number.isFinite(manual) && manual > 0 ? manual : 1;
    return { bw, method, fallback: !(Number.isFinite(manual) && manual > 0) };
  }
  const rule = method === 'scott' ? scottBandwidth(data) : silvermanBandwidth(data);
  if (Number.isFinite(rule) && rule > 0) return { bw: rule, method, fallback: false };
  const range = data.length > 0 ? Math.max(...data) - Math.min(...data) : 0;
  const floor = range > 0 ? range / 20 : Math.max(1e-6, Math.abs(data[0] ?? 1) * 1e-3);
  return { bw: floor, method, fallback: true };
}

export interface DensityResult {
  /** Evaluation grid. */
  x: number[];
  /** Density at each grid point. */
  y: number[];
  bw: number;
  method: BwMethod;
  fallback: boolean;
  tail: TailRule;
  support: [number, number];
  /** Mass the support covers: 1 when the tails are wide enough. */
  covered: number;
  n: number;
  /** True when the group carries too few observations for a density. */
  degenerate: boolean;
}

/** Trapezoidal integral of a sampled curve. */
export function integrate(x: readonly number[], y: readonly number[]): number {
  let sum = 0;
  for (let i = 1; i < x.length; i += 1) {
    const dx = x[i]! - x[i - 1]!;
    sum += ((y[i]! + y[i - 1]!) / 2) * dx;
  }
  return sum;
}

/** Gaussian kernel: (1/√(2π))·exp(−u²/2) with u = (x − xi)/h. */
export function gaussianKernel(u: number): number {
  return Math.exp(-0.5 * u * u) / Math.sqrt(2 * Math.PI);
}

/** Density of a Gaussian KDE at one point: the mean of the kernels scaled by h. */
export function kdeAt(values: readonly number[], x: number, bw: number): number {
  const data = finite(values);
  if (data.length === 0 || !(bw > 0)) return Number.NaN;
  let sum = 0;
  for (const value of data) sum += gaussianKernel((x - value) / bw);
  return sum / (data.length * bw);
}

export interface DensityOptions {
  method: BwMethod;
  manual?: number;
  tail: TailRule;
  /** Grid resolution (points across the support). */
  points?: number;
}

/**
 * Evaluate the KDE. The support starts at the data range and grows by
 * `TAIL_BANDWIDTHS[tail]` bandwidths on both sides, so `'none'` keeps the whole
 * mass (integral 1) while `'0'` cuts the tails off at the observations —
 * `covered` reports what is left.
 */
export function kde(values: readonly number[], options: DensityOptions): DensityResult {
  const data = finite(values).sort((a, b) => a - b);
  const points = Math.max(16, Math.min(2048, Math.round(options.points ?? 128)));
  const choice = resolveBandwidth(data, options.method, options.manual);
  if (data.length === 0) {
    return {
      x: [], y: [], bw: choice.bw, method: options.method, fallback: choice.fallback,
      tail: options.tail, support: [Number.NaN, Number.NaN], covered: 0, n: 0, degenerate: true,
    };
  }
  const min = data[0]!;
  const max = data[data.length - 1]!;
  const cut = TAIL_BANDWIDTHS[options.tail] * choice.bw;
  const support: [number, number] = [min - cut, max + cut];
  const span = support[1] - support[0];
  const x: number[] = [];
  const y: number[] = [];
  for (let i = 0; i < points; i += 1) {
    const value = points > 1 ? support[0] + (span * i) / (points - 1) : support[0];
    x.push(value);
    y.push(kdeAt(data, value, choice.bw));
  }
  return {
    x,
    y,
    bw: choice.bw,
    method: options.method,
    fallback: choice.fallback,
    tail: options.tail,
    support,
    covered: Math.min(1, integrate(x, y)),
    n: data.length,
    degenerate: data.length < 2 || !(choice.bw > 0),
  };
}

// ---- summaries ------------------------------------------------------------------

export interface GroupSummary {
  name: string;
  n: number;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  mean: number;
  sd: number;
}

/** Five-number summary plus mean / SD for one group. */
export function summarizeGroup(name: string, values: readonly number[]): GroupSummary {
  const data = finite(values);
  const sorted = [...data].sort((a, b) => a - b);
  const quantile = (p: number): number => (sorted.length > 0 ? quantileSorted(sorted, p) : Number.NaN);
  return {
    name,
    n: sorted.length,
    min: sorted[0] ?? Number.NaN,
    q1: quantile(0.25),
    median: quantile(0.5),
    q3: quantile(0.75),
    max: sorted[sorted.length - 1] ?? Number.NaN,
    mean: data.length > 0 ? meanOf(data) : Number.NaN,
    sd: data.length > 1 ? sdOf(data) : Number.NaN,
  };
}

/** Seeded percentile bootstrap interval of the bandwidth (uncertainty suite). */
export function bootstrapBandwidth(
  values: readonly number[],
  method: BwMethod,
  seed: number,
  resamples = BOOTSTRAP_RESAMPLES,
  manual = 1,
): { low: number; high: number; method: 'bootstrap' | 'none' } {
  const data = finite(values);
  if (data.length < 4 || method === 'manual') return { low: Number.NaN, high: Number.NaN, method: 'none' };
  const rng = cellRng(seed, data.length, Math.round(manual * 1000), 47);
  const draws: number[] = [];
  for (let r = 0; r < resamples; r += 1) {
    const sample: number[] = [];
    for (let i = 0; i < data.length; i += 1) sample.push(data[Math.min(data.length - 1, Math.floor(rng() * data.length))]!);
    const bw = resolveBandwidth(sample, method, manual).bw;
    if (Number.isFinite(bw)) draws.push(bw);
  }
  if (draws.length < 2) return { low: Number.NaN, high: Number.NaN, method: 'none' };
  draws.sort((a, b) => a - b);
  return { low: quantileSorted(draws, 0.025), high: quantileSorted(draws, 0.975), method: 'bootstrap' };
}

// ---- group comparison -------------------------------------------------------------

export interface PairComparison {
  a: string;
  b: string;
  p: number;
  /** Holm-adjusted p across the family. */
  adjusted: number;
  /** Difference of medians, so the direction of the effect is visible. */
  deltaMedian: number;
}

export interface GroupTestResult {
  test: GroupTest;
  /** Headline p: the only Mann–Whitney pair, or the Kruskal–Wallis omnibus. */
  p: number;
  pairs: PairComparison[];
  kruskal: { h: number; df: number; p: number } | null;
  n: number;
}

/**
 * Compare the groups: `mannwhitney` runs every pair through the exact /
 * seeded Monte-Carlo route and Holm-adjusts the family, `kruskal` reports the
 * omnibus rank test. Null when the requested test cannot be computed.
 */
export function compareGroups(
  groups: ReadonlyArray<{ name: string; values: readonly number[] }>,
  test: GroupTest,
  options: { seed?: number; alpha?: number } = {},
): GroupTestResult | null {
  if (test === 'none' || groups.length < 2) return null;
  const usable = groups.map((group) => ({ name: group.name, values: finite(group.values) })).filter((group) => group.values.length > 0);
  if (usable.length < 2) return null;
  const n = usable.reduce((sum, group) => sum + group.values.length, 0);
  const pairs: PairComparison[] = [];
  if (test === 'mannwhitney') {
    for (let i = 0; i < usable.length; i += 1) {
      for (let j = i + 1; j < usable.length; j += 1) {
        const a = usable[i]!;
        const b = usable[j]!;
        const result = mannWhitneyP(a.values, b.values, { seed: options.seed ?? 42 });
        if (!result) continue;
        pairs.push({
          a: a.name,
          b: b.name,
          p: result.p,
          adjusted: result.p,
          deltaMedian: summarizeGroup(a.name, a.values).median - summarizeGroup(b.name, b.values).median,
        });
      }
    }
    if (pairs.length === 0) return null;
    const adjusted = holmAdjust(pairs.map((pair) => pair.p));
    pairs.forEach((pair, index) => {
      pair.adjusted = adjusted[index] ?? pair.p;
    });
    return { test, p: pairs[0]!.adjusted, pairs, kruskal: null, n };
  }
  const kruskal = kruskalWallis(usable.map((group) => [...group.values]));
  return {
    test,
    p: kruskal ? kruskal.p : Number.NaN,
    pairs,
    kruskal: kruskal ? { h: kruskal.h, df: kruskal.df, p: kruskal.p } : null,
    n,
  };
}

/** Deterministic fingerprint of a group set and the density parameters. */
export function densityFingerprint(
  groups: ReadonlyArray<{ name: string; values: readonly number[] }>,
  parameters: string,
): string {
  const parts: string[] = [parameters];
  for (const group of groups) {
    parts.push(group.name);
    for (const value of group.values.slice(0, 512)) parts.push(Number.isFinite(value) ? value.toPrecision(12) : 'x');
  }
  return dataFingerprint(parts.join(','));
}
