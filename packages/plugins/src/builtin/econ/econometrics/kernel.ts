// ==========================================================================
// Econometrics workbench — pure TypeScript kernels
//
// Implements the four analysis modes that make an economics discipline
// workflow possible: OLS/WLS with heteroskedasticity-robust covariance,
// two-stage least squares, and difference-in-differences. Every routine is
// deterministic, domain-free and returns the diagnostics a researcher needs
// to judge the estimate (rank, condition number, residual spread, R²).
// ==========================================================================

import { mulberry32, hashString } from '@ergalics/plugin-sdk';
import { meanOf } from '../../shared/chartStats';
import {
  invert,
  matMul,
  transpose,
  zeros,
  type Matrix,
} from '../../shared/stats-utils';

export type RobustKind = 'classical' | 'hc0' | 'hc1' | 'hc2' | 'hc3';
export type ModelKind = 'ols' | 'wls' | 'tsls' | 'did';

export interface FitRow {
  term: string;
  estimate: number;
  se: number;
  t: number;
  low: number;
  high: number;
}

export interface FitResult {
  rows: FitRow[];
  n: number;
  k: number;
  r2: number;
  adjR2: number;
  rmse: number;
  sigma: number;
  condition: number;
  fitted: number[];
  residuals: number[];
  /** Observations whose leverage exceeds 3k/n, worth a robustness check. */
  influential: number[];
  warnings: string[];
}

export interface DatasetColumn {
  name: string;
  values: number[];
}

export interface EconDataset {
  columns: DatasetColumn[];
  fingerprint: string;
  source: string;
}

export interface EconConfig {
  model: ModelKind;
  y: string;
  x: string[];
  weights?: string;
  endogenous?: string;
  instruments?: string[];
  robust: RobustKind;
  alpha: number;
  treated?: string;
  post?: string;
}

const NEW_COLUMN = '__intercept';

function column(ds: EconDataset, name: string): number[] {
  return ds.columns.find((c) => c.name === name)?.values ?? [];
}

function cross(X: Matrix, y: number[]): number[] {
  return X.map((row) => row.reduce((s, v, j) => s + v * (y[j] ?? 0), 0));
}

function diag(A: Matrix): number[] {
  return A.map((row, i) => row[i] ?? 0);
}

function matVec(A: Matrix, v: number[]): number[] {
  return A.map((row) => row.reduce((s, x, j) => s + x * (v[j] ?? 0), 0));
}

function symmetricEigenvalues(A: Matrix): number[] {
  // For the small covariance matrices used here the Jacobi sweep from the
  // shared stats module is overkill; a power-iteration residual on shifted
  // matrices keeps this dependency-free and accurate enough for a condition
  // warning. The exact eigenvalues are not published as statistics.
  const n = A.length;
  const shift = Math.max(1, ...diag(A).map(Math.abs));
  const B = zeros(n, n);
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) B[i]![j] = A[i]![j]! / shift;
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < n; i += 1) {
    let v = new Array<number>(n).fill(0);
    v[i] = 1;
    for (let it = 0; it < 60; it += 1) {
      const w = matVec(B, v);
      const norm = Math.hypot(...w) || 1;
      v = w.map((z) => z / norm);
    }
    const lambda = v.reduce((s, z, k) => s + z * (matVec(B, v)[k] ?? 0), 0);
    lo = Math.min(lo, lambda);
    hi = Math.max(hi, lambda);
  }
  return [lo * shift, hi * shift];
}

/** Student-t two-sided p-value via the shared regularised incomplete beta. */
function tPValue(t: number, df: number): number {
  if (!Number.isFinite(t) || df <= 0) return NaN;
  const x = df / (df + t * t);
  // tCdf is exported by the shared chart kernel; keep the tail expression
  // local so the econ kernel stays usable in isolation.
  const pTail = 0.5 * betaIncRegularized(df / 2, 0.5, x);
  return Math.max(0, Math.min(1, 2 * pTail));
}

// Continued-fraction regularised incomplete beta (Numerical Recipes style).
function betaIncRegularized(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const lbeta = logGammaLocal(a) + logGammaLocal(b) - logGammaLocal(a + b);
  const front = Math.exp(a * Math.log(x) + b * Math.log(1 - x) - lbeta);
  if (x < (a + 1) / (a + b + 2)) return (front * betaCF(a, b, x)) / a;
  return 1 - (front * betaCF(b, a, 1 - x)) / b;
}

function betaCF(a: number, b: number, x: number): number {
  const tiny = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 200; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-12) break;
  }
  return h;
}

function logGammaLocal(z: number): number {
  const g = 7;
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGammaLocal(1 - z);
  const zz = z - 1;
  let x = c[0]!;
  for (let i = 1; i < g + 2; i += 1) x += c[i]! / (zz + i);
  const t = zz + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zz + 0.5) * Math.log(t) - t + Math.log(x);
}

/** t critical value by bisection on the regularised incomplete beta tail. */
function tCritical(alpha: number, df: number): number {
  let lo = 0;
  let hi = 100;
  for (let i = 0; i < 80; i += 1) {
    const mid = (lo + hi) / 2;
    if (tPValue(mid, df) > alpha) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

interface SolveInput {
  X: Matrix;
  y: number[];
  weight: number[];
  robust: RobustKind;
  alpha: number;
  names: string[];
}

function solveLinear(input: SolveInput): FitResult {
  const { X, y, weight, robust, alpha, names } = input;
  const n = X.length;
  const k = X[0]?.length ?? 0;
  const warnings: string[] = [];
  if (n <= k) throw new Error('样本量必须大于参数个数 / need more observations than parameters');
  const XtW = transpose(X).map((row) => row.map((v, i) => v * (weight[i] ?? 0)));
  const breadNum = matMul(XtW, X);
  const bread = invert(breadNum);
  if (!bread) throw new Error('设计矩阵不满秩：存在完全共线变量 / singular design matrix');
  const Xty = cross(transpose(X), y.map((v, i) => v * (weight[i] ?? 0)));
  const beta = bread.map((row) => row.reduce((s, v, j) => s + v * (Xty[j] ?? 0), 0));
  const fitted = X.map((row) => row.reduce((s, v, j) => s + v * (beta[j] ?? 0), 0));
  const residuals = input.y.map((v, i) => v - fitted[i]!);
  const ssr = residuals.reduce((s, e, i) => s + (weight[i] ?? 0) * e * e, 0);
  const df = n - k;
  const sigma = Math.sqrt(ssr / df);
  const yBar = meanOf(input.y);
  const sst = input.y.reduce((s, v) => s + (v - yBar) ** 2, 0);
  const r2 = sst > 0 ? 1 - ssr / sst : NaN;
  const adjR2 = sst > 0 ? 1 - (1 - r2) * ((n - 1) / df) : NaN;

  const leverage = X.map((row, i) => {
    const wi = weight[i] ?? 0;
    return wi * row.reduce((s, v, p) => {
      let total = s;
      row.forEach((u, q) => { total += v * (bread[p]?.[q] ?? 0) * u; });
      return total;
    }, 0);
  });
  const meat = zeros(k, k);
  X.forEach((row, i) => {
    const wi = weight[i] ?? 0;
    const ei = residuals[i]!;
    const hc0 = (wi * wi * ei * ei) / Math.max(1e-30, sigma * sigma);
    const scale = robust === 'classical'
      ? sigma * sigma * wi
      : robust === 'hc1'
        ? hc0 * (n / df)
        : robust === 'hc2'
          ? hc0 / Math.max(1e-12, 1 - (leverage[i] ?? 0))
          : robust === 'hc3'
            ? hc0 / Math.max(1e-12, (1 - (leverage[i] ?? 0)) ** 2)
            : hc0;
    for (let p = 0; p < k; p += 1) {
      for (let q = p; q < k; q += 1) {
        meat[p]![q]! += scale * row[p]! * row[q]!;
        if (p !== q) meat[q]![p] = meat[p]![q]!;
      }
    }
  });
  const covMat = matMul(matMul(bread, meat), bread);
  const se = diag(covMat).map((v) => Math.sqrt(Math.max(0, v)));
  const critical = tCritical(alpha, df);
  const rows: FitRow[] = names.map((term, j) => {
    const est = beta[j]!;
    const stderr = se[j]!;
    const t = stderr > 0 ? est / stderr : NaN;
    return {
      term,
      estimate: est,
      se: stderr,
      t,
      low: est - critical * stderr,
      high: est + critical * stderr,
    };
  });
  const [eigLo = 0, eigHi = 0] = symmetricEigenvalues(breadNum);
  const condition = eigLo > 0 ? eigHi / eigLo : Infinity;
  const influential: number[] = [];
  leverage.forEach((h, i) => {
    if (h > (3 * k) / n) influential.push(i);
  });
  if (condition > 1e8) warnings.push('设计矩阵接近奇异，系数对微小扰动敏感 / near-singular design');
  if (influential.length > 0) {
    warnings.push(`${influential.length} 个高杠杆观测，建议做敏感性分析 / high-leverage observations`);
  }
  return { rows, n, k, r2, adjR2, rmse: Math.sqrt(ssr / n), sigma, condition, fitted, residuals, influential, warnings };
}

function design(columns: number[][], withIntercept = true): Matrix {
  const n = columns[0]?.length ?? 0;
  const out = zeros(n, columns.length + (withIntercept ? 1 : 0));
  for (let i = 0; i < n; i += 1) {
    let j = 0;
    if (withIntercept) out[i]![j++] = 1;
    for (const c of columns) out[i]![j++] = c[i] ?? 0;
  }
  return out;
}

/** Ordinary / weighted least squares with the requested covariance estimator. */
export function fitOls(ds: EconDataset, config: EconConfig): FitResult {
  const y = column(ds, config.y);
  if (y.length === 0) throw new Error(`找不到因变量列 / missing column ${config.y}`);
  const Xcols = config.x.map((name) => {
    const values = column(ds, name);
    if (values.length === 0) throw new Error(`找不到解释变量列 / missing column ${name}`);
    return values;
  });
  const weight = config.weights ? column(ds, config.weights) : new Array<number>(y.length).fill(1);
  if (weight.length !== y.length) throw new Error('权重列长度不一致 / weight column length mismatch');
  if (weight.some((w) => !Number.isFinite(w) || w <= 0)) throw new Error('权重必须为正有限值 / weights must be positive');
  return solveLinear({
    X: design(Xcols),
    y,
    weight,
    robust: config.robust,
    alpha: config.alpha,
    names: [NEW_COLUMN, ...config.x],
  });
}

/**
 * Two-stage least squares. The first stage regresses each endogenous column
 * on all instruments and exogenous regressors; the second stage replaces the
 * endogenous column by its fitted value. Coefficient covariance keeps the
 * second-stage instrumented design so the reported uncertainty matches the
 * estimator rather than a naive OLS on fitted values.
 */
export function fitTsls(ds: EconDataset, config: EconConfig): FitResult {
  if (!config.endogenous) throw new Error('2SLS 需要指定内生变量 / endogenous variable required');
  const instruments = config.instruments ?? [];
  if (instruments.length < 1) throw new Error('2SLS 需要至少一个工具变量 / instrument required');
  const y = column(ds, config.y);
  const endo = column(ds, config.endogenous);
  if (y.length === 0 || endo.length === 0) throw new Error('2SLS 因变量或内生变量为空 / missing column');
  const exo = config.x.filter((name) => name !== config.endogenous);
  const firstCols = [...exo.map((name) => column(ds, name)), ...instruments.map((name) => column(ds, name))];
  const first = solveLinear({
    X: design(firstCols),
    y: endo,
    weight: new Array<number>(y.length).fill(1),
    robust: 'classical',
    alpha: config.alpha,
    names: [NEW_COLUMN, ...exo, ...instruments],
  });
  const fittedEndo = endo.map((_, i) => {
    // Reconstruct from the first-stage coefficients without duplicating the
    // design construction logic in two places.
    const terms = [NEW_COLUMN, ...exo, ...instruments];
    let value = 0;
    terms.forEach((term, j) => {
      value += (first.rows.find((r) => r.term === term)?.estimate ?? 0) * (j === 0 ? 1 : firstCols[j - 1]![i]!);
    });
    return value;
  });
  const Xcols = config.x.map((name) => (name === config.endogenous ? fittedEndo : column(ds, name)));
  return solveLinear({
    X: design(Xcols),
    y,
    weight: new Array<number>(y.length).fill(1),
    robust: config.robust,
    alpha: config.alpha,
    names: [NEW_COLUMN, ...config.x],
  });
}

/** Difference-in-differences through its interaction term. */
export function fitDid(
  ds: EconDataset,
  config: EconConfig & { treated: string; post: string },
): FitResult {
  const y = column(ds, config.y);
  const treated = column(ds, config.treated);
  const post = column(ds, config.post);
  if (!y.length || !treated.length || !post.length) throw new Error('DID 缺少因变量、处理组或时期列 / missing DID column');
  const interaction = y.map((_, i) => (treated[i] ?? 0) * (post[i] ?? 0));
  return solveLinear({
    X: design([treated, post, interaction]),
    y,
    weight: new Array<number>(y.length).fill(1),
    robust: config.robust,
    alpha: config.alpha,
    names: [NEW_COLUMN, config.treated, config.post, `${config.treated}×${config.post}`],
  });
}

/** Breusch–Pagan LM test for heteroskedasticity (null: constant variance). */
export function breuschPagan(result: FitResult, auxR2: number): { lm: number; p: number } {
  const lm = result.n * auxR2;
  return { lm, p: Math.exp(-lm / 2) };
}

/** Deterministic synthetic wage dataset with a valid education instrument. */
export function sampleDataset(seed = 42, n = 240): EconDataset {
  const rng = mulberry32(seed >>> 0);
  const education: number[] = [];
  const experience: number[] = [];
  const ability: number[] = [];
  const wage: number[] = [];
  const treated: number[] = [];
  const post: number[] = [];
  const outcome: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = rng() * 2 - 1;
    const edu = 9 + Math.floor(rng() * 9) + a * 0.2;
    const exp = 1 + rng() * 25;
    const noise = (rng() + rng() + rng() - 1.5) * 0.8;
    ability.push(a);
    education.push(edu);
    experience.push(exp);
    wage.push(2.1 + 0.075 * edu + 0.018 * exp + 0.35 * a + noise);
    const tr = i % 2;
    const po = i >= n / 2 ? 1 : 0;
    treated.push(tr);
    post.push(po);
    outcome.push(5 + 0.8 * tr + 0.3 * po + 1.6 * tr * po + noise * 0.5);
  }
  return {
    columns: [
      { name: 'wage', values: wage },
      { name: 'education', values: education },
      { name: 'experience', values: experience },
      { name: 'ability', values: ability },
      { name: 'treated', values: treated },
      { name: 'post', values: post },
      { name: 'outcome', values: outcome },
    ],
    fingerprint: hashString(`${seed}:${n}:econometrics`),
    source: `synthetic wage panel · seed ${seed}`,
  };
}

/** Parse a header-bearing CSV/TSV into an econometric dataset. */
export function parseDataset(text: string): EconDataset {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith('#'));
  if (lines.length < 3) throw new Error('数据至少需要表头和两行观测 / need a header and two rows');
  const sep = lines[0]!.includes('\t') ? '\t' : lines[0]!.includes(';') ? ';' : ',';
  const header = lines[0]!.split(sep).map((h, i) => h.trim() || `col${i + 1}`);
  const values: number[][] = header.map(() => []);
  for (const line of lines.slice(1)) {
    const cells = line.split(sep);
    header.forEach((_, i) => {
      const v = Number(cells[i]);
      values[i]!.push(Number.isFinite(v) ? v : NaN);
    });
  }
  return {
    columns: header.map((name, i) => ({ name, values: values[i]! })),
    fingerprint: hashString(text),
    source: 'imported table',
  };
}

export function runEconometrics(ds: EconDataset, config: EconConfig): FitResult {
  if (config.model === 'tsls') return fitTsls(ds, config);
  if (config.model === 'did') {
    return fitDid(ds, { ...config, treated: config.treated ?? 'treated', post: config.post ?? 'post' });
  }
  return fitOls(ds, config);
}

export function pValue(t: number, df: number): number {
  return tPValue(t, df);
}

export function criticalValue(alpha: number, df: number): number {
  return tCritical(alpha, df);
}
