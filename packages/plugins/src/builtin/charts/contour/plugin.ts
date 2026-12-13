// ==========================================================================
// Example plugin: Contour Plot (等值线图) — research-grade
//
// Marching-squares tracing of a scalar field with an explicit interpolation
// rule (linear / cubic / nearest), grid validation (rectangular, finite or
// missing cells, optional rectilinear coordinates), extremum markers, a
// topology summary (closed and open contours, segments, total length), a
// grid CSV and a vector export. Levels come from a count or an explicit list;
// a level outside the data range is reported as skipped.
//
// The trace runs in cell space (fractional row / column indices): for a
// rectilinear grid that preserves the topology exactly, and the optional x / y
// coordinate arrays relabel the result through a piecewise-linear map.
// ==========================================================================

import type {
  ParamDefinition,
  Plugin,
  PluginApi,
  ContainerCapabilities,
} from '@ergalics/plugin-sdk';
import type { PlotSpec, PlotSeries } from '@ergalics/plugin-sdk/plot';
import { actionButton, actionFired, exportRowsCsv } from '@ergalics/plugin-sdk/tools';
import { setScienceOutputs, clearScienceOutputs, fmtMetric, type ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import { bi } from '../../shared/chartStats';
import {
  clampNumber,
  dataFingerprint,
  isMissingToken,
  readNumericToken,
  readSeed,
  seedParam,
} from '../../shared/chartResearch';
import { figureActionButton, figureActionFired, sendChartToFigure } from '../shared/figure';

export { contourManifest } from './manifest';
import { contourManifest } from './manifest';

const MAX_GRID = 320;
const LEVEL_MIN = 2;
const LEVEL_MAX = 30;
/** Contour paths exported to the vector panel (the longest ones win). */
const VECTOR_PATH_LIMIT = 400;
/** Levels echoed into one science-strip metric. */
const LEVEL_LABEL_LIMIT = 12;

export type ContourInterpolation = 'linear' | 'cubic' | 'nearest';

interface State {
  levels: number;
  interpolation: ContourInterpolation;
  /** Explicit levels, overriding `levels` when non-empty. */
  levelList: string;
  clipToDomain: boolean;
  gridRegular: boolean;
  showGrid: boolean;
  showExtrema: boolean;
  valueUnit: string;
  alpha: number;
  seed: number;
  hasData: boolean;
}

/** Standard viridis anchors (0..1). */
const VIRIDIS: [number, number, number][] = [
  [68, 1, 84],
  [59, 82, 139],
  [33, 145, 140],
  [94, 201, 98],
  [253, 231, 37],
];

function viridis(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t)) * (VIRIDIS.length - 1);
  const i = Math.min(VIRIDIS.length - 2, Math.floor(x));
  const f = x - i;
  const a = VIRIDIS[i]!;
  const b = VIRIDIS[i + 1]!;
  return [
    Math.round(a[0] + (b[0] - a[0]) * f),
    Math.round(a[1] + (b[1] - a[1]) * f),
    Math.round(a[2] + (b[2] - a[2]) * f),
  ];
}

// ---- grid model ---------------------------------------------------------------

export interface ContourGrid {
  /** `values[row][col]`; NaN marks a missing node. */
  values: number[][];
  /** Optional column coordinates (length = cols), strictly increasing. */
  x?: number[];
  /** Optional row coordinates (length = rows), strictly increasing. */
  y?: number[];
}

export interface GridReport {
  cols: number;
  rows: number;
  /** Cells that could be traced = (cols − 1) · (rows − 1). */
  cells: number;
  /** Nodes whose value is NaN. */
  missingCells: number;
  /** Cells with at least one missing corner. */
  maskedCells: number;
  /** Spacing of the supplied coordinates, uniform within 1e-9. */
  xRegular: boolean;
  yRegular: boolean;
  /** Extremes over the finite nodes, in coordinate space. */
  low: { x: number; y: number; value: number };
  high: { x: number; y: number; value: number };
}

export interface ContourPoint {
  x: number;
  y: number;
}

export interface ContourPath {
  closed: boolean;
  points: ContourPoint[];
}

export interface ContourLevel {
  level: number;
  paths: ContourPath[];
  /** Segments found before the paths were joined. */
  segments: number;
  /** Total polyline length in cell units. */
  length: number;
  /** The level lies outside [min, max] and traces nothing. */
  skipped: boolean;
}

export interface ContourResult {
  levels: ContourLevel[];
  report: GridReport;
  /** Cells continued across a missing corner by filling it in. */
  filledCells: number;
  /** Segments that collapsed onto one point (nearest snapping). */
  degenerateSegments: number;
}

/** Uniform spacing test: every gap within 1e-9 of the mean gap. */
function isRegular(coords: readonly number[]): boolean {
  if (coords.length < 3) return true;
  const mean = (coords[coords.length - 1]! - coords[0]!) / (coords.length - 1);
  if (!(Math.abs(mean) > 0)) return false;
  const tolerance = 1e-9 * (1 + Math.abs(mean));
  for (let i = 1; i < coords.length; i += 1) {
    if (Math.abs(coords[i]! - coords[i - 1]! - mean) > tolerance) return false;
  }
  return true;
}

/** Supplied coordinates when they are strictly increasing and complete, else indices. */
function coordinates(supplied: readonly number[] | undefined, length: number): number[] {
  if (supplied && supplied.length === length) {
    let increasing = true;
    for (let i = 1; i < supplied.length; i += 1) {
      if (!(supplied[i]! > supplied[i - 1]!)) {
        increasing = false;
        break;
      }
    }
    if (increasing) return [...supplied];
  }
  return Array.from({ length }, (_, i) => i);
}

/** Piecewise-linear relabel of a fractional index through a rectilinear axis. */
export function axisValue(coords: readonly number[], index: number): number {
  if (coords.length === 0) return index;
  const clamped = Math.max(0, Math.min(coords.length - 1, index));
  const lo = Math.floor(clamped);
  const hi = Math.min(coords.length - 1, lo + 1);
  if (lo === hi) return coords[lo]!;
  return coords[lo]! + (coords[hi]! - coords[lo]!) * (clamped - lo);
}

/** Validate the grid and summarise its mesh, extremes and missing cells. */
export function analyseGrid(grid: ContourGrid): GridReport {
  const values = grid.values;
  const rows = values.length;
  const cols = rows > 0 ? values[0]!.length : 0;
  const xs = coordinates(grid.x, cols);
  const ys = coordinates(grid.y, rows);
  let missingCells = 0;
  let maskedCells = 0;
  let low = { x: xs[0] ?? 0, y: ys[0] ?? 0, value: Infinity };
  let high = { x: xs[0] ?? 0, y: ys[0] ?? 0, value: -Infinity };
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < cols; i += 1) {
      const v = values[j]![i]!;
      if (!Number.isFinite(v)) {
        missingCells += 1;
        continue;
      }
      if (v < low.value) low = { x: xs[i]!, y: ys[j]!, value: v };
      if (v > high.value) high = { x: xs[i]!, y: ys[j]!, value: v };
    }
  }
  for (let j = 0; j < rows - 1; j += 1) {
    for (let i = 0; i < cols - 1; i += 1) {
      const corners = [values[j]![i]!, values[j]![i + 1]!, values[j + 1]![i + 1]!, values[j + 1]![i]!];
      if (corners.some((v) => !Number.isFinite(v))) maskedCells += 1;
    }
  }
  return {
    cols,
    rows,
    cells: Math.max(0, cols - 1) * Math.max(0, rows - 1),
    missingCells,
    maskedCells,
    xRegular: isRegular(xs),
    yRegular: isRegular(ys),
    low,
    high,
  };
}

/** Explicit level list ("0.1, 0.5, 1") → sorted distinct finite values. */
export function parseLevels(text: string): number[] {
  const values: number[] = [];
  for (const token of text.split(/[,;\s]+/)) {
    if (!token.trim()) continue;
    const value = readNumericToken(token);
    if (value !== null) values.push(value);
  }
  return [...new Set(values)].sort((a, b) => a - b);
}

/**
 * Parameter along an edge from `va` to `vb` where the level is crossed:
 *   linear  — value interpolation;
 *   nearest — snapped to the nearer endpoint (a staircase contour);
 *   cubic   — cubic Hermite with the supplied end slopes, solved by bisection.
 */
export function crossingParameter(
  va: number,
  vb: number,
  level: number,
  interpolation: ContourInterpolation,
  slopeA = 0,
  slopeB = 0,
): number {
  if (va === vb) return 0.5;
  if (interpolation === 'nearest') return Math.abs(level - va) <= Math.abs(level - vb) ? 0 : 1;
  if (interpolation === 'linear') return (level - va) / (vb - va);
  // Hermite basis on [0, 1]; H(0) = va and H(1) = vb bracket the level.
  const h00 = (t: number): number => 2 * t ** 3 - 3 * t ** 2 + 1;
  const h10 = (t: number): number => t ** 3 - 2 * t ** 2 + t;
  const h01 = (t: number): number => -2 * t ** 3 + 3 * t ** 2;
  const h11 = (t: number): number => t ** 3 - t ** 2;
  const evaluate = (t: number): number =>
    h00(t) * va + h10(t) * slopeA + h01(t) * vb + h11(t) * slopeB - level;
  let lo = 0;
  let hi = 1;
  const atLo = evaluate(lo);
  for (let k = 0; k < 60; k += 1) {
    const mid = 0.5 * (lo + hi);
    if ((evaluate(mid) > 0) === (atLo > 0)) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/** Central-difference slope along (di, dj), with a one-sided fallback at the border. */
function slopeAt(values: readonly number[][], i: number, j: number, di: number, dj: number): number {
  const rows = values.length;
  const cols = values[0]!.length;
  const back =
    i - di >= 0 && i - di < cols && j - dj >= 0 && j - dj < rows ? values[j - dj]![i - di]! : Number.NaN;
  const ahead =
    i + di >= 0 && i + di < cols && j + dj >= 0 && j + dj < rows ? values[j + dj]![i + di]! : Number.NaN;
  if (Number.isFinite(back) && Number.isFinite(ahead)) return (ahead - back) / 2;
  if (Number.isFinite(ahead)) return ahead - values[j]![i]!;
  if (Number.isFinite(back)) return values[j]![i]! - back;
  return 0;
}

/**
 * Marching squares in cell space with path tracing. Crossings are cached per
 * grid edge, so neighbouring cells share the identical point and the segments
 * join into polylines; a component that returns to its start is a closed
 * contour. In a saddle cell the cell-centre average decides which corners the
 * contour separates (the asymptotic decider).
 */
export function traceContours(
  grid: ContourGrid,
  options: {
    levels?: readonly number[];
    count?: number;
    interpolation?: ContourInterpolation;
    clipToDomain?: boolean;
  } = {},
): ContourResult {
  const { values } = grid;
  const rows = values.length;
  const cols = rows > 0 ? values[0]!.length : 0;
  const report = analyseGrid({ values, ...(grid.x ? { x: grid.x } : {}), ...(grid.y ? { y: grid.y } : {}) });
  const interpolation = options.interpolation ?? 'linear';
  const clip = options.clipToDomain ?? true;
  const min = report.low.value;
  const max = report.high.value;
  const count = Math.max(1, Math.round(options.count ?? 10));
  const span = max - min;
  const requested =
    options.levels && options.levels.length > 0
      ? [...options.levels].filter(Number.isFinite).sort((a, b) => a - b)
      : Array.from({ length: count }, (_, k) => min + (span * (k + 1)) / (count + 1));
  const result: ContourResult = { levels: [], report, filledCells: 0, degenerateSegments: 0 };
  if (rows < 2 || cols < 2 || !Number.isFinite(min) || !(span > 0)) {
    for (const level of requested) {
      result.levels.push({ level, paths: [], segments: 0, length: 0, skipped: true });
    }
    return result;
  }

  for (const level of requested) {
    if (!(level > min && level < max)) {
      result.levels.push({ level, paths: [], segments: 0, length: 0, skipped: true });
      continue;
    }
    const crossings = new Map<string, ContourPoint>();
    const segments: Array<[string, string]> = [];
    let degenerate = 0;
    const edgePoint = (
      key: string,
      va: number,
      vb: number,
      xa: number,
      ya: number,
      xb: number,
      yb: number,
      slopeA: number,
      slopeB: number,
    ): void => {
      if (crossings.has(key)) return;
      const t = crossingParameter(va, vb, level, interpolation, slopeA, slopeB);
      crossings.set(key, { x: xa + (xb - xa) * t, y: ya + (yb - ya) * t });
    };
    const push = (a: string, b: string): void => {
      if (a === b) {
        degenerate += 1;
        return;
      }
      segments.push([a, b]);
    };

    for (let j = 0; j < rows - 1; j += 1) {
      for (let i = 0; i < cols - 1; i += 1) {
        let a = values[j]![i]!;
        let b = values[j]![i + 1]!;
        let c = values[j + 1]![i + 1]!;
        let d = values[j + 1]![i]!;
        if ([a, b, c, d].some((v) => !Number.isFinite(v))) {
          const finite = [a, b, c, d].filter(Number.isFinite);
          // A missing corner either cuts the contour or is estimated from the
          // remaining corners, depending on clipToDomain.
          if (clip || finite.length < 2) continue;
          const fill = finite.reduce((sum, v) => sum + v, 0) / finite.length;
          if (!Number.isFinite(a)) a = fill;
          if (!Number.isFinite(b)) b = fill;
          if (!Number.isFinite(c)) c = fill;
          if (!Number.isFinite(d)) d = fill;
          result.filledCells += 1;
        }
        const top = `h:${j}:${i}`;
        const right = `v:${j}:${i + 1}`;
        const bottom = `h:${j + 1}:${i}`;
        const left = `v:${j}:${i}`;
        edgePoint(top, a, b, i, j, i + 1, j, slopeAt(values, i, j, 1, 0), slopeAt(values, i + 1, j, 1, 0));
        edgePoint(right, b, c, i + 1, j, i + 1, j + 1, slopeAt(values, i + 1, j, 0, 1), slopeAt(values, i + 1, j + 1, 0, 1));
        edgePoint(bottom, d, c, i, j + 1, i + 1, j + 1, slopeAt(values, i, j + 1, 1, 0), slopeAt(values, i + 1, j + 1, 1, 0));
        edgePoint(left, a, d, i, j, i, j + 1, slopeAt(values, i, j, 0, 1), slopeAt(values, i, j + 1, 0, 1));
        const highA = a >= level;
        const highB = b >= level;
        const highC = c >= level;
        const highD = d >= level;
        const code = (highA ? 1 : 0) | (highB ? 2 : 0) | (highC ? 4 : 0) | (highD ? 8 : 0);
        switch (code) {
          case 1:
          case 14:
            push(left, top);
            break;
          case 2:
          case 13:
            push(top, right);
            break;
          case 3:
          case 12:
            push(left, right);
            break;
          case 4:
          case 11:
            push(right, bottom);
            break;
          case 6:
          case 9:
            push(top, bottom);
            break;
          case 7:
          case 8:
            push(left, bottom);
            break;
          case 5:
            // a and c high: the centre average decides the pairing.
            if ((a + b + c + d) / 4 >= level) {
              push(left, top);
              push(bottom, right);
            } else {
              push(top, right);
              push(left, bottom);
            }
            break;
          case 10:
            if ((a + b + c + d) / 4 >= level) {
              push(top, right);
              push(left, bottom);
            } else {
              push(left, top);
              push(bottom, right);
            }
            break;
          default:
            break;
        }
      }
    }

    // Join segments into polylines through their shared edge keys.
    const links = new Map<string, string[]>();
    for (const [a, b] of segments) {
      const la = links.get(a);
      if (la) la.push(b);
      else links.set(a, [b]);
      const lb = links.get(b);
      if (lb) lb.push(a);
      else links.set(b, [a]);
    }
    const visited = new Set<string>();
    const paths: ContourPath[] = [];
    let length = 0;
    const pointOf = (key: string): ContourPoint => crossings.get(key) ?? { x: Number.NaN, y: Number.NaN };
    const walk = (start: string): { points: ContourPoint[]; closed: boolean } => {
      const points: ContourPoint[] = [pointOf(start)];
      let previous = '';
      let current = start;
      let closed = false;
      visited.add(start);
      for (let guard = 0; guard <= segments.length + 1; guard += 1) {
        const around = links.get(current) ?? [];
        const next = around.find((key) => key !== previous && !visited.has(key)) ?? around.find((key) => key === start);
        if (!next) break;
        if (next === start) {
          // A single segment walked back is not a loop: closing needs ≥ 3 nodes.
          closed = points.length >= 3;
          break;
        }
        visited.add(next);
        points.push(pointOf(next));
        previous = current;
        current = next;
      }
      return { points, closed };
    };
    const openStarts = [...links.keys()].filter((key) => (links.get(key) ?? []).length === 1);
    for (const start of [...openStarts, ...links.keys()]) {
      if (visited.has(start)) continue;
      const walked = walk(start);
      if (walked.points.length < 2) continue;
      paths.push(walked);
    }
    for (const path of paths) {
      for (let k = 1; k < path.points.length; k += 1) {
        const p = path.points[k - 1]!;
        const q = path.points[k]!;
        length += Math.hypot(q.x - p.x, q.y - p.y);
      }
      if (path.closed && path.points.length > 2) {
        const p = path.points[path.points.length - 1]!;
        const q = path.points[0]!;
        length += Math.hypot(q.x - p.x, q.y - p.y);
      }
    }
    result.levels.push({ level, paths, segments: segments.length, length, skipped: false });
    result.degenerateSegments += degenerate;
  }
  return result;
}

/** Accept `number[][]`, `{ values, x?, y? }` or `{ data: { values } }`. */
export function normalizeGrid(parsed: unknown): number[][] {
  return normalizeContourGrid(parsed).values;
}

/**
 * The grid plus optional rectilinear coordinates. Ragged rows, non-numeric
 * cells and oversized grids are rejected; `null`, `undefined` and the usual
 * missing markers become NaN (a missing node).
 */
export function normalizeContourGrid(parsed: unknown): ContourGrid {
  let node: unknown = parsed;
  let x: number[] | undefined;
  let y: number[] | undefined;
  if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    const readCoords = (value: unknown): number[] | undefined =>
      Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === 'number' && Number.isFinite(v))
        ? (value as number[])
        : undefined;
    x = readCoords(obj.x);
    y = readCoords(obj.y);
    if (Array.isArray(obj.values)) node = obj.values;
    else if (obj.data && typeof obj.data === 'object') {
      const data = obj.data as Record<string, unknown>;
      if (Array.isArray(data.values)) node = data.values;
    }
  }
  if (!Array.isArray(node)) return { values: [] };
  const rows = node as unknown[][];
  const values: number[][] = [];
  let width = -1;
  for (const row of rows.slice(0, MAX_GRID)) {
    if (!Array.isArray(row)) return { values: [] };
    const nums = row.slice(0, MAX_GRID).map((cell): number | null => {
      if (cell === null || cell === undefined) return Number.NaN;
      // Infinity cannot come from JSON and is not a measurement.
      if (typeof cell === 'number') return Number.isFinite(cell) ? cell : null;
      if (typeof cell === 'string') return isMissingToken(cell) ? Number.NaN : readNumericToken(cell);
      return null;
    });
    if (nums.some((v) => v === null)) return { values: [] };
    if (width === -1) width = nums.length;
    if (nums.length !== width) return { values: [] }; // ragged rows are not a valid grid
    values.push(nums as number[]);
  }
  const grid: ContourGrid = { values };
  if (x && x.length === width) grid.x = x;
  if (y && y.length === values.length) grid.y = y;
  return grid;
}

// ---- plugin -------------------------------------------------------------------

export class ContourPlugin implements Plugin {
  readonly manifest = contourManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private source = '';
  private grid: ContourGrid = { values: [] };
  private min = 0;
  private max = 1;
  private report: GridReport | null = null;
  private traced: ContourResult | null = null;
  private traceKey = '';
  // Offscreen ramp cache. The ramp is drawn from this canvas via drawImage so
  // it honors the host's pan/zoom transform — putImageData ignores the
  // transform and would stay pinned to the screen origin while the contour
  // lines pan (see drawRamp).
  private rampCanvas: HTMLCanvasElement | null = null;
  private rampKey = '';
  private state: State = {
    levels: 10,
    interpolation: 'linear',
    levelList: '',
    clipToDomain: true,
    gridRegular: true,
    showGrid: true,
    showExtrema: true,
    valueUnit: '',
    alpha: 0.75,
    seed: 42,
    hasData: false,
  };

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.ctx = null;
    this.grid = { values: [] };
    this.report = null;
    this.traced = null;
    this.rampCanvas = null;
    this.rampKey = '';
    clearScienceOutputs(this.manifest.id);
  }

  async activate(context: { container: ContainerCapabilities }) {
    this.ctx = context.container;
  }

  async deactivate() {}

  render(container: ContainerCapabilities) {
    this.ctx = container;
    this.draw();
  }

  updateParams(params: Record<string, unknown>) {
    if (typeof params.levels === 'number' && params.levels !== this.state.levels) {
      // Clamp to the declared param range [2, 30] — previously clamped to 40,
      // which exceeded the slider max and accepted out-of-bounds programmatic
      // values.
      this.state.levels = Math.max(LEVEL_MIN, Math.min(LEVEL_MAX, Math.round(params.levels)));
    }
    if (params.interpolation === 'linear' || params.interpolation === 'cubic' || params.interpolation === 'nearest') {
      this.state.interpolation = params.interpolation;
    }
    if (typeof params.levelList === 'string') this.state.levelList = params.levelList;
    if (typeof params.clipToDomain === 'boolean') this.state.clipToDomain = params.clipToDomain;
    if (typeof params.gridRegular === 'boolean') this.state.gridRegular = params.gridRegular;
    if (typeof params.showGrid === 'boolean') this.state.showGrid = params.showGrid;
    if (typeof params.showExtrema === 'boolean') this.state.showExtrema = params.showExtrema;
    if (typeof params.valueUnit === 'string') this.state.valueUnit = params.valueUnit.slice(0, 12);
    if (params.alpha !== undefined) this.state.alpha = clampNumber(params.alpha, 0.1, 1, this.state.alpha);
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
        key: 'levels',
        label: 'Contour Levels',
        labelI18n: { 'zh-CN': '等值线数量', 'en-US': 'Contour Levels' },
        type: 'range',
        min: LEVEL_MIN,
        max: LEVEL_MAX,
        step: 1,
        value: this.state.levels,
      },
      {
        key: 'levelList',
        label: 'Explicit Levels',
        labelI18n: { 'zh-CN': '指定等值', 'en-US': 'Explicit Levels' },
        type: 'text',
        value: this.state.levelList,
        hint: zh
          ? '逗号分隔的阈值，非空时覆盖上面的数量；超出数据范围的阈值不绘制、只计数。'
          : 'Comma-separated thresholds that override the count above; levels outside the data range are reported, not drawn.',
      },
      {
        key: 'interpolation',
        label: 'Interpolation',
        labelI18n: { 'zh-CN': '插值方法', 'en-US': 'Interpolation' },
        type: 'select',
        value: this.state.interpolation,
        options: [
          option('linear', 'Linear', '线性'),
          option('cubic', 'Cubic (Hermite)', '三次（Hermite）'),
          option('nearest', 'Nearest node', '最近节点'),
        ],
        hint: zh
          ? '等值点在同一条网格边上的定位方式；最近节点给出阶梯状等值线。'
          : 'How a crossing is placed along a grid edge; nearest gives a staircase contour.',
      },
      {
        key: 'clipToDomain',
        label: 'Missing Cells Cut',
        labelI18n: { 'zh-CN': '缺失格点中断', 'en-US': 'Missing Cells Cut' },
        type: 'checkbox',
        value: this.state.clipToDomain,
        hint: zh
          ? '网格含 NaN 格点时等值线在此中断；关闭后用其余角点的均值把该格补上再追踪。'
          : 'NaN nodes stop the contour; turning this off fills the cell from its remaining corners and continues.',
      },
      {
        key: 'gridRegular',
        label: 'Regular Grid',
        labelI18n: { 'zh-CN': '规则网格', 'en-US': 'Regular Grid' },
        type: 'checkbox',
        value: this.state.gridRegular,
        hint: zh
          ? '用行列号作为坐标；文件带 x / y 坐标数组且想使用时请取消勾选（坐标数组只重标轴，追踪在网格空间进行）。'
          : 'Use row and column indices as coordinates; uncheck to use the x / y arrays a file may carry (they relabel the axes; the trace itself is in cell space).',
      },
      {
        key: 'showExtrema',
        label: 'Extremum Markers',
        labelI18n: { 'zh-CN': '极值标记', 'en-US': 'Extremum Markers' },
        type: 'checkbox',
        value: this.state.showExtrema,
      },
      {
        key: 'showGrid',
        label: 'Grid Lines',
        labelI18n: { 'zh-CN': '网格线', 'en-US': 'Grid Lines' },
        type: 'checkbox',
        value: this.state.showGrid,
      },
      {
        key: 'valueUnit',
        label: 'Value Unit',
        labelI18n: { 'zh-CN': '数值单位', 'en-US': 'Value Unit' },
        type: 'text',
        value: this.state.valueUnit,
        hint: zh ? '例如 K、Pa、m/s；随极值与图例一起发布。' : 'For example K, Pa or m/s; published with the extremes and the legend.',
      },
      {
        key: 'alpha',
        label: 'Contour α',
        labelI18n: { 'zh-CN': '等值线不透明度', 'en-US': 'Contour α' },
        type: 'range',
        min: 0.1,
        max: 1,
        step: 0.05,
        value: this.state.alpha,
      },
      seedParam(this.state.seed, zh),
      actionButton('exportCsv', 'Export Grid CSV', '导出网格 CSV'),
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
      parsed = JSON.parse(text) as unknown;
    } catch {
      // Match the other data plugins: a malformed file must not produce an
      // unhandled rejection in the host's dispatchFile().
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '无法解析网格文件（JSON）' : 'Could not parse grid file (JSON)');
      return;
    }
    const grid = normalizeContourGrid(parsed);
    if (grid.values.length < 2 || grid.values[0]!.length < 2) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '需要二维数值网格' : 'Expected a 2-D numeric grid');
      return;
    }
    const report = analyseGrid(grid);
    if (!Number.isFinite(report.low.value) || !Number.isFinite(report.high.value)) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '网格中没有有效数值' : 'The grid holds no finite values');
      return;
    }
    this.source = text;
    this.grid = grid;
    this.report = report;
    this.min = report.low.value;
    this.max = report.high.value;
    this.state.hasData = true;
    this.api.reportDataScale(report.cols * report.rows);
    this.refresh();
  }

  /** Explicit levels when the list parses to at least one value. */
  private levels(): number[] {
    return parseLevels(this.state.levelList);
  }

  private trace(): ContourResult {
    const key = [
      this.state.levels,
      this.state.levelList,
      this.state.interpolation,
      this.state.clipToDomain,
      this.min,
      this.max,
      this.grid.values.length,
      this.grid.values[0]?.length ?? 0,
    ].join('|');
    if (this.traced && this.traceKey === key) return this.traced;
    const explicit = this.levels();
    this.traced = traceContours(this.grid, {
      ...(explicit.length > 0 ? { levels: explicit } : { count: this.state.levels }),
      interpolation: this.state.interpolation,
      clipToDomain: this.state.clipToDomain,
    });
    this.traceKey = key;
    return this.traced;
  }

  /** Coordinate axes actually in use (file arrays only when declared irregular). */
  private axes(): { xs: number[]; ys: number[] } {
    const rows = this.grid.values.length;
    const cols = rows > 0 ? this.grid.values[0]!.length : 0;
    return this.state.gridRegular
      ? { xs: coordinates(undefined, cols), ys: coordinates(undefined, rows) }
      : { xs: coordinates(this.grid.x, cols), ys: coordinates(this.grid.y, rows) };
  }

  /** Recompute the trace, then draw and publish. */
  private refresh(): void {
    this.traceKey = '';
    this.draw();
    this.publish();
  }

  private publish(): void {
    if (!this.state.hasData || !this.report) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const s = this.state;
    const report = this.report;
    const traced = this.trace();
    const { xs, ys } = this.axes();
    const unit = s.valueUnit ? ` ${s.valueUnit}` : '';
    const metrics: ScienceMetric[] = [];
    const push = (key: string, label: string, value: string, severity: ScienceMetric['severity'], hint?: string) =>
      metrics.push({ key, label, value, severity, ...(hint ? { hint } : {}) });
    push('gridSize', 'grid', `${report.cols}×${report.rows}`, 'info', bi(api, 'Columns × rows of the scalar grid.', '标量网格的列数 × 行数。'));
    push('cells', 'cells', String(report.cells), 'info');
    push(
      'zMin',
      'min',
      `${fmtMetric(report.low.value)}${unit}`,
      'info',
      bi(api, `At x = ${fmtMetric(report.low.x)}, y = ${fmtMetric(report.low.y)}.`, `位于 x = ${fmtMetric(report.low.x)}，y = ${fmtMetric(report.low.y)}。`),
    );
    push(
      'zMax',
      'max',
      `${fmtMetric(report.high.value)}${unit}`,
      'info',
      bi(api, `At x = ${fmtMetric(report.high.x)}, y = ${fmtMetric(report.high.y)}.`, `位于 x = ${fmtMetric(report.high.x)}，y = ${fmtMetric(report.high.y)}。`),
    );
    push('extremeLowX', 'argmin x', fmtMetric(report.low.x), 'info');
    push('extremeLowY', 'argmin y', fmtMetric(report.low.y), 'info');
    push('extremeHighX', 'argmax x', fmtMetric(report.high.x), 'info');
    push('extremeHighY', 'argmax y', fmtMetric(report.high.y), 'info');
    if (report.missingCells > 0) {
      push(
        'missingCells',
        'missing',
        String(report.missingCells),
        'warn',
        bi(api, `${report.maskedCells} cells touch a missing node.`, `${report.maskedCells} 个格点邻接缺失节点。`),
      );
    }
    if (traced.filledCells > 0) {
      push(
        'filledCells',
        'filled',
        String(traced.filledCells),
        'warn',
        bi(api, 'Cells continued with their missing corners estimated from the finite ones.', '用有限角点估计缺失角点后继续追踪的格点数。'),
      );
    }
    const drawn = traced.levels.filter((level) => !level.skipped);
    const skipped = traced.levels.length - drawn.length;
    let closed = 0;
    let open = 0;
    let segments = 0;
    let length = 0;
    for (const level of drawn) {
      for (const path of level.paths) {
        if (path.closed) closed += 1;
        else open += 1;
        for (let k = 1; k < path.points.length; k += 1) {
          const p = path.points[k - 1]!;
          const q = path.points[k]!;
          length += Math.hypot(axisValue(xs, q.x) - axisValue(xs, p.x), axisValue(ys, q.y) - axisValue(ys, p.y));
        }
      }
      segments += level.segments;
    }
    push('closedContours', 'closed', String(closed), 'info', bi(api, 'Contour components that return to their start.', '回到起点的闭合等值线分量数。'));
    push('openContours', 'open', String(open), 'info', bi(api, 'Components with two ends at the grid border.', '两端落在网格边界上的开放等值线分量数。'));
    push('segments', 'segments', String(segments), 'info');
    push(
      'contourLength',
      'length',
      fmtMetric(length),
      'info',
      bi(api, 'Sum of the polyline lengths in coordinate units.', '折线长度之和（坐标单位）。'),
    );
    const labels = drawn.slice(0, LEVEL_LABEL_LIMIT).map((level) => fmtMetric(level.level));
    push(
      'levelsUsed',
      'levels',
      `${labels.join(' ')}${drawn.length > labels.length ? ' …' : ''}`,
      'info',
      bi(api, 'Contour thresholds actually traced.', '实际追踪的等值线阈值。'),
    );
    if (skipped > 0) {
      push(
        'skippedLevels',
        'skipped',
        String(skipped),
        'warn',
        bi(api, 'Levels outside [min, max] are reported but trace nothing.', '超出 [min, max] 的阈值只计数、不绘制。'),
      );
    }
    push('interpolation', 'interpolation', s.interpolation, 'info');
    push(
      'gridRegular',
      'grid',
      s.gridRegular ? 'regular' : 'rectilinear',
      'info',
      bi(api, `Spacing regular: x ${report.xRegular ? 'yes' : 'no'}, y ${report.yRegular ? 'yes' : 'no'}.`, `间距规则：x ${report.xRegular ? '是' : '否'}，y ${report.yRegular ? '是' : '否'}。`),
    );
    push('clipToDomain', 'missing', s.clipToDomain ? 'cuts' : 'filled', 'info');
    push('alpha', 'α', fmtMetric(s.alpha), 'info');
    push(
      'seed',
      'seed',
      String(s.seed),
      'info',
      bi(api, 'Recorded with the parameters; tracing itself is deterministic.', '随参数记录；追踪本身是确定性的。'),
    );
    push(
      'dataHash',
      'data fingerprint',
      dataFingerprint(this.source),
      'info',
      bi(api, 'FNV-1a ×2 of the source text; identifies the loaded grid.', '源文本的双重 FNV-1a 指纹，标识已载入的网格。'),
    );
    setScienceOutputs(this.manifest.id, metrics);
  }

  private exportCsv() {
    const report = this.report;
    if (!this.state.hasData || !report) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载标量场数据。' : 'Load a scalar field first.');
      return;
    }
    const { xs, ys } = this.axes();
    const rows: Array<Array<string | number>> = [];
    for (let j = 0; j < report.rows; j += 1) {
      for (let i = 0; i < report.cols; i += 1) {
        const value = this.grid.values[j]![i]!;
        rows.push([i, j, xs[i]!, ys[j]!, Number.isFinite(value) ? value : '']);
      }
    }
    exportRowsCsv(this.api, 'contour-grid', ['i', 'j', 'x', 'y', 'value'], rows);
  }

  /** Field plus traced contour outlines; every path is its own line series. */
  private figureSpec(): PlotSpec | null {
    if (!this.state.hasData || !this.report) return null;
    const report = this.report;
    const traced = this.trace();
    const values = this.grid.values.flatMap((row) => row.slice(0, report.cols));
    const series: PlotSeries[] = [
      {
        name: 'field',
        kind: 'field',
        color: '#2dd4bf',
        // The renderer has no transparent cells: missing nodes get the minimum.
        field: {
          values: values.map((v) => (Number.isFinite(v) ? v : this.min)),
          rows: report.rows,
          cols: report.cols,
          domain: [this.min, this.max],
        },
      },
    ];
    const paths = traced.levels
      .flatMap((level) => level.paths.map((path) => ({ level: level.level, path })))
      .sort((a, b) => b.path.points.length - a.path.points.length)
      .slice(0, VECTOR_PATH_LIMIT);
    for (const { level, path } of paths) {
      // Cell space, row 0 at the top of the panel like the field raster.
      const points = path.points.map((p) => ({ x: p.x, y: report.rows - 1 - p.y }));
      if (path.closed && points.length > 0) points.push(points[0]!);
      series.push({ name: `level ${fmtMetric(level)}`, kind: 'line', color: '#111827', points });
    }
    return {
      width: 336,
      height: 252,
      title: `Scalar field · ${traced.levels.filter((l) => !l.skipped).length} levels`,
      ...(this.state.showGrid ? { xLabel: 'x', yLabel: 'y' } : { xLabel: 'x', yLabel: 'y' }),
      grid: this.state.showGrid,
      series,
    };
  }

  private async sendFigure(): Promise<void> {
    const spec = this.figureSpec();
    if (!spec) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载标量场数据。' : 'Load a scalar field first.');
      return;
    }
    const report = this.report!;
    const traced = this.trace();
    const drawn = traced.levels.filter((l) => !l.skipped);
    await sendChartToFigure(
      this.api,
      spec,
      { zh: '等值线图', en: 'Contour Plot' },
      {
        zh:
          `等值线图插件导出 ${report.cols}×${report.rows} 标量网格与 ${drawn.length} 个阈值的矢量等值线` +
          `（${this.state.interpolation} 插值${this.state.showExtrema ? '，含极值标记' : ''}）；` +
          `极值范围 ${fmtMetric(report.low.value)}–${fmtMetric(report.high.value)}${this.state.valueUnit ? ` ${this.state.valueUnit}` : ''}。`,
        en:
          `Contour plugin export of a ${report.cols}×${report.rows} scalar grid with vector contours at ${drawn.length} levels` +
          ` (${this.state.interpolation} interpolation${this.state.showExtrema ? ', extremum markers' : ''}); ` +
          `the field ranges ${fmtMetric(report.low.value)}–${fmtMetric(report.high.value)}${this.state.valueUnit ? ` ${this.state.valueUnit}` : ''}.`,
      },
    );
  }

  private draw() {
    const canvas = this.ctx?.canvas2d;
    if (!canvas) return;
    canvas.width = canvas.clientWidth || 400;
    canvas.height = canvas.clientHeight || 300;
    const g = canvas.getContext('2d');
    if (!g) return;
    g.fillStyle = getComputedStyle(canvas).backgroundColor || '#0a0e13';
    g.fillRect(0, 0, canvas.width, canvas.height);

    if (!this.state.hasData || this.grid.values.length === 0) {
      this.drawEmpty(g, canvas);
      return;
    }

    this.drawRamp(g, canvas);
    this.drawContours(g, canvas);
    if (this.state.showGrid) this.drawGrid(g, canvas);
    if (this.state.showExtrema) this.drawExtrema(g, canvas);
  }

  private drawEmpty(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement) {
    g.fillStyle = 'rgba(150, 165, 185, 0.85)';
    g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'center';
    const msg =
      this.api.locale === 'zh-CN'
        ? '未加载场数据 — 从「示例数据」加载涡旋场'
        : 'No field data — load the vortex field from sample data';
    g.fillText(msg, canvas.width / 2, canvas.height / 2);
  }

  /** Per-pixel viridis ramp from the grid (bilinear sampling). Rendered to an
   *  offscreen canvas once, then blitted via drawImage so it pans/zooms with
   *  the contour lines (putImageData ignores the host's context transform). */
  private drawRamp(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement) {
    const rows = this.grid.values.length;
    const cols = this.grid.values[0]!.length;
    const w = canvas.width;
    const h = canvas.height;
    const key = `${rows}x${cols}:${this.min}:${this.max}:${w}x${h}`;
    if (!this.rampCanvas || this.rampKey !== key) {
      const off = this.rampCanvas ?? document.createElement('canvas');
      off.width = w;
      off.height = h;
      const og = off.getContext('2d');
      if (!og) return;
      const img = og.createImageData(w, h);
      const span = Math.max(this.max - this.min, 1e-9);
      const sample = (fx: number, fy: number): number => {
        const x = fx * (cols - 1);
        const y = fy * (rows - 1);
        const x0 = Math.min(cols - 2, Math.floor(x));
        const y0 = Math.min(rows - 2, Math.floor(y));
        const tx = x - x0;
        const ty = y - y0;
        const v00 = this.grid.values[y0]![x0]!;
        const v10 = this.grid.values[y0]![x0 + 1]!;
        const v01 = this.grid.values[y0 + 1]![x0]!;
        const v11 = this.grid.values[y0 + 1]![x0 + 1]!;
        const a = v00 + (v10 - v00) * tx;
        const b = v01 + (v11 - v01) * tx;
        return a + (b - a) * ty;
      };
      for (let py = 0; py < h; py += 1) {
        for (let px = 0; px < w; px += 1) {
          // Sample row 0 at the top (py=0), matching the contour/row
          // orientation in drawContours.
          const value = sample(px / w, py / h);
          const t = (Number.isFinite(value) ? value : this.min - span) / span;
          const c = viridis(t);
          const o = (py * w + px) * 4;
          img.data[o] = c[0];
          img.data[o + 1] = c[1];
          img.data[o + 2] = c[2];
          img.data[o + 3] = 255;
        }
      }
      og.putImageData(img, 0, 0);
      this.rampCanvas = off;
      this.rampKey = key;
    }
    // drawImage honors the active viewport transform, so the field pans and
    // zooms exactly like the contour lines above it.
    g.drawImage(this.rampCanvas, 0, 0, w, h);
  }

  /**
   * Marching-squares contour lines in cell space, one polyline per traced
   * path. Falls back to an uncached trace if the grid was set directly (the
   * host preview and the tests do that), so the geometry stays the same.
   */
  private drawContours(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement) {
    // A caller may set the grid as a bare matrix (host preview, tests); note
    // that `matrix.values` is Array.prototype.values, so the shape test must
    // come first.
    const raw: unknown = this.grid;
    const grid: ContourGrid = Array.isArray(raw) ? { values: raw as number[][] } : this.grid;
    const report = this.report ?? analyseGrid(grid);
    const rows = grid.values.length;
    const cols = report.cols;
    if (rows < 2 || cols < 2) return;
    const w = canvas.width;
    const h = canvas.height;
    const cellW = w / (cols - 1);
    const cellH = h / (rows - 1);
    const explicit = this.levels();
    const traced = this.report
      ? this.trace()
      : traceContours(grid, {
          ...(explicit.length > 0 ? { levels: explicit } : { count: this.state.levels }),
          interpolation: this.state.interpolation,
          clipToDomain: this.state.clipToDomain,
        });
    g.lineWidth = 1;
    g.strokeStyle = `rgba(20, 26, 34, ${this.state.alpha})`;
    g.beginPath();
    for (const level of traced.levels) {
      for (const path of level.paths) {
        const points = path.points;
        if (points.length < 2) continue;
        g.moveTo(points[0]!.x * cellW, points[0]!.y * cellH);
        for (let k = 1; k < points.length; k += 1) {
          g.lineTo(points[k]!.x * cellW, points[k]!.y * cellH);
        }
        if (path.closed) g.lineTo(points[0]!.x * cellW, points[0]!.y * cellH);
      }
    }
    g.stroke();
  }

  private drawExtrema(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement) {
    const report = this.report;
    if (!report) return;
    const { xs, ys } = this.axes();
    const w = canvas.width;
    const h = canvas.height;
    const font = `10px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    const unit = this.state.valueUnit ? ` ${this.state.valueUnit}` : '';
    const marks: Array<{ x: number; y: number; label: string }> = [
      { x: report.low.x, y: report.low.y, label: `min ${fmtMetric(report.low.value)}${unit}` },
      { x: report.high.x, y: report.high.y, label: `max ${fmtMetric(report.high.value)}${unit}` },
    ];
    g.font = font;
    for (const mark of marks) {
      // Extremes carry coordinates; convert them back to the cell-space frame.
      const fx = this.state.gridRegular ? mark.x : indexOn(xs, mark.x);
      const fy = this.state.gridRegular ? mark.y : indexOn(ys, mark.y);
      const px = (fx / Math.max(1, report.cols - 1)) * w;
      const py = (fy / Math.max(1, report.rows - 1)) * h;
      g.strokeStyle = 'rgba(248, 250, 252, 0.9)';
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(px - 4, py - 4);
      g.lineTo(px + 4, py + 4);
      g.moveTo(px + 4, py - 4);
      g.lineTo(px - 4, py + 4);
      g.stroke();
      g.fillStyle = 'rgba(248, 250, 252, 0.95)';
      g.textAlign = 'left';
      g.fillText(mark.label, Math.min(px + 6, Math.max(4, w - mark.label.length * 6 - 4)), Math.max(10, py - 6));
    }
  }

  private drawGrid(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement) {
    const rows = this.grid.values.length;
    const cols = this.grid.values[0]!.length;
    const w = canvas.width;
    const h = canvas.height;
    g.strokeStyle = 'rgba(255, 255, 255, 0.07)';
    g.lineWidth = 1;
    g.beginPath();
    for (let i = 0; i < cols; i += 1) {
      const x = (i / (cols - 1)) * w;
      g.moveTo(x, 0);
      g.lineTo(x, h);
    }
    for (let j = 0; j < rows; j += 1) {
      const y = (j / (rows - 1)) * h;
      g.moveTo(0, y);
      g.lineTo(w, y);
    }
    g.stroke();
  }
}

/** Inverse of axisValue for a strictly increasing axis: coordinate → fractional index. */
function indexOn(coords: readonly number[], value: number): number {
  if (coords.length < 2) return 0;
  for (let i = 1; i < coords.length; i += 1) {
    if (value <= coords[i]!) {
      const lo = coords[i - 1]!;
      const hi = coords[i]!;
      return i - 1 + (hi === lo ? 0 : (value - lo) / (hi - lo));
    }
  }
  return coords.length - 1;
}

export default function createContourPlugin(): Plugin {
  return new ContourPlugin();
}
