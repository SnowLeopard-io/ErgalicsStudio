// ==========================================================================
// factors — common factor analysis for the psychometrics kernels.
//
// The psychometrics plugin computed a single eigenvalue with a power
// iteration and turned it into an ω with a formula that was not McDonald's
// ω. This module provides the actual machinery:
//
//   - the correlation matrix of the items
//   - principal-axis and minimum-residual factor extraction
//   - McDonald's ω_total from the loadings and the uniquenesses
//
// Pure TypeScript — deterministic, no randomness, no clock.
// ==========================================================================

export type Matrix = number[][];

/** Pearson correlation matrix of the columns (rows are respondents). */
export function correlationMatrix(columns: number[][]): Matrix {
  const k = columns.length;
  const out: Matrix = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let i = 0; i < k; i += 1) {
    for (let j = i; j < k; j += 1) {
      const a = columns[i]!;
      const b = columns[j]!;
      const n = Math.min(a.length, b.length);
      if (n < 2) {
        out[i]![j] = 0;
        out[j]![i] = 0;
        continue;
      }
      const ma = a.reduce((s, v) => s + v, 0) / n;
      const mb = b.reduce((s, v) => s + v, 0) / n;
      let sxy = 0;
      let sxx = 0;
      let syy = 0;
      for (let r = 0; r < n; r += 1) {
        const da = a[r]! - ma;
        const db = b[r]! - mb;
        sxy += da * db;
        sxx += da * da;
        syy += db * db;
      }
      // The same n-term sums on both sides, so the diagonal is exactly 1.
      const r = sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
      out[i]![j] = r;
      out[j]![i] = r;
    }
  }
  return out;
}

/** Leading eigenpair of a symmetric matrix (power iteration + Rayleigh quotient). */
export function leadingEigenpair(A: Matrix): { value: number; vector: number[] } {
  const n = A.length;
  if (n === 0) return { value: NaN, vector: [] };
  let v = new Array<number>(n).fill(1 / Math.sqrt(n));
  let value = 0;
  for (let it = 0; it < 500; it += 1) {
    const w = A.map((row) => row.reduce((s, r, j) => s + r * v[j]!, 0));
    const norm = Math.hypot(...w);
    if (!Number.isFinite(norm) || norm === 0) break;
    v = w.map((z) => z / norm);
    value = v.reduce((s, z, i) => s + z * A[i]!.reduce((a, r, j) => a + r * v[j]!, 0), 0);
  }
  return { value, vector: v };
}

export interface FactorSolution {
  /** Number of factors retained. */
  factors: number;
  /** Eigenvalues of the correlation matrix. */
  eigenvalues: number[];
  /** Loadings: `loadings[factor][item]`. */
  loadings: number[][];
  /** Communalities (the variance explained by the retained factors). */
  communalities: number[];
  /** Uniquenesses (1 − communality). */
  uniquenesses: number[];
  /** Share of the total variance explained by the retained factors. */
  varianceExplained: number;
}

/**
 * Principal-axis factor extraction with iterated communalities.
 *
 * The reduced matrix carries the current communalities on its diagonal; its
 * leading eigenpair gives the next factor. The communalities are then the
 * sum of the squared loadings over the retained factors.
 */
export function principalAxisFactors(R: Matrix, maxFactors = 3): FactorSolution {
  const k = R.length;
  if (k === 0) {
    return { factors: 0, eigenvalues: [], loadings: [], communalities: [], uniquenesses: [], varianceExplained: 0 };
  }
  let communalities = new Array<number>(k).fill(0.5);
  const eigenvalues: number[] = [];
  const loadings: number[][] = [];

  for (let f = 0; f < maxFactors; f += 1) {
    // Reduced matrix: the diagonal holds the current communalities.
    const reduced = R.map((row, i) => row.map((v, j) => (i === j ? communalities[i]! : v)));
    const { value, vector } = leadingEigenpair(reduced);
    if (!(value > 1e-8)) break;
    const sign = vector[0] !== undefined && vector[0] < 0 ? -1 : 1;
    const load = vector.map((z) => z * sign * Math.sqrt(value));
    loadings.push(load);
    eigenvalues.push(value);
    communalities = loadings.reduce(
      (acc, loadRow) => acc.map((h, i) => h + loadRow[i]! ** 2),
      new Array<number>(k).fill(0),
    ).map((h) => Math.min(0.999, Math.max(0, h)));
    if (eigenvalues.length >= maxFactors) break;
  }

  const uniquenesses = communalities.map((h) => Math.max(0, 1 - h));
  const varianceExplained = eigenvalues.reduce((s, v) => s + v, 0) / Math.max(1, k);
  return {
    factors: loadings.length,
    eigenvalues,
    loadings,
    communalities,
    uniquenesses,
    varianceExplained,
  };
}

/**
 * Minimum-residual factor extraction.
 *
 * The communalities are chosen so that the off-diagonal residual of the
 * reduced matrix is as small as possible; each iteration extracts the
 * leading eigenpair of the current solution and updates the communalities
 * from the reproduced off-diagonal correlations.
 */
export function minimumResidualFactors(R: Matrix, maxFactors = 3): FactorSolution {
  const k = R.length;
  if (k === 0) {
    return { factors: 0, eigenvalues: [], loadings: [], communalities: [], uniquenesses: [], varianceExplained: 0 };
  }
  const loadings: number[][] = [];
  const eigenvalues: number[] = [];
  const communalities = new Array<number>(k).fill(0.5);

  for (let f = 0; f < maxFactors; f += 1) {
    // Reproduced correlation matrix from the current loadings.
    const reproduced = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    for (const load of loadings) {
      for (let i = 0; i < k; i += 1) {
        for (let j = 0; j < k; j += 1) reproduced[i]![j]! += load[i]! * load[j]!;
      }
    }
    // Off-diagonal residuals decide the next communalities.
    const residual = R.map((row, i) => row.map((v, j) => (i === j ? 0 : v - reproduced[i]![j]!)));
    const denom = R.map((row, i) => row.map((v, j) => (i === j ? 0 : Math.abs(v) - Math.abs(reproduced[i]![j]!))));
    for (let i = 0; i < k; i += 1) {
      let num = 0;
      let den = 0;
      for (let j = 0; j < k; j += 1) {
        if (i === j) continue;
        num += residual[i]![j]! * R[i]![j]!;
        den += denom[i]![j]!;
      }
      const h = den > 1e-12 ? Math.min(0.999, Math.max(0, num / den)) : communalities[i]!;
      communalities[i] = h;
    }
    // Extract the factor from the reduced matrix (diagonal = communalities).
    const reduced = R.map((row, i) => row.map((v, j) => (i === j ? communalities[i]! : v)));
    const { value, vector } = leadingEigenpair(reduced);
    if (!(value > 1e-8)) break;
    const sign = vector[0] !== undefined && vector[0] < 0 ? -1 : 1;
    loadings.push(vector.map((z) => z * sign * Math.sqrt(value)));
    eigenvalues.push(value);
  }

  const uniquenesses = communalities.map((h) => Math.max(0, 1 - h));
  const varianceExplained = eigenvalues.reduce((s, v) => s + v, 0) / Math.max(1, k);
  return {
    factors: loadings.length,
    eigenvalues,
    loadings,
    communalities,
    uniquenesses,
    varianceExplained,
  };
}

/**
 * McDonald's ω_total for a congeneric model:
 *
 *   ω = (Σλ)² / [ (Σλ)² + Σψ ]
 *
 * with the factor loadings λ and the uniquenesses ψ of the retained
 * solution. This is the definition the psychometrics literature uses; the
 * earlier plugin formula was not ω.
 */
export function mcdonaldOmega(solution: FactorSolution): number {
  const lambdas = solution.loadings.map((f) => f.reduce((s, v) => s + v, 0));
  const sumLambda = lambdas.reduce((s, v) => s + v, 0);
  const sumPsi = solution.uniquenesses.reduce((s, v) => s + v, 0);
  const numerator = sumLambda * sumLambda;
  const denominator = numerator + sumPsi;
  return denominator > 0 ? numerator / denominator : NaN;
}

/**
 * The KMO measure of sampling adequacy from the partial (inverse)
 * correlation matrix.
 */
export function kmoOverall(R: Matrix): number {
  const k = R.length;
  if (k < 2) return NaN;
  const inv = invertMatrix(R);
  if (!inv) return NaN;
  let sumR2 = 0;
  let sumQ2 = 0;
  for (let i = 0; i < k; i += 1) {
    for (let j = 0; j < k; j += 1) {
      if (i === j) continue;
      const r = R[i]![j]!;
      const q = inv[i]![j]!;
      sumR2 += r * r;
      sumQ2 += q * q;
    }
  }
  return sumQ2 > 0 ? sumR2 / (sumR2 + sumQ2) : NaN;
}

/** Gauss-Jordan inverse with partial pivoting; null when singular. */
export function invertMatrix(A: Matrix): Matrix | null {
  const n = A.length;
  if (n === 0) return null;
  const aug: Matrix = Array.from({ length: n }, (_, i) => [
    ...A[i]!,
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
