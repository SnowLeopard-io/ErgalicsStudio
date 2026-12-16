// ==========================================================================
// proportions — interval estimates for proportions and diagnostic metrics.
//
// A sensitivity or an AUC without an interval cannot be compared with
// another study's, and cannot be meta-analysed. These are the standard
// methods: the Wilson score interval for a proportion and the Hanley–McNeil
// approximation for the standard error of the area under the ROC curve.
//
// Pure TypeScript — deterministic, no randomness, no clock.
// ==========================================================================

import { normalCritical } from './inference';

export interface Interval {
  lower: number;
  upper: number;
  /** The point estimate the interval is built around. */
  estimate: number;
  /** True when the interval could not be computed (e.g. no observations). */
  degenerate: boolean;
}

/**
 * Wilson score interval for a binomial proportion.
 *
 * Preferred over the Wald interval because it stays inside [0, 1] and
 * behaves sensibly for small n and for proportions near 0 or 1.
 */
export function wilsonInterval(
  successes: number,
  n: number,
  confidenceLevel = 0.95,
): Interval {
  const k = Math.max(0, successes);
  const total = Math.max(0, n);
  if (total === 0 || k > total) {
    return { lower: NaN, upper: NaN, estimate: NaN, degenerate: true };
  }
  const z = normalCritical(1 - Math.min(0.9999, Math.max(0.5, confidenceLevel)));
  const p = k / total;
  const z2 = z * z;
  const denominator = 1 + z2 / total;
  const centre = (p + z2 / (2 * total)) / denominator;
  const half = (z / denominator) * Math.sqrt(p * (1 - p) / total + z2 / (4 * total * total));
  return {
    lower: Math.max(0, centre - half),
    upper: Math.min(1, centre + half),
    estimate: p,
    degenerate: false,
  };
}

/**
 * Hanley–McNeil standard error of the area under the ROC curve.
 *
 * Uses the variance of the Mann–Whitney statistic under the null plus the
 * term that accounts for the non-linear shape of the ROC.
 */
export function hanleyMcNeilAucSe(auc: number, nPos: number, nNeg: number): number {
  if (!(nPos > 0) || !(nNeg > 0)) return NaN;
  const a = Math.min(1, Math.max(0, auc));
  const q1 = a / (2 - a);
  const q2 = 2 * a * a / (1 + a);
  const variance = (
    a * (1 - a) + (nPos - 1) * (q1 - a * a) + (nNeg - 1) * (q2 - a * a)
  ) / (nPos * nNeg);
  return variance > 0 ? Math.sqrt(variance) : NaN;
}

/** A normal-approximation interval for a continuous quantity. */
export function normalInterval(
  estimate: number,
  standardError: number,
  confidenceLevel = 0.95,
): Interval {
  if (!Number.isFinite(estimate) || !Number.isFinite(standardError)) {
    return { lower: NaN, upper: NaN, estimate, degenerate: true };
  }
  const z = normalCritical(1 - Math.min(0.9999, Math.max(0.5, confidenceLevel)));
  return {
    lower: estimate - z * standardError,
    upper: estimate + z * standardError,
    estimate,
    degenerate: false,
  };
}

/**
 * Predictive values from sensitivity, specificity and prevalence.
 *
 * PPV and NPV are the numbers a clinician actually wants, and they are
 * strongly prevalence-dependent — which is why they are reported here.
 */
export function predictiveValues(
  sensitivity: number,
  specificity: number,
  prevalence: number,
): { ppv: number; npv: number } {
  const se = Math.min(1, Math.max(0, sensitivity));
  const sp = Math.min(1, Math.max(0, specificity));
  const p = Math.min(1, Math.max(0, prevalence));
  const ppv = (se * p) / Math.max(1e-12, se * p + (1 - sp) * (1 - p));
  const npv = (sp * (1 - p)) / Math.max(1e-12, (1 - se) * p + sp * (1 - p));
  return { ppv, npv };
}
