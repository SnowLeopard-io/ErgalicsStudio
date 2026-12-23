// ==========================================================================
// Ergalics Studio — multiple-comparison correction
//
// When many tests are run, raw p-values must be adjusted to control the family
// -wise error rate (Bonferroni) or the false-discovery rate (Benjamini-
// Hochberg). Both return adjusted values plus a boolean significance mask at
// the chosen `alpha`.
// ==========================================================================

export type CorrectionMethod = 'bonferroni' | 'holm' | 'bh' | 'by';

export interface CorrectionResult {
  /** Adjusted p-values (Bonferroni/Holm) or q-values (BH/BY), aligned to input order. */
  adjusted: number[];
  /** True where the adjusted value is below `alpha`. */
  significant: boolean[];
  /** Family-wise (Bonferroni/Holm) or false-discovery (BH/BY) control. */
  errorRate: 'FWER' | 'FDR';
  /** Correction method used. */
  method: CorrectionMethod;
}

/**
 * Clamp a raw p-value into [0, 1]. NaN/Infinity become 1 (never significant)
 * rather than poisoning every adjusted value downstream.
 */
function sanitizeP(p: number): number {
  if (!Number.isFinite(p)) return 1;
  if (p < 0) return 0;
  if (p > 1) return 1;
  return p;
}

/** Bonferroni: multiply each p by the number of tests (capped at 1). */
export function bonferroni(pvals: number[], alpha = 0.05): CorrectionResult {
  const m = pvals.length;
  const adjusted = pvals.map((p) => Math.min(1, sanitizeP(p) * m));
  return {
    adjusted,
    significant: adjusted.map((a) => a <= alpha),
    errorRate: 'FWER',
    method: 'bonferroni',
  };
}

/**
 * Holm-Bonferroni step-down FWER control. Sorts ascending and takes the running
 * maximum of `(m - rank) * p_(rank)` (1-based rank), which is uniformly more
 * powerful than Bonferroni while retaining strong FWER control.
 */
export function holm(pvals: number[], alpha = 0.05): CorrectionResult {
  const m = pvals.length;
  const p = pvals.map(sanitizeP);
  const order = [...p.keys()].sort((a, b) => p[a]! - p[b]!);
  const adjusted = new Array<number>(m).fill(1);
  let prev = 0;
  for (let k = 0; k < m; k += 1) {
    const i = order[k]!;
    prev = Math.max(prev, Math.min(1, (m - k) * p[i]!));
    adjusted[i] = prev;
  }
  return {
    adjusted,
    significant: adjusted.map((a) => a <= alpha),
    errorRate: 'FWER',
    method: 'holm',
  };
}

/** Generic BH-style step-up procedure with a scaling factor `c`. */
function stepUp(pvals: number[], alpha: number, c: number, method: 'bh' | 'by'): CorrectionResult {
  const m = pvals.length;
  // Sanitize first: NaN would otherwise make the sort comparator inconsistent
  // and propagate NaN through every q-value it touches.
  const p = pvals.map(sanitizeP);
  const order = [...p.keys()].sort((a, b) => p[a]! - p[b]!);
  const q = new Array<number>(m).fill(1);
  let prev = 1;
  for (let k = m - 1; k >= 0; k -= 1) {
    const i = order[k]!;
    const val = Math.min(1, (p[i]! * m * c) / (k + 1));
    prev = Math.min(val, prev);
    q[i] = prev;
  }
  return {
    adjusted: q,
    significant: q.map((v) => v <= alpha),
    errorRate: 'FDR',
    method,
  };
}

/**
 * Benjamini-Hochberg FDR control (step-up) under independent / PRDS p-values.
 * Uses the standard suffix running-minimum of `p_i * m / i`.
 */
export function benjaminiHochberg(pvals: number[], alpha = 0.05): CorrectionResult {
  return stepUp(pvals, alpha, 1, 'bh');
}

/**
 * Benjamini-Yekutieli FDR control under arbitrary dependence; multiplies the
 * BH criterion by `H_m = sum_{j=1}^m 1 / j`.
 */
export function benjaminiYekutieli(pvals: number[], alpha = 0.05): CorrectionResult {
  const m = pvals.length;
  let harmonic = 0;
  for (let j = 1; j <= m; j += 1) harmonic += 1 / j;
  return stepUp(pvals, alpha, harmonic, 'by');
}

/** Uniform entry point for the four supported multiple-comparison corrections. */
export function adjustPValues(
  pvals: number[],
  method: CorrectionMethod = 'holm',
  alpha = 0.05,
): CorrectionResult {
  switch (method) {
    case 'bonferroni': return bonferroni(pvals, alpha);
    case 'holm': return holm(pvals, alpha);
    case 'bh': return benjaminiHochberg(pvals, alpha);
    case 'by': return benjaminiYekutieli(pvals, alpha);
  }
}
