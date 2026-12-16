// ==========================================================================
// inference — shared statistical machinery for the research kernels.
//
// The research plugins used to compute point estimates only: a regression
// reported coefficients and an R², but no standard error, no t-statistic, no
// p-value and no interval — which is not a usable scientific result.
//
// This module provides the pieces a statistical kernel needs:
//   - least squares with a proper covariance estimate (classical, HC1, HC3)
//   - Student-t quantiles and two-sided p-values (regularised incomplete beta)
//   - ridge regression with an unpenalised intercept
//   - fit diagnostics: condition number, leverage, Durbin–Watson, AIC/BIC
//
// Pure TypeScript — deterministic, no randomness, no clock.
// ==========================================================================

import { solveLinear } from './numericToolbox';

export type Matrix = number[][];

/** How the covariance of the coefficients is estimated. */
export type CovarianceType = 'classical' | 'hc1' | 'hc3' | 'hac';

/** One estimated coefficient with its uncertainty. */
export interface Coefficient {
  /** Term name (`const`, `x1`, …). */
  name: string;
  estimate: number;
  /** Standard error of the estimate. */
  stdError: number;
  /** t-statistic (estimate / standard error). */
  tStatistic: number;
  /** Degrees of freedom of the t distribution. */
  df: number;
  /** Two-sided p-value of the t-statistic. */
  pValue: number;
  /** Lower confidence bound. */
  ciLower: number;
  /** Upper confidence bound. */
  ciUpper: number;
}

/** The outcome of a linear-model fit. */
export interface LinearFit {
  /** Coefficient estimates in design-matrix order (intercept first). */
  coefficients: Coefficient[];
  /** Fitted values. */
  fitted: number[];
  /** Residuals (observed − fitted). */
  residuals: number[];
  /** Hat-matrix diagonal (leverage). */
  leverage: number[];
  /** R². */
  r2: number;
  /** Adjusted R². */
  adjustedR2: number;
  /** Residual variance σ² = SSE / (n − k). */
  sigma2: number;
  /** Residual standard error. */
  residualStdError: number;
  /** Degrees of freedom of the residual. */
  df: number;
  /** Number of observations. */
  n: number;
  /** Number of estimated parameters. */
  k: number;
  /** Condition number of XᵀX (design-matrix conditioning). */
  conditionNumber: number;
  /** Durbin–Watson statistic of the residual sequence. */
  durbinWatson: number;
  /** Akaike information criterion. */
  aic: number;
  /** Bayesian information criterion. */
  bic: number;
  /** Regularisation used (0 = ordinary least squares). */
  ridgeLambda: number;
  /** Non-fatal notes about the fit. */
  warnings: Array<{ en: string; zh: string }>;
}

// ---- distributions --------------------------------------------------------

/** Natural logarithm of the gamma function (Lanczos approximation). */
function logGamma(z: number): number {
  const g = 7;
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  const zz = z - 1;
  let x = c[0]!;
  for (let i = 1; i < g + 2; i += 1) x += c[i]! / (zz + i);
  const t = zz + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zz + 0.5) * Math.log(t) - t + Math.log(x);
}

/** Continued-fraction expansion for the incomplete beta function. */
function betaContinuedFraction(a: number, b: number, x: number): number {
  const maxIter = 200;
  const eps = 3e-14;
  const fpmin = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpmin) d = fpmin;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= maxIter; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpmin) d = fpmin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpmin) c = fpmin;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpmin) d = fpmin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpmin) c = fpmin;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < eps) break;
  }
  return h;
}

/**
 * Regularised incomplete beta function I_x(a, b).
 * Used for the Student-t tail probability.
 */
export function incompleteBeta(x: number, a: number, b: number): number {
  if (!(x >= 0 && x <= 1)) return NaN;
  if (x === 0) return 0;
  if (x === 1) return 1;
  const front = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x),
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (front * betaContinuedFraction(a, b, x)) / a;
  }
  return 1 - (Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + b * Math.log(1 - x) + a * Math.log(x),
  ) * betaContinuedFraction(b, a, 1 - x)) / b;
}

/** Two-sided p-value of a Student-t statistic with `df` degrees of freedom. */
export function studentTTwoSidedP(t: number, df: number): number {
  if (!Number.isFinite(t) || !Number.isFinite(df) || df <= 0) return NaN;
  const x = df / (df + t * t);
  return Math.min(1, Math.max(0, incompleteBeta(x, df / 2, 0.5)));
}

/**
 * Two-sided critical value of the Student-t distribution: the value `t` for
 * which the two-sided p-value equals `alpha`.
 */
export function studentTTwoSidedCritical(alpha: number, df: number): number {
  const a = Math.min(1, Math.max(1e-12, alpha));
  if (!Number.isFinite(df) || df <= 0) return NaN;
  let lo = 0;
  let hi = 200;
  for (let i = 0; i < 200; i += 1) {
    const mid = (lo + hi) / 2;
    if (studentTTwoSidedP(mid, df) > a) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Standard normal CDF (Abramowitz & Stegun 7.1.26). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}

/** Two-sided critical value of the standard normal distribution. */
export function normalCritical(alpha: number): number {
  const p = 1 - Math.min(1, Math.max(1e-12, alpha)) / 2;
  let lo = -12;
  let hi = 12;
  for (let i = 0; i < 120; i += 1) {
    const mid = (lo + hi) / 2;
    if (normalCdf(mid) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// ---- linear algebra helpers ------------------------------------------------

/** Matrix product AᵀA for a design matrix A (n × k). */
export function crossProduct(A: Matrix): Matrix {
  const n = A.length;
  const k = A[0]?.length ?? 0;
  const out: Matrix = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let i = 0; i < k; i += 1) {
    for (let j = i; j < k; j += 1) {
      let s = 0;
      for (let r = 0; r < n; r += 1) s += A[r]![i]! * A[r]![j]!;
      out[i]![j] = s;
      out[j]![i] = s;
    }
  }
  return out;
}

/** Matrix product Aᵀy. */
export function crossProductVector(A: Matrix, y: number[]): number[] {
  const k = A[0]?.length ?? 0;
  const out = new Array<number>(k).fill(0);
  for (let r = 0; r < A.length; r += 1) {
    const yr = y[r];
    if (yr === undefined) continue;
    for (let i = 0; i < k; i += 1) out[i]! += A[r]![i]! * yr;
  }
  return out;
}

/**
 * Eigenvalues of a real symmetric matrix (cyclic Jacobi rotations).
 *
 * Used for the condition number: on an ill-conditioned design the inverse-
 * based estimate is itself unreliable, so the spectrum is computed directly.
 */
export function symmetricEigenvalues(A: Matrix): number[] {
  const n = A.length;
  if (n === 0) return [];
  const a = A.map((row) => [...row]);
  for (let sweep = 0; sweep < 100; sweep += 1) {
    let off = 0;
    for (let p = 0; p < n; p += 1) for (let q = p + 1; q < n; q += 1) off += a[p]![q]! ** 2;
    if (off < 1e-24) break;
    for (let p = 0; p < n; p += 1) {
      for (let q = p + 1; q < n; q += 1) {
        const apq = a[p]![q]!;
        if (Math.abs(apq) < 1e-18) continue;
        const theta = (a[q]![q]! - a[p]![p]!) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k += 1) {
          const akp = a[k]![p]!;
          const akq = a[k]![q]!;
          a[k]![p] = c * akp - s * akq;
          a[k]![q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k += 1) {
          const apk = a[p]![k]!;
          const aqk = a[q]![k]!;
          a[p]![k] = c * apk - s * aqk;
          a[q]![k] = s * apk + c * aqk;
        }
      }
    }
  }
  return a.map((row, i) => row[i]!);
}

/**
 * Condition number of a symmetric positive-definite matrix, computed from
 * its eigenvalues. A large value means the design is ill-conditioned
 * (collinear predictors) and the coefficients are unstable.
 */
export function conditionNumber(A: Matrix): number {
  const values = symmetricEigenvalues(A);
  if (values.length === 0) return NaN;
  const maxEig = Math.max(...values);
  // A non-positive eigenvalue means the matrix is not positive definite: the
  // design is rank-deficient, which is reported as an infinite condition.
  const minEig = Math.min(...values);
  if (!(minEig > 0)) return Infinity;
  if (!Number.isFinite(maxEig) || maxEig <= 0) return NaN;
  return maxEig / minEig;
}

/** Gauss-Jordan inverse of a square matrix; null when singular. */
export function invertSymmetric(A: Matrix): Matrix | null {
  const n = A.length;
  const aug: Matrix = Array.from({ length: n }, (_, i) => [
    ...A[i]!.map((v) => v),
    ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  ]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) {
      if (Math.abs(aug[r]![col]!) > Math.abs(aug[pivot]![col]!)) pivot = r;
    }
    if (Math.abs(aug[pivot]![col]!) < 1e-12) return null;
    if (pivot !== col) {
      const tmp = aug[pivot]!;
      aug[pivot] = aug[col]!;
      aug[col] = tmp;
    }
    const pv = aug[col]![col]!;
    for (let j = 0; j < 2 * n; j += 1) aug[col]![j]! /= pv;
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = aug[r]![col]!;
      if (factor === 0) continue;
      for (let j = 0; j < 2 * n; j += 1) aug[r]![j]! -= factor * aug[col]![j]!;
    }
  }
  return aug.map((row) => row.slice(n));
}

/** Durbin–Watson statistic of a residual sequence (≈2 means no autocorrelation). */
export function durbinWatson(residuals: number[]): number {
  const n = residuals.length;
  if (n < 2) return NaN;
  let num = 0;
  let den = 0;
  for (let i = 1; i < n; i += 1) {
    const d = residuals[i]! - residuals[i - 1]!;
    num += d * d;
  }
  for (const r of residuals) den += r * r;
  return den > 0 ? num / den : NaN;
}

/** Leverage (hat-matrix diagonal) of a linear model. */
export function leverageValues(A: Matrix, XtXInv: Matrix): number[] {
  const n = A.length;
  const k = A[0]?.length ?? 0;
  const out = new Array<number>(n).fill(0);
  for (let r = 0; r < n; r += 1) {
    let s = 0;
    for (let i = 0; i < k; i += 1) {
      let inner = 0;
      for (let j = 0; j < k; j += 1) inner += XtXInv[i]![j]! * A[r]![j]!;
      s += A[r]![i]! * inner;
    }
    out[r] = s;
  }
  return out;
}

// ---- the fit ---------------------------------------------------------------

export interface LinearFitOptions {
  /** Names of the design-matrix columns (the intercept is added automatically). */
  termNames?: string[];
  /** Confidence level for the reported intervals (e.g. 0.95). */
  confidenceLevel?: number;
  /** How the coefficient covariance is estimated. */
  covariance?: CovarianceType;
  /** Ridge penalty; 0 gives ordinary least squares. The intercept is unpenalised. */
  ridgeLambda?: number;
  /**
   * Bartlett bandwidth for the HAC (Newey–West) covariance.
   * Only used when `covariance` is `hac`; the default is the common
   * floor(4(n/100)^(2/9)) rule.
   */
  hacLag?: number;
}

/**
 * Fit a linear model with intercept.
 *
 * `predictors` is given as COLUMNS: each entry is one predictor with `n`
 * values. Rows are assembled internally as `[1, x₁(r), x₂(r), …]`.
 *
 * Returns `null` only when the design matrix is unusable (no rows, or a
 * singular normal matrix that ridge cannot rescue). Every other degeneracy is
 * reported as a warning plus a diagnostic value, never as a silent number.
 */
export function fitLinearModel(
  y: number[],
  predictors: number[][],
  options: LinearFitOptions = {},
): LinearFit | null {
  const n = y.length;
  if (n === 0) return null;
  if (predictors.some((col) => col.length !== n)) return null;
  const k = predictors.length + 1;
  if (k > n) return null;

  const confidence = Math.min(0.9999, Math.max(0.5, options.confidenceLevel ?? 0.95));
  const covarianceType: CovarianceType = options.covariance ?? 'classical';
  const lambda = Math.max(0, options.ridgeLambda ?? 0);
  const warnings: Array<{ en: string; zh: string }> = [];

  // Design matrix with an intercept in front.
  const X: Matrix = y.map((_, r) => [1, ...predictors.map((col) => col[r] ?? NaN)]);

  const XtX = crossProduct(X);
  const Xty = crossProductVector(X, y);

  // Ridge penalty on the slopes only (the intercept stays unpenalised).
  const penalised = XtX.map((row, i) => row.map((v, j) =>
    (lambda > 0 && i > 0 && j > 0 ? v + (i === j ? lambda * n : 0) : v),
  ));

  let beta = solveLinear(penalised, Xty);
  let effectiveLambda = lambda;
  if (!beta) {
    if (lambda > 0) return null;
    // The normal matrix is singular: the predictors are (numerically)
    // collinear. Rather than dropping the whole analysis, fall back to the
    // pseudo-inverse (a vanishing ridge penalty, as classical software does)
    // and disclose it — the coefficients are then a minimum-norm fit and are
    // NOT individually identifiable.
    const trace = XtX.reduce((s, row, i) => s + row[i]!, 0);
    const fallback = Math.max(1e-10, trace / Math.max(1, k) * 1e-8);
    const relaxed = XtX.map((row, i) => row.map((v, j) =>
      (i > 0 && j > 0 ? v + (i === j ? fallback * n : 0) : v),
    ));
    beta = solveLinear(relaxed, Xty);
    if (!beta) return null;
    effectiveLambda = fallback;
    warnings.push({
      en: 'The normal matrix is singular — predictors are collinear. A pseudo-inverse (minimum-norm) fit was used; individual coefficients are not identifiable.',
      zh: '正规方程矩阵奇异，预测变量存在共线性。已改用伪逆（最小范数）拟合，单个系数不可单独识别。',
    });
  }

  const fitted = X.map((row) => row.reduce((s, v, j) => s + v * beta[j]!, 0));
  const residuals = y.map((v, i) => v - fitted[i]!);

  const sse = residuals.reduce((s, v) => s + v * v, 0);
  const my = y.reduce((s, v) => s + v, 0) / n;
  const sst = y.reduce((s, v) => s + (v - my) ** 2, 0);
  const r2 = sst > 0 ? 1 - sse / sst : NaN;
  const df = Math.max(1, n - k);
  const sigma2 = sse / df;
  const adjustedR2 = sst > 0 && n > k ? 1 - (1 - r2) * ((n - 1) / (n - k)) : NaN;

  // Coefficient covariance.
  const XtXInv = invertSymmetric(penalised);
  const leverage = XtXInv ? leverageValues(X, XtXInv) : new Array<number>(n).fill(NaN);

  let covariance: Matrix | null = null;
  if (XtXInv) {
    if (covarianceType === 'classical') {
      covariance = XtXInv.map((row) => row.map((v) => v * sigma2));
    } else if (covarianceType === 'hac') {
      // Newey–West (HAC) sandwich with a Bartlett kernel:
      //   S = Γ₀ + Σ_{l=1..L} w_l (Γ_l + Γ_lᵀ),  w_l = 1 − l/(L+1)
      //   Γ_l = Xᵀ diag(u_t u_{t−l}) X,  u_t = X_t e_t
      const L = Math.max(
        0,
        Math.min(
          n - 1,
          options.hacLag !== undefined
            ? Math.floor(options.hacLag)
            : Math.floor(4 * Math.pow(n / 100, 2 / 9)),
        ),
      );
      const u = new Array<number>(n).fill(0);
      for (let r = 0; r < n; r += 1) {
        let acc = 0;
        for (let i = 0; i < k; i += 1) acc += X[r]![i]! * residuals[r]!;
        u[r] = acc;
      }
      const meat: Matrix = Array.from({ length: k }, () => new Array<number>(k).fill(0));
      for (let l = 0; l <= L; l += 1) {
        const weight = 1 - l / (L + 1);
        for (let t = l; t < n; t += 1) {
          const w = weight * u[t]! * u[t - l]!;
          for (let i = 0; i < k; i += 1) {
            for (let j = 0; j < k; j += 1) {
              meat[i]![j]! += w * X[t]![i]! * X[t - l]![j]!;
            }
          }
        }
      }
      covariance = Array.from({ length: k }, (_, i) =>
        Array.from({ length: k }, (_, j) => {
          let s = 0;
          for (let a = 0; a < k; a += 1) {
            for (let b = 0; b < k; b += 1) s += XtXInv[i]![a]! * meat[a]![b]! * XtXInv[b]![j]!;
          }
          return s;
        }),
      );
    } else {
      // Heteroskedasticity-robust (White / HC0) sandwich:
      //   (XᵀX)⁻¹ Xᵀ diag(e²) X (XᵀX)⁻¹
      const meat: Matrix = Array.from({ length: k }, () => new Array<number>(k).fill(0));
      for (let r = 0; r < n; r += 1) {
        const e = residuals[r]!;
        const adj = covarianceType === 'hc3'
          ? 1 / Math.max(1e-8, 1 - leverage[r]!)
          : 1;
        const w = e * e * adj;
        for (let i = 0; i < k; i += 1) {
          for (let j = 0; j < k; j += 1) meat[i]![j]! += w * X[r]![i]! * X[r]![j]!;
        }
      }
      covariance = Array.from({ length: k }, (_, i) =>
        Array.from({ length: k }, (_, j) => {
          let s = 0;
          for (let a = 0; a < k; a += 1) {
            for (let b = 0; b < k; b += 1) s += XtXInv[i]![a]! * meat[a]![b]! * XtXInv[b]![j]!;
          }
          return s;
        }),
      );
      if (covarianceType === 'hc1') {
        const correction = n / Math.max(1, n - k);
        covariance = covariance.map((row) => row.map((v) => v * correction));
      }
    }
  }

  const critical = studentTTwoSidedCritical(1 - confidence, df);
  const names = options.termNames ?? ['const', ...predictors.map((_, i) => `x${i + 1}`)];
  const coefficients: Coefficient[] = beta.map((estimate, i) => {
    const variance = covariance ? covariance[i]![i]! : NaN;
    const stdError = variance >= 0 ? Math.sqrt(variance) : NaN;
    // A zero standard error is not "unknown": it means the fit is exact.
    // Reporting NaN there would make a perfect fit look like an untested
    // one, so the t-statistic becomes infinite and the p-value zero.
    let tStatistic: number;
    if (!Number.isFinite(stdError)) {
      tStatistic = NaN;
    } else if (stdError === 0) {
      tStatistic = estimate === 0 ? 0 : estimate > 0 ? Infinity : -Infinity;
    } else {
      tStatistic = estimate / stdError;
    }
    const pValue = Number.isFinite(tStatistic)
      ? studentTTwoSidedP(tStatistic, df)
      : (tStatistic === Infinity || tStatistic === -Infinity ? 0 : NaN);
    const halfWidth = Number.isFinite(stdError) && Number.isFinite(critical) ? critical * stdError : NaN;
    return {
      name: names[i] ?? `b${i}`,
      estimate,
      stdError,
      tStatistic,
      df,
      pValue,
      ciLower: Number.isFinite(halfWidth) ? estimate - halfWidth : NaN,
      ciUpper: Number.isFinite(halfWidth) ? estimate + halfWidth : NaN,
    };
  });

  const cond = conditionNumber(XtX);
  const dw = durbinWatson(residuals);

  if (!Number.isFinite(sst) || sst <= 0) {
    warnings.push({
      en: 'The outcome has no variance — R² is undefined.',
      zh: '因变量没有变异，R² 无定义。',
    });
  }
  if (Number.isFinite(cond) && cond > 1e6) {
    warnings.push({
      en: `The design matrix is ill-conditioned (condition number ${cond.toExponential(2)}) — predictors are collinear.`,
      zh: `设计矩阵条件数过大（${cond.toExponential(2)}），预测变量存在共线性。`,
    });
  }
  if (Number.isFinite(dw) && (dw < 1.5 || dw > 2.5)) {
    warnings.push({
      en: `Residuals show autocorrelation (Durbin–Watson ${dw.toFixed(3)}).`,
      zh: `残差存在自相关（Durbin–Watson ${dw.toFixed(3)}）。`,
    });
  }
  if (lambda > 0) {
    warnings.push({
      en: `Ridge penalty λ = ${lambda} shrinks the slopes; standard errors are not classical.`,
      zh: `岭惩罚 λ = ${lambda} 会收缩斜率，标准误不再是经典形式。`,
    });
  }
  if (n <= k) {
    warnings.push({
      en: `Only ${n} observation(s) for ${k} parameter(s) — the fit is saturated.`,
      zh: `仅 ${n} 个观测对应 ${k} 个参数，模型已饱和。`,
    });
  }

  const logLikelihood = -0.5 * n * (Math.log(2 * Math.PI * sigma2) + 1);
  const aic = -2 * logLikelihood + 2 * k;
  const bic = -2 * logLikelihood + k * Math.log(n);

  return {
    coefficients,
    fitted,
    residuals,
    leverage,
    r2,
    adjustedR2,
    sigma2,
    residualStdError: Math.sqrt(sigma2),
    df,
    n,
    k,
    conditionNumber: cond,
    durbinWatson: dw,
    aic,
    bic,
    ridgeLambda: effectiveLambda,
    warnings,
  };
}

/**
 * Ordinary-least-squares line through (x, y) with the full inference set.
 * A thin wrapper for the very common single-predictor case.
 */
export function fitLine(
  x: number[],
  y: number[],
  options: LinearFitOptions = {},
): LinearFit | null {
  return fitLinearModel(y, [x], { ...options, termNames: ['const', 'x'] });
}
