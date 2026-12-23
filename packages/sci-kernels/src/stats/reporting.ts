// ==========================================================================
// Ergalics Studio — statistical reporting & assumption diagnostics
//
// Standardizes the fields emitted by hypothesis tests (statistic, df, pValue,
// effect size, confidence interval, n, alpha, method) and exposes reusable
// assumption checks (normality, equal variance, independence, collinearity) so
// plugins can warn before publishing a result whose preconditions fail.
// ==========================================================================

import { mean, variance } from './descriptive';
import { chiSquareCdf, fCdf, normalInv, studentTInv } from './special';

export type AssumptionName = 'normality' | 'equalVariance' | 'independence' | 'noCollinearity';

export interface AssumptionCheck {
  name: AssumptionName;
  /** Test statistic (JB, Brown-Forsythe F, Durbin-Watson d, max VIF). */
  statistic: number;
  /** Upper-tail p-value when the statistic has a known reference distribution. */
  pValue?: number;
  passed: boolean;
  detail: string;
}

export interface AssumptionReport {
  checks: AssumptionCheck[];
  allPassed: boolean;
  warnings: string[];
}

/** Standardized result shape shared across statistical plugins and exports. */
export interface StandardizedStatResult {
  test: string;
  statistic: number;
  df?: number | [number, number];
  pValue: number;
  effectSize?: number;
  effectSizeName?: string;
  ciLow?: number;
  ciHigh?: number;
  ciLevel?: number;
  n: number;
  alpha: number;
  method: string;
  assumptions?: AssumptionReport;
}

export interface StandardizeOptions {
  test: string;
  method: string;
  n: number;
  alpha?: number;
  df?: number | [number, number];
  effectSize?: number;
  effectSizeName?: string;
  ci?: [number, number];
  ciLevel?: number;
  assumptions?: AssumptionReport;
}

/** Wrap a core `{ statistic, df, pValue }` result into the standard shape. */
export function standardizeTestResult(
  result: { statistic: number; df?: number | [number, number]; pValue: number },
  opts: StandardizeOptions,
): StandardizedStatResult {
  const alpha = opts.alpha ?? 0.05;
  return {
    test: opts.test,
    statistic: result.statistic,
    df: opts.df ?? result.df,
    pValue: result.pValue,
    n: opts.n,
    alpha,
    method: opts.method,
    ...(opts.effectSize !== undefined ? { effectSize: opts.effectSize } : {}),
    ...(opts.effectSizeName ? { effectSizeName: opts.effectSizeName } : {}),
    ...(opts.ci
      ? { ciLow: opts.ci[0], ciHigh: opts.ci[1], ciLevel: opts.ciLevel ?? 1 - alpha }
      : {}),
    ...(opts.assumptions ? { assumptions: opts.assumptions } : {}),
  };
}

/** Two-sided Student-t confidence interval for a sample mean. */
export function meanConfidenceInterval(
  x: number[],
  conf = 0.95,
): [number, number] {
  const n = x.length;
  if (n < 2) return [NaN, NaN];
  const m = mean(x);
  const se = Math.sqrt(variance(x, true) / n);
  if (se === 0) return [m, m];
  const t = studentTInv(0.5 + conf / 2, n - 1);
  return [m - t * se, m + t * se];
}

/** Two-sided Student-t CI for the difference of two independent means (Welch). */
export function meanDifferenceCI(
  a: number[],
  b: number[],
  conf = 0.95,
): { difference: number; ci: [number, number]; df: number } {
  const na = a.length;
  const nb = b.length;
  const difference = mean(a) - mean(b);
  if (na < 2 || nb < 2) return { difference, ci: [NaN, NaN], df: NaN };
  const sa = variance(a, true) / na;
  const sb = variance(b, true) / nb;
  const se = Math.sqrt(sa + sb);
  const denom = sa ** 2 / (na - 1) + sb ** 2 / (nb - 1);
  const df = denom === 0 ? na + nb - 2 : (sa + sb) ** 2 / denom;
  if (se === 0) return { difference, ci: [difference, difference], df };
  const t = studentTInv(0.5 + conf / 2, df);
  return { difference, ci: [difference - t * se, difference + t * se], df };
}

/**
 * Jarque-Bera normality test: JB = n/6 * (S^2 + (K - 3)^2 / 4), asymptotically
 * chi-square with 2 df. Suitable for n >= 8; small samples are flagged rather
 * than given a misleading p-value.
 */
export function jarqueBera(x: number[]): { statistic: number; pValue: number; skewness: number; kurtosis: number } {
  const n = x.length;
  if (n < 4) return { statistic: NaN, pValue: NaN, skewness: NaN, kurtosis: NaN };
  const m = mean(x);
  // Jarque–Bera uses population central moments (matching SciPy's jarque_bera).
  const s2 = variance(x, false);
  if (s2 === 0) return { statistic: NaN, pValue: NaN, skewness: 0, kurtosis: NaN };
  const s = Math.sqrt(s2);
  let m3 = 0;
  let m4 = 0;
  for (const v of x) {
    const z = (v - m) / s;
    m3 += z ** 3;
    m4 += z ** 4;
  }
  const skewness = m3 / n;
  const kurtosis = m4 / n;
  const statistic = (n / 6) * (skewness ** 2 + ((kurtosis - 3) ** 2) / 4);
  return { statistic, pValue: 1 - chiSquareCdf(statistic, 2), skewness, kurtosis };
}

/**
 * Brown-Forsythe (median-centered Levene) test of equal variances across
 * groups: one-way ANOVA on |x_ij - median(x_j)| with F(k-1, N-k).
 */
export function leveneTest(groups: number[][]): { statistic: number; pValue: number; df: [number, number] } {
  const valid = groups.filter((g) => g.length > 0);
  if (valid.length < 2) return { statistic: NaN, pValue: NaN, df: [NaN, NaN] };
  const medians = valid.map((g) => {
    const sorted = [...g].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0
      ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
      : sorted[mid] ?? 0;
  });
  const absDev = valid.map((g, j) => g.map((v) => Math.abs(v - medians[j]!)));
  const all = absDev.flat();
  const n = all.length;
  const gm = mean(all);
  let ssb = 0;
  let ssw = 0;
  for (let j = 0; j < absDev.length; j += 1) {
    const g = absDev[j]!;
    const m = mean(g);
    ssb += g.length * (m - gm) ** 2;
    for (const v of g) ssw += (v - m) ** 2;
  }
  const dfb = valid.length - 1;
  const dfw = n - valid.length;
  if (dfw < 1 || ssw === 0) return { statistic: NaN, pValue: NaN, df: [dfb, dfw] };
  const F = (ssb / dfb) / (ssw / dfw);
  return { statistic: F, pValue: 1 - fCdf(F, dfb, dfw), df: [dfb, dfw] };
}

/** Durbin-Watson statistic for serial correlation of residuals (≈2 = independent). */
export function durbinWatson(residuals: number[]): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < residuals.length; i += 1) {
    den += residuals[i]! ** 2;
    if (i > 0) num += (residuals[i]! - residuals[i - 1]!) ** 2;
  }
  return den === 0 ? NaN : num / den;
}

/** Residuals of a simple least-squares fit y ~ a + b·x. */
export function linearResiduals(x: number[], y: number[]): number[] {
  const n = Math.min(x.length, y.length);
  if (n === 0) return [];
  const mx = mean(x.slice(0, n));
  const my = mean(y.slice(0, n));
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i += 1) {
    sxx += (x[i]! - mx) ** 2;
    sxy += (x[i]! - mx) * (y[i]! - my);
  }
  const slope = sxx > 0 ? sxy / sxx : 0;
  return y.slice(0, n).map((v, i) => v - (my + slope * (x[i]! - mx)));
}

function pearson(x: number[], y: number[]): number {
  const mx = mean(x);
  const my = mean(y);
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let t = 0; t < x.length; t += 1) {
    const a = x[t]! - mx;
    const b = y[t]! - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  return dx === 0 || dy === 0 ? 0 : num / Math.sqrt(dx * dy);
}

function inverseMatrix(matrix: number[][]): number[][] | null {
  const n = matrix.length;
  const a = matrix.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) {
      if (Math.abs(a[r]![col]!) > Math.abs(a[pivot]![col]!)) pivot = r;
    }
    if (Math.abs(a[pivot]![col]!) < 1e-10) return null;
    if (pivot !== col) [a[col], a[pivot]] = [a[pivot]!, a[col]!];
    const div = a[col]![col]!;
    for (let c = 0; c < 2 * n; c += 1) a[col]![c]! /= div;
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = a[r]![col]!;
      for (let c = 0; c < 2 * n; c += 1) a[r]![c]! -= factor * a[col]![c]!;
    }
  }
  return a.map((row) => row.slice(n));
}

/** Variance inflation factors from a predictor correlation matrix. */
export function varianceInflationFactors(columns: number[][]): number[] {
  const k = columns.length;
  if (k < 2) return columns.map(() => 1);
  const corr = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let i = 0; i < k; i += 1) {
    corr[i]![i] = 1;
    for (let j = i + 1; j < k; j += 1) {
      const n = Math.min(columns[i]!.length, columns[j]!.length);
      const r = pearson(columns[i]!.slice(0, n), columns[j]!.slice(0, n));
      corr[i]![j] = r;
      corr[j]![i] = r;
    }
  }
  const inv = inverseMatrix(corr);
  if (!inv) return columns.map(() => Infinity);
  return inv.map((row, i) => Math.max(0, row[i] ?? 0));
}

export interface AssumptionInput {
  /** Raw sample(s) for normality / equal-variance checks. */
  samples?: number[][];
  /** Residuals for Durbin-Watson independence check. */
  residuals?: number[];
  /** Predictor columns for VIF collinearity check. */
  predictors?: number[][];
  alpha?: number;
}

/** Run all applicable assumption checks and turn failures into explicit warnings. */
export function checkAssumptions(input: AssumptionInput): AssumptionReport {
  const alpha = input.alpha ?? 0.05;
  const checks: AssumptionCheck[] = [];
  const warnings: string[] = [];
  const record = (
    name: AssumptionName,
    statistic: number,
    pValue: number | undefined,
    passed: boolean,
    detail: string,
    warning: string,
  ) => {
    checks.push({ name, statistic, ...(pValue !== undefined ? { pValue } : {}), passed, detail });
    if (!passed) warnings.push(warning);
  };

  const samples = (input.samples ?? []).filter((s) => s.length >= 4);
  if (samples.length >= 1) {
    const jb = jarqueBera(samples[0]!);
    record('normality', jb.statistic, jb.pValue, Number.isFinite(jb.pValue) && jb.pValue > alpha,
      `Jarque-Bera JB=${jb.statistic.toFixed(3)}, p=${jb.pValue.toFixed(4)}`,
      'Normality assumption rejected by Jarque-Bera test');
  }
  if (samples.length >= 2) {
    const lev = leveneTest(samples);
    record('equalVariance', lev.statistic, lev.pValue, Number.isFinite(lev.pValue) && lev.pValue > alpha,
      `Brown-Forsythe F=${lev.statistic.toFixed(3)}, p=${lev.pValue.toFixed(4)}`,
      'Equal-variance assumption rejected; prefer Welch correction');
  }
  if (input.residuals && input.residuals.length >= 4) {
    const dw = durbinWatson(input.residuals);
    record('independence', dw, undefined, Number.isFinite(dw) && dw >= 1.5 && dw <= 2.5,
      `Durbin-Watson d=${dw.toFixed(3)} (expected ≈ 2)`,
      'Residuals show possible serial correlation (Durbin-Watson outside 1.5–2.5)');
  }
  if (input.predictors && input.predictors.length >= 2) {
    const maxVif = Math.max(...varianceInflationFactors(input.predictors));
    record('noCollinearity', maxVif, undefined, Number.isFinite(maxVif) && maxVif < 10,
      `Max VIF=${Number.isFinite(maxVif) ? maxVif.toFixed(3) : '∞'} (threshold 10)`,
      'Strong multicollinearity detected (VIF ≥ 10)');
  }

  return { checks, allPassed: warnings.length === 0, warnings };
}

/** Normal-theory 95% CI half-width for a standardized effect size. */
export function effectSizeCI(estimate: number, n: number, conf = 0.95): [number, number] {
  if (n < 2) return [NaN, NaN];
  const se = Math.sqrt(1 / n + estimate ** 2 / (2 * (n - 1)));
  const z = normalInv(0.5 + conf / 2);
  return [estimate - z * se, estimate + z * se];
}
