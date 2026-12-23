// ==========================================================================
// Data-scale limits and execution routing (GAP-D4 / #16)
//
// Browser memory and the main thread are finite: declare recommended row
// budgets per dataset and route heavy work to Worker / WASM / downsampling
// before the tab becomes unresponsive. Pure and UI-independent so both the
// ingestion gate and the editor status bar share one source of truth.
// ==========================================================================

export type ScaleTier = 'small' | 'moderate' | 'large' | 'over-limit';
export type ExecutionRoute = 'main' | 'worker' | 'worker-wasm' | 'downsample';

export interface ScaleAssessment {
  rows: number;
  columns: number;
  cells: number;
  tier: ScaleTier;
  route: ExecutionRoute;
  /** Recommended row ceiling for this dataset / schema. */
  maxRecommendedRows: number;
  warnings: string[];
}

export interface ScaleOptions {
  /** Explicit schema ceiling; tighter than the browser-safe default wins. */
  schemaMaxRows?: number;
  /** Lower threshold at which heavy work should move off the main thread. */
  workerThreshold?: number;
}

export const DEFAULT_MAX_RECOMMENDED_ROWS = 250_000;
export const DEFAULT_WORKER_THRESHOLD = 5_000;

export function assessScale(
  rows: number,
  columns: number,
  options: ScaleOptions = {},
): ScaleAssessment {
  const safeRows = Math.max(0, Math.floor(rows));
  const safeCols = Math.max(0, Math.floor(columns));
  const cells = safeRows * safeCols;
  const maxRecommendedRows = Math.min(
    DEFAULT_MAX_RECOMMENDED_ROWS,
    options.schemaMaxRows ?? DEFAULT_MAX_RECOMMENDED_ROWS,
  );
  const workerThreshold = Math.min(
    options.workerThreshold ?? DEFAULT_WORKER_THRESHOLD,
    maxRecommendedRows,
  );
  const warnings: string[] = [];

  let tier: ScaleTier;
  let route: ExecutionRoute;
  if (safeRows > maxRecommendedRows) {
    tier = 'over-limit';
    route = 'downsample';
    warnings.push(
      `Dataset has ${safeRows} rows (recommended ceiling ${maxRecommendedRows}); downsample or split before analysis`,
    );
  } else if (safeRows >= maxRecommendedRows / 2 || cells >= 2_000_000) {
    tier = 'large';
    route = 'worker-wasm';
    warnings.push('Large dataset: prefer Worker/WASM kernel and avoid full-table UI rendering');
  } else if (safeRows >= workerThreshold) {
    tier = 'moderate';
    route = 'worker';
  } else {
    tier = 'small';
    route = 'main';
  }
  if (safeCols > 200) {
    warnings.push(`Wide table (${safeCols} columns): consider selecting relevant columns first`);
  }
  return { rows: safeRows, columns: safeCols, cells, tier, route, maxRecommendedRows, warnings };
}

/** Compact status label suitable for an editor status bar. */
export function formatScaleLabel(assessment: ScaleAssessment): string {
  return `${assessment.rows.toLocaleString()} × ${assessment.columns.toLocaleString()}`;
}
