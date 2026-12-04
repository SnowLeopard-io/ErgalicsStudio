// ==========================================================================
// V2 / R3.2 — pure analytics for parametric (DOE) studies.
//
// Kept free of React / store / DOM imports so every computation is unit
// testable in isolation (see tests/engineering/v2-doe-analytics.test.ts).
// Types are structural: an `EngineeringScanRow` from the engineering store
// satisfies `ScanRowLike` without this module importing the store.
// ==========================================================================

/** Structural subset of a design-scan row (id / name / params / metrics). */
export interface ScanRowLike {
  id: string;
  name: string;
  params: Record<string, number>;
  metrics: Record<string, number>;
}

// --------------------------------------------------------------------------
// Pareto front (mixed min / max objectives)
// --------------------------------------------------------------------------

export type ObjectiveDirection = 'min' | 'max';

export interface ParetoPoint<T = unknown> {
  id: string;
  /** Objective vector, aligned with the direction array passed to paretoFront. */
  objectives: readonly number[];
  payload?: T;
}

export interface ParetoClassification<T = unknown> extends ParetoPoint<T> {
  /** 0 = non-dominated (on the front), 1 = dominated. */
  rank: number;
  dominated: boolean;
  /** ids of the points that dominate this one. */
  dominatedBy: string[];
}

export interface ParetoResult<T = unknown> {
  directions: ObjectiveDirection[];
  front: ParetoPoint<T>[];
  classified: ParetoClassification<T>[];
}

/**
 * A dominates B when it is at least as good on every objective and strictly
 * better on at least one. "Better" follows the per-objective direction
 * ('min' → smaller is better, 'max' → larger is better).
 */
function dominates(
  a: readonly number[],
  b: readonly number[],
  directions: readonly ObjectiveDirection[],
): boolean {
  if (a.length !== b.length) return false;
  let strictlyBetter = false;
  for (let i = 0; i < a.length; i += 1) {
    const av = a[i]!;
    const bv = b[i]!;
    if (!Number.isFinite(av) || !Number.isFinite(bv)) return false;
    if (av === bv) continue;
    const better = directions[i] === 'max' ? av > bv : av < bv;
    if (!better) return false;
    strictlyBetter = true;
  }
  return strictlyBetter;
}

/** Compute the non-dominated Pareto front for mixed min/max objectives. */
export function paretoFront<T>(
  points: readonly ParetoPoint<T>[],
  directions: readonly ObjectiveDirection[],
): ParetoResult<T> {
  const objectiveCount = points.reduce((max, point) => Math.max(max, point.objectives.length), 0);
  const dirs: ObjectiveDirection[] = [];
  for (let i = 0; i < objectiveCount; i += 1) {
    dirs.push(directions[i] === 'max' ? 'max' : 'min');
  }

  const dominatedBy: string[][] = points.map(() => []);
  for (let i = 0; i < points.length; i += 1) {
    for (let j = 0; j < points.length; j += 1) {
      if (i === j) continue;
      if (dominates(points[j]!.objectives, points[i]!.objectives, dirs)) {
        dominatedBy[i]!.push(points[j]!.id);
      }
    }
  }

  const classified: ParetoClassification<T>[] = points.map((point, index) => ({
    id: point.id,
    objectives: point.objectives,
    payload: point.payload,
    rank: dominatedBy[index]!.length === 0 ? 0 : 1,
    dominated: dominatedBy[index]!.length > 0,
    dominatedBy: dominatedBy[index]!,
  }));
  const front: ParetoPoint<T>[] = classified
    .filter((point) => !point.dominated)
    .map(({ id, objectives, payload }) => ({ id, objectives, payload }));
  return { directions: dirs, front, classified };
}

export interface ScanObjective {
  metric: string;
  direction: ObjectiveDirection;
}

/** Map scan rows onto Pareto points using the selected metric objectives. */
export function scanParetoInput(
  scan: readonly ScanRowLike[],
  objectives: readonly ScanObjective[],
): ParetoPoint<ScanRowLike>[] {
  return scan
    .map((row) => ({
      id: row.id,
      objectives: objectives.map((objective) => row.metrics[objective.metric] ?? NaN),
      payload: row,
    }))
    .filter((point) => point.objectives.every(Number.isFinite));
}

// --------------------------------------------------------------------------
// Curve families (metric vs parameter)
// --------------------------------------------------------------------------

export interface CurveFamilyOptions {
  /** x-axis parameter; inferred when the scan has exactly one parameter. */
  parameter?: string;
  /** metric keys to extract; defaults to every numeric metric in the scan. */
  metrics?: readonly string[];
  /** how to collapse repeated measurements at the same x (default 'mean'). */
  duplicate?: 'mean' | 'first' | 'last';
}

export interface CurveSeries {
  key: string;
  /** Points sorted ascending by x, de-duplicated on x. */
  points: Array<{ x: number; y: number }>;
}

export interface CurveFamily {
  parameter: string;
  series: CurveSeries[];
  /** Raw row count (before de-duplication). */
  rowCount: number;
}

/**
 * Extract one series per metric, using `parameter` as the shared x axis.
 * Repeated rows with the same x are collapsed (mean by default) and the
 * resulting points are sorted ascending by x.
 */
export function extractCurveFamily(
  scan: readonly ScanRowLike[],
  options: CurveFamilyOptions = {},
): CurveFamily {
  const allParams = [...new Set(scan.flatMap((row) => Object.keys(row.params)))];
  const parameter = options.parameter ?? (allParams.length === 1 ? allParams[0]! : '');
  const allMetrics = [...new Set(scan.flatMap((row) => Object.keys(row.metrics)))];
  const metricKeys = (options.metrics ?? allMetrics).filter((key) => allMetrics.includes(key));
  const duplicate = options.duplicate ?? 'mean';

  const buckets = new Map<string, Map<number, number[]>>();
  for (const key of metricKeys) buckets.set(key, new Map());

  for (const row of scan) {
    const x = parameter ? row.params[parameter] : undefined;
    if (!Number.isFinite(x)) continue;
    for (const key of metricKeys) {
      const y = row.metrics[key];
      if (!Number.isFinite(y)) continue;
      const bucket = buckets.get(key)!;
      const values = bucket.get(x!) ?? [];
      values.push(y!);
      bucket.set(x!, values);
    }
  }

  const series: CurveSeries[] = metricKeys.map((key) => {
    const bucket = buckets.get(key)!;
    const xs = [...bucket.keys()].sort((a, b) => a - b);
    const points = xs.map((x) => {
      const values = bucket.get(x)!;
      let y: number;
      if (duplicate === 'first') y = values[0]!;
      else if (duplicate === 'last') y = values[values.length - 1]!;
      else y = values.reduce((sum, value) => sum + value, 0) / values.length;
      return { x, y };
    });
    return { key, points };
  });

  return { parameter, series, rowCount: scan.length };
}

// --------------------------------------------------------------------------
// Field differences (A - B)
// --------------------------------------------------------------------------

export interface DifferenceStatistics {
  /** Number of finite pairs actually compared. */
  count: number;
  max: number;
  min: number;
  maxAbs: number;
  /** sqrt(sum((a-b)^2)) over compared pairs. */
  l2: number;
  /** L2 normalised by sqrt(count). */
  rms: number;
  mean: number;
}

const EMPTY_DIFFERENCE: DifferenceStatistics = {
  count: 0,
  max: -Infinity,
  min: Infinity,
  maxAbs: 0,
  l2: 0,
  rms: 0,
  mean: 0,
};

/** Element-wise A − B statistics; non-finite pairs are skipped. */
export function differenceStatistics(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
): DifferenceStatistics {
  const count = Math.min(a.length, b.length);
  let max = -Infinity;
  let min = Infinity;
  let maxAbs = 0;
  let sumSq = 0;
  let sum = 0;
  let n = 0;
  for (let i = 0; i < count; i += 1) {
    const av = a[i]!;
    const bv = b[i]!;
    if (!Number.isFinite(av) || !Number.isFinite(bv)) continue;
    const difference = av - bv;
    if (difference > max) max = difference;
    if (difference < min) min = difference;
    const absolute = Math.abs(difference);
    if (absolute > maxAbs) maxAbs = absolute;
    sumSq += difference * difference;
    sum += difference;
    n += 1;
  }
  if (n === 0) return EMPTY_DIFFERENCE;
  return {
    count: n,
    max,
    min,
    maxAbs,
    l2: Math.sqrt(sumSq),
    rms: Math.sqrt(sumSq / n),
    mean: sum / n,
  };
}

// --------------------------------------------------------------------------
// Visualization helpers
// --------------------------------------------------------------------------

/**
 * Deterministic synthetic nodal field for a scan row. Scan rows carry only
 * params + metrics (never nodal fields), so the compare page projects the
 * row's scalar distribution onto the real mesh with smooth spatial basis
 * functions. Same row → same field; different rows → different fields.
 */
export function syntheticNodalField(
  row: ScanRowLike,
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
): Float64Array {
  const count = Math.min(xs.length, ys.length);
  const values = new Float64Array(count);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < count; i += 1) {
    const x = xs[i]!;
    const y = ys[i]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const spanX = maxX - minX || 1;
  const spanY = maxY - minY || 1;
  const weights = Object.keys(row.metrics)
    .sort()
    .map((key) => row.metrics[key]!)
    .filter(Number.isFinite)
    .slice(0, 4);
  for (let i = 0; i < count; i += 1) {
    const u = (xs[i]! - minX) / spanX;
    const v = (ys[i]! - minY) / spanY;
    let value = 0;
    for (let k = 0; k < weights.length; k += 1) {
      value += weights[k]! * Math.sin((k + 1) * Math.PI * u) * Math.cos((k + 1) * Math.PI * v);
    }
    values[i] = value;
  }
  return values;
}
