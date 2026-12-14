// ==========================================================================
// Distribution fitting and normality tests for the Q–Q plot (spec 015)
//
// Fits normal / exponential / gamma / Weibull by MLE or moments, evaluates the
// quantile and density, builds the delta-method Q–Q confidence band and runs
// Kolmogorov–Smirnov, Anderson–Darling and Shapiro–Francia tests. Pure and
// deterministic (the Shapiro–Francia p-value uses a seeded Monte Carlo).
// ==========================================================================

import { gammaP, logGamma, meanOf, normQuantile, quantileSorted, sdOf } from '../../shared/chartStats';
import { cellRng, dataFingerprint } from '../../shared/chartResearch';

export type Distribution = 'normal' | 'exponential' | 'gamma' | 'weibull';
export type FitMethod = 'mle' | 'mom';
export type NormalityTest = 'shapiro' | 'ad' | 'ks';

export interface FitResult {
  distribution: Distribution;
  method: FitMethod;
  /** normal: [mean, sd]; exponential: [rate]; gamma: [shape, scale]; weibull: [shape, scale]. */
  params: number[];
  logLikelihood: number;
}

/** Digamma ψ(x) via recurrence + the asymptotic series (|error| < 1e-10 for x > 6). */
export function digamma(x: number): number {
  let value = x;
  let result = 0;
  while (value < 6) {
    result -= 1 / value;
    value += 1;
  }
  const inv = 1 / value;
  const inv2 = inv * inv;
  result += Math.log(value) - 0.5 * inv - inv2 / 12 + inv2 * inv2 / 120 - inv2 * inv2 * inv2 / 252;
  return result;
}

/** Inverse of the regularized lower incomplete gamma (bisection on P). */
function gammaQuantile(shape: number, p: number): number {
  if (!(shape > 0) || !(p > 0 && p < 1)) return Number.NaN;
  let lo = 0;
  let hi = Math.max(1, shape);
  // Grow the bracket until P(hi) >= p.
  for (let i = 0; i < 200 && gammaP(shape, hi) < p; i += 1) hi *= 2;
  for (let i = 0; i < 120; i += 1) {
    const mid = 0.5 * (lo + hi);
    if (gammaP(shape, mid) < p) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/** Fit a distribution; NaN parameters when the sample cannot support the fit. */
export function fitDistribution(values: readonly number[], distribution: Distribution, method: FitMethod): FitResult {
  const finite = values.filter((value) => Number.isFinite(value));
  const n = finite.length;
  const nan: FitResult = { distribution, method, params: [Number.NaN, Number.NaN], logLikelihood: Number.NaN };
  if (n < 3) return nan;
  const mean = meanOf(finite);
  const sd = sdOf(finite);
  if (distribution === 'normal') {
    if (!(sd > 0)) return nan;
    let logLikelihood = 0;
    for (const value of finite) logLikelihood += Math.log(1 / (sd * Math.sqrt(2 * Math.PI))) - ((value - mean) ** 2) / (2 * sd * sd);
    return { distribution, method, params: [mean, sd], logLikelihood };
  }
  if (finite.some((value) => value <= 0)) return nan;
  if (distribution === 'exponential') {
    const rate = 1 / mean;
    let logLikelihood = 0;
    for (const value of finite) logLikelihood += Math.log(rate) - rate * value;
    return { distribution, method, params: [rate], logLikelihood };
  }
  if (distribution === 'gamma') {
    if (!(sd > 0)) return nan;
    let shape: number;
    let scale: number;
    if (method === 'mom') {
      shape = (mean * mean) / (sd * sd);
      scale = (sd * sd) / mean;
    } else {
      const logMean = meanOf(finite.map((value) => Math.log(value)));
      // Solve ln k − ψ(k) = ln(mean / geometric mean) by bisection.
      const target = Math.log(mean) - logMean;
      let lo = 1e-3;
      let hi = 1e3;
      for (let i = 0; i < 200; i += 1) {
        const mid = Math.sqrt(lo * hi);
        if (Math.log(mid) - digamma(mid) < target) lo = mid;
        else hi = mid;
      }
      shape = Math.sqrt(lo * hi);
      scale = mean / shape;
    }
    let logLikelihood = 0;
    for (const value of finite) {
      logLikelihood += (shape - 1) * Math.log(value) - value / scale - logGamma(shape) - shape * Math.log(scale);
    }
    return { distribution, method, params: [shape, scale], logLikelihood };
  }
  // Weibull(shape k, scale λ).
  if (!(sd > 0)) return nan;
  const logMean = meanOf(finite.map((value) => Math.log(value)));
  let shape: number;
  if (method === 'mom') {
    const cv2 = (sd / mean) ** 2;
    // Solve Γ(1+2/k)/Γ(1+1/k)² = 1 + CV² by bisection on k.
    let lo = 1e-3;
    let hi = 1e3;
    for (let i = 0; i < 200; i += 1) {
      const mid = Math.sqrt(lo * hi);
      const ratio = Math.exp(logGamma(1 + 2 / mid) - 2 * logGamma(1 + 1 / mid));
      if (ratio > 1 + cv2) lo = mid;
      else hi = mid;
    }
    shape = Math.sqrt(lo * hi);
  } else {
    // MLE equation: Σ x^k ln x / Σ x^k − 1/k = mean(ln x).
    let lo = 1e-3;
    let hi = 1e3;
    for (let i = 0; i < 200; i += 1) {
      const k = Math.sqrt(lo * hi);
      let numerator = 0;
      let denominator = 0;
      for (const value of finite) {
        const term = value ** k;
        numerator += term * Math.log(value);
        denominator += term;
      }
      const lhs = numerator / denominator - 1 / k;
      if (lhs > logMean) lo = k;
      else hi = k;
    }
    shape = Math.sqrt(lo * hi);
  }
  const scale = mean / Math.exp(logGamma(1 + 1 / shape));
  let logLikelihood = 0;
  for (const value of finite) {
    logLikelihood += Math.log(shape / scale) + (shape - 1) * Math.log(value / scale) - (value / scale) ** shape;
  }
  return { distribution, method, params: [shape, scale], logLikelihood };
}

/** Quantile of the fitted distribution in data units. */
export function distributionQuantile(fit: FitResult, p: number): number {
  if (!(p > 0 && p < 1)) return Number.NaN;
  if (fit.distribution === 'normal') {
    const [mean, sd] = fit.params;
    return sd! > 0 ? mean! + sd! * normQuantile(p) : Number.NaN;
  }
  if (fit.distribution === 'exponential') {
    const [rate] = fit.params;
    return rate! > 0 ? -Math.log(1 - p) / rate! : Number.NaN;
  }
  if (fit.distribution === 'gamma') {
    const [shape, scale] = fit.params;
    return shape! > 0 && scale! > 0 ? scale! * gammaQuantile(shape!, p) : Number.NaN;
  }
  const [shape, scale] = fit.params;
  return shape! > 0 && scale! > 0 ? scale! * Math.pow(-Math.log(1 - p), 1 / shape!) : Number.NaN;
}

/** Density of the fitted distribution. */
export function distributionPdf(fit: FitResult, x: number): number {
  if (!Number.isFinite(x)) return Number.NaN;
  if (fit.distribution === 'normal') {
    const [mean, sd] = fit.params;
    return sd! > 0 ? Math.exp(-((x - mean!) ** 2) / (2 * sd! * sd!)) / (sd! * Math.sqrt(2 * Math.PI)) : Number.NaN;
  }
  if (x <= 0) return 0;
  if (fit.distribution === 'exponential') {
    const [rate] = fit.params;
    return rate! > 0 ? rate! * Math.exp(-rate! * x) : Number.NaN;
  }
  if (fit.distribution === 'gamma') {
    const [shape, scale] = fit.params;
    if (!(shape! > 0 && scale! > 0)) return Number.NaN;
    return Math.exp((shape! - 1) * Math.log(x) - x / scale! - logGamma(shape!) - shape! * Math.log(scale!));
  }
  const [shape, scale] = fit.params;
  if (!(shape! > 0 && scale! > 0)) return Number.NaN;
  return (shape! / scale!) * (x / scale!) ** (shape! - 1) * Math.exp(-((x / scale!) ** shape!));
}

/** CDF of the fitted distribution. */
export function distributionCdf(fit: FitResult, x: number): number {
  if (!Number.isFinite(x)) return Number.NaN;
  if (fit.distribution === 'normal') {
    const [mean, sd] = fit.params;
    return sd! > 0 ? 0.5 * (1 + erfApprox((x - mean!) / (sd! * Math.SQRT2))) : Number.NaN;
  }
  if (x <= 0) return 0;
  if (fit.distribution === 'exponential') {
    const [rate] = fit.params;
    return 1 - Math.exp(-rate! * x);
  }
  if (fit.distribution === 'gamma') {
    const [shape, scale] = fit.params;
    return gammaP(shape!, x / scale!);
  }
  const [shape, scale] = fit.params;
  return 1 - Math.exp(-((x / scale!) ** shape!));
}

function erfApprox(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  return sign * (1 - poly * Math.exp(-ax * ax));
}

export interface TestResult {
  test: NormalityTest;
  statistic: number;
  pValue: number;
}

/**
 * Kolmogorov–Smirnov test of the sample against the fitted distribution.
 * The p-value uses the asymptotic Kolmogorov series, which is adequate for
 * the sample sizes this plot is meant for (n ≥ 8 recommended).
 */
export function ksTest(values: readonly number[], fit: FitResult): TestResult {
  const sorted = [...values].filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  const n = sorted.length;
  if (n < 3) return { test: 'ks', statistic: Number.NaN, pValue: Number.NaN };
  let d = 0;
  for (let i = 0; i < n; i += 1) {
    const cdf = distributionCdf(fit, sorted[i]!);
    if (!Number.isFinite(cdf)) return { test: 'ks', statistic: Number.NaN, pValue: Number.NaN };
    d = Math.max(d, (i + 1) / n - cdf, cdf - i / n);
  }
  const root = Math.sqrt(n);
  let sum = 0;
  for (let k = 1; k <= 100; k += 1) {
    const term = 2 * (-1) ** (k - 1) * Math.exp(-2 * k * k * (root * d) ** 2);
    sum += term;
    if (Math.abs(term) < 1e-12) break;
  }
  return { test: 'ks', statistic: d, pValue: Math.max(0, Math.min(1, sum)) };
}

/**
 * Anderson–Darling test with the parameters estimated from the sample
 * (D'Agostino–Stephens p-value approximation).
 */
export function adTest(values: readonly number[], fit: FitResult): TestResult {
  const sorted = [...values].filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  const n = sorted.length;
  if (n < 8) return { test: 'ad', statistic: Number.NaN, pValue: Number.NaN };
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const cdf = distributionCdf(fit, sorted[i]!);
    const upper = distributionCdf(fit, sorted[n - 1 - i]!);
    if (!(cdf > 0 && cdf < 1) || !(upper > 0 && upper < 1)) {
      return { test: 'ad', statistic: Number.NaN, pValue: Number.NaN };
    }
    sum += (2 * i + 1) * (Math.log(cdf) + Math.log(1 - upper));
  }
  const a2 = -n - sum / n;
  const scaled = a2 * (1 + 0.75 / n + 2.25 / (n * n));
  let p: number;
  if (scaled < 0.2) p = 1 - Math.exp(-13.436 + 101.14 * scaled - 223.73 * scaled * scaled);
  else if (scaled < 0.34) p = 1 - Math.exp(-8.318 + 42.796 * scaled - 59.938 * scaled * scaled);
  else if (scaled < 0.6) p = Math.exp(0.9177 - 4.279 * scaled - 1.38 * scaled * scaled);
  else if (scaled < 10) p = Math.exp(1.2937 - 5.709 * scaled + 0.0186 * scaled * scaled);
  else p = 0;
  return { test: 'ad', statistic: a2, pValue: Math.max(0, Math.min(1, p)) };
}

/** Correlation of the sorted sample with the Blom normal scores (Shapiro–Francia W′). */
export function normalScoreCorrelation(sorted: readonly number[]): number {
  const n = sorted.length;
  if (n < 3) return Number.NaN;
  const scores = Array.from({ length: n }, (_, i) => normQuantile((i + 1 - 0.375) / (n + 0.25)));
  const meanScore = meanOf(scores);
  const meanSample = meanOf(sorted);
  let num = 0;
  let den1 = 0;
  let den2 = 0;
  for (let i = 0; i < n; i += 1) {
    const ds = scores[i]! - meanScore;
    const dv = sorted[i]! - meanSample;
    num += ds * dv;
    den1 += ds * ds;
    den2 += dv * dv;
  }
  if (!(den1 > 0 && den2 > 0)) return Number.NaN;
  return num / Math.sqrt(den1 * den2);
}

/**
 * Shapiro–Francia W′ with a seeded Monte Carlo null distribution (the same
 * distribution-free route as the histogram plugin; Shapiro–Wilk needs R's
 * coefficient tables).
 */
export function shapiroFranciaTest(values: readonly number[], seed: number, resamples = 999): TestResult & { w: number } {
  const sorted = [...values].filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  const n = sorted.length;
  if (n < 3 || n > 5000) return { test: 'shapiro', statistic: Number.NaN, pValue: Number.NaN, w: Number.NaN };
  const w = normalScoreCorrelation(sorted);
  if (!Number.isFinite(w)) return { test: 'shapiro', statistic: Number.NaN, pValue: Number.NaN, w };
  const rng = cellRng(seed, n, 17);
  const sample = new Array<number>(n);
  let atMost = 0;
  for (let r = 0; r < resamples; r += 1) {
    for (let i = 0; i < n; i += 2) {
      const u1 = Math.max(rng(), 1e-300);
      const u2 = rng();
      const radius = Math.sqrt(-2 * Math.log(u1));
      sample[i] = radius * Math.cos(2 * Math.PI * u2);
      if (i + 1 < n) sample[i + 1] = radius * Math.sin(2 * Math.PI * u2);
    }
    sample.sort((a, b) => a - b);
    const sim = normalScoreCorrelation(sample);
    if (Number.isFinite(sim) && sim <= w) atMost += 1;
  }
  return { test: 'shapiro', statistic: w, pValue: (1 + atMost) / (resamples + 1), w };
}

/**
 * Delta-method confidence band for the sample quantiles at the probabilities
 * p_i = (i − 0.5)/n: q(p) ± z_{1−α/2}·√(p(1−p)/n) / f(q(p)).
 */
export function qqBand(
  fit: FitResult,
  n: number,
  alpha: number,
): Array<{ p: number; theoretical: number; low: number; high: number }> {
  const z = normQuantile(1 - alpha / 2);
  const band: Array<{ p: number; theoretical: number; low: number; high: number }> = [];
  for (let i = 0; i < n; i += 1) {
    const p = (i + 0.5) / n;
    const theoretical = distributionQuantile(fit, p);
    const density = distributionPdf(fit, theoretical);
    const half = density > 0 ? (z * Math.sqrt((p * (1 - p)) / n)) / density : Number.NaN;
    band.push({ p, theoretical, low: theoretical - half, high: theoretical + half });
  }
  return band;
}

/** Fingerprint of the fitted model + test (for the ResultRecord). */
export function fitFingerprint(fit: FitResult, values: readonly number[]): string {
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  return dataFingerprint(
    `${fit.distribution}|${fit.method}|${fit.params.map((value) => value.toPrecision(12)).join(',')}|${sorted.slice(0, 4096).join(',')}`,
  );
}

/** Q1/Q3 helper reused by the reference line. */
export function quartiles(values: readonly number[]): [number, number] {
  const sorted = [...values].filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  return [quantileSorted(sorted, 0.25), quantileSorted(sorted, 0.75)];
}
