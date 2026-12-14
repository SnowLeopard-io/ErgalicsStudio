// ==========================================================================
// Statistics for the parallel-coordinates plugin (spec 011)
//
// Per-column summaries, the z-score / min-max / robust standardisation, the
// drop / interpolate / flag missing-value policies, a pairwise-complete Pearson
// matrix and the axis-order fingerprint. Pure and deterministic.
// ==========================================================================

import { meanOf, pearson, quantileSorted, sdOf } from '../../shared/chartStats';
import { dataFingerprint } from '../../shared/chartResearch';

export type Normalize = 'zscore' | 'minmax' | 'robust' | 'none';
export type MissingPolicy = 'drop' | 'interpolate' | 'flag';

export interface ColumnStats {
  mean: number;
  sd: number;
  min: number;
  max: number;
  median: number;
  iqr: number;
  /** Fewer than two distinct finite values. */
  constant: boolean;
  missing: number;
  finite: number;
}

/** Summary of one column; NaN entries when the column has no finite value. */
export function columnStats(rows: readonly number[][], column: number): ColumnStats {
  const values: number[] = [];
  let missing = 0;
  for (const row of rows) {
    const value = row[column];
    if (value === undefined || !Number.isFinite(value)) missing += 1;
    else values.push(value);
  }
  values.sort((a, b) => a - b);
  const median = quantileSorted(values, 0.5);
  return {
    mean: meanOf(values),
    sd: sdOf(values),
    min: values[0] ?? Number.NaN,
    max: values[values.length - 1] ?? Number.NaN,
    median,
    iqr: values.length > 0 ? quantileSorted(values, 0.75) - quantileSorted(values, 0.25) : Number.NaN,
    constant: new Set(values).size < 2,
    missing,
    finite: values.length,
  };
}

export function summariseColumns(rows: readonly number[][], width: number): ColumnStats[] {
  return Array.from({ length: width }, (_, column) => columnStats(rows, column));
}

/**
 * Apply the missing policy and standardise every column. `drop` removes any
 * row with a missing cell; `interpolate` fills a gap linearly between the
 * nearest finite values on that row (falling back to the column mean);
 * `flag` keeps NaN so the renderer can break the polyline.
 */
export function normalizeMatrix(
  rows: readonly number[][],
  width: number,
  normalize: Normalize,
  policy: MissingPolicy,
): { rows: number[][]; dropped: number; missing: number; interpolated: number } {
  const kept: number[][] = [];
  let dropped = 0;
  let missing = 0;
  let interpolated = 0;
  for (const row of rows) {
    const cells = Array.from({ length: width }, (_, c) => row[c] ?? Number.NaN);
    const gaps = cells.filter((value) => !Number.isFinite(value)).length;
    missing += gaps;
    if (gaps > 0 && policy === 'drop') {
      dropped += 1;
      continue;
    }
    if (gaps > 0 && policy === 'interpolate') {
      for (let c = 0; c < width; c += 1) {
        if (Number.isFinite(cells[c]!)) continue;
        let left = c - 1;
        while (left >= 0 && !Number.isFinite(cells[left]!)) left -= 1;
        let right = c + 1;
        while (right < width && !Number.isFinite(cells[right]!)) right += 1;
        if (left >= 0 && right < width) {
          const t = (c - left) / (right - left);
          cells[c] = cells[left]! + (cells[right]! - cells[left]!) * t;
        } else if (left >= 0) cells[c] = cells[left]!;
        else if (right < width) cells[c] = cells[right]!;
        else cells[c] = Number.NaN;
        interpolated += 1;
      }
    }
    kept.push(cells);
  }
  // Standardise using the statistics of the kept rows.
  const stats = summariseColumns(kept, width);
  const standardised = kept.map((row) =>
    row.map((value, c) => {
      if (!Number.isFinite(value)) return Number.NaN;
      const stat = stats[c]!;
      if (normalize === 'none') return value;
      if (normalize === 'zscore') return stat.sd > 0 ? (value - stat.mean) / stat.sd : 0;
      if (normalize === 'minmax') {
        const span = stat.max - stat.min;
        return span > 0 ? (value - stat.min) / span : 0;
      }
      return stat.iqr > 0 ? (value - stat.median) / stat.iqr : 0;
    }),
  );
  return { rows: standardised, dropped, missing, interpolated };
}

/** Pairwise-complete Pearson matrix; NaN where a pair is undefined. */
export function correlationMatrix(rows: readonly number[][], width: number): number[][] {
  const matrix: number[][] = Array.from({ length: width }, () => new Array<number>(width).fill(Number.NaN));
  for (let a = 0; a < width; a += 1) {
    matrix[a]![a] = 1;
    for (let b = a + 1; b < width; b += 1) {
      const xs: number[] = [];
      const ys: number[] = [];
      for (const row of rows) {
        const x = row[a];
        const y = row[b];
        if (Number.isFinite(x) && Number.isFinite(y)) {
          xs.push(x!);
          ys.push(y!);
        }
      }
      const result = pearson(xs, ys);
      const r = result ? result.r : Number.NaN;
      matrix[a]![b] = r;
      matrix[b]![a] = r;
    }
  }
  return matrix;
}

/** Per-column standardised mean / SD (for the reconciliation tests). */
export function columnMeanSd(rows: readonly number[][], column: number): { mean: number; sd: number } {
  const values = rows.map((row) => row[column]).filter((value): value is number => Number.isFinite(value));
  return { mean: meanOf(values), sd: sdOf(values) };
}

/**
 * Axis order from a comma-separated list of names or 1-based indices; missing
 * or unknown entries are ignored and the remaining columns keep their order.
 */
export function resolveAxisOrder(text: string, columns: readonly string[]): number[] {
  const order: number[] = [];
  const used = new Set<number>();
  for (const token of text.split(/[,;\s]+/)) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    let index = -1;
    const numeric = Number(trimmed);
    if (Number.isInteger(numeric) && numeric >= 1 && numeric <= columns.length) index = numeric - 1;
    else index = columns.findIndex((column) => column === trimmed);
    if (index >= 0 && !used.has(index)) {
      used.add(index);
      order.push(index);
    }
  }
  for (let c = 0; c < columns.length; c += 1) if (!used.has(c)) order.push(c);
  return order;
}

/** Fingerprint of the axis order (names in display order). */
export function axisOrderFingerprint(order: readonly number[], columns: readonly string[]): string {
  return dataFingerprint(order.map((c) => columns[c] ?? '').join('|'));
}
