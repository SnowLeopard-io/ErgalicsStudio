// ==========================================================================
// dataPrep — shared, explicit data preparation for the research kernels.
//
// Every research plugin used to receive the imported table verbatim, so
// missing cells, extreme values and scale differences silently became part
// of the answer. This module performs the preparation *before* the kernel
// runs and reports exactly what it changed, so the scientist can see whether
// a conclusion came from the raw data or from a preprocessed copy.
//
// Pure TypeScript — deterministic, no randomness, no clock.
// ==========================================================================

import {
  finiteValues,
  imputeColumn,
  isConstant,
  minmax,
  robustSigma,
  robustZscores,
  zscores,
} from './numericGuards';

export type MissingPolicy = 'keep' | 'drop-row' | 'zero' | 'mean' | 'median' | 'interpolate';
export type OutlierPolicy = 'none' | 'winsorize' | 'clip-sigma';
export type Normalization = 'none' | 'zscore' | 'minmax' | 'robust';

export interface DataPrepOptions {
  missing: MissingPolicy;
  outlier: OutlierPolicy;
  /** Multiplier of the robust σ used by the outlier policies. */
  outlierK: number;
  normalization: Normalization;
  /**
   * Per-column semantic role. Time axes, group labels and category codes are
   * structural — rescaling them would destroy their meaning — so the
   * outlier and normalisation stages skip them.
   */
  roles?: Record<string, string>;
}

/** What the preparation actually did — surfaced as metrics and warnings. */
export interface PrepReport {
  rowsIn: number;
  rowsUsed: number;
  rowsDropped: number;
  cellsMissing: number;
  cellsImputed: number;
  cellsClipped: number;
  columnsNormalized: number;
  columnsConstant: number;
}

export interface PreparedTable {
  header: string[];
  rows: number[][];
  report: PrepReport;
}

export const DEFAULT_PREP_OPTIONS: DataPrepOptions = {
  missing: 'keep',
  outlier: 'none',
  outlierK: 3,
  normalization: 'none',
};

function emptyReport(rowsIn: number, columns: number): PrepReport {
  return {
    rowsIn,
    rowsUsed: rowsIn,
    rowsDropped: 0,
    cellsMissing: 0,
    cellsImputed: 0,
    cellsClipped: 0,
    columnsNormalized: 0,
    columnsConstant: columns,
  };
}

const STRUCTURAL_ROLES = new Set(['time', 'group', 'category', 'label']);

/** True when a column carries structure that must not be rescaled. */
export function isStructuralColumn(name: string, roles: Record<string, string> = {}): boolean {
  const role = roles[name];
  return role !== undefined && STRUCTURAL_ROLES.has(role);
}

/**
 * Prepare an imported numeric table according to the shared options.
 *
 * The returned rows are what the kernel sees; the report describes every
 * cell that was imputed, clipped, normalised or dropped so the caller can
 * publish it as a scientific output instead of a silent change.
 */
export function prepareTable(
  header: readonly string[],
  rows: readonly number[][],
  options: Partial<DataPrepOptions> = {},
): PreparedTable {
  const opts: DataPrepOptions = { ...DEFAULT_PREP_OPTIONS, ...options };
  const width = header.length;
  const report = emptyReport(rows.length, 0);

  // ---- column views -------------------------------------------------------
  const columns: number[][] = [];
  for (let c = 0; c < width; c += 1) {
    columns.push(rows.map((row) => row[c] ?? NaN));
  }
  for (const col of columns) {
    report.cellsMissing += col.length - finiteValues(col).length;
  }
  report.columnsConstant = columns.filter((col) => isConstant(col)).length;

  // ---- missing values -----------------------------------------------------
  let working: number[][] = rows.map((row) => [...row]);
  if (opts.missing !== 'keep') {
    if (opts.missing === 'drop-row') {
      const kept = working.filter((row) => row.every((v) => Number.isFinite(v)));
      report.rowsDropped = working.length - kept.length;
      working = kept;
    } else {
      // Impute column-wise so a policy can use the column's own statistics.
      const policy = opts.missing as Exclude<MissingPolicy, 'keep' | 'drop-row'>;
      const before = report.cellsMissing;
      for (let c = 0; c < width; c += 1) {
        const col = working.map((row) => row[c] ?? NaN);
        if (col.every((v) => Number.isFinite(v))) continue;
        const filled = imputeColumn(col, policy);
        for (let r = 0; r < working.length; r += 1) working[r]![c] = filled[r] ?? NaN;
      }
      const after = working.reduce(
        (n, row) => n + row.filter((v) => !Number.isFinite(v)).length,
        0,
      );
      report.cellsImputed = Math.max(0, before - after);
    }
  }

  // ---- outliers -----------------------------------------------------------
  if (opts.outlier !== 'none') {
    const k = Math.max(0.5, opts.outlierK);
    for (let c = 0; c < width; c += 1) {
      if (isStructuralColumn(header[c] ?? '', opts.roles)) continue;
      const col = working.map((row) => row[c] ?? NaN);
      const finite = finiteValues(col);
      if (finite.length < 4) continue;
      let lo: number;
      let hi: number;
      if (opts.outlier === 'winsorize') {
        // Robust band around the median (MAD-based σ).
        const center = medianOf(finite);
        const sigma = robustSigma(col);
        if (!Number.isFinite(center) || !Number.isFinite(sigma) || sigma === 0) continue;
        lo = center - k * sigma;
        hi = center + k * sigma;
      } else {
        // Classical band around the mean (sample σ).
        const mean = finite.reduce((s, v) => s + v, 0) / finite.length;
        const sigma = Math.sqrt(
          finite.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, finite.length - 1),
        );
        if (!Number.isFinite(mean) || !Number.isFinite(sigma) || sigma === 0) continue;
        lo = mean - k * sigma;
        hi = mean + k * sigma;
      }
      let clipped = 0;
      for (const row of working) {
        const v = row[c] ?? NaN;
        if (!Number.isFinite(v)) continue;
        if (v < lo) { row[c] = lo; clipped += 1; }
        else if (v > hi) { row[c] = hi; clipped += 1; }
      }
      report.cellsClipped += clipped;
    }
  }

  // ---- normalisation ------------------------------------------------------
  if (opts.normalization !== 'none') {
    for (let c = 0; c < width; c += 1) {
      if (isStructuralColumn(header[c] ?? '', opts.roles)) continue;
      const col = working.map((row) => row[c] ?? NaN);
      const finite = finiteValues(col);
      if (finite.length < 2) continue;
      const span = Math.max(...finite) - Math.min(...finite);
      if (span === 0) continue;
      const mapped =
        opts.normalization === 'zscore' ? zscores(col)
        : opts.normalization === 'minmax' ? minmax(col)
        : robustZscores(col);
      for (let r = 0; r < working.length; r += 1) working[r]![c] = mapped[r] ?? NaN;
      report.columnsNormalized += 1;
    }
  }

  report.rowsUsed = working.length;
  return { header: [...header], rows: working, report };
}

function medianOf(values: readonly number[]): number {
  const xs = [...values].sort((a, b) => a - b);
  if (xs.length === 0) return NaN;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 === 1 ? xs[mid]! : (xs[mid - 1]! + xs[mid]!) / 2;
}
