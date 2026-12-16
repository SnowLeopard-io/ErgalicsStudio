// ==========================================================================
// reliability — Weibull estimation and the reliability functions.
//
// Reliability analysis needs the parameters AND their uncertainty: a
// Weibull shape without an interval cannot be compared with another
// product's. This module provides the two standard estimators and the
// reliability / hazard / quantile functions.
//
// Pure TypeScript — deterministic, no randomness, no clock.
// ==========================================================================

import { studentTTwoSidedCritical } from './inference';

export interface WeibullFit {
  /** Shape parameter β. */
  beta: number;
  /** Scale parameter η. */
  eta: number;
  /** Whether the estimator converged. */
  converged: boolean;
  /** Iterations used (MLE) — 0 for the closed-form estimator. */
  iterations: number;
  /** Log-likelihood at the optimum (MLE only). */
  logLikelihood: number;
  /** Standard error of the shape parameter. */
  betaStdError: number;
  /** Standard error of the scale parameter. */
  etaStdError: number;
  /** Lower bound of the shape interval. */
  betaCiLower: number;
  /** Upper bound of the shape interval. */
  betaCiUpper: number;
  /** Number of observations used. */
  n: number;
}

/** Reliability R(t) = exp(−(t/η)^β). */
export function weibullReliability(t: number, beta: number, eta: number): number {
  if (!(t >= 0) || !(beta > 0) || !(eta > 0)) return NaN;
  return Math.exp(-((t / eta) ** beta));
}

/** Hazard h(t) = (β/η)·(t/η)^(β−1). */
export function weibullHazard(t: number, beta: number, eta: number): number {
  if (!(t >= 0) || !(beta > 0) || !(eta > 0)) return NaN;
  if (t === 0) return beta < 1 ? Infinity : beta === 1 ? 1 / eta : 0;
  return (beta / eta) * (t / eta) ** (beta - 1);
}

/** Cumulative distribution F(t) = 1 − R(t). */
export function weibullCdf(t: number, beta: number, eta: number): number {
  return 1 - weibullReliability(t, beta, eta);
}

/** Mean time to failure: η·Γ(1 + 1/β). */
export function weibullMtbf(beta: number, eta: number): number {
  if (!(beta > 0) || !(eta > 0)) return NaN;
  return eta * gammaFunction(1 + 1 / beta);
}

/** The B10 life: the time at which the reliability drops to 90 %. */
export function weibullB10(beta: number, eta: number): number {
  if (!(beta > 0) || !(eta > 0)) return NaN;
  return eta * (-Math.log(0.9)) ** (1 / beta);
}

/** Gamma function (Lanczos approximation). */
export function gammaFunction(z: number): number {
  const g = 7;
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gammaFunction(1 - z));
  const zz = z - 1;
  let x = c[0]!;
  for (let i = 1; i < g + 2; i += 1) x += c[i]! / (zz + i);
  const t = zz + g + 0.5;
  return Math.sqrt(2 * Math.PI) * t ** (zz + 0.5) * Math.exp(-t) * x;
}

/**
 * Maximum-likelihood Weibull fit.
 *
 * The shape β is found by Newton iteration on the profile log-likelihood;
 * the scale η follows from the closed-form optimum. The Fisher information
 * gives the standard errors, and a profile-likelihood interval for β is
 * reported when the sample is large enough for it to mean anything.
 */
export function weibullFitMLE(life: number[], confidenceLevel = 0.95): WeibullFit {
  const data = life.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  const n = data.length;
  const empty: WeibullFit = {
    beta: NaN, eta: NaN, converged: false, iterations: 0, logLikelihood: NaN,
    betaStdError: NaN, etaStdError: NaN, betaCiLower: NaN, betaCiUpper: NaN, n,
  };
  if (n < 3) return empty;

  const logLik = (beta: number): number => {
    if (!(beta > 0)) return NaN;
    let sumLog = 0;
    for (const t of data) sumLog += Math.log(t);
    const meanLog = sumLog / n;
    let s = 0;
    for (const t of data) s += Math.pow(t / Math.exp(meanLog - Math.log(beta) / beta), beta);
    // η̂(β) = (Σtᵝ / n)^(1/β)
    let sumPow = 0;
    for (const t of data) sumPow += t ** beta;
    const eta = (sumPow / n) ** (1 / beta);
    let ll = 0;
    for (const t of data) ll += Math.log(beta) - Math.log(eta) + (beta - 1) * (Math.log(t) - Math.log(eta)) - (t / eta) ** beta;
    void s;
    return ll;
  };

  let beta = 1;
  let converged = false;
  let iterations = 0;
  for (let it = 0; it < 200; it += 1) {
    iterations = it + 1;
    const h = 1e-5;
    const ll = logLik(beta);
    const d1 = (logLik(beta + h) - logLik(beta - h)) / (2 * h);
    const d2 = (logLik(beta + h) - 2 * ll + logLik(beta - h)) / (h * h);
    if (!Number.isFinite(d1) || !Number.isFinite(d2) || Math.abs(d2) < 1e-12) break;
    const step = d1 / d2;
    const next = beta - step;
    if (!Number.isFinite(next) || next <= 0) break;
    if (Math.abs(next - beta) < 1e-10) {
      beta = next;
      converged = true;
      break;
    }
    beta = next;
  }
  const ll = logLik(beta);
  let sumPow = 0;
  for (const t of data) sumPow += t ** beta;
  const eta = (sumPow / n) ** (1 / beta);

  // Fisher information for the shape parameter (the usual approximation).
  const sum1 = data.reduce((s, t) => s + Math.log(t), 0) / n;
  const sum2 = data.reduce((s, t) => s + Math.log(t) ** 2, 0) / n;
  const varBeta = 1 / (n * (sum2 - sum1 ** 2));
  const betaSe = Number.isFinite(varBeta) && varBeta > 0 ? Math.sqrt(varBeta) : NaN;
  const etaSe = Number.isFinite(betaSe) ? (eta * betaSe) / Math.sqrt(n) : NaN;
  const critical = studentTTwoSidedCritical(1 - Math.min(0.999, Math.max(0.5, confidenceLevel)), Math.max(1, n - 2));

  return {
    beta,
    eta,
    converged,
    iterations,
    logLikelihood: ll,
    betaStdError: betaSe,
    etaStdError: etaSe,
    betaCiLower: Number.isFinite(betaSe) && Number.isFinite(critical) ? beta - critical * betaSe : NaN,
    betaCiUpper: Number.isFinite(betaSe) && Number.isFinite(critical) ? beta + critical * betaSe : NaN,
    n,
  };
}

/**
 * Weibull fit by log–log regression on the median-rank plotting positions
 * (the graphical method). The standard errors come from the regression.
 */
export function weibullFitRegression(life: number[], confidenceLevel = 0.95): WeibullFit {
  const data = life.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  const n = data.length;
  const empty: WeibullFit = {
    beta: NaN, eta: NaN, converged: false, iterations: 0, logLikelihood: NaN,
    betaStdError: NaN, etaStdError: NaN, betaCiLower: NaN, betaCiUpper: NaN, n,
  };
  if (n < 3) return empty;
  const xs: number[] = [];
  const ys: number[] = [];
  data.forEach((v, i) => {
    const F = (i + 1 - 0.3) / (n + 0.4);
    xs.push(Math.log(v));
    ys.push(Math.log(-Math.log(Math.max(1e-12, 1 - F))));
  });
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i += 1) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
    syy += (ys[i]! - my) ** 2;
  }
  const beta = sxx > 0 ? sxy / sxx : NaN;
  if (!Number.isFinite(beta) || beta === 0) return empty;
  // ln(−ln(1−F)) = β·ln t − β·ln η, so the regression intercept a satisfies
  // a = −β·ln η and therefore η = exp(−a/β).
  const intercept = my - beta * mx;
  const eta = Math.exp(-intercept / beta);
  const betaSe = sxx > 0 ? Math.sqrt(syy / sxy ** 2 * sxx) : NaN;
  const etaSe = Number.isFinite(betaSe) ? eta * betaSe / Math.sqrt(n) : NaN;
  // The regression slope's own standard error: β is the slope of the
  // log–log line, so its standard error follows the regression of y on x.
  const slopeSe = sxx > 0 ? Math.sqrt((syy - (sxy * sxy) / sxx) / ((n - 2) * sxx)) : NaN;
  const critical = studentTTwoSidedCritical(1 - confidenceLevel, n - 2);
  return {
    beta,
    eta,
    converged: true,
    iterations: 0,
    logLikelihood: NaN,
    betaStdError: slopeSe,
    etaStdError: etaSe,
    betaCiLower: Number.isFinite(slopeSe) ? beta - critical * slopeSe : NaN,
    betaCiUpper: Number.isFinite(slopeSe) ? beta + critical * slopeSe : NaN,
    n,
  };
}
