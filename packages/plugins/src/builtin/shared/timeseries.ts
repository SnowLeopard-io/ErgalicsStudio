// ==========================================================================
// timeseries — trend, seasonality and autocorrelation for time-series data.
//
// The time-series plugins (hydrology, water quality, EEG, GNSS, …) each
// reinvented a partial version of this. This module provides the standard
// tools so every one of them can answer the same questions:
//
//   - a linear trend with a slope, an interval and a p-value
//   - the Mann–Kendall non-parametric trend test
//   - the autocorrelation function and the Ljung–Box portmanteau test
//   - an additive seasonal decomposition
//
// Pure TypeScript — deterministic, no randomness, no clock.
// ==========================================================================

import { fitLinearModel, normalCdf } from './inference';
import { quantile } from './numericGuards';

export interface TrendResult {
  /** Slope of the trend per observation. */
  slope: number;
  /** Intercept of the fitted trend. */
  intercept: number;
  /** Standard error of the slope. */
  slopeStdError: number;
  /** Two-sided p-value of the slope. */
  pValue: number;
  /** Lower bound of the slope interval. */
  slopeCiLower: number;
  /** Upper bound of the slope interval. */
  slopeCiUpper: number;
  /** R² of the trend fit. */
  r2: number;
  /** Number of observations used. */
  n: number;
  /** True when the slope is significant at the 5% level. */
  significant: boolean;
}

/**
 * Least-squares linear trend with an interval for the slope.
 *
 * The observation index is the time axis, so the slope is "change per
 * observation" — per day, per month, … depending on the sampling.
 */
export function linearTrend(values: number[], confidenceLevel = 0.95): TrendResult {
  const y = values.filter(Number.isFinite);
  const n = y.length;
  const empty: TrendResult = {
    slope: NaN,
    intercept: NaN,
    slopeStdError: NaN,
    pValue: NaN,
    slopeCiLower: NaN,
    slopeCiUpper: NaN,
    r2: NaN,
    n,
    significant: false,
  };
  if (n < 3) return empty;
  const x = y.map((_, i) => i + 1);
  const fit = fitLinearModel(y, [x], { confidenceLevel, termNames: ['const', 't'] });
  if (!fit) return empty;
  const slope = fit.coefficients[1]!;
  return {
    slope: slope.estimate,
    intercept: fit.coefficients[0]!.estimate,
    slopeStdError: slope.stdError,
    pValue: slope.pValue,
    slopeCiLower: slope.ciLower,
    slopeCiUpper: slope.ciUpper,
    r2: fit.r2,
    n,
    significant: Number.isFinite(slope.pValue) && slope.pValue < 0.05,
  };
}

/**
 * Mann–Kendall non-parametric trend test.
 *
 * Assumes only that the observations are ordered in time, which makes it the
 * standard test for hydrological and environmental trends where normality
 * cannot be assumed.
 */
export function mannKendall(values: number[]): {
  statistic: number;
  z: number;
  pValue: number;
  n: number;
  trend: 'increasing' | 'decreasing' | 'none';
} {
  const y = values.filter(Number.isFinite);
  const n = y.length;
  if (n < 4) {
    return { statistic: 0, z: NaN, pValue: NaN, n, trend: 'none' };
  }
  let s = 0;
  for (let i = 0; i < n - 1; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const d = y[j]! - y[i]!;
      s += d > 0 ? 1 : d < 0 ? -1 : 0;
    }
  }
  // Variance with the tie correction omitted (no ties are expected in the
  // continuous series these plugins handle).
  const variance = (n * (n - 1) * (2 * n + 5)) / 18;
  const sd = Math.sqrt(variance);
  const z = s > 0 ? (s - 1) / sd : s < 0 ? (s + 1) / sd : 0;
  const pValue = Number.isFinite(z) ? 2 * (1 - normalCdf(Math.abs(z))) : NaN;
  return {
    statistic: s,
    z,
    pValue,
    n,
    trend: Math.abs(z) < 1.96 ? 'none' : s > 0 ? 'increasing' : 'decreasing',
  };
}

/** Autocorrelation function up to `maxLag`. */
export function autocorrelation(values: number[], maxLag: number): number[] {
  const y = values.filter(Number.isFinite);
  const n = y.length;
  if (n < 3) return [];
  const mean = y.reduce((s, v) => s + v, 0) / n;
  const denom = y.reduce((s, v) => s + (v - mean) ** 2, 0);
  if (denom <= 0) return new Array<number>(maxLag + 1).fill(NaN);
  const out: number[] = [];
  for (let lag = 0; lag <= maxLag; lag += 1) {
    let s = 0;
    for (let t = lag; t < n; t += 1) s += (y[t]! - mean) * (y[t - lag]! - mean);
    out.push(s / denom);
  }
  return out;
}

/**
 * Ljung–Box portmanteau test on the autocorrelation function.
 *
 * Q = n(n+2)·Σ r_k²/(n−k) is compared with a chi-square distribution; the
 * p-value uses the Wilson–Hilferty approximation, which is accurate enough
 * for the horizons these plugins work at.
 */
export function ljungBox(values: number[], maxLag: number): {
  q: number;
  df: number;
  pValue: number;
} {
  const acf = autocorrelation(values, maxLag);
  const n = values.filter(Number.isFinite).length;
  const h = Math.min(maxLag, Math.max(1, n - 1));
  if (acf.length < 2 || n < 4) {
    return { q: NaN, df: h, pValue: NaN };
  }
  let sum = 0;
  for (let k = 1; k <= h; k += 1) {
    const r = acf[k];
    if (r === undefined || !Number.isFinite(r)) continue;
    sum += (r * r) / (n - k);
  }
  const q = n * (n + 2) * sum;
  // Wilson–Hilferty normal approximation to the chi-square tail.
  const df = h;
  const z = df > 0
    ? (Math.pow(q / df, 1 / 3) - (1 - 2 / (9 * df))) / Math.sqrt(2 / (9 * df))
    : NaN;
  const pValue = Number.isFinite(z) ? 2 * (1 - normalCdf(Math.abs(z))) : NaN;
  return { q, df, pValue };
}

/** Centred moving average with a given window (edge-clamped). */
export function movingAverage(values: number[], window: number): number[] {
  const w = Math.max(1, Math.floor(window));
  if (w < 2) return [...values];
  const half = Math.floor(w / 2);
  return values.map((_, i) => {
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(values.length - 1, i + half); j += 1) {
      const v = values[j];
      if (v !== undefined && Number.isFinite(v)) { sum += v; count += 1; }
    }
    return count ? sum / count : NaN;
  });
}

export interface SeasonalDecomposition {
  /** The smoothed trend. */
  trend: number[];
  /** The seasonal component (additive). */
  seasonal: number[];
  /** The residual (observed − trend − seasonal). */
  residual: number[];
  /** Length of one season. */
  period: number;
}

/**
 * Additive seasonal decomposition: a centred moving average gives the trend,
 * the detrended series is averaged by season, and the remainder is the
 * residual.
 */
export function seasonalDecomposition(values: number[], period: number): SeasonalDecomposition {
  const p = Math.max(2, Math.floor(period));
  const trend = movingAverage(values, p + (p % 2 === 0 ? 1 : 0));
  const detrended = values.map((v, i) => (Number.isFinite(v) && Number.isFinite(trend[i]!) ? v - trend[i]! : NaN));
  const seasonal = new Array<number>(values.length).fill(0);
  for (let phase = 0; phase < p; phase += 1) {
    const bucket: number[] = [];
    for (let i = phase; i < detrended.length; i += p) {
      const v = detrended[i];
      if (v !== undefined && Number.isFinite(v)) bucket.push(v);
    }
    const mean = bucket.length ? bucket.reduce((s, v) => s + v, 0) / bucket.length : 0;
    for (let i = phase; i < detrended.length; i += p) seasonal[i] = mean;
  }
  const residual = values.map((v, i) =>
    Number.isFinite(v) && Number.isFinite(trend[i]!) ? v - trend[i]! - seasonal[i]! : NaN);
  return { trend, seasonal, residual, period: p };
}

/**
 * A simple outlier check against a robust seasonal-trend residual:
 * the fraction of residuals beyond `k` robust sigmas.
 */
export function residualOutlierFraction(residuals: number[], k = 3): number {
  const rs = residuals.filter(Number.isFinite);
  if (rs.length < 4) return 0;
  const med = quantile(rs, 0.5);
  const sigma = (() => {
    const dev = rs.map((v) => Math.abs(v - med));
    const mad = quantile(dev, 0.5);
    if (mad > 0) return 1.4826 * mad;
    const mean = rs.reduce((s, v) => s + v, 0) / rs.length;
    const s = Math.sqrt(rs.reduce((s2, v) => s2 + (v - mean) ** 2, 0) / Math.max(1, rs.length - 1));
    return s;
  })();
  if (!Number.isFinite(sigma) || sigma === 0) return 0;
  let hits = 0;
  for (const r of rs) if (Math.abs(r - med) > k * sigma) hits += 1;
  return hits / rs.length;
}
