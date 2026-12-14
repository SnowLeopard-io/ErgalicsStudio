// ==========================================================================
// Regression diagnostics for the scatter plot (spec 017)
//
// Parsing with a declared missing-value policy, the three correlation
// coefficients with intervals, least-squares and Theil–Sen regression, and the
// per-point residual table (leverage, standardized residual, Cook's distance,
// mean-response band). The seed feeds the two resampling routes: the percentile
// bootstrap interval of the correlation and the Monte Carlo Kendall p-value.
//
// Pure TypeScript: no DOM, no Math.random().
// ==========================================================================

import {
  meanOf,
  normCdf,
  normQuantile,
  ols,
  quantileSorted,
  rankAverage,
  tCdf,
  tQuantile,
} from '../../shared/chartStats';
import {
  BOOTSTRAP_RESAMPLES,
  bootstrapInterval,
  cellRng,
  dataFingerprint,
  isMissingToken,
  readNumericToken,
  type Interval,
} from '../../shared/chartResearch';

export type Regression = 'ols' | 'robust' | 'none';
export type CorrMethod = 'pearson' | 'spearman' | 'kendall';
export type MissingPolicy = 'drop' | 'zero' | 'mean';

// ---- parsing ------------------------------------------------------------------

export interface ScatterPoint {
  /** 1-based line number in the source, so the CSV can be reconciled. */
  row: number;
  x: number;
  y: number;
  /** Numeric third column (marker colour channel), when present. */
  c?: number;
  /** Non-numeric third column, kept as the point's name. */
  label?: string;
  /** Cells that had to be imputed by the missing-value policy. */
  imputed?: Array<'x' | 'y'>;
}

export interface ScatterTable {
  points: ScatterPoint[];
  /** Rows the policy removed, with the reason. */
  dropped: Array<{ row: number; reason: 'x' | 'y' | 'xy' }>;
  /** Column names from the header line, when the file had one. */
  headers: string[] | null;
  /** Rows whose x / y cell was empty or unreadable. */
  xMissing: number;
  yMissing: number;
  xImputed: number;
  yImputed: number;
}

export const MAX_SCATTER_POINTS = 60_000;

/** Header row: a non-empty line whose tokens are all non-numeric. */
export function extractHeaders(text: string): string[] | null {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const parts = trimmed.split(/[\s,]+/).filter(Boolean);
    if (parts.length < 2) return null;
    return parts.every((part) => !Number.isFinite(parseFloat(part))) ? parts : null;
  }
  return null;
}

function splitRow(line: string): string[] {
  // A comma- or tab-delimited row keeps its empty cells — `3,` really does
  // have a missing y — while a whitespace-separated row cannot express one.
  if (line.includes(',') || line.includes('\t')) return line.split(/[,\t]/).map((cell) => cell.trim());
  return line.split(/\s+/).map((cell) => cell.trim());
}

/**
 * Parse `x y [c|label]` rows and apply the missing-value policy. A cell that is
 * blank, a dash or `NA` is *missing*; a cell that carries other text is
 * unreadable. Both are counted, then `drop` removes the row, `zero` imputes 0
 * and `mean` imputes the mean of the readable values in that column.
 */
export function parseScatterTable(text: string, policy: MissingPolicy = 'drop'): ScatterTable {
  const headers = extractHeaders(text);
  const lines = text.split(/\r?\n/);
  const raw: Array<{ row: number; xToken: string; yToken: string; third: string }> = [];
  const dropped: Array<{ row: number; reason: 'x' | 'y' | 'xy' }> = [];
  let xMissing = 0;
  let yMissing = 0;

  lines.forEach((line, index) => {
    if (raw.length >= MAX_SCATTER_POINTS) return;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || (index === 0 && headers)) return;
    const parts = splitRow(trimmed);
    if (parts.length < 2) return;
    const xToken = parts[0] ?? '';
    const yToken = parts[1] ?? '';
    const hasX = readNumericToken(xToken) !== null;
    const hasY = readNumericToken(yToken) !== null;
    // A row with neither cell readable is not a data row (blank/comment noise).
    if (!hasX && !hasY && isMissingToken(xToken) && isMissingToken(yToken)) return;
    if (!hasX) xMissing += 1;
    if (!hasY) yMissing += 1;
    if (policy === 'drop' && (!hasX || !hasY)) {
      dropped.push({ row: index + 1, reason: !hasX && !hasY ? 'xy' : !hasX ? 'x' : 'y' });
      return;
    }
    raw.push({ row: index + 1, xToken, yToken, third: parts[2] ?? '' });
  });

  const readColumn = (pick: (entry: (typeof raw)[number]) => string): number => {
    const values = raw
      .map((entry) => readNumericToken(pick(entry)))
      .filter((value): value is number => value !== null);
    return values.length > 0 ? meanOf(values) : 0;
  };
  const xFill = policy === 'mean' ? readColumn((entry) => entry.xToken) : 0;
  const yFill = policy === 'mean' ? readColumn((entry) => entry.yToken) : 0;

  const points: ScatterPoint[] = [];
  let xImputed = 0;
  let yImputed = 0;
  for (const entry of raw) {
    const xRead = readNumericToken(entry.xToken);
    const yRead = readNumericToken(entry.yToken);
    const imputed: Array<'x' | 'y'> = [];
    let x = xRead;
    if (x === null) {
      x = xFill;
      imputed.push('x');
      xImputed += 1;
    }
    let y = yRead;
    if (y === null) {
      y = yFill;
      imputed.push('y');
      yImputed += 1;
    }
    const third = readNumericToken(entry.third);
    points.push({
      row: entry.row,
      x,
      y,
      ...(third !== null ? { c: third } : entry.third ? { label: entry.third } : {}),
      ...(imputed.length > 0 ? { imputed } : {}),
    });
  }
  return { points, dropped, headers, xMissing, yMissing, xImputed, yImputed };
}

export function xsOf(points: readonly ScatterPoint[]): number[] {
  return points.map((point) => point.x);
}

export function ysOf(points: readonly ScatterPoint[]): number[] {
  return points.map((point) => point.y);
}

// ---- correlation ---------------------------------------------------------------

export type PValueMethod = 't' | 'exact' | 'normal';

export interface CorrelationResult {
  method: CorrMethod;
  /** r, ρ or Kendall's τ_b. */
  value: number;
  p: number;
  /** Analytic Fisher-z interval of `value`, the spec's ciLow / ciHigh. */
  low: number;
  high: number;
  n: number;
  /** Kendall only: the S statistic and the p-value route. */
  s?: number;
  pMethod: PValueMethod;
}

/** Two-sided p for a correlation through the t approximation: t = r√((n−2)/(1−r²)). */
export function correlationP(r: number, n: number): number {
  const df = n - 2;
  if (df < 1 || !Number.isFinite(r)) return Number.NaN;
  if (Math.abs(r) >= 1) return 0;
  const t = r * Math.sqrt(df / (1 - r * r));
  return Math.max(0, Math.min(1, 2 * (1 - tCdf(Math.abs(t), df))));
}

/** Fisher-z interval: atanh(r) ± z_{1−α/2}/√(n−3), mapped back by tanh. */
export function fisherInterval(r: number, n: number, alpha: number): Interval {
  if (n < 4 || !Number.isFinite(r) || Math.abs(r) >= 1) return { low: Number.NaN, high: Number.NaN, method: 'none' };
  const z = Math.atanh(r);
  const half = normQuantile(1 - alpha / 2) / Math.sqrt(n - 3);
  return { low: Math.tanh(z - half), high: Math.tanh(z + half), method: 'analytic' };
}

/** Tie groups of a column: how many observations share each distinct value. */
export function tieGroups(values: readonly number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const groups: number[] = [];
  let run = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    run += 1;
    if (i + 1 === sorted.length || sorted[i + 1] !== sorted[i]) {
      if (run > 1) groups.push(run);
      run = 0;
    }
  }
  return groups;
}

/** Kendall's S: concordant minus discordant pairs. */
export function kendallS(x: readonly number[], y: readonly number[]): number {
  const n = Math.min(x.length, y.length);
  let s = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const dx = x[i]! - x[j]!;
      const dy = y[i]! - y[j]!;
      s += Math.sign(dx) * Math.sign(dy);
    }
  }
  return s;
}

/**
 * Variance of S under the null with ties (Kendall 1945):
 *   (v0 − vt − vu)/18 + v1/(2n(n−1)) − v2/(9n(n−1)(n−2)).
 * The test file checks it against a brute-force permutation variance.
 */
export function kendallSVariance(x: readonly number[], y: readonly number[]): number {
  const n = Math.min(x.length, y.length);
  if (n < 3) return Number.NaN;
  const sum = (groups: readonly number[], power: (t: number) => number): number =>
    groups.reduce((acc, t) => acc + power(t), 0);
  const xt = tieGroups(x);
  const yt = tieGroups(y);
  const v0 = n * (n - 1) * (2 * n + 5);
  const vt = sum(xt, (t) => t * (t - 1) * (2 * t + 5));
  const vu = sum(yt, (t) => t * (t - 1) * (2 * t + 5));
  const v1 = sum(xt, (t) => t * (t - 1)) * sum(yt, (t) => t * (t - 1));
  const v2 = sum(xt, (t) => t * (t - 1) * (t - 2)) * sum(yt, (t) => t * (t - 1) * (t - 2));
  return (v0 - vt - vu) / 18 + v1 / (2 * n * (n - 1)) - v2 / (9 * n * (n - 1) * (n - 2));
}

/** Kendall's τ_b from the S statistic and the tie-corrected pair counts. */
export function kendallTauB(x: readonly number[], y: readonly number[]): { tau: number; s: number } {
  const n = Math.min(x.length, y.length);
  if (n < 2) return { tau: Number.NaN, s: Number.NaN };
  const s = kendallS(x, y);
  const pairs = (n * (n - 1)) / 2;
  const grind = (groups: readonly number[]): number =>
    groups.reduce((acc, t) => acc + (t * (t - 1)) / 2, 0);
  const denominator = Math.sqrt((pairs - grind(tieGroups(x))) * (pairs - grind(tieGroups(y))));
  return { tau: denominator > 0 ? s / denominator : Number.NaN, s };
}

/** Permutations enumerated exactly below this count (8! = 40 320). */
export const EXACT_PERMUTATION_LIMIT = 50_000;
/** Seeded permutations behind a Monte Carlo p-value. */
export const PERMUTATION_DRAWS = 10_000;

function factorial(n: number): number {
  let value = 1;
  for (let i = 2; i <= n; i += 1) {
    value *= i;
    if (value > EXACT_PERMUTATION_LIMIT) return value;
  }
  return value;
}

/**
 * Two-sided permutation p for a rank statistic: permute `y` against `x`,
 * count the draws whose |statistic| reaches the observed one. Every permutation
 * is enumerated while n! ≤ EXACT_PERMUTATION_LIMIT, otherwise a seeded Monte
 * Carlo walks the same space, so the reported p is reproducible.
 */
export function permutationP(
  x: readonly number[],
  y: readonly number[],
  statistic: (x: readonly number[], y: readonly number[]) => number,
  seed: number,
  draws = PERMUTATION_DRAWS,
): { p: number; method: 'exact' | 'montecarlo'; draws: number } {
  const n = Math.min(x.length, y.length);
  const observed = statistic(x, y);
  if (!Number.isFinite(observed)) return { p: Number.NaN, method: 'exact', draws: 0 };
  const tolerance = 1e-12;
  const work = [...y];
  const exact = factorial(n) <= EXACT_PERMUTATION_LIMIT;
  let atLeast = 0;
  let total = 0;
  const visit = (): void => {
    total += 1;
    // The statistic is symmetric under negation for |·|, so only the magnitude
    // matters — `tolerance` absorbs the floating-point noise of the ties.
    if (Math.abs(statistic(x, work)) >= Math.abs(observed) - tolerance) atLeast += 1;
  };
  if (exact) {
    const permute = (start: number): void => {
      if (start === n) {
        visit();
        return;
      }
      for (let i = start; i < n; i += 1) {
        [work[start], work[i]] = [work[i]!, work[start]!];
        permute(start + 1);
        [work[start], work[i]] = [work[i]!, work[start]!];
      }
    };
    permute(0);
    return { p: total > 0 ? atLeast / total : Number.NaN, method: 'exact', draws: 0 };
  }
  const rng = cellRng(seed, n, Math.round(observed * 1e6), 31);
  for (let draw = 0; draw < draws; draw += 1) {
    for (let i = n - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [work[i], work[j]] = [work[j]!, work[i]!];
    }
    visit();
  }
  return { p: (atLeast + 1) / (total + 1), method: 'montecarlo', draws: total };
}

/**
 * Correlation by the requested method. Pearson and Spearman use the t
 * approximation for p (Spearman's AS 89 exact table is not reproduced here);
 * Kendall's τ_b uses the exact permutation distribution while it is affordable
 * and the normal approximation with the tie-corrected variance beyond that.
 */
export function correlation(
  x: readonly number[],
  y: readonly number[],
  method: CorrMethod,
  alpha: number,
  options: { seed?: number; exactLimit?: number } = {},
): CorrelationResult | null {
  const n = Math.min(x.length, y.length);
  if (n < 3) return null;
  if (method === 'pearson') {
    const fit = ols(x, y);
    const r = pearsonR(x, y);
    if (fit === null || r === null) return null;
    const interval = fisherInterval(r, n, alpha);
    return { method, value: r, p: correlationP(r, n), low: interval.low, high: interval.high, n, pMethod: 't' };
  }
  if (method === 'spearman') {
    const rx = rankAverage([...x].slice(0, n));
    const ry = rankAverage([...y].slice(0, n));
    const rho = pearsonR(rx, ry);
    if (rho === null) return null;
    const interval = fisherInterval(rho, n, alpha);
    return { method, value: rho, p: correlationP(rho, n), low: interval.low, high: interval.high, n, pMethod: 't' };
  }
  const { tau, s } = kendallTauB(x, y);
  if (!Number.isFinite(tau)) return null;
  const interval = fisherInterval(tau, n, alpha);
  const exactLimit = options.exactLimit ?? EXACT_PERMUTATION_LIMIT;
  let p: number;
  let pMethod: PValueMethod;
  if (factorial(n) <= exactLimit) {
    const route = permutationP(x, y, (a, b) => kendallS(a, b), options.seed ?? 42);
    p = route.p;
    pMethod = 'exact';
  } else {
    // Normal approximation with the continuity correction R uses: (|S|−1)/√Var.
    const variance = kendallSVariance(x, y);
    p = variance > 0 ? Math.max(0, Math.min(1, 2 * (1 - normCdf((Math.abs(s) - 1) / Math.sqrt(variance))))) : Number.NaN;
    pMethod = 'normal';
  }
  return { method, value: tau, p, low: interval.low, high: interval.high, n, s, pMethod };
}

/** Pearson r from the sums (kept separate so Spearman can reuse it on ranks). */
function pearsonR(x: readonly number[], y: readonly number[]): number | null {
  const n = Math.min(x.length, y.length);
  if (n < 2) return null;
  const mx = meanOf(x.slice(0, n));
  const my = meanOf(y.slice(0, n));
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = x[i]! - mx;
    const dy = y[i]! - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  if (!(sxx > 0) || !(syy > 0)) return null;
  return Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
}

/**
 * Seeded percentile-bootstrap interval of the correlation (uncertainty suite).
 * The resampling walks the *pair indices*, so a resample never mixes the x of
 * one observation with the y of another.
 */
export function bootstrapCorrelation(
  x: readonly number[],
  y: readonly number[],
  method: CorrMethod,
  alpha: number,
  seed: number,
  resamples = BOOTSTRAP_RESAMPLES,
): Interval {
  const n = Math.min(x.length, y.length);
  if (n < 4) return { low: Number.NaN, high: Number.NaN, method: 'none' };
  const indices = Array.from({ length: n }, (_, i) => i);
  const statistic = (sample: readonly number[]): number => {
    const sx: number[] = [];
    const sy: number[] = [];
    for (const raw of sample) {
      const j = Math.max(0, Math.min(n - 1, Math.round(raw)));
      sx.push(x[j]!);
      sy.push(y[j]!);
    }
    if (method === 'kendall') return kendallTauB(sx, sy).tau;
    if (method === 'spearman') return pearsonR(rankAverage(sx), rankAverage(sy)) ?? Number.NaN;
    return pearsonR(sx, sy) ?? Number.NaN;
  };
  return bootstrapInterval(indices, statistic, alpha, resamples, cellRng(seed, n, 41));
}

// ---- regression ----------------------------------------------------------------

export interface RegressionFit {
  kind: Regression;
  method: 'ols' | 'theil-sen';
  slope: number;
  intercept: number;
  /** Residual standard error √(SSE/(n−2)); NaN when n < 3. */
  rmse: number;
  r2: number;
  n: number;
  /** 1−α order-statistic interval of a Theil–Sen slope; NaN for OLS. */
  slopeLow: number;
  slopeHigh: number;
}

/** Ordinary least squares with the residual diagnostics the spec asks for. */
export function olsFit(x: readonly number[], y: readonly number[], alpha: number): RegressionFit | null {
  const fit = ols(x, y);
  if (!fit) return null;
  const n = fit.n;
  const residuals = x.slice(0, n).map((xv, i) => y[i]! - (fit.intercept + fit.slope * xv));
  const sse = residuals.reduce((sum, e) => sum + e * e, 0);
  const meanY = meanOf(y.slice(0, n));
  const sst = y.slice(0, n).reduce((sum, value) => sum + (value - meanY) ** 2, 0);
  const tc = tQuantile(1 - alpha / 2, n - 2);
  return {
    kind: 'ols',
    method: 'ols',
    slope: fit.slope,
    intercept: fit.intercept,
    rmse: Math.sqrt(sse / (n - 2)),
    r2: sst > 0 ? 1 - sse / sst : Number.NaN,
    n,
    slopeLow: fit.slope - tc * fit.se,
    slopeHigh: fit.slope + tc * fit.se,
  };
}

/** Median of a numeric array (averaging the middle pair). */
function medianOf(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return quantileSorted(sorted, 0.5);
}

/** Every pairwise slope (x_i ≠ x_j), the Theil–Sen building block. */
export function pairwiseSlopes(x: readonly number[], y: readonly number[]): number[] {
  const n = Math.min(x.length, y.length);
  const slopes: number[] = [];
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const dx = x[j]! - x[i]!;
      if (dx !== 0) slopes.push((y[j]! - y[i]!) / dx);
    }
  }
  return slopes;
}

/**
 * Theil–Sen regression: the median of the pairwise slopes and the median of
 * y − slope·x. The slope interval is Sen's order-statistic interval with
 * C_α = z_{1−α/2}·√(n(n−1)(2n+5)/18).
 */
export function theilSenFit(x: readonly number[], y: readonly number[], alpha: number): RegressionFit | null {
  const n = Math.min(x.length, y.length);
  if (n < 4) return null;
  const slopes = pairwiseSlopes(x, y).sort((a, b) => a - b);
  if (slopes.length === 0) return null;
  const slope = quantileSorted(slopes, 0.5);
  const intercept = medianOf(x.slice(0, n).map((xv, i) => y[i]! - slope * xv));
  const residuals = x.slice(0, n).map((xv, i) => y[i]! - (intercept + slope * xv));
  const sse = residuals.reduce((sum, e) => sum + e * e, 0);
  const meanY = meanOf(y.slice(0, n));
  const sst = y.slice(0, n).reduce((sum, value) => sum + (value - meanY) ** 2, 0);
  const count = slopes.length;
  const cAlpha = normQuantile(1 - alpha / 2) * Math.sqrt((n * (n - 1) * (2 * n + 5)) / 18);
  const order = (count - cAlpha) / 2;
  const lowIndex = Math.max(0, Math.min(count - 1, Math.floor(order)));
  const highIndex = Math.max(0, Math.min(count - 1, count - 1 - Math.floor(order)));
  return {
    kind: 'robust',
    method: 'theil-sen',
    slope,
    intercept,
    rmse: Math.sqrt(sse / Math.max(1, n - 2)),
    r2: sst > 0 ? 1 - sse / sst : Number.NaN,
    n,
    slopeLow: slopes[lowIndex] ?? Number.NaN,
    slopeHigh: slopes[highIndex] ?? Number.NaN,
  };
}

export function regressionFit(
  x: readonly number[],
  y: readonly number[],
  kind: Regression,
  alpha: number,
): RegressionFit | null {
  if (kind === 'none') return null;
  return kind === 'ols' ? olsFit(x, y, alpha) : theilSenFit(x, y, alpha);
}

export interface ResidualRow {
  row: number;
  x: number;
  y: number;
  /** Name carried by the source row, when it had a non-numeric third column. */
  label?: string;
  fitted: number;
  residual: number;
  /** e / (rmse·√(1−h)) — R's rstandard(). */
  standardized: number;
  /** Leverage h_ii = 1/n + (x−x̄)²/Sxx (OLS; the robust route uses the same h). */
  leverage: number;
  /** Cook's distance D_i. */
  cooks: number;
  /** Mean-response band at this x: ŷ ± t·rmse·√(h). */
  low: number;
  high: number;
  influential: boolean;
}

/**
 * Residual table. The leverage / Cook columns come from the OLS hat matrix of
 * the same points — they diagnose the *data*, not the chosen line — while the
 * fitted values and residuals follow the requested fit.
 */
export function residualTable(
  points: readonly ScatterPoint[],
  fit: RegressionFit,
  alpha: number,
): ResidualRow[] {
  const n = fit.n;
  const xs = xsOf(points).slice(0, n);
  const meanX = meanOf(xs);
  let sxx = 0;
  for (const xv of xs) sxx += (xv - meanX) ** 2;
  const tCrit = n > 2 ? tQuantile(1 - alpha / 2, n - 2) : Number.NaN;
  const threshold = 4 / n;
  return points.slice(0, n).map((point) => {
    const fitted = fit.intercept + fit.slope * point.x;
    const residual = point.y - fitted;
    const leverage = 1 / n + (sxx > 0 ? (point.x - meanX) ** 2 / sxx : 0);
    const spread = fit.rmse > 0 ? fit.rmse * Math.sqrt(Math.max(0, leverage)) : Number.NaN;
    const cooks =
      fit.rmse > 0 && leverage < 1
        ? ((residual * residual) / (2 * fit.rmse * fit.rmse)) * (leverage / (1 - leverage) ** 2)
        : Number.NaN;
    const scale = fit.rmse > 0 && leverage < 1 ? fit.rmse * Math.sqrt(1 - leverage) : Number.NaN;
    return {
      row: point.row,
      x: point.x,
      y: point.y,
      ...(point.label ? { label: point.label } : {}),
      fitted,
      residual,
      standardized: scale > 0 ? residual / scale : Number.NaN,
      leverage,
      cooks,
      low: fitted - tCrit * spread,
      high: fitted + tCrit * spread,
      influential: Number.isFinite(cooks) && cooks > threshold,
    };
  });
}

/** Mean-response band sampled across the x range, for the drawn curve. */
export function bandCurve(
  points: readonly ScatterPoint[],
  fit: RegressionFit,
  alpha: number,
  steps = 24,
): Array<{ x: number; y: number; low: number; high: number }> {
  const n = fit.n;
  if (n < 3 || points.length === 0) return [];
  const xs = xsOf(points).slice(0, n);
  let min = xs[0]!;
  let max = xs[0]!;
  for (const xv of xs) {
    if (xv < min) min = xv;
    if (xv > max) max = xv;
  }
  const meanX = meanOf(xs);
  let sxx = 0;
  for (const xv of xs) sxx += (xv - meanX) ** 2;
  if (!(sxx > 0)) return [];
  const tCrit = tQuantile(1 - alpha / 2, n - 2);
  const curve: Array<{ x: number; y: number; low: number; high: number }> = [];
  for (let i = 0; i <= steps; i += 1) {
    const x = min + ((max - min) * i) / steps;
    const y = fit.intercept + fit.slope * x;
    const half = tCrit * fit.rmse * Math.sqrt(1 / n + ((x - meanX) ** 2) / sxx);
    curve.push({ x, y, low: y - half, high: y + half });
  }
  return curve;
}

/** Fingerprint of the model + the points (for the ResultRecord). */
export function scatterFingerprint(
  points: readonly ScatterPoint[],
  fit: RegressionFit | null,
  method: CorrMethod,
): string {
  const head = points
    .slice(0, 4096)
    .map((point) => `${point.row}:${point.x.toPrecision(12)},${point.y.toPrecision(12)}`)
    .join(';');
  const model = fit ? `${fit.method}|${fit.slope.toPrecision(12)}|${fit.intercept.toPrecision(12)}` : 'none';
  return dataFingerprint(`${model}|${method}|${head}`);
}
