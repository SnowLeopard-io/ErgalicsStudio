// ==========================================================================
// Time semantics, cleaning, smoothing and decomposition (spec 019)
//
// Declares what the first column means (a timestamp, an elapsed time or a
// period label) and in which unit it is given, applies the missing-value and
// outlier policies with a census, smooths with a moving average or a
// Savitzky–Golay filter, and decomposes the series into trend + seasonal +
// residual — classically or with the STL inner loop (loess smoothing of the
// cycle subseries). The trend test is Mann–Kendall with Sen's slope, both
// deterministic, and the residual diagnostics close the loop.
//
// Pure TypeScript: no DOM, no randomness.
// ==========================================================================

import { dataFingerprint, readNumericToken } from '../../shared/chartResearch';
import { meanOf, quantileSorted, sdOf } from '../../shared/chartStats';

export type TimeKind = 'timestamp' | 'relative' | 'period';
export type TimeUnit = 'ms' | 's' | 'min' | 'h' | 'd';
export type MissingPolicy = 'skip' | 'interpolate' | 'hold';
export type OutlierPolicy = 'keep' | 'clip' | 'drop';
export type SmoothKind = 'none' | 'moving' | 'savitzky-golay';
export type DecomposeKind = 'none' | 'classical' | 'stl';

/** Milliseconds per declared unit. */
export const UNIT_MS: Record<TimeUnit, number> = {
  ms: 1,
  s: 1000,
  min: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

/** Days beyond which a second-resolution epoch is almost certainly in ms. */
export const MAX_DECOMPOSE_POINTS = 20_000;

// ---- time column ---------------------------------------------------------------

export interface TimeParse {
  /** Values converted to the declared unit. */
  values: number[];
  unparsable: number;
  missing: number;
  /** Rows whose timestamp ran backwards before sorting. */
  outOfOrder: number;
  /** Repeated timestamps. */
  duplicates: number;
}

/**
 * Read one time cell. A numeric cell is taken as *already expressed in the
 * declared unit*; an ISO-8601 string is parsed as a timestamp (milliseconds)
 * and converted. Anything else is unparsable.
 */
export function parseTimeToken(token: string, unit: TimeUnit, kind: TimeKind): number | null {
  const text = token.trim();
  if (text === '') return null;
  const numeric = readNumericToken(text);
  if (numeric !== null) return numeric;
  if (kind !== 'timestamp') return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? ms / UNIT_MS[unit] : null;
}

/**
 * Convert the first column into the declared unit and report the time-quality
 * census: unparsable cells, duplicates and rows that arrived out of order.
 * The returned values stay in *file order* — the caller decides whether a
 * reordering is wanted, so the census keeps its meaning.
 */
export function parseTimeColumn(
  tokens: readonly string[],
  unit: TimeUnit,
  kind: TimeKind,
): TimeParse {
  const values: number[] = [];
  let unparsable = 0;
  let missing = 0;
  for (const token of tokens) {
    const value = parseTimeToken(token, unit, kind);
    if (value === null) {
      if (token.trim() === '') missing += 1;
      else unparsable += 1;
      continue;
    }
    values.push(value);
  }
  let outOfOrder = 0;
  for (let i = 1; i < values.length; i += 1) if (values[i]! < values[i - 1]!) outOfOrder += 1;
  const seen = new Set<number>();
  let duplicates = 0;
  for (const value of values) {
    if (seen.has(value)) duplicates += 1;
    else seen.add(value);
  }
  return { values, unparsable, missing, outOfOrder, duplicates };
}

/** Sort time and its series together (a stable sort keeps duplicate order). */
export function sortByTime(
  time: readonly number[],
  series: ReadonlyArray<readonly number[]>,
): { time: number[]; series: number[][] } {
  const order = time.map((value, index) => ({ value, index }));
  order.sort((a, b) => a.value - b.value || a.index - b.index);
  return {
    time: order.map((entry) => entry.value),
    series: series.map((values) => order.map((entry) => values[entry.index] ?? Number.NaN)),
  };
}

/** Human label of one time point: ISO for timestamps, the unit otherwise. */
export function timeLabel(value: number, unit: TimeUnit, kind: TimeKind): string {
  if (kind === 'timestamp') {
    const ms = value * UNIT_MS[unit];
    const date = new Date(ms);
    return Number.isFinite(ms) && !Number.isNaN(date.getTime()) ? date.toISOString() : String(value);
  }
  return `${value}${unit === 'ms' ? 'ms' : unit}`;
}

export interface TimeRange {
  start: number;
  end: number;
  span: number;
  /** Median sampling interval, NaN when fewer than two points. */
  cadence: number;
  label: string;
}

/** Start, end, span and the median sampling interval of a sorted time axis. */
export function timeRangeOf(time: readonly number[], unit: TimeUnit, kind: TimeKind): TimeRange {
  if (time.length === 0) {
    return { start: Number.NaN, end: Number.NaN, span: Number.NaN, cadence: Number.NaN, label: '—' };
  }
  const sorted = [...time].sort((a, b) => a - b);
  const start = sorted[0]!;
  const end = sorted[sorted.length - 1]!;
  const steps: number[] = [];
  for (let i = 1; i < sorted.length; i += 1) steps.push(sorted[i]! - sorted[i - 1]!);
  steps.sort((a, b) => a - b);
  const cadence = steps.length > 0 ? quantileSorted(steps, 0.5) : Number.NaN;
  return {
    start,
    end,
    span: end - start,
    cadence,
    label: `${timeLabel(start, unit, kind)} → ${timeLabel(end, unit, kind)}`,
  };
}

// ---- value cleaning -------------------------------------------------------------

export interface CleaningResult {
  values: number[];
  /** Cells that were empty or unreadable. */
  missing: number;
  /** Cells the policy filled in. */
  imputed: number;
  /** Cells the outlier policy touched. */
  outliers: number;
  /** Indices (after sorting) of the points that were flagged. */
  outlierIndices: number[];
}

/** Fences of the 3×IQR rule, returned as [low, high]. */
export function outlierFences(values: readonly number[]): [number, number] {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length < 4) return [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY];
  const q1 = quantileSorted(sorted, 0.25);
  const q3 = quantileSorted(sorted, 0.75);
  const iqr = q3 - q1;
  return [q1 - 3 * iqr, q3 + 3 * iqr];
}

/**
 * Apply the missing-value policy to one series. `skip` leaves the gap (NaN)
 * so the polyline breaks, `interpolate` draws a straight line between the
 * surrounding observations, `hold` repeats the last known value. Leading gaps
 * that have nothing to hold on to stay NaN.
 */
export function applyMissingPolicy(values: readonly number[], policy: MissingPolicy): CleaningResult {
  const out = values.map((value) => (Number.isFinite(value) ? value : Number.NaN));
  let missing = 0;
  let imputed = 0;
  for (const value of out) if (!Number.isFinite(value)) missing += 1;
  if (policy === 'skip') return { values: out, missing, imputed, outliers: 0, outlierIndices: [] };
  if (policy === 'hold') {
    let last = Number.NaN;
    for (let i = 0; i < out.length; i += 1) {
      if (Number.isFinite(out[i]!)) last = out[i]!;
      else if (Number.isFinite(last)) {
        out[i] = last;
        imputed += 1;
      }
    }
    return { values: out, missing, imputed, outliers: 0, outlierIndices: [] };
  }
  // Linear interpolation between the surrounding observations.
  let i = 0;
  while (i < out.length) {
    if (Number.isFinite(out[i]!)) {
      i += 1;
      continue;
    }
    let j = i;
    while (j < out.length && !Number.isFinite(out[j]!)) j += 1;
    const before = out[i - 1];
    const after = out[j];
    if (before !== undefined && after !== undefined && Number.isFinite(before) && Number.isFinite(after)) {
      const span = j - i + 1;
      for (let k = i; k < j; k += 1) {
        out[k] = before + ((after - before) * (k - i + 1)) / span;
        imputed += 1;
      }
    }
    i = j;
  }
  return { values: out, missing, imputed, outliers: 0, outlierIndices: [] };
}

/**
 * Apply the outlier policy with the 3×IQR fences: `keep` only counts the
 * flags, `clip` pulls them onto the fence and `drop` turns them into gaps.
 */
export function applyOutlierPolicy(values: readonly number[], policy: OutlierPolicy): CleaningResult {
  const out = [...values];
  const [low, high] = outlierFences(out);
  const outlierIndices: number[] = [];
  for (let i = 0; i < out.length; i += 1) {
    const value = out[i]!;
    if (!Number.isFinite(value) || (value >= low && value <= high)) continue;
    outlierIndices.push(i);
    if (policy === 'clip') out[i] = value < low ? low : high;
    else if (policy === 'drop') out[i] = Number.NaN;
  }
  return { values: out, missing: 0, imputed: 0, outliers: outlierIndices.length, outlierIndices };
}

// ---- smoothing ------------------------------------------------------------------

/**
 * Centred moving average. An even window averages the two middle points, and
 * the edges shrink to the points that exist, so the output never grows holes.
 */
export function movingAverage(values: readonly number[], window: number): number[] {
  const w = Math.max(1, Math.round(window));
  const n = values.length;
  if (w <= 1 || n === 0) return [...values];
  const half = Math.floor(w / 2);
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) {
    let sum = 0;
    let count = 0;
    const from = w % 2 === 0 ? i - half + 1 : i - half;
    const to = i + half;
    for (let k = from; k <= to; k += 1) {
      if (k < 0 || k >= n) continue;
      const value = values[k]!;
      if (!Number.isFinite(value)) continue;
      sum += value;
      count += 1;
    }
    out.push(count > 0 ? sum / count : Number.NaN);
  }
  return out;
}

/**
 * Local linear (loess) smoothing with tricube weights: at every point fit
 * y = a + b·(k − i) over the window and take the intercept. A straight line is
 * reproduced exactly; a gap is skipped.
 */
export function loessSmooth(values: readonly number[], window: number): number[] {
  const n = values.length;
  const w = Math.max(3, Math.round(window) | 1);
  if (n === 0) return [];
  const half = Math.floor(w / 2);
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) {
    // Nearest neighbours first: the window follows the data across gaps.
    const candidates: number[] = [];
    for (let k = Math.max(0, i - half); k <= Math.min(n - 1, i + half); k += 1) {
      if (Number.isFinite(values[k]!)) candidates.push(k);
    }
    if (candidates.length < 2) {
      out.push(Number.isFinite(values[i]!) ? values[i]! : Number.NaN);
      continue;
    }
    const radius = Math.max(1, ...candidates.map((k) => Math.abs(k - i)));
    const weights = candidates.map((k) => {
      const d = Math.abs(k - i) / (radius + 1);
      return { k, w: (1 - d ** 3) ** 3 };
    });
    const totalW = weights.reduce((acc, entry) => acc + entry.w, 0);
    if (!(totalW > 0)) {
      out.push(values[i]!);
      continue;
    }
    const meanK = weights.reduce((acc, entry) => acc + entry.k * entry.w, 0) / totalW;
    const meanY = weights.reduce((acc, entry) => acc + values[entry.k]! * entry.w, 0) / totalW;
    let sxx = 0;
    let sxy = 0;
    for (const entry of weights) {
      const dx = entry.k - meanK;
      sxx += entry.w * dx * dx;
      sxy += entry.w * dx * (values[entry.k]! - meanY);
    }
    const slope = sxx > 0 ? sxy / sxx : 0;
    out.push(meanY + slope * (i - meanK));
  }
  return out;
}

/** Determinant of a 3×3 matrix given row-major. */
function det3(m: readonly [number, number, number, number, number, number, number, number, number]): number {
  return (
    m[0] * (m[4] * m[8] - m[5] * m[7]) -
    m[1] * (m[3] * m[8] - m[5] * m[6]) +
    m[2] * (m[3] * m[7] - m[4] * m[6])
  );
}

/**
 * Savitzky–Golay filter (quadratic, degree 2): the local least-squares fit of
 * a parabola over the window, evaluated at its centre. Reproduces any
 * quadratic exactly, which is what makes it usable for peak shapes.
 */
export function savitzkyGolay(values: readonly number[], window: number): number[] {
  const n = values.length;
  if (n === 0) return [];
  const w = Math.max(5, Math.round(window) | 1);
  const half = Math.floor(w / 2);
  const offsets: number[] = [];
  for (let k = -half; k <= half; k += 1) offsets.push(k);
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const pairs: Array<[number, number]> = [];
    for (const offset of offsets) {
      const k = i + offset;
      if (k < 0 || k >= n) continue;
      const value = values[k]!;
      if (!Number.isFinite(value)) continue;
      pairs.push([k - i, value]);
    }
    if (pairs.length < 3) {
      out.push(Number.isFinite(values[i]!) ? values[i]! : Number.NaN);
      continue;
    }
    // Normal equations of the quadratic fit in the local coordinate k − i.
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    let s3 = 0;
    let s4 = 0;
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (const [k, y] of pairs) {
      s0 += 1;
      s1 += k;
      s2 += k * k;
      s3 += k * k * k;
      s4 += k * k * k * k;
      b0 += y;
      b1 += k * y;
      b2 += k * k * y;
    }
    const matrix: [number, number, number, number, number, number, number, number, number] = [s0, s1, s2, s1, s2, s3, s2, s3, s4];
    const determinant = det3(matrix);
    if (!(Math.abs(determinant) > 1e-12)) {
      out.push(values[i]!);
      continue;
    }
    // Cramer's rule for the constant term: the fitted value at the centre.
    const a0 = det3([b0, s1, s2, b1, s2, s3, b2, s3, s4]) / determinant;
    out.push(Number.isFinite(a0) ? a0 : values[i]!);
  }
  return out;
}

// ---- decomposition ----------------------------------------------------------------

export interface Decomposition {
  method: DecomposeKind;
  period: number;
  trend: number[];
  seasonal: number[];
  residual: number[];
  /** max |y − (trend + seasonal + residual)|; the reconstruction check. */
  reconstructionError: number;
}

/**
 * Textbook centred moving average of `period`: an odd period averages 2m+1
 * points, an even one halves the two end weights (the classic 2×period
 * average). Positions without a full window stay NaN — which is exactly what
 * makes the seasonal estimate trustworthy.
 */
export function centredMovingAverage(values: readonly number[], period: number): number[] {
  const p = Math.max(2, Math.round(period));
  const n = values.length;
  const out = new Array<number>(n).fill(Number.NaN);
  const m = Math.floor(p / 2);
  for (let i = m; i <= n - 1 - m; i += 1) {
    let sum = 0;
    let good = true;
    for (let k = i - m; k <= i + m; k += 1) {
      const value = values[k];
      if (value === undefined || !Number.isFinite(value)) {
        good = false;
        break;
      }
      const weight = p % 2 === 0 && (k === i - m || k === i + m) ? 0.5 : 1;
      sum += value * weight;
    }
    if (good) out[i] = sum / p;
  }
  return out;
}

/** Seasonal profile: the mean of each cycle phase, centred on zero. */
function seasonalProfile(detrended: readonly number[], period: number): number[] {
  const sums = new Array<number>(period).fill(0);
  const counts = new Array<number>(period).fill(0);
  for (let i = 0; i < detrended.length; i += 1) {
    const value = detrended[i]!;
    if (!Number.isFinite(value)) continue;
    const phase = i % period;
    sums[phase] = (sums[phase] ?? 0) + value;
    counts[phase] = (counts[phase] ?? 0) + 1;
  }
  const profile = sums.map((sum, phase) => ((counts[phase] ?? 0) > 0 ? sum / counts[phase]! : 0));
  const centre = meanOf(profile);
  return profile.map((value) => value - centre);
}

function reconstruct(
  values: readonly number[],
  trend: readonly number[],
  seasonal: readonly number[],
  residual: readonly number[],
): number {
  let worst = 0;
  for (let i = 0; i < values.length; i += 1) {
    const t = trend[i];
    if (t === undefined || !Number.isFinite(t)) continue;
    const sum = t + (seasonal[i] ?? 0) + (residual[i] ?? 0);
    worst = Math.max(worst, Math.abs((values[i] ?? 0) - sum));
  }
  return worst;
}

/**
 * Classical decomposition: trend = centred MA(period), seasonal = the cycle
 * phase means of the detrended series, residual = y − trend − seasonal. The
 * trend is undefined where a full window does not fit, and the residual
 * follows it there; the identity `y = trend + seasonal + residual` therefore
 * holds exactly on every point that carries a trend.
 */
export function classicalDecompose(values: readonly number[], period: number): Decomposition | null {
  const p = Math.round(period);
  if (p < 2 || values.length < 2 * p) return null;
  const trend = centredMovingAverage(values, p);
  const detrended = values.map((value, i) => {
    const t = trend[i]!;
    return Number.isFinite(t) ? value - t : Number.NaN;
  });
  const profile = seasonalProfile(detrended, p);
  const seasonal = values.map((_, i) => profile[i % p]!);
  const residual = values.map((value, i) => {
    const t = trend[i]!;
    return Number.isFinite(t) ? value - t - seasonal[i]! : Number.NaN;
  });
  return { method: 'classical', period: p, trend, seasonal, residual, reconstructionError: reconstruct(values, trend, seasonal, residual) };
}

/**
 * STL-style decomposition (Cleveland et al.): the inner loop alternates loess
 * smoothing of the cycle subseries with a low-pass filter and a loess trend.
 * The seasonal window follows the usual `7 + 4·period` rule and the loop runs
 * four passes by default — with a loess inner smoother a couple more passes
 * than R's `stl` are needed for the seasonal component to settle. The residual
 * is whatever is left, so the identity holds exactly.
 */
export function stlDecompose(
  values: readonly number[],
  period: number,
  options: { iterations?: number; seasonalWindow?: number; trendWindow?: number } = {},
): Decomposition | null {
  const p = Math.round(period);
  const n = values.length;
  if (p < 2 || n < 2 * p) return null;
  const iterations = Math.max(1, Math.round(options.iterations ?? 4));
  const seasonalWindow = options.seasonalWindow ?? ((7 + 4 * p) | 1);
  const trendWindow = options.trendWindow ?? (Math.max(3, Math.round(1.5 * p)) | 1);
  let trend = movingAverage(values, trendWindow);
  let seasonal = new Array<number>(n).fill(0);
  for (let pass = 0; pass < iterations; pass += 1) {
    const detrended = values.map((value, i) => value - trend[i]!);
    // 1. smooth every cycle subseries, then put it back on the timeline
    const smoothed = new Array<number>(n).fill(Number.NaN);
    for (let phase = 0; phase < p; phase += 1) {
      const indices: number[] = [];
      for (let i = phase; i < n; i += p) indices.push(i);
      const sub = loessSmooth(indices.map((i) => detrended[i]!), seasonalWindow);
      indices.forEach((i, k) => {
        smoothed[i] = sub[k]!;
      });
    }
    // 2. low-pass filter: three moving averages, then a loess pass
    const lowPass = loessSmooth(movingAverage(movingAverage(movingAverage(smoothed, p), p), 3), p);
    seasonal = smoothed.map((value, i) => value - lowPass[i]!);
    // 3. trend from the deseasonalised series
    const deseasonal = values.map((value, i) => value - seasonal[i]!);
    trend = loessSmooth(deseasonal, trendWindow);
  }
  const residual = values.map((value, i) => value - trend[i]! - seasonal[i]!);
  return { method: 'stl', period: p, trend, seasonal, residual, reconstructionError: reconstruct(values, trend, seasonal, residual) };
}
export function decompose(
  values: readonly number[],
  kind: DecomposeKind,
  period: number,
  options: { iterations?: number; seasonalWindow?: number; trendWindow?: number } = {},
): Decomposition | null {
  if (kind === 'none') return null;
  return kind === 'classical' ? classicalDecompose(values, period) : stlDecompose(values, period, options);
}

// ---- trend and residuals ----------------------------------------------------------

/**
 * Sen's slope: the median of the pairwise slopes (y_j − y_i)/(t_j − t_i),
 * robust to outliers — the trend the spec asks to publish next to the
 * Mann–Kendall p-value.
 */
export function senSlope(time: readonly number[], values: readonly number[]): number | null {
  const n = Math.min(time.length, values.length);
  const slopes: number[] = [];
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const dt = time[j]! - time[i]!;
      const dy = values[j]! - values[i]!;
      if (dt <= 0 || !Number.isFinite(dy) || !Number.isFinite(dt)) continue;
      slopes.push(dy / dt);
    }
  }
  if (slopes.length === 0) return null;
  slopes.sort((a, b) => a - b);
  return quantileSorted(slopes, 0.5);
}

export interface ResidualStats {
  n: number;
  mean: number;
  sd: number;
  min: number;
  max: number;
  /** Lag-1 autocorrelation of the residual (structure left in it). */
  lag1: number | null;
}

/** Summary of a residual component. */
export function residualStatsOf(residual: readonly number[]): ResidualStats {
  const finite = residual.filter(Number.isFinite);
  if (finite.length === 0) {
    return { n: 0, mean: Number.NaN, sd: Number.NaN, min: Number.NaN, max: Number.NaN, lag1: null };
  }
  const mean = meanOf(finite);
  let low = Infinity;
  let high = -Infinity;
  for (const value of finite) {
    if (value < low) low = value;
    if (value > high) high = value;
  }
  let num = 0;
  let den = 0;
  for (let i = 0; i < residual.length; i += 1) {
    const value = residual[i];
    if (value === undefined || !Number.isFinite(value)) continue;
    const centred = value - mean;
    den += centred * centred;
    const next = residual[i + 1];
    if (next !== undefined && Number.isFinite(next)) num += centred * (next - mean);
  }
  return { n: finite.length, mean, sd: sdOf(finite), min: low, max: high, lag1: den > 0 ? num / den : null };
}

/** Fingerprint of the time axis and the processed series (ResultRecord). */
export function seriesFingerprint(
  time: readonly number[],
  series: ReadonlyArray<{ name: string; values: readonly number[] }>,
  parameters: string,
): string {
  const parts: string[] = [`n=${time.length}`, parameters];
  const budget = Math.min(2048, time.length);
  for (const column of series) {
    parts.push(column.name);
    for (let i = 0; i < budget; i += 1) {
      const value = column.values[i];
      parts.push(Number.isFinite(value) ? (value as number).toPrecision(12) : 'x');
    }
  }
  return dataFingerprint(parts.join(','));
}
