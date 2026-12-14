// ==========================================================================
// Example plugin: Heatmap — research-grade
//
// Loads a 2-D numeric grid from JSON and renders it with a declared colour
// ramp, an interpolation rule and explicit clip bounds. Missing cells (null /
// NA / NaN) are kept and reported instead of being silently dropped; extrema,
// gradients and clipping counts reach the science strip, rows and columns can
// be reordered by average-linkage clustering, and the matrix exports as CSV.
// ==========================================================================

import type {
  ParamDefinition,
  Plugin,
  PluginApi,
  ContainerCapabilities,
  ComputeProgress,
  ComputeResult,
} from '@ergalics/plugin-sdk';
import type { PlotSpec } from '@ergalics/plugin-sdk/plot';
import { actionButton, actionFired, exportRowsCsv } from '@ergalics/plugin-sdk/tools';
import { setScienceOutputs, clearScienceOutputs, fmtMetric, type ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import { bi } from '../../shared/chartStats';
import { clampNumber, dataFingerprint, isMissingToken, readNumericToken, readSeed, seedParam } from '../../shared/chartResearch';
import { figureActionButton, figureActionFired, sendChartToFigure } from '../shared/figure';

export { heatmapManifest } from './manifest';
import { heatmapManifest } from './manifest';

/** Downsample cap so a huge grid cannot exhaust memory via `createImageData`. */
const MAX_GRID = 320;
/** Beyond this many rows / columns the clustering is skipped (O(k³)). */
const CLUSTER_LIMIT = 200;
const MISSING_COLOR: [number, number, number] = [30, 41, 59];

export type HeatmapInterpolation = 'nearest' | 'bilinear' | 'cubic';
export type ColorScaleName = 'viridis' | 'plasma' | 'inferno' | 'magma' | 'gray' | 'teal' | 'thermal';

interface State {
  grid: number[][];
  rowLabels: string[];
  colLabels: string[];
  interpolation: HeatmapInterpolation;
  colorScale: ColorScaleName;
  /** Manual clip bounds; `low >= high` keeps the automatic data domain. */
  clipLow: number;
  clipHigh: number;
  clusterRows: boolean;
  clusterCols: boolean;
  gridlines: boolean;
  hasData: boolean;
  seed: number;
}

export interface MatrixStats {
  rows: number;
  cols: number;
  cells: number;
  missingCells: number;
  min: number;
  max: number;
  mean: number;
  /** Mean and maximum |∇v| over the cells with a finite stencil. */
  gradientMean: number;
  gradientMax: number;
  /** min === max over the finite cells. */
  uniform: boolean;
  /** Effective colour domain (manual clip bounds or the data extremes). */
  low: number;
  high: number;
  clippedLow: number;
  clippedHigh: number;
}

const RAMP_STOPS: Record<ColorScaleName, Array<[number, [number, number, number]]>> = {
  viridis: [
    [0, [68, 1, 84]],
    [0.25, [59, 82, 139]],
    [0.5, [33, 145, 140]],
    [0.75, [94, 201, 98]],
    [1, [253, 231, 37]],
  ],
  plasma: [
    [0, [13, 8, 135]],
    [0.25, [126, 3, 168]],
    [0.5, [204, 71, 120]],
    [0.75, [248, 149, 64]],
    [1, [240, 249, 33]],
  ],
  inferno: [
    [0, [0, 0, 4]],
    [0.25, [87, 16, 110]],
    [0.5, [188, 55, 84]],
    [0.75, [249, 142, 9]],
    [1, [252, 255, 164]],
  ],
  magma: [
    [0, [0, 0, 4]],
    [0.25, [81, 18, 124]],
    [0.5, [183, 55, 121]],
    [0.75, [252, 137, 97]],
    [1, [252, 253, 191]],
  ],
  gray: [
    [0, [0, 0, 0]],
    [1, [255, 255, 255]],
  ],
  teal: [
    [0, [6, 10, 14]],
    [0.5, [45, 190, 173]],
    [1, [255, 255, 255]],
  ],
  thermal: [
    [0, [0, 0, 0]],
    [0.5, [255, 92, 31]],
    [1, [255, 255, 160]],
  ],
};

/** Colour of a normalised value on a declared ramp. */
export function rampColor(scale: ColorScaleName, t: number): [number, number, number] {
  const stops = RAMP_STOPS[scale] ?? RAMP_STOPS.viridis;
  const value = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
  for (let i = 0; i < stops.length - 1; i += 1) {
    const [t0, c0] = stops[i]!;
    const [t1, c1] = stops[i + 1]!;
    if (value >= t0 && value <= t1) {
      const k = (value - t0) / (t1 - t0 || 1);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * k),
        Math.round(c0[1] + (c1[1] - c0[1]) * k),
        Math.round(c0[2] + (c1[2] - c0[2]) * k),
      ];
    }
  }
  return stops[stops.length - 1]![1];
}

/**
 * Matrix parser that keeps missing cells: `null`, `undefined`, missing-marker
 * strings and NaN become NaN; other non-numeric tokens invalidate the row.
 * Rows are padded with NaN to the widest row (the legacy uniform shape).
 */
export function normalizeMatrix(parsed: unknown): number[][] {
  if (!Array.isArray(parsed)) return [];
  const grid: number[][] = [];
  let cols = 0;
  for (const row of parsed.slice(0, MAX_GRID)) {
    if (!Array.isArray(row)) continue;
    const nums: Array<number | null> = row.slice(0, MAX_GRID).map((cell) => {
      if (cell === null || cell === undefined) return Number.NaN;
      if (typeof cell === 'number') return Number.isFinite(cell) ? cell : Number.NaN;
      if (typeof cell === 'string') return isMissingToken(cell) ? Number.NaN : readNumericToken(cell);
      return null;
    });
    if (nums.some((value) => value === null)) continue;
    const clean = nums as number[];
    if (clean.length > 0) {
      grid.push(clean);
      cols = Math.max(cols, clean.length);
    }
  }
  if (grid.length < 2 || cols < 2) return [];
  for (const row of grid) while (row.length < cols) row.push(Number.NaN);
  return grid;
}

/** Row / column order from average-linkage clustering (Lance–Williams update). */
export function clusterOrder(grid: readonly number[][], axis: 'rows' | 'cols'): number[] {
  const n = axis === 'rows' ? grid.length : (grid[0]?.length ?? 0);
  const vectors = axis === 'rows'
    ? grid.map((row) => row)
    : Array.from({ length: n }, (_, c) => grid.map((row) => row[c]!));
  if (n < 3) return Array.from({ length: n }, (_, i) => i);
  if (n > CLUSTER_LIMIT) return Array.from({ length: n }, (_, i) => i);
  const pairDistance = (a: readonly number[], b: readonly number[]): number => {
    let sum = 0;
    let count = 0;
    const length = Math.min(a.length, b.length);
    for (let i = 0; i < length; i += 1) {
      const x = a[i]!;
      const y = b[i]!;
      if (Number.isFinite(x) && Number.isFinite(y)) {
        sum += (x - y) ** 2;
        count += 1;
      }
    }
    return count > 0 ? Math.sqrt(sum / count) : Number.POSITIVE_INFINITY;
  };
  interface Cluster {
    id: number;
    leaves: number[];
    left?: number;
    right?: number;
  }
  let nextId = n;
  const active = new Map<number, Cluster>();
  for (let i = 0; i < n; i += 1) active.set(i, { id: i, leaves: [i] });
  const distances = new Map<string, number>();
  const key = (a: number, b: number): string => (a < b ? `${a}:${b}` : `${b}:${a}`);
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) distances.set(key(i, j), pairDistance(vectors[i]!, vectors[j]!));
  }
  const getDistance = (a: number, b: number): number => distances.get(key(a, b)) ?? Number.POSITIVE_INFINITY;
  while (active.size > 1) {
    let bestA = -1;
    let bestB = -1;
    let best = Number.POSITIVE_INFINITY;
    const ids = [...active.keys()];
    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        const d = getDistance(ids[i]!, ids[j]!);
        if (d < best) {
          best = d;
          bestA = ids[i]!;
          bestB = ids[j]!;
        }
      }
    }
    if (bestA < 0 || bestB < 0) break;
    const a = active.get(bestA)!;
    const b = active.get(bestB)!;
    const merged: Cluster = { id: nextId, leaves: [...a.leaves, ...b.leaves], left: bestA, right: bestB };
    const sizeA = a.leaves.length;
    const sizeB = b.leaves.length;
    const others = [...active.keys()].filter((id) => id !== bestA && id !== bestB);
    for (const other of others) {
      // Average linkage: the distance between the merged cluster and `other`
      // is the size-weighted mean of the two component distances.
      const d = (sizeA * getDistance(bestA, other) + sizeB * getDistance(bestB, other)) / (sizeA + sizeB);
      distances.set(key(nextId, other), d);
    }
    active.delete(bestA);
    active.delete(bestB);
    active.set(nextId, merged);
    nextId += 1;
  }
  const order: number[] = [];
  const visit = (id: number): void => {
    const cluster = active.get(id);
    if (!cluster) return;
    if (cluster.left === undefined || cluster.right === undefined) {
      order.push(...cluster.leaves);
      return;
    }
    visit(cluster.left);
    visit(cluster.right);
  };
  const root = [...active.keys()][0];
  if (root !== undefined) visit(root);
  return order.length === n ? order : Array.from({ length: n }, (_, i) => i);
}

/** Extrema, missing cells, gradients and clipping for the strip. */
export function analyzeMatrix(grid: readonly number[][], clipLow = Number.NaN, clipHigh = Number.NaN): MatrixStats {
  const rows = grid.length;
  const cols = rows > 0 ? grid[0]!.length : 0;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let count = 0;
  let missing = 0;
  for (const row of grid) {
    for (const value of row) {
      if (!Number.isFinite(value)) {
        missing += 1;
        continue;
      }
      if (value < min) min = value;
      if (value > max) max = value;
      sum += value;
      count += 1;
    }
  }
  const manual = Number.isFinite(clipLow) && Number.isFinite(clipHigh) && clipLow < clipHigh;
  const low = manual ? clipLow : min;
  const high = manual ? clipHigh : max;
  let clippedLow = 0;
  let clippedHigh = 0;
  if (manual) {
    for (const row of grid) {
      for (const value of row) {
        if (!Number.isFinite(value)) continue;
        if (value < low) clippedLow += 1;
        if (value > high) clippedHigh += 1;
      }
    }
  }
  let gradientSum = 0;
  let gradientCount = 0;
  let gradientMax = 0;
  const at = (j: number, i: number): number => (j >= 0 && j < rows && i >= 0 && i < cols ? grid[j]![i]! : Number.NaN);
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < cols; i += 1) {
      const centre = at(j, i);
      if (!Number.isFinite(centre)) continue;
      const left = at(j, i - 1);
      const right = at(j, i + 1);
      const up = at(j - 1, i);
      const down = at(j + 1, i);
      const gx = Number.isFinite(left) && Number.isFinite(right)
        ? (right - left) / 2
        : Number.isFinite(right)
          ? right - centre
          : Number.isFinite(left)
            ? centre - left
            : Number.NaN;
      const gy = Number.isFinite(up) && Number.isFinite(down)
        ? (down - up) / 2
        : Number.isFinite(down)
          ? down - centre
          : Number.isFinite(up)
            ? centre - up
            : Number.NaN;
      if (!Number.isFinite(gx) || !Number.isFinite(gy)) continue;
      const magnitude = Math.hypot(gx, gy);
      gradientSum += magnitude;
      gradientCount += 1;
      if (magnitude > gradientMax) gradientMax = magnitude;
    }
  }
  return {
    rows,
    cols,
    cells: rows * cols,
    missingCells: missing,
    min: count > 0 ? min : Number.NaN,
    max: count > 0 ? max : Number.NaN,
    mean: count > 0 ? sum / count : Number.NaN,
    gradientMean: gradientCount > 0 ? gradientSum / gradientCount : Number.NaN,
    gradientMax: gradientCount > 0 ? gradientMax : Number.NaN,
    uniform: count > 0 && min === max,
    low,
    high,
    clippedLow,
    clippedHigh,
  };
}

/**
 * Parse a 2-D numeric grid, clamped to MAX_GRID and normalized to a uniform
 * width. Ragged input (rows of differing lengths, or rows with dropped
 * non-finite cells) is padded with `NaN` up to the widest row so renderers can
 * treat the result as a true rectangle. Exported for unit tests. Returns an
 * empty array when the input is not a usable grid (needs ≥2 rows, ≥2 cols).
 */
export function normalizeGridUniform(parsed: unknown): number[][] {
  if (!Array.isArray(parsed)) return [];
  const grid: number[][] = [];
  let cols = 0;
  for (const row of parsed.slice(0, MAX_GRID)) {
    if (!Array.isArray(row)) continue;
    const nums = row
      .slice(0, MAX_GRID)
      .map((v) => Number(v))
      .filter((v) => Number.isFinite(v));
    if (nums.length > 0) {
      grid.push(nums);
      cols = Math.max(cols, nums.length);
    }
  }
  if (grid.length < 2 || cols < 2) return [];
  for (const row of grid) {
    while (row.length < cols) row.push(NaN);
  }
  return grid;
}

export class HeatmapPlugin implements Plugin {
  readonly manifest = heatmapManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private source = '';
  private state: State = {
    grid: [],
    rowLabels: [],
    colLabels: [],
    interpolation: 'nearest',
    colorScale: 'viridis',
    clipLow: 0,
    clipHigh: 0,
    clusterRows: false,
    clusterCols: false,
    gridlines: false,
    hasData: false,
    seed: 42,
  };
  private stats: MatrixStats | null = null;
  /** Cached offscreen canvas used to upscale the low-res heatmap. */
  private scaledCanvas: HTMLCanvasElement | null = null;

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.ctx = null;
    this.scaledCanvas = null;
    this.state.grid = [];
    this.stats = null;
    clearScienceOutputs(this.manifest.id);
  }

  async activate(context: { container: ContainerCapabilities }) {
    this.ctx = context.container;
  }

  async deactivate() {
    this.ctx = null;
  }

  render(container: ContainerCapabilities) {
    this.ctx = container;
    this.draw();
  }

  updateParams(params: Record<string, unknown>) {
    if (params.interpolation === 'nearest' || params.interpolation === 'bilinear' || params.interpolation === 'cubic') {
      this.state.interpolation = params.interpolation;
    }
    // The legacy `palette` key stays accepted; an invalid new value falls back
    // to it instead of clearing the scale.
    const scale = [params.colorScale, params.palette].find(
      (value): value is ColorScaleName => typeof value === 'string' && Object.hasOwn(RAMP_STOPS, value),
    );
    if (scale) this.state.colorScale = scale;
    if (params.clipLow !== undefined) this.state.clipLow = clampNumber(params.clipLow, -1e12, 1e12, this.state.clipLow);
    if (params.clipHigh !== undefined) this.state.clipHigh = clampNumber(params.clipHigh, -1e12, 1e12, this.state.clipHigh);
    if (typeof params.clusterRows === 'boolean') this.state.clusterRows = params.clusterRows;
    if (typeof params.clusterCols === 'boolean') this.state.clusterCols = params.clusterCols;
    if (typeof params.gridlines === 'boolean') this.state.gridlines = params.gridlines;
    if (params.seed !== undefined) this.state.seed = readSeed(params.seed, this.state.seed);
    // Recompute first: the export and the Figure Studio panel must reflect the
    // parameters submitted in this very payload.
    this.refresh();
    if (actionFired(params, 'exportCsv')) this.exportCsv();
    if (figureActionFired(params)) void this.sendFigure();
  }

  getParams(): ParamDefinition[] {
    const zh = this.api.locale === 'zh-CN';
    const option = (value: string, en: string, zhLabel: string) => ({
      value,
      label: en,
      labelI18n: { 'zh-CN': zhLabel, 'en-US': en },
    });
    return [
      {
        key: 'interpolation',
        label: 'Interpolation',
        labelI18n: { 'zh-CN': '插值', 'en-US': 'Interpolation' },
        type: 'select',
        value: this.state.interpolation,
        options: [
          option('nearest', 'Nearest cell', '最近格点'),
          option('bilinear', 'Bilinear', '双线性'),
          option('cubic', 'Cubic (Catmull–Rom)', '三次（Catmull–Rom）'),
        ],
        hint: zh
          ? '最近格点如实显示每个单元格；双线性与三次只改变像素外观，不改变数值与统计量。'
          : 'Nearest shows each cell as measured; bilinear and cubic only smooth the pixels, never the values or the statistics.',
      },
      {
        key: 'colorScale',
        label: 'Color Scale',
        labelI18n: { 'zh-CN': '色标', 'en-US': 'Color Scale' },
        type: 'select',
        value: this.state.colorScale,
        options: [
          option('viridis', 'Viridis', 'Viridis'),
          option('plasma', 'Plasma', 'Plasma'),
          option('inferno', 'Inferno', 'Inferno'),
          option('magma', 'Magma', 'Magma'),
          option('gray', 'Gray', '灰度'),
        ],
      },
      {
        key: 'clipLow',
        label: 'Clip Low',
        labelI18n: { 'zh-CN': '色标下限', 'en-US': 'Clip Low' },
        type: 'number',
        value: this.state.clipLow,
        group: 'clip',
        inline: true,
        hint: zh ? '下限不低于上限时使用数据极值（自动）。' : 'When the low bound is not below the high bound the data extremes are used.',
      },
      {
        key: 'clipHigh',
        label: 'Clip High',
        labelI18n: { 'zh-CN': '色标上限', 'en-US': 'Clip High' },
        type: 'number',
        value: this.state.clipHigh,
        group: 'clip',
        inline: true,
      },
      {
        key: 'clusterRows',
        label: 'Cluster Rows',
        labelI18n: { 'zh-CN': '行聚类', 'en-US': 'Cluster Rows' },
        type: 'checkbox',
        value: this.state.clusterRows,
        hint: zh ? '平均连接聚类重排行；超过 200 行时跳过。' : 'Average-linkage clustering reorders the rows; skipped beyond 200 rows.',
      },
      {
        key: 'clusterCols',
        label: 'Cluster Columns',
        labelI18n: { 'zh-CN': '列聚类', 'en-US': 'Cluster Columns' },
        type: 'checkbox',
        value: this.state.clusterCols,
      },
      {
        key: 'gridlines',
        label: 'Gridlines',
        labelI18n: { 'zh-CN': '网格线', 'en-US': 'Gridlines' },
        type: 'checkbox',
        value: this.state.gridlines,
      },
      seedParam(this.state.seed, zh),
      actionButton('exportCsv', 'Export Matrix CSV', '导出矩阵 CSV'),
      figureActionButton(),
    ];
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  async loadData(file: File) {
    const text = await file.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      this.api.notify('error', this.api.locale === 'zh-CN' ? '不是有效的 JSON' : 'Invalid JSON');
      return;
    }
    let gridInput: unknown = parsed;
    let rowLabels: string[] = [];
    let colLabels: string[] = [];
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      gridInput = obj.data ?? obj.grid ?? obj.values ?? obj.matrix;
      if (Array.isArray(obj.rowLabels)) rowLabels = obj.rowLabels.map(String);
      if (Array.isArray(obj.colLabels)) colLabels = obj.colLabels.map(String);
    }
    const grid = normalizeMatrix(gridInput);
    if (grid.length < 2 || (grid[0]?.length ?? 0) < 2) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '需要二维数值网格（至少 2×2）' : 'Expected a 2-D numeric grid (at least 2x2)');
      return;
    }
    const stats = analyzeMatrix(grid);
    if (!Number.isFinite(stats.min)) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '网格中没有有效数值' : 'The grid holds no finite values');
      return;
    }
    this.source = text;
    this.state.grid = grid;
    this.state.rowLabels = rowLabels.slice(0, grid.length);
    this.state.colLabels = colLabels.slice(0, grid[0]!.length);
    this.state.hasData = true;
    // Reset the clip bounds to the automatic domain on a new file.
    this.state.clipLow = 0;
    this.state.clipHigh = 0;
    this.api.reportDataScale(grid.length * grid[0]!.length);
    this.refresh();
  }

  private rowOrder(): number[] {
    return this.state.clusterRows ? clusterOrder(this.state.grid, 'rows') : this.state.grid.map((_, i) => i);
  }

  private colOrder(): number[] {
    return this.state.clusterCols
      ? clusterOrder(this.state.grid, 'cols')
      : Array.from({ length: this.state.grid[0]?.length ?? 0 }, (_, i) => i);
  }

  private refresh(): void {
    this.stats = this.state.hasData ? analyzeMatrix(this.state.grid, this.state.clipLow, this.state.clipHigh) : null;
    this.draw();
    this.publish();
  }

  private publish(): void {
    const stats = this.stats;
    if (!this.state.hasData || !stats) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const s = this.state;
    const metrics: ScienceMetric[] = [];
    const push = (key: string, label: string, value: string, severity: ScienceMetric['severity'], hint?: string) =>
      metrics.push({ key, label, value, severity, ...(hint ? { hint } : {}) });
    push('gridSize', 'grid', `${stats.cols}×${stats.rows}`, 'info');
    push('min', 'min', fmtMetric(stats.min), 'info');
    push('max', 'max', fmtMetric(stats.max), 'info');
    push('mean', 'mean', fmtMetric(stats.mean), 'info');
    if (stats.missingCells > 0) {
      push('missingCells', 'missing', String(stats.missingCells), 'warn', bi(api, 'Cells without a finite value; they are drawn in grey and excluded from every statistic.', '没有有限数值的单元格；以灰色绘制，并从全部统计量中剔除。'));
    }
    push('gradientMean', '|∇| mean', fmtMetric(stats.gradientMean), 'info', bi(api, 'Mean gradient magnitude over the cells with a finite stencil (per cell index).', '有限差分模板完整处梯度模长的均值（按格点索引）。'));
    push('gradientMax', '|∇| max', fmtMetric(stats.gradientMax), 'info');
    push('uniform', 'uniform', stats.uniform ? 'yes' : 'no', stats.uniform ? 'warn' : 'info', bi(api, 'Every finite cell holds the same value.', '所有有限单元格的数值相同。'));
    push('colorScale', 'colour', s.colorScale, 'info');
    push('interpolation', 'interpolation', s.interpolation, 'info');
    push('clipLow', 'clip low', fmtMetric(stats.low), 'info');
    push('clipHigh', 'clip high', fmtMetric(stats.high), 'info');
    if (stats.clippedLow + stats.clippedHigh > 0) {
      push('clipped', 'clipped', `${stats.clippedLow}/${stats.clippedHigh}`, 'warn', bi(api, 'Cells below / above the clip bounds; drawn at the ramp ends but kept unchanged in the data.', '低于 / 高于色标边的单元格；画在色标端点，但数据本身不变。'));
    }
    if (s.clusterRows) {
      push('clusterRows', 'row order', this.rowOrder().slice(0, 12).join(','), 'info', bi(api, 'Average-linkage clustering order (first 12 indices).', '平均连接聚类顺序（前 12 个下标）。'));
    }
    if (s.clusterCols) {
      push('clusterCols', 'column order', this.colOrder().slice(0, 12).join(','), 'info');
    }
    push('seed', 'seed', String(s.seed), 'info', bi(api, 'Recorded with the parameters; rendering is deterministic.', '随参数记录；渲染是确定性的。'));
    push('dataHash', 'data fingerprint', dataFingerprint(this.source), 'info', bi(api, 'FNV-1a ×2 of the source text; identifies the loaded matrix.', '源文本的双重 FNV-1a 指纹，标识已载入的矩阵。'));
    setScienceOutputs(this.manifest.id, metrics);
  }

  private exportCsv() {
    const stats = this.stats;
    if (!this.state.hasData || !stats) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载二维网格数据。' : 'Load a 2-D grid first.');
      return;
    }
    const s = this.state;
    const rows: Array<Array<string | number>> = [];
    for (let j = 0; j < stats.rows; j += 1) {
      for (let i = 0; i < stats.cols; i += 1) {
        const value = s.grid[j]![i]!;
        rows.push([j, i, s.rowLabels[j] ?? '', s.colLabels[i] ?? '', Number.isFinite(value) ? value : '']);
      }
    }
    exportRowsCsv(this.api, 'heatmap-matrix', ['row', 'col', 'rowLabel', 'colLabel', 'value'], rows);
  }

  async compute(_input: unknown, onProgress?: (p: ComputeProgress) => void): Promise<ComputeResult> {
    const total = 8;
    for (let i = 0; i < total; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      onProgress?.({ done: i + 1, total });
    }
    if (this.state.grid.length === 0) return { ok: false, error: 'no data' };
    const stats = analyzeMatrix(this.state.grid, this.state.clipLow, this.state.clipHigh);
    return {
      ok: true,
      output: {
        rows: stats.rows,
        cols: stats.cols,
        min: stats.min,
        max: stats.max,
        mean: stats.mean,
        missingCells: stats.missingCells,
        gradientMean: stats.gradientMean,
        gradientMax: stats.gradientMax,
      },
    };
  }

  /** Export the numeric grid as a vector field panel (shared colour bar). */
  private figureSpec(): PlotSpec | null {
    const stats = this.stats;
    if (!stats || this.state.grid.length === 0) return null;
    const s = this.state;
    const rows = this.rowOrder();
    const cols = this.colOrder();
    const values: number[] = [];
    for (const j of rows) {
      for (const i of cols) {
        const value = s.grid[j]?.[i] ?? Number.NaN;
        values.push(Number.isFinite(value) ? value : stats.low);
      }
    }
    return {
      width: 336,
      height: 252,
      title: `Heatmap · ${s.colorScale}`,
      xLabel: 'column',
      yLabel: 'row',
      grid: s.gridlines,
      series: [{
        name: 'value',
        kind: 'field',
        color: '#2dd4bf',
        field: { values, rows: stats.rows, cols: stats.cols, domain: [stats.low, stats.high] },
      }],
    };
  }

  private async sendFigure(): Promise<void> {
    const spec = this.figureSpec();
    if (!spec || !this.stats) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载二维网格数据。' : 'Load a 2-D grid first.');
      return;
    }
    await sendChartToFigure(
      this.api,
      spec,
      { zh: '热力图', en: 'Heatmap' },
      {
        zh:
          `热力图插件导出 ${this.stats.rows} × ${this.stats.cols} 数值网格，色标 ${this.state.colorScale}，` +
          `范围 ${fmtMetric(this.stats.low)}–${fmtMetric(this.stats.high)}` +
          `${this.state.clusterRows || this.state.clusterCols ? '，含聚类后的行列顺序' : ''}；缺失格点在矢量面板中以最小值绘制。`,
        en:
          `Heatmap plugin export of a ${this.stats.rows} × ${this.stats.cols} numeric grid on the ${this.state.colorScale} scale, ` +
          `domain ${fmtMetric(this.stats.low)}–${fmtMetric(this.stats.high)}` +
          `${this.state.clusterRows || this.state.clusterCols ? ', with clustered row/column order' : ''}; missing cells take the minimum value in the vector panel.`,
      },
    );
  }

  private draw() {
    if (!this.ctx?.canvas2d) return;
    const canvas = this.ctx.canvas2d;
    canvas.width = canvas.clientWidth || 400;
    canvas.height = canvas.clientHeight || 300;
    const g = canvas.getContext('2d');
    if (!g) return;
    g.fillStyle = getComputedStyle(canvas).backgroundColor || '#0a0e13';
    g.fillRect(0, 0, canvas.width, canvas.height);

    const stats = this.stats;
    const s = this.state;
    if (!s.hasData || !stats || s.grid.length === 0) {
      g.fillStyle = 'rgba(150, 165, 185, 0.85)';
      g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
      g.textAlign = 'center';
      const msg =
        this.api.locale === 'zh-CN'
          ? '未加载数据 — 拖入 JSON 矩阵或打开「示例数据」'
          : 'No data — drop a JSON matrix or load sample data';
      g.fillText(msg, canvas.width / 2, canvas.height / 2);
      return;
    }

    const rows = this.rowOrder();
    const cols = this.colOrder();
    const pad = 8;
    const barW = 12;
    const rightSpace = 64;
    const plotW = Math.max(10, canvas.width - pad * 2 - rightSpace);
    const plotH = Math.max(10, canvas.height - pad * 2 - 16);
    const span = stats.high - stats.low || 1;
    const map = (value: number): [number, number, number] =>
      Number.isFinite(value) ? rampColor(s.colorScale, (value - stats.low) / span) : MISSING_COLOR;

    // Row 0 at the top; clustered orders are applied to both axes.
    const nr = rows.length;
    const nc = cols.length;
    if (s.interpolation === 'nearest' || s.interpolation === 'bilinear') {
      const img = g.createImageData(nc, nr);
      let pi = 0;
      for (const j of rows) {
        for (const i of cols) {
          const [r, gg, b] = map(s.grid[j]?.[i] ?? Number.NaN);
          img.data[pi] = r;
          img.data[pi + 1] = gg;
          img.data[pi + 2] = b;
          img.data[pi + 3] = 255;
          pi += 4;
        }
      }
      if (!this.scaledCanvas || this.scaledCanvas.width !== nc || this.scaledCanvas.height !== nr) {
        this.scaledCanvas = document.createElement('canvas');
        this.scaledCanvas.width = nc;
        this.scaledCanvas.height = nr;
      }
      const sg = this.scaledCanvas.getContext('2d')!;
      sg.putImageData(img, 0, 0);
      g.imageSmoothingEnabled = s.interpolation === 'bilinear';
      g.drawImage(this.scaledCanvas, 0, 0, nc, nr, pad, pad, plotW, plotH);
      g.imageSmoothingEnabled = false;
    } else {
      // Catmull–Rom sampling at canvas resolution.
      for (let py = 0; py < plotH; py += 1) {
        const fy = (py / plotH) * (nr - 1);
        const y0 = Math.floor(fy);
        for (let px = 0; px < plotW; px += 1) {
          const fx = (px / plotW) * (nc - 1);
          const x0 = Math.floor(fx);
          let sum = 0;
          let weight = 0;
          for (let dj = -1; dj <= 2; dj += 1) {
            for (let di = -1; di <= 2; di += 1) {
              const y = Math.min(nr - 1, Math.max(0, y0 + dj));
              const x = Math.min(nc - 1, Math.max(0, x0 + di));
              const value = s.grid[rows[y]!]?.[cols[x]!] ?? Number.NaN;
              if (!Number.isFinite(value)) continue;
              const wy = catmullRom(dj - (fy - y0));
              const wx = catmullRom(di - (fx - x0));
              sum += value * wx * wy;
              weight += wx * wy;
            }
          }
          const colour = map(weight !== 0 ? sum / weight : Number.NaN);
          g.fillStyle = `rgb(${colour[0]},${colour[1]},${colour[2]})`;
          g.fillRect(pad + px, pad + py, 1, 1);
        }
      }
    }

    if (s.gridlines) {
      g.strokeStyle = 'rgba(0, 0, 0, 0.25)';
      g.lineWidth = 1;
      g.beginPath();
      for (let x = 0; x <= nc; x += 1) {
        g.moveTo(pad + (x / nc) * plotW, pad);
        g.lineTo(pad + (x / nc) * plotW, pad + plotH);
      }
      for (let y = 0; y <= nr; y += 1) {
        g.moveTo(pad, pad + (y / nr) * plotH);
        g.lineTo(pad + plotW, pad + (y / nr) * plotH);
      }
      g.stroke();
    }

    // Colour bar with the effective domain.
    const barX = pad + plotW + 14;
    for (let k = 0; k < 64; k += 1) {
      const [r, gg, b] = rampColor(s.colorScale, 1 - k / 63);
      g.fillStyle = `rgb(${r},${gg},${b})`;
      g.fillRect(barX, pad + (k / 64) * plotH, barW, plotH / 64 + 1);
    }
    g.strokeStyle = 'rgba(148, 163, 184, 0.6)';
    g.strokeRect(barX, pad, barW, plotH);
    g.fillStyle = 'rgba(200, 214, 228, 0.85)';
    g.font = `10px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'left';
    g.fillText(short(stats.high), barX + barW + 4, pad + 8);
    g.fillText(short(stats.low), barX + barW + 4, pad + plotH);
  }
}

/** Catmull–Rom kernel value for a fractional offset. */
function catmullRom(t: number): number {
  const x = Math.abs(t);
  if (x < 1) return 1.5 * x ** 3 - 2.5 * x ** 2 + 1;
  if (x < 2) return -0.5 * x ** 3 + 2.5 * x ** 2 - 4 * x + 2;
  return 0;
}

function short(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}k`;
  if (a >= 100) return Number.isInteger(v) ? v.toFixed(0) : v.toPrecision(4);
  if (a >= 1) return v.toFixed(1);
  return v.toFixed(2);
}

export default function createHeatmapPlugin(): Plugin {
  return new HeatmapPlugin();
}
