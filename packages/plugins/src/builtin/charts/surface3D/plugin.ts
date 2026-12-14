// ==========================================================================
// Example plugin: 3-D Surface Plot (3D 表面图) — research-grade
//
// Height-field surface z = f(x, y) rendered in the host Three.js scene, with
// the spec-018 research layer: the grid source (analytic function or file) and
// the interpolation are declared, the normals are either analytic derivatives
// or finite differences, and the height range, resolution, bad cells and
// normal statistics reach the science strip together with the camera, the
// slice and a two-node measurement. Mesh generation still goes through the
// pure `core/mesh3d` pipeline; this file wires geometry into the host-managed
// Scene3DHandle lifecycle.
// ==========================================================================

import * as THREE from 'three';
import type {
  ContainerCapabilities,
  ParamDefinition,
  Plugin,
  PluginApi,
  Scene3DHandle,
} from '@ergalics/plugin-sdk';
import { heightFieldToMesh } from '@ergalics/sci-kernels/gpu/mesh3d';
import { scalarRampColors } from '@ergalics/sci-kernels/gpu/pointcloud-gpu';
import { setScienceOutputs, clearScienceOutputs, fmtMetric, type ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import {
  actionButton,
  actionFired,
  exportRowsCsv,
} from '@ergalics/plugin-sdk/tools';
import { pushPanelsToFigure, panelPlace, panelTag, FIGURE_PANEL_HEIGHT, FIGURE_PANEL_WIDTH } from '@ergalics/plugin-sdk/bridges';
import type { PlotSpec } from '@ergalics/plugin-sdk/plot';
import { bi } from '../../shared/chartStats';
import { clampNumber, dataFingerprint, readSeed, seedParam } from '../../shared/chartResearch';
import { viz3dZh, viz3dEn } from '../shared/viz3d-i18n';
import { figureActionButton, figureActionFired } from '../shared/figure';
import {
  analyseGrid,
  buildAnalyticGrid,
  cameraFingerprint,
  cameraPosition,
  computeNormals,
  gridFingerprint,
  measureSurface,
  normalNormStats,
  normalsFingerprint,
  parseGridNode,
  physicalX,
  physicalY,
  resampleGrid,
  sliceSurface,
  surfaceHeight,
  type GridSource,
  type GridStats,
  type Interpolation,
  type Measurement,
  type NormalField,
  type NormalMethod,
  type NormalStats,
  type SliceAxis,
  type SliceResult,
  type SurfaceFunction,
} from './surface';

export { surface3DManifest } from './manifest';
import { surface3DManifest } from './manifest';
import { parseSliceRange } from '../pointCloud3D/camera';

export type { SurfaceFunction } from './surface';

/** Max grid resolution from a file (64×64 vertices is plenty for a plot). */
const MAX_GRID_SIDE = 256;
/** Resolution of the built-in analytic functions. */
const DEFAULT_ANALYTIC_RESOLUTION = 96;

/**
 * Evaluate the built-in parameter functions on a normalized [-1, 1] domain.
 * Kept as the public entry point for the example-data path; the `surface`
 * module carries the derivatives of the same functions.
 */
export function surfaceFunctionValue(fn: SurfaceFunction, xn: number, yn: number): number {
  return surfaceHeight(fn, xn, yn, 1);
}

/** Sample a parameter function into a rows × cols height grid (pure). */
export function sampleSurfaceFunction(
  fn: SurfaceFunction,
  resolution: number,
  extent = 1.5,
): number[][] {
  return buildAnalyticGrid(fn, resolution, extent);
}

/** Re-exported so the plugin's public surface stays in one place. */
export { surfaceGradient } from './surface';

/**
 * Parse a height grid from text: a JSON 2-D array (or `{values}`/`{grid}`
 * wrapper), or whitespace/comma separated numeric rows. Non-numeric tokens
 * (headers) drop the row. Ragged input is padded to the widest row with NaN
 * (the mesh builder treats NaN as height 0). Oversized grids are clamped.
 */
export function parseHeightGrid(text: string): number[][] {
  const trimmed = text.trim();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      parsed = null;
    }
    const raw = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object'
        ? ((parsed as { values?: unknown }).values ?? (parsed as { grid?: unknown }).grid)
        : null;
    if (Array.isArray(raw) && raw.length > 0 && Array.isArray(raw[0])) {
      return clampGrid(
        (raw as unknown[]).slice(0, MAX_GRID_SIDE).map((row) =>
          (row as unknown[]).slice(0, MAX_GRID_SIDE).map((v) => {
            const n = Number(v);
            return Number.isFinite(n) ? n : Number.NaN;
          }),
        ),
      );
    }
  }
  const rows: number[][] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const parts = line.trim().split(/[\s,]+/).filter(Boolean);
    if (parts.length === 0) continue;
    const nums = parts.map((p) => parseFloat(p));
    if (nums.some((n) => !Number.isFinite(n))) continue;
    rows.push(nums);
    if (rows.length >= MAX_GRID_SIDE) break;
  }
  return clampGrid(rows);
}

function clampGrid(rows: number[][]): number[][] {
  const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
  return rows.map((r) => {
    const row = r.slice(0, MAX_GRID_SIDE);
    while (row.length < width) row.push(Number.NaN);
    return row;
  });
}

interface State {
  source: GridSource;
  fn: SurfaceFunction;
  gridResolution: number;
  interpolation: Interpolation;
  normalMethod: NormalMethod;
  sliceAxis: SliceAxis;
  sliceRange: string;
  measureFrom: string;
  measureTo: string;
  cameraAzimuth: number;
  cameraElevation: number;
  cameraFov: number;
  cameraDistance: number;
  heightScale: number;
  wireframe: boolean;
  seed: number;
  hasFileData: boolean;
  fileGrid: number[][] | null;
}

const MAX_GRID_RESOLUTION = 256;

export class Surface3DPlugin implements Plugin {
  readonly manifest = surface3DManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private three: Scene3DHandle | null = null;
  private mesh: THREE.Mesh | null = null;
  private processed: number[][] | null = null;
  private stats: GridStats | null = null;
  private normals: NormalField | null = null;
  private normalStats: NormalStats | null = null;
  private slice: SliceResult | null = null;
  private measurement: Measurement | null = null;
  private source = '';
  private state: State = {
    source: 'file',
    fn: 'gaussian',
    gridResolution: 0,
    interpolation: 'bilinear',
    normalMethod: 'finite-diff',
    sliceAxis: 'x',
    sliceRange: '',
    measureFrom: '',
    measureTo: '',
    cameraAzimuth: 35,
    cameraElevation: 28,
    cameraFov: 45,
    cameraDistance: 2.6,
    heightScale: 1,
    wireframe: false,
    seed: 42,
    hasFileData: false,
    fileGrid: null,
  };

  async init(api: PluginApi) {
    this.api = api;
  }

  /** Translate a `viz3d.*` key: the host catalog once modules.ts merges the
   *  dictionary, otherwise the module dictionary itself (same bilingual keys). */
  private translate(key: string, params?: Record<string, string | number>): string {
    let text = this.api.t(key);
    if (text === key) {
      text = (this.api.locale === 'zh-CN' ? viz3dZh : viz3dEn)[key] ?? key;
    }
    if (params) {
      for (const [k, v] of Object.entries(params)) text = text.replaceAll(`{${k}}`, String(v));
    }
    return text;
  }

  async destroy() {
    this.clearMesh();
    this.ctx = null;
    this.three = null;
    this.processed = null;
    this.stats = null;
    this.normals = null;
    clearScienceOutputs(this.manifest.id);
  }

  async activate(context: { container: ContainerCapabilities }) {
    this.ctx = context.container;
  }

  async deactivate() {
    this.clearMesh();
  }

  render(container: ContainerCapabilities) {
    this.ctx = container;
    // The host mounts `three` only for plugins declaring renderToScene.
    if (container.three) this.three = container.three;
    this.draw();
  }

  /** Explicit entry point used by the host's scene API. */
  renderToScene(scene: Scene3DHandle) {
    this.three = scene;
    this.draw();
  }

  updateParams(params: Record<string, unknown>) {
    let structural = false;
    let cameraMoved = false;
    if (params.source === 'file' || params.source === 'analytic') {
      if (params.source !== this.state.source) structural = true;
      this.state.source = params.source;
    }
    if (isSurfaceFunction(params.fn) && params.fn !== this.state.fn) {
      this.state.fn = params.fn;
      structural = true;
    }
    if (params.gridResolution !== undefined) {
      const resolution = Math.round(clampNumber(params.gridResolution, 0, MAX_GRID_RESOLUTION, this.state.gridResolution));
      if (resolution !== this.state.gridResolution) structural = true;
      this.state.gridResolution = resolution;
    }
    if (params.interpolation === 'nearest' || params.interpolation === 'bilinear' || params.interpolation === 'bicubic') {
      if (params.interpolation !== this.state.interpolation) structural = true;
      this.state.interpolation = params.interpolation;
    }
    if (params.normalMethod === 'analytic' || params.normalMethod === 'finite-diff') {
      if (params.normalMethod !== this.state.normalMethod) structural = true;
      this.state.normalMethod = params.normalMethod;
    }
    if (params.sliceAxis === 'x' || params.sliceAxis === 'y' || params.sliceAxis === 'z') {
      if (params.sliceAxis !== this.state.sliceAxis) structural = true;
      this.state.sliceAxis = params.sliceAxis;
    }
    if (typeof params.sliceRange === 'string' && params.sliceRange !== this.state.sliceRange) {
      this.state.sliceRange = params.sliceRange.slice(0, 32);
      structural = true;
    }
    if (typeof params.measureFrom === 'string' && params.measureFrom !== this.state.measureFrom) {
      this.state.measureFrom = params.measureFrom.slice(0, 24);
      structural = true;
    }
    if (typeof params.measureTo === 'string' && params.measureTo !== this.state.measureTo) {
      this.state.measureTo = params.measureTo.slice(0, 24);
      structural = true;
    }
    if (params.cameraAzimuth !== undefined) {
      const azimuth = clampNumber(params.cameraAzimuth, 0, 360, this.state.cameraAzimuth);
      if (azimuth !== this.state.cameraAzimuth) cameraMoved = true;
      this.state.cameraAzimuth = azimuth;
    }
    if (params.cameraElevation !== undefined) {
      const elevation = clampNumber(params.cameraElevation, -89, 89, this.state.cameraElevation);
      if (elevation !== this.state.cameraElevation) cameraMoved = true;
      this.state.cameraElevation = elevation;
    }
    if (params.cameraFov !== undefined) {
      const fov = clampNumber(params.cameraFov, 15, 90, this.state.cameraFov);
      if (fov !== this.state.cameraFov) cameraMoved = true;
      this.state.cameraFov = fov;
    }
    if (params.cameraDistance !== undefined) {
      const distance = clampNumber(params.cameraDistance, 1, 6, this.state.cameraDistance);
      if (distance !== this.state.cameraDistance) cameraMoved = true;
      this.state.cameraDistance = distance;
    }
    if (typeof params.heightScale === 'number' && params.heightScale !== this.state.heightScale) {
      this.state.heightScale = params.heightScale;
      structural = true;
    }
    if (typeof params.wireframe === 'boolean' && params.wireframe !== this.state.wireframe) {
      this.state.wireframe = params.wireframe;
      this.rebuildMesh();
    }
    if (params.seed !== undefined) this.state.seed = readSeed(params.seed, this.state.seed);
    if (actionFired(params, 'fitView')) {
      this.fitCamera();
      this.publish();
    }
    // Recompute first: the export and the panels must reflect this very payload.
    if (structural) this.refresh();
    else if (cameraMoved) {
      this.applyCamera();
      // The camera belongs to the repro lock, so the strip follows it.
      this.publish();
    } else this.draw();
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
        key: 'source',
        label: 'Grid Source',
        labelI18n: { 'zh-CN': '网格来源', 'en-US': 'Grid Source' },
        type: 'select',
        value: this.state.source,
        options: [
          option('file', 'Loaded file', '已加载文件'),
          option('analytic', 'Built-in function', '内置解析函数'),
        ],
        hint: zh
          ? '解析来源可给出精确法向；文件网格只能有限差分。'
          : 'An analytic source allows exact normals; a file grid is limited to finite differences.',
      },
      {
        key: 'fn',
        label: 'Function',
        labelI18n: { 'zh-CN': '解析函数', 'en-US': 'Function' },
        type: 'select',
        value: this.state.fn,
        options: [
          option('gaussian', 'Gaussian', '高斯'),
          option('sine', 'Sine', '正弦'),
          option('saddle', 'Saddle', '马鞍'),
          option('ripple', 'Ripple', '涟漪'),
          option('paraboloid', 'Paraboloid', '抛物面'),
        ],
      },
      {
        key: 'gridResolution',
        label: 'Resolution',
        labelI18n: { 'zh-CN': '网格分辨率', 'en-US': 'Resolution' },
        type: 'number',
        min: 0,
        max: MAX_GRID_RESOLUTION,
        step: 1,
        value: this.state.gridResolution,
        hint: zh
          ? '重采样到该边长（0 = 保持源分辨率）；重采样使用下方插值方式。'
          : 'Resample to this side length (0 keeps the source resolution) using the interpolation below.',
      },
      {
        key: 'interpolation',
        label: 'Interpolation',
        labelI18n: { 'zh-CN': '插值方式', 'en-US': 'Interpolation' },
        type: 'select',
        value: this.state.interpolation,
        options: [
          option('nearest', 'Nearest cell', '最近格点'),
          option('bilinear', 'Bilinear', '双线性'),
          option('bicubic', 'Bicubic (Catmull–Rom)', '三次（Catmull–Rom）'),
        ],
      },
      {
        key: 'normalMethod',
        label: 'Normals',
        labelI18n: { 'zh-CN': '法向计算', 'en-US': 'Normals' },
        type: 'select',
        value: this.state.normalMethod,
        options: [
          option('finite-diff', 'Finite differences', '有限差分'),
          option('analytic', 'Analytic derivatives', '解析导数'),
        ],
        hint: zh
          ? '解析导数只在网格来自内置解析函数时可用，否则自动退回有限差分并在输出条标注。'
          : 'Analytic derivatives need an analytic grid source; otherwise the field falls back to finite differences and says so in the strip.',
      },
      {
        key: 'sliceAxis',
        label: 'Slice Axis',
        labelI18n: { 'zh-CN': '切片轴', 'en-US': 'Slice Axis' },
        type: 'select',
        value: this.state.sliceAxis,
        options: [
          option('x', 'x', 'x'),
          option('y', 'y', 'y'),
          option('z', 'z (height)', 'z（高度）'),
        ],
      },
      {
        key: 'sliceRange',
        label: 'Slice Range',
        labelI18n: { 'zh-CN': '切片范围', 'en-US': 'Slice Range' },
        type: 'text',
        value: this.state.sliceRange,
        placeholder: '-0.5, 0.5',
        hint: zh ? '留空表示整个轴向；x/y 为物理坐标，z 为高度值。' : 'Leave empty for the whole axis; x/y are physical coordinates, z is a height.',
      },
      {
        key: 'measureFrom',
        label: 'Measure From',
        labelI18n: { 'zh-CN': '测量起点', 'en-US': 'Measure From' },
        type: 'text',
        value: this.state.measureFrom,
        placeholder: 'row,col',
        hint: zh ? '格点坐标（行,列），留空则不测量。' : 'Grid coordinates (row,col); empty disables the measurement.',
      },
      {
        key: 'measureTo',
        label: 'Measure To',
        labelI18n: { 'zh-CN': '测量终点', 'en-US': 'Measure To' },
        type: 'text',
        value: this.state.measureTo,
        placeholder: 'row,col',
      },
      {
        key: 'cameraAzimuth',
        label: 'Camera Azimuth',
        labelI18n: { 'zh-CN': '相机方位角', 'en-US': 'Camera Azimuth' },
        type: 'range',
        min: 0,
        max: 360,
        step: 1,
        value: this.state.cameraAzimuth,
      },
      {
        key: 'cameraElevation',
        label: 'Camera Elevation',
        labelI18n: { 'zh-CN': '相机仰角', 'en-US': 'Camera Elevation' },
        type: 'range',
        min: -89,
        max: 89,
        step: 1,
        value: this.state.cameraElevation,
      },
      {
        key: 'cameraFov',
        label: 'Field of View',
        labelI18n: { 'zh-CN': '视场角', 'en-US': 'Field of View' },
        type: 'range',
        min: 15,
        max: 90,
        step: 1,
        value: this.state.cameraFov,
      },
      {
        key: 'cameraDistance',
        label: 'Camera Distance',
        labelI18n: { 'zh-CN': '相机距离', 'en-US': 'Camera Distance' },
        type: 'range',
        min: 1,
        max: 6,
        step: 0.1,
        value: this.state.cameraDistance,
      },
      { key: 'heightScale', label: 'Height Scale', labelI18n: { 'zh-CN': '高度缩放', 'en-US': 'Height Scale' }, type: 'range', min: 0.1, max: 5, step: 0.1, value: this.state.heightScale, group: 'surface' },
      {
        key: 'wireframe',
        label: 'Wireframe',
        labelI18n: { 'zh-CN': '线框', 'en-US': 'Wireframe' },
        type: 'checkbox',
        value: this.state.wireframe,
      },
      seedParam(this.state.seed, zh),
      actionButton('fitView', 'Auto-fit View', '自动适配视角'),
      actionButton('exportCsv', 'Export Mesh CSV', '导出网格 CSV'),
      figureActionButton(),
    ];
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  async loadData(file: File) {
    const text = await file.text();
    this.source = text;
    const grid = parseHeightGrid(text);
    if (grid.length < 2 || (grid[0]?.length ?? 0) < 2) {
      this.state.hasFileData = false;
      this.state.fileGrid = null;
      this.api.notify('warning', this.translate('viz3d.surface.parse_failed', { name: file.name }));
      this.refresh();
      return;
    }
    this.state.fileGrid = grid;
    this.state.hasFileData = true;
    if (this.state.source !== 'file') this.state.source = 'file';
    const verts = grid.length * (grid[0]?.length ?? 0);
    this.api.reportDataScale(verts);
    this.api.notify(
      'success',
      this.translate('viz3d.surface.loaded', { rows: grid.length, cols: grid[0]?.length ?? 0, verts }),
    );
    this.refresh();
    this.fitCamera();
  }

  /**
   * The grid currently analysed: the loaded file, or — when the source is
   * switched to a built-in function — the analytic sampling of it. Null keeps
   * the scene blank (the plugin never invents a surface before data arrives).
   */
  private currentGrid(): number[][] | null {
    if (this.state.source === 'analytic') {
      return buildAnalyticGrid(this.state.fn, DEFAULT_ANALYTIC_RESOLUTION, 1.5);
    }
    if (this.state.hasFileData && this.state.fileGrid) return this.state.fileGrid;
    return null;
  }

  /** Resample (if asked), analyse, compute the normals and publish. */
  private refresh(): void {
    const raw = this.currentGrid();
    if (!raw) {
      this.processed = null;
      this.stats = null;
      this.normals = null;
      this.normalStats = null;
      this.slice = null;
      this.measurement = null;
      this.rebuildMesh();
      this.draw();
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const resolution = this.state.gridResolution;
    const grid =
      resolution > 0 && (resolution !== raw.length || resolution !== (raw[0]?.length ?? 0))
        ? resampleGrid(raw, resolution, this.state.interpolation)
        : raw;
    this.processed = grid;
    this.stats = analyseGrid(grid);
    this.normals = computeNormals(grid, {
      method: this.state.normalMethod,
      ...(this.state.source === 'analytic' ? { fn: this.state.fn } : {}),
      extent: 1.5,
      spacing: { x: this.stats.spacingX, y: this.stats.spacingY },
    });
    this.normalStats = normalNormStats(this.normals);
    const [from, to] = this.sliceBounds();
    this.slice = sliceSurface(grid, this.state.sliceAxis, from, to);
    this.measurement = this.computeMeasurement();
    this.rebuildMesh();
    this.draw();
    this.publish();
  }

  private sliceBounds(): [number, number] {
    const stats = this.stats;
    const axis = this.state.sliceAxis;
    const fallback: [number, number] =
      axis === 'z'
        ? [stats?.zMin ?? -Infinity, stats?.zMax ?? Infinity]
        : [-1, 1];
    if (!this.state.sliceRange.trim()) return fallback;
    const parsed = parseSliceRange(this.state.sliceRange);
    return parsed ?? fallback;
  }

  private computeMeasurement(): Measurement | null {
    if (!this.processed || !this.state.measureFrom.trim() || !this.state.measureTo.trim()) return null;
    const a = parseGridNode(this.state.measureFrom);
    const b = parseGridNode(this.state.measureTo);
    if (!a || !b) return null;
    return measureSurface(this.processed, a, b);
  }

  private publish(): void {
    const stats = this.stats;
    if (!stats || !this.processed || !this.normals || !this.normalStats) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const s = this.state;
    const metrics: ScienceMetric[] = [];
    const push = (key: string, label: string, value: string, severity: ScienceMetric['severity'], hint?: string) =>
      metrics.push({ key, label, value, severity, ...(hint ? { hint } : {}) });
    push('source', 'source', s.source === 'analytic' ? `analytic · ${s.fn}` : 'file', 'info');
    push('gridSize', 'grid', `${stats.rows} × ${stats.cols}`, 'info', bi(api, 'Analysed grid resolution (after resampling).', '分析所用网格分辨率（重采样后）。'));
    push('vertices', 'cells', String(stats.vertices), 'info');
    push('zMin', 'z min', fmtMetric(stats.zMin), 'info');
    push('zMax', 'z max', fmtMetric(stats.zMax), 'info');
    push('zMean', 'z mean', fmtMetric(stats.zMean), 'info');
    push('badCells', 'bad cells', String(stats.badCells), stats.badCells > 0 ? 'warn' : 'info', bi(api, 'Cells that are not finite; the mesh draws them as height 0.', '非有限格点；网格中按高度 0 绘制。'));
    if (stats.isolatedCells > 0) {
      push('isolatedCells', 'isolated', String(stats.isolatedCells), 'warn', bi(api, 'Cells whose four neighbours are all missing — no normal can be computed there.', '四邻域全缺失的格点——该处无法计算法向。'));
    }
    push('interpolation', 'interpolation', s.interpolation, 'info');
    push('heightScale', 'height scale', fmtMetric(s.heightScale), 'info');
    push(
      'normalMethod',
      'normals',
      this.normals.fellBack ? `${s.normalMethod} → finite-diff` : this.normals.method,
      this.normals.fellBack ? 'warn' : 'info',
      bi(api, 'Analytic derivatives need an analytic grid source; a file grid falls back to central differences.', '解析导数需要解析来源；文件网格退回中心差分。'),
    );
    push(
      'normalNormStats',
      '‖n‖',
      `min ${fmtMetric(this.normalStats.min)} · max ${fmtMetric(this.normalStats.max)} · mean ${fmtMetric(this.normalStats.mean)}`,
      'info',
      bi(api, 'Length of every computed normal — 1 for a unit normal field.', '每个法向的长度——单位法向场应为 1。'),
    );
    push('normalDeviation', 'max |‖n‖−1|', this.normalStats.maxDeviation.toExponential(2), 'info');
    if (this.normals.degenerate > 0) {
      push('degenerateNormals', 'degenerate', String(this.normals.degenerate), 'warn', bi(api, 'Cells with no usable stencil: the normal stays (0, 0, 1).', '无可用差分的格点：法向取 (0, 0, 1)。'));
    }
    const slice = this.slice;
    if (slice) {
      push(
        'slice',
        `slice ${slice.axis}`,
        `${fmtMetric(slice.from)} … ${fmtMetric(slice.to)} · ${slice.cells} cells`,
        slice.cells === 0 ? 'warn' : 'info',
        bi(api, 'Axis-aligned slab; x/y use physical coordinates, z a height range.', '轴向切片；x/y 用物理坐标，z 用高度区间。'),
      );
      if (slice.cells > 0) {
        push('sliceZ', 'slice z', `${fmtMetric(slice.zMin)} … ${fmtMetric(slice.zMax)} (mean ${fmtMetric(slice.zMean)})`, 'info');
      }
      push('sliceOutside', 'outside slice', String(slice.outside), 'info');
    }
    const measurement = this.measurement;
    if (measurement) {
      push(
        'measurement',
        'measure',
        `${fmtMetric(measurement.length)} (Δz ${fmtMetric(measurement.rise)})`,
        'info',
        bi(api, `Between (${measurement.from.join(',')}) and (${measurement.to.join(',')}): Δx ${fmtMetric(measurement.dx)}, Δy ${fmtMetric(measurement.dy)}, slope ${fmtMetric(measurement.slope)}.`, `格点 (${measurement.from.join(',')}) 到 (${measurement.to.join(',')})：Δx ${fmtMetric(measurement.dx)}，Δy ${fmtMetric(measurement.dy)}，坡度 ${fmtMetric(measurement.slope)}。`),
      );
    }
    const position = this.cameraTarget();
    const eye = cameraPosition(s.cameraAzimuth, s.cameraElevation, s.cameraDistance, position);
    push(
      'camera',
      'camera',
      `az ${fmtMetric(s.cameraAzimuth)}° · el ${fmtMetric(s.cameraElevation)}° · fov ${fmtMetric(s.cameraFov)}°`,
      'info',
      bi(api, `Eye at (${eye.map((value) => fmtMetric(value)).join(', ')}).`, `相机位于 (${eye.map((value) => fmtMetric(value)).join(', ')})。`),
    );
    push('cameraFingerprint', 'camera fingerprint', cameraFingerprint(s.cameraAzimuth, s.cameraElevation, s.cameraFov), 'info');
    push('seed', 'seed', String(s.seed), 'info', bi(api, 'Recorded with the parameters; the geometry pipeline is deterministic.', '随参数记录；几何管线是确定性的。'));
    push('gridFingerprint', 'grid fingerprint', gridFingerprint(this.processed), 'info', bi(api, 'Hash of the rounded heights and the grid shape.', '取整高度与网格形状的哈希。'));
    push('normalsFingerprint', 'normals fingerprint', normalsFingerprint(this.normals), 'info');
    push('dataHash', 'data fingerprint', dataFingerprint(`${s.source}|${s.fn}|${this.source}`), 'info');
    setScienceOutputs(this.manifest.id, metrics);
  }

  /** Export the analysed grid: position, height, normal and slice membership. */
  private exportCsv() {
    const grid = this.processed;
    const normals = this.normals;
    const stats = this.stats;
    if (!grid || !normals || !stats) {
      this.api.notify('warning', this.translate('viz3d.surface.no_data'));
      return;
    }
    const inSlice = new Set<number>();
    if (this.slice && this.slice.cells > 0) {
      for (let row = 0; row < stats.rows; row += 1) {
        for (let col = 0; col < stats.cols; col += 1) {
          const value = grid[row]?.[col];
          if (value === undefined || !Number.isFinite(value)) continue;
          const coordinate = this.state.sliceAxis === 'x'
            ? physicalX(col, stats.cols)
            : this.state.sliceAxis === 'y'
              ? physicalY(row, stats.rows)
              : value;
          if (coordinate >= this.slice.from && coordinate <= this.slice.to) inSlice.add(row * stats.cols + col);
        }
      }
    }
    const rows: Array<Array<string | number>> = [];
    for (let row = 0; row < stats.rows; row += 1) {
      for (let col = 0; col < stats.cols; col += 1) {
        const value = grid[row]?.[col];
        const index = row * stats.cols + col;
        rows.push([
          physicalX(col, stats.cols),
          physicalY(row, stats.rows),
          Number.isFinite(value) ? (value as number) : 0,
          normals.normals[index * 3] ?? 0,
          normals.normals[index * 3 + 1] ?? 0,
          normals.normals[index * 3 + 2] ?? 1,
          inSlice.has(index) ? 'yes' : 'no',
        ]);
      }
    }
    exportRowsCsv(this.api, 'surface3d', ['x', 'y', 'z', 'nx', 'ny', 'nz', 'slice'], rows);
  }

  /** Vector panels: the shaded surface, plus the current slice profile. */
  private figurePanels(): PlotSpec[] {
    const grid = this.processed;
    const stats = this.stats;
    if (!grid || !stats) return [];
    const values = grid.flat().map((value) => (Number.isFinite(value) ? value : 0));
    const panels: PlotSpec[] = [
      {
        width: FIGURE_PANEL_WIDTH,
        height: FIGURE_PANEL_HEIGHT,
        title: this.state.source === 'analytic' ? `Surface z = f(x, y) · ${this.state.fn}` : 'Surface z = f(x, y)',
        xLabel: 'x',
        yLabel: 'y',
        legend: false,
        series: [
          {
            name: 'height',
            kind: 'field',
            color: '#2dd4bf',
            field: { values, rows: stats.rows, cols: stats.cols, surface: true, domain: [stats.zMin, stats.zMax] },
          },
        ],
      },
    ];
    const slice = this.slice;
    if (slice && slice.profile.length > 1) {
      panels.push({
        width: FIGURE_PANEL_WIDTH,
        height: FIGURE_PANEL_HEIGHT,
        title: `Slice along ${slice.axis}`,
        xLabel: slice.axis === 'z' ? 'row' : slice.axis,
        yLabel: 'z',
        grid: true,
        legend: false,
        series: [{
          name: `slice ${slice.axis}`,
          kind: 'line',
          color: '#fbbf24',
          points: slice.profile.map((entry) => ({ x: entry.p, y: entry.z })),
        }],
      });
    }
    return panels;
  }

  private async sendFigure(): Promise<void> {
    const panels = this.figurePanels();
    if (panels.length === 0) {
      this.api.notify('warning', this.translate('viz3d.surface.no_data'));
      return;
    }
    const stats = this.stats!;
    const measurement = this.measurement;
    await pushPanelsToFigure(
      this.api,
      { zh: '3D 表面图', en: '3D Surface' },
      {
        zh:
          `表面插件导出 ${panels.length} 个矢量面板：网格 ${stats.rows} × ${stats.cols}（${this.state.source === 'analytic' ? `解析 ${this.state.fn}` : '文件'}），` +
          `z ∈ [${fmtMetric(stats.zMin)}, ${fmtMetric(stats.zMax)}]，坏格点 ${stats.badCells}，法向 ${this.normals?.method ?? '—'}，` +
          `切片 ${this.state.sliceAxis} ${this.slice ? `${this.slice.cells} 格` : '—'}${measurement ? `，两点距离 ${fmtMetric(measurement.length)}` : ''}；` +
          `相机指纹 ${cameraFingerprint(this.state.cameraAzimuth, this.state.cameraElevation, this.state.cameraFov)}，网格指纹 ${gridFingerprint(this.processed!)}。`,
        en:
          `Surface plugin export of ${panels.length} vector panels: grid ${stats.rows} × ${stats.cols} (${this.state.source === 'analytic' ? `analytic ${this.state.fn}` : 'file'}), ` +
          `z ∈ [${fmtMetric(stats.zMin)}, ${fmtMetric(stats.zMax)}], ${stats.badCells} bad cells, normals ${this.normals?.method ?? '—'}, ` +
          `slice ${this.state.sliceAxis} ${this.slice ? `${this.slice.cells} cells` : '—'}${measurement ? `, two-node distance ${fmtMetric(measurement.length)}` : ''}; ` +
          `camera fingerprint ${cameraFingerprint(this.state.cameraAzimuth, this.state.cameraElevation, this.state.cameraFov)}, grid fingerprint ${gridFingerprint(this.processed!)}.`,
      },
      panels.map((spec, index) => ({ ...panelPlace(index), tag: panelTag(index), spec })),
    );
  }

  private clearMesh() {
    if (!this.mesh) return;
    this.three?.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    const material = this.mesh.material;
    if (Array.isArray(material)) material.forEach((m) => m.dispose());
    else material.dispose();
    this.mesh = null;
  }

  private rebuildMesh() {
    if (!this.three) return;
    this.clearMesh();
    const grid = this.processed;
    if (!grid) return;
    const meshData = heightFieldToMesh(grid, {
      cellSize: 24 / Math.max(1, grid.length - 1),
      heightScale: this.state.heightScale,
    });
    if (!meshData) return;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(meshData.positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(this.meshColors(meshData.values), 3));
    geometry.setIndex(new THREE.BufferAttribute(meshData.indices, 1));
    const field = this.normals;
    if (field && field.normals.length === meshData.positions.length) {
      // Declared normals win over the renderer's own averaging.
      geometry.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(field.normals), 3));
    } else {
      geometry.computeVertexNormals();
    }

    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.05,
      roughness: 0.85,
      wireframe: this.state.wireframe,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.three.scene.add(this.mesh);
    this.applyCamera();
  }

  /** Height ramp shared with the point-cloud paths (teal → cyan → amber). */
  private meshColors(values: Float32Array): Float32Array {
    let min = Infinity;
    let max = -Infinity;
    for (const v of values) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return scalarRampColors(values, min, max);
  }

  /** Centre of the mesh in scene units (falls back to the origin). */
  private cameraTarget(): [number, number, number] {
    if (!this.mesh) return [0, 0, 0];
    this.mesh.geometry.computeBoundingBox();
    const box = this.mesh.geometry.boundingBox;
    if (!box) return [0, 0, 0];
    const center = box.getCenter(new THREE.Vector3());
    return [center.x, center.y, center.z];
  }

  /** Place the camera from its declared spherical parameters. */
  private applyCamera() {
    const three = this.three;
    if (!three) return;
    const target = this.cameraTarget();
    const eye = cameraPosition(
      this.state.cameraAzimuth,
      this.state.cameraElevation,
      this.state.cameraDistance * this.sceneRadius(),
      target,
    );
    three.camera.position.set(eye[0], eye[1], eye[2]);
    three.camera.fov = this.state.cameraFov;
    three.camera.updateProjectionMatrix();
    three.controls.target.set(target[0], target[1], target[2]);
    three.controls.update();
    three.render();
  }

  /** Bounding-sphere radius of the mesh, used to scale the camera distance. */
  private sceneRadius(): number {
    if (!this.mesh) return 1;
    this.mesh.geometry.computeBoundingBox();
    const box = this.mesh.geometry.boundingBox;
    if (!box) return 1;
    return Math.max(box.getBoundingSphere(new THREE.Sphere()).radius, 1e-3);
  }

  /** Move the host camera so the surface fills the view. */
  private fitCamera() {
    if (!this.three) return;
    if (!this.mesh) {
      this.three.render();
      return;
    }
    const { camera } = this.three;
    const radius = this.sceneRadius();
    camera.near = Math.max(radius / 100, 1e-4);
    camera.far = Math.max(radius * 200, 100);
    this.applyCamera();
  }

  private draw() {
    if (this.three) {
      if (this.processed && !this.mesh) this.rebuildMesh();
      this.three.render();
      return;
    }
    // Fallback: no three container — draw an informative 2D hint.
    const canvas = this.ctx?.canvas2d;
    if (!canvas) return;
    canvas.width = canvas.clientWidth || 400;
    canvas.height = canvas.clientHeight || 300;
    const g = canvas.getContext('2d');
    if (!g) return;
    g.fillStyle = getComputedStyle(canvas).backgroundColor || '#0a0e13';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = 'rgba(150, 165, 185, 0.85)';
    g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'center';
    const msg = this.processed
      ? this.translate('viz3d.no_container')
      : this.translate('viz3d.surface.no_data');
    g.fillText(msg, canvas.width / 2, canvas.height / 2);
  }
}

function isSurfaceFunction(value: unknown): value is SurfaceFunction {
  return value === 'sine' || value === 'gaussian' || value === 'saddle' || value === 'ripple' || value === 'paraboloid';
}

export default function createSurface3DPlugin(): Plugin {
  return new Surface3DPlugin();
}
