// ==========================================================================
// Publication-grade statistical charts — pure PlotSpec adapters
// ==========================================================================
//
// Moved from the host's analysis core so plugins and workbench suites share
// exactly one set of vector adapters. Every chart is expressible with the
// existing line / scatter / bar / field primitives; Figure Studio therefore
// inherits the journal theme and SVG/PDF vector export automatically.
// ==========================================================================

import type { PlotSpec, PlotSeries } from './types';

const COLOURS = ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00', '#56B4E9'];

export interface GroupSample {
  name: string;
  values: readonly number[];
}

export interface StatChartOptions {
  title?: string;
  xLabel?: string;
  yLabel?: string;
}

function baseSpec(options: StatChartOptions, series: PlotSeries[]): PlotSpec {
  const finite = series.flatMap((s) => [
    ...(s.points ?? []).map((p) => p.y),
    ...(s.bars ?? []).map((b) => b.y),
  ]).filter(Number.isFinite);
  // Reduce instead of Math.max(...finite): a 20k-point Q–Q export would
  // otherwise blow the JS argument limit on some engines.
  let hi = 1;
  let lo = 0;
  if (finite.length > 0) {
    hi = finite[0]!;
    lo = hi;
    for (const v of finite) {
      if (v > hi) hi = v;
      if (v < lo) lo = v;
    }
  }
  const pad = (hi - lo || 1) * 0.08;
  return {
    width: 720, height: 420,
    ...(options.title ? { title: options.title } : {}),
    ...(options.xLabel ? { xLabel: options.xLabel } : {}),
    ...(options.yLabel ? { yLabel: options.yLabel } : {}),
    yDomain: [lo - pad, hi + pad],
    grid: true,
    legend: series.length > 1,
    series,
  };
}

function quantile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return Number.NaN;
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return (sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo));
}

function categoryTicks(names: readonly string[]): Array<{ pos: number; label: string }> {
  return names.map((name, i) => ({ pos: i, label: name }));
}

/** Precomputed box-and-whisker summary of one group (see boxPlotSpecFromStats). */
export interface BoxSummary {
  name: string;
  q1: number;
  median: number;
  q3: number;
  /** Whisker ends, in data units. */
  whiskerLow: number;
  whiskerHigh: number;
  outliers?: readonly number[];
}

/**
 * Box-and-whisker chart from summaries the caller computed with its own
 * quartile and whisker rules. The geometry is identical to boxPlotSpec.
 */
export function boxPlotSpecFromStats(boxes: readonly BoxSummary[], options: StatChartOptions = {}): PlotSpec {
  const series: PlotSeries[] = [];
  boxes.forEach((box, i) => {
    const color = COLOURS[i % COLOURS.length]!;
    const outline = [
      { x: i - 0.3, y: box.q1 }, { x: i + 0.3, y: box.q1 },
      { x: i + 0.3, y: box.q3 }, { x: i - 0.3, y: box.q3 }, { x: i - 0.3, y: box.q1 },
    ];
    series.push({ name: `${box.name} · box`, kind: 'line', color, points: outline });
    series.push({
      name: `${box.name} · median`, kind: 'line', color,
      points: [{ x: i - 0.3, y: box.median }, { x: i + 0.3, y: box.median }],
    });
    series.push({
      name: `${box.name} · whisker`, kind: 'line', color,
      points: [
        { x: i, y: box.whiskerLow }, { x: i, y: box.q1 },
        { x: i, y: box.q3 }, { x: i, y: box.whiskerHigh },
      ],
    });
    series.push({
      name: `${box.name} · outlier`, kind: 'scatter', color,
      points: (box.outliers ?? []).map((v) => ({ x: i, y: v })),
    });
  });
  const spec = baseSpec(options, series);
  spec.xTicksOverride = categoryTicks(boxes.map((b) => b.name));
  return spec;
}

/** Box-and-whisker with Tukey fences (1.5 × IQR) — the default R-style summary. */
export function boxPlotSpec(groups: readonly GroupSample[], options: StatChartOptions = {}): PlotSpec {
  const boxes: BoxSummary[] = [];
  groups.forEach((group) => {
    const sorted = group.values.filter(Number.isFinite).slice().sort((a, b) => a - b);
    if (sorted.length === 0) return;
    const q1 = quantile(sorted, 0.25);
    const median = quantile(sorted, 0.5);
    const q3 = quantile(sorted, 0.75);
    const iqr = q3 - q1;
    const lower = q1 - 1.5 * iqr;
    const upper = q3 + 1.5 * iqr;
    boxes.push({
      name: group.name,
      q1,
      median,
      q3,
      whiskerLow: sorted.find((v) => v >= lower) ?? q1,
      whiskerHigh: sorted.filter((v) => v <= upper).at(-1) ?? q3,
      outliers: sorted.filter((v) => v < lower || v > upper),
    });
  });
  return boxPlotSpecFromStats(boxes, options);
}

/** Gaussian-kernel violin silhouettes mirrored around each category. */
export function violinPlotSpec(groups: readonly GroupSample[], options: StatChartOptions = {}): PlotSpec {
  const series: PlotSeries[] = [];
  groups.forEach((group, i) => {
    const values = group.values.filter(Number.isFinite);
    if (values.length < 2) return;
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of values) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    const sd = Math.max((hi - lo) / 4, 1e-6);
    const left: Array<{ x: number; y: number }> = [];
    const right: Array<{ x: number; y: number }> = [];
    for (let k = 0; k <= 48; k += 1) {
      const y = lo + (k / 48) * (hi - lo);
      const density = values.reduce((sum, v) => sum + Math.exp(-0.5 * ((y - v) / sd) ** 2), 0);
      const width = Math.min(0.45, density / values.length * 1.8);
      left.push({ x: i - width, y });
      right.push({ x: i + width, y });
    }
    series.push({ name: group.name, kind: 'line', color: COLOURS[i % COLOURS.length]!, points: [...left, ...right.reverse()] });
  });
  const spec = baseSpec(options, series);
  spec.xTicksOverride = categoryTicks(groups.map((g) => g.name));
  return spec;
}

/** Acklam's rational approximation of the inverse standard normal CDF. */
function normalQuantile(p: number): number {
  const a = [-39.6968302866538, 220.946098424521, -275.928510446969, 138.357751867269, -30.6647980661472, 2.50662827745924];
  const b = [-54.4760987982241, 161.585836858041, -155.698979859887, 66.8013118877197, -13.2806815528857];
  const c = [-0.00778489400243029, -0.322396458041136, -2.40075827716184, -2.54973253934373, 4.37466414146497, 2.93816398269878];
  const d = [0.00778469570904146, 0.32246712907004, 2.445134137143, 3.75440866190742];
  const low = 0.02425;
  if (p < low || p > 1 - low) {
    const q = Math.sqrt(-2 * Math.log(p < low ? p : 1 - p));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1) * (p < low ? -1 : 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return (((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q /
    (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
}

/** Normal Q–Q plot with a y = x reference line in z-space. */
export function qqPlotSpec(values: readonly number[], options: StatChartOptions = {}): PlotSpec {
  const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
  const meanValue = sorted.reduce((sum, v) => sum + v, 0) / (sorted.length || 1);
  const sd = Math.sqrt(sorted.reduce((sum, v) => sum + (v - meanValue) ** 2, 0) / (sorted.length || 1)) || 1;
  const points = sorted.map((v, i) => ({
    x: normalQuantile((i + 0.5) / sorted.length),
    y: (v - meanValue) / sd,
  }));
  let bound = 2;
  for (const p of points) {
    bound = Math.max(bound, Math.abs(p.x), Math.abs(p.y));
  }
  return baseSpec({
    xLabel: options.xLabel ?? 'theoretical quantile',
    yLabel: options.yLabel ?? 'standardised sample',
    title: options.title,
  }, [
    { name: 'sample', kind: 'scatter', color: COLOURS[0]!, points },
    {
      name: 'reference', kind: 'line', color: COLOURS[1]!, dash: [4, 3],
      points: [{ x: -bound, y: -bound }, { x: bound, y: bound }],
    },
  ]);
}

export interface ErrorBarItem {
  name: string;
  mean: number;
  error: number;
}

/** Bar chart with ± error whiskers. */
export function errorBarPlotSpec(items: readonly ErrorBarItem[], options: StatChartOptions = {}): PlotSpec {
  const series: PlotSeries[] = [{
    name: 'mean', kind: 'bar', color: COLOURS[0]!,
    bars: items.map((item, i) => ({ x0: i - 0.3, x1: i + 0.3, y: item.mean })),
  }];
  items.forEach((item, i) => {
    series.push({
      name: `${item.name} ±`, kind: 'line', color: '#1f2937',
      points: [
        { x: i, y: item.mean - item.error },
        { x: i, y: item.mean + item.error },
      ],
    });
  });
  const spec = baseSpec(options, series);
  spec.xTicksOverride = categoryTicks(items.map((item) => item.name));
  return spec;
}

export interface XYPoint { x: number; y: number }

/** Least-squares regression with a ±1.96 SE confidence band. */
export function regressionPlotSpec(points: readonly XYPoint[], options: StatChartOptions = {}): PlotSpec {
  const clean = points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  const n = clean.length;
  if (n === 0) return baseSpec(options, []);
  const meanX = clean.reduce((s, p) => s + p.x, 0) / n;
  const meanY = clean.reduce((s, p) => s + p.y, 0) / n;
  const sxx = clean.reduce((s, p) => s + (p.x - meanX) ** 2, 0) || 1;
  const slope = clean.reduce((s, p) => s + (p.x - meanX) * (p.y - meanY), 0) / sxx;
  const intercept = meanY - slope * meanX;
  const residualSd = Math.sqrt(
    clean.reduce((s, p) => s + (p.y - (intercept + slope * p.x)) ** 2, 0) / Math.max(1, n - 2),
  );
  let minX = Infinity;
  let maxX = -Infinity;
  for (const p of clean) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
  }
  const line = (x: number): number => intercept + slope * x;
  return baseSpec({
    xLabel: options.xLabel ?? 'x', yLabel: options.yLabel ?? 'y', title: options.title,
  }, [
    { name: 'observations', kind: 'scatter', color: COLOURS[0]!, points: clean },
    {
      name: 'fit', kind: 'line', color: COLOURS[1]!,
      points: [{ x: minX, y: line(minX) }, { x: maxX, y: line(maxX) }],
    },
    {
      name: '95% band (upper)', kind: 'line', color: COLOURS[1]!, dash: [3, 3],
      points: [
        { x: minX, y: line(minX) + 1.96 * residualSd },
        { x: maxX, y: line(maxX) + 1.96 * residualSd },
      ],
    },
    {
      name: '95% band (lower)', kind: 'line', color: COLOURS[1]!, dash: [3, 3],
      points: [
        { x: minX, y: line(minX) - 1.96 * residualSd },
        { x: maxX, y: line(maxX) - 1.96 * residualSd },
      ],
    },
  ]);
}

/** Gaussian KDE heatmap for bivariate point clouds. */
export function densityContourPlotSpec(
  points: readonly XYPoint[], options: StatChartOptions & { resolution?: number } = {},
): PlotSpec {
  const clean = points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  const resolution = Math.max(8, Math.min(96, options.resolution ?? 48));
  if (clean.length === 0) return baseSpec(options, []);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of clean) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const values = new Array<number>(resolution * resolution).fill(0);
  for (const p of clean) {
    const gx = Math.min(resolution - 1, Math.floor(((p.x - minX) / (maxX - minX || 1)) * resolution));
    const gy = Math.min(resolution - 1, Math.floor(((p.y - minY) / (maxY - minY || 1)) * resolution));
    for (let dy = -2; dy <= 2; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        const tx = gx + dx;
        const ty = gy + dy;
        if (tx < 0 || ty < 0 || tx >= resolution || ty >= resolution) continue;
        values[ty * resolution + tx]! += Math.exp(-0.5 * ((dx / 2) ** 2 + (dy / 2) ** 2));
      }
    }
  }
  return baseSpec({
    xLabel: options.xLabel ?? 'x', yLabel: options.yLabel ?? 'y', title: options.title,
  }, [{
    name: 'density', kind: 'field', color: COLOURS[0]!,
    field: { values, rows: resolution, cols: resolution },
  }]);
}

/** Two series on different physical scales, using a normalised right axis. */
export function dualAxisPlotSpec(
  x: readonly number[],
  primary: readonly number[],
  secondary: readonly number[],
  options: StatChartOptions & { primaryLabel?: string; secondaryLabel?: string } = {},
): PlotSpec {
  const points = (values: readonly number[]): XYPoint[] => x
    .map((value, i) => ({ x: value, y: values[i] ?? Number.NaN }))
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
  const sec = points(secondary);
  if (sec.length > 0) {
    const lo = Math.min(...sec.map((p) => p.y));
    const hi = Math.max(...sec.map((p) => p.y));
    const span = hi - lo || 1;
    for (const point of sec) point.y = (point.y - lo) / span;
  }
  return baseSpec({
    xLabel: options.xLabel,
    yLabel: options.yLabel ?? `${options.primaryLabel ?? 'primary'} / ${options.secondaryLabel ?? 'secondary (normalised)'}`,
    title: options.title,
  }, [
    { name: options.primaryLabel ?? 'primary', kind: 'line', color: COLOURS[0]!, points: points(primary) },
    { name: options.secondaryLabel ?? 'secondary', kind: 'line', color: COLOURS[1]!, dash: [5, 3], points: sec },
  ]);
}
