// ==========================================================================
// numericGuards — defensive numeric helpers for the research kernels.
//
// Every research plugin shares one rule: a degenerate input must produce a
// *disclosed* result, never a silently wrong number. These helpers return
// explicit sentinels (null / NaN) instead of guessing, and they never throw,
// so a kernel can keep running while the caller reports the problem.
//
// Pure TypeScript — no DOM, no randomness, no clock.
// ==========================================================================

/** A value that may be missing, plus the reason it is missing. */
export interface Guarded<T> {
  value: T;
  ok: boolean;
  reason?: string;
}

export function ok<T>(value: T): Guarded<T> {
  return { value, ok: true };
}

export function fail<T>(reason: string, fallback: T): Guarded<T> {
  return { value: fallback, ok: false, reason };
}

/** Finite values only, in original order. */
export function finiteValues(values: readonly number[]): number[] {
  return values.filter((v) => Number.isFinite(v));
}

/** How many entries are NaN or ±Infinity. */
export function countNonFinite(values: readonly number[]): number {
  let n = 0;
  for (const v of values) if (!Number.isFinite(v)) n += 1;
  return n;
}

/** First non-finite value, if any — used to explain a broken column. */
export function firstNonFinite(values: readonly number[]): number | undefined {
  for (const v of values) if (!Number.isFinite(v)) return v;
  return undefined;
}

/** Division that never yields Infinity; `fallback` is returned on a bad divisor. */
export function safeDiv(a: number, b: number, fallback = NaN): number {
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return fallback;
  const r = a / b;
  return Number.isFinite(r) ? r : fallback;
}

/** Clamp into [lo, hi]; a non-finite input collapses to `lo`. */
export function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  if (hi < lo) return lo;
  return Math.min(hi, Math.max(lo, v));
}

/** Median of the finite values (average of the two central order statistics). */
export function median(values: readonly number[]): number {
  const xs = finiteValues(values).sort((a, b) => a - b);
  if (xs.length === 0) return NaN;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 === 1 ? xs[mid]! : (xs[mid - 1]! + xs[mid]!) / 2;
}

/** Median absolute deviation (raw, not scaled to a normal sigma). */
export function mad(values: readonly number[]): number {
  const med = median(values);
  if (!Number.isFinite(med)) return NaN;
  return median(finiteValues(values).map((v) => Math.abs(v - med)));
}

/**
 * Robust sigma estimate: MAD scaled to be comparable with a normal σ.
 *
 * MAD degenerates to zero when more than half of the sample is identical
 * (a very common shape for instrument data with a held value). In that case
 * fall back to the IQR-based estimate and finally to the standard deviation,
 * so an outlier check never silently disables itself.
 */
export function robustSigma(values: readonly number[]): number {
  const m = mad(values);
  if (Number.isFinite(m) && m > 0) return 1.4826 * m;
  const q1 = quantile(values, 0.25);
  const q3 = quantile(values, 0.75);
  const iqr = q3 - q1;
  if (Number.isFinite(iqr) && iqr > 0) return iqr / 1.349;
  const s = sd(values);
  return Number.isFinite(s) ? s : NaN;
}

/** Linear-interpolation quantile (p in [0, 1]) of the finite values. */
export function quantile(values: readonly number[], p: number): number {
  const xs = finiteValues(values).sort((a, b) => a - b);
  if (xs.length === 0) return NaN;
  if (xs.length === 1) return xs[0]!;
  const q = clamp(p, 0, 1) * (xs.length - 1);
  const lo = Math.floor(q);
  const hi = Math.ceil(q);
  if (lo === hi) return xs[lo]!;
  return xs[lo]! + (xs[hi]! - xs[lo]!) * (q - lo);
}

/** Sample standard deviation (n-1). NaN when fewer than two finite values. */
export function sd(values: readonly number[]): number {
  const xs = finiteValues(values);
  if (xs.length < 2) return NaN;
  const m = xs.reduce((s, v) => s + v, 0) / xs.length;
  const ss = xs.reduce((s, v) => s + (v - m) ** 2, 0);
  return Math.sqrt(ss / (xs.length - 1));
}

/** Standard error of the mean. */
export function standardError(values: readonly number[]): number {
  const xs = finiteValues(values);
  if (xs.length < 2) return NaN;
  return sd(xs) / Math.sqrt(xs.length);
}

/** Symmetric z-scores using the sample σ; constant input maps to zeros. */
export function zscores(values: readonly number[]): number[] {
  const xs = finiteValues(values);
  const m = xs.reduce((s, v) => s + v, 0) / Math.max(1, xs.length);
  const s = sd(xs);
  if (!Number.isFinite(s) || s === 0) return values.map(() => 0);
  return values.map((v) => (Number.isFinite(v) ? (v - m) / s : NaN));
}

/** Robust z-scores using MAD·1.4826; constant input maps to zeros. */
export function robustZscores(values: readonly number[]): number[] {
  const med = median(values);
  const sigma = robustSigma(values);
  if (!Number.isFinite(med) || !Number.isFinite(sigma) || sigma === 0) {
    return values.map(() => 0);
  }
  return values.map((v) => (Number.isFinite(v) ? (v - med) / sigma : NaN));
}

/** Min–max normalisation to [0, 1]; a constant column maps to 0.5. */
export function minmax(values: readonly number[]): number[] {
  const xs = finiteValues(values);
  if (xs.length === 0) return values.map(() => NaN);
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  if (hi === lo) return values.map(() => 0.5);
  return values.map((v) => (Number.isFinite(v) ? (v - lo) / (hi - lo) : NaN));
}

/** Winsorise finite values to the [median − k·σ, median + k·σ] interval. */
export function winsorize(values: readonly number[], k: number): number[] {
  const med = median(values);
  const sigma = robustSigma(values);
  if (!Number.isFinite(med) || !Number.isFinite(sigma) || sigma === 0) return [...values];
  const lim = Math.abs(k) * sigma;
  if (lim === 0) return [...values];
  const lo = med - lim;
  const hi = med + lim;
  return values.map((v) => (Number.isFinite(v) ? clamp(v, lo, hi) : v));
}

/** Replace non-finite cells according to a policy; returns the new column. */
export function imputeColumn(
  values: readonly number[],
  policy: 'zero' | 'mean' | 'median' | 'interpolate',
): number[] {
  const finite = finiteValues(values);
  if (policy === 'zero') return values.map((v) => (Number.isFinite(v) ? v : 0));
  if (finite.length === 0) return values.map(() => NaN);
  if (policy === 'mean') {
    const m = finite.reduce((s, v) => s + v, 0) / finite.length;
    return values.map((v) => (Number.isFinite(v) ? v : m));
  }
  if (policy === 'median') {
    const m = median(finite);
    return values.map((v) => (Number.isFinite(v) ? v : m));
  }
  // interpolate: carry the previous finite value forward, then the next one
  // backwards for a leading gap.
  const out = [...values];
  let last = NaN;
  for (let i = 0; i < out.length; i += 1) {
    if (Number.isFinite(out[i]!)) last = out[i]!;
    else if (Number.isFinite(last)) out[i] = last;
  }
  let next = NaN;
  for (let i = out.length - 1; i >= 0; i -= 1) {
    if (Number.isFinite(out[i]!)) next = out[i]!;
    else if (!Number.isFinite(out[i]!) && Number.isFinite(next)) out[i] = next;
  }
  return out;
}

/**
 * Drop rows that contain any non-finite cell. Returns the kept row indices
 * so the caller can report how many rows were discarded.
 */
export function completeRows(rows: readonly number[][]): { kept: number[][]; dropped: number } {
  const kept: number[][] = [];
  let dropped = 0;
  for (const row of rows) {
    if (row.every((v) => Number.isFinite(v))) kept.push(row);
    else dropped += 1;
  }
  return { kept, dropped };
}

/** Summarise a numeric column for a diagnostics strip. */
export interface ColumnSummary {
  n: number;
  missing: number;
  mean: number;
  sd: number;
  median: number;
  mad: number;
  min: number;
  max: number;
  unique: number;
}

export function summarizeColumn(values: readonly number[]): ColumnSummary {
  const xs = finiteValues(values);
  const unique = new Set(xs).size;
  return {
    n: xs.length,
    missing: values.length - xs.length,
    mean: xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : NaN,
    sd: sd(xs),
    median: median(xs),
    mad: mad(xs),
    min: xs.length ? Math.min(...xs) : NaN,
    max: xs.length ? Math.max(...xs) : NaN,
    unique,
  };
}

/** True when the column carries no usable variation. */
export function isConstant(values: readonly number[]): boolean {
  const xs = finiteValues(values);
  if (xs.length < 2) return true;
  return Math.min(...xs) === Math.max(...xs);
}

/**
 * Fraction of a value's magnitude that exceeds `k` robust sigmas — a cheap
 * outlier pressure indicator used by several kernels.
 */
export function outlierFraction(values: readonly number[], k: number): number {
  const xs = finiteValues(values);
  if (xs.length === 0) return 0;
  const med = median(xs);
  const sigma = robustSigma(values);
  if (!Number.isFinite(sigma) || sigma === 0) return 0;
  let hits = 0;
  for (const v of xs) if (Math.abs(v - med) > Math.abs(k) * sigma) hits += 1;
  return hits / xs.length;
}

/** A stable hash of a numeric vector — used for result fingerprints. */
export function vectorHash(values: readonly number[]): string {
  let h = 2166136261;
  for (const v of values) {
    const s = Number.isFinite(v) ? v.toPrecision(10) : 'nan';
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
