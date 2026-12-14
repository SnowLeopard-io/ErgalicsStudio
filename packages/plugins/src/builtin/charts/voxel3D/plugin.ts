// ==========================================================================
// Example plugin: 3-D Voxel Renderer (3D 体素渲染) — research-grade
//
// Renders a 3-D scalar field in the host Three.js scene as an isosurface or as
// translucent instanced cubes. Spec 022 adds the physical declaration (voxel
// size per axis plus a unit), the isosurface method, the opacity map, the
// camera parameters, and the measurements that make the picture checkable:
// the solid-voxel count and volume, the surface area and the volume the drawn
// surface encloses (divergence theorem). Parsing and extraction stay pure —
// `core/mesh3d` for the geometry, `volume.ts` for the metrics.
// ==========================================================================

import * as THREE from 'three';
import type {
  ContainerCapabilities,
  ParamDefinition,
  Plugin,
  PluginApi,
  Scene3DHandle,
} from '@ergalics/plugin-sdk';
import { voxelIsosurface, voxelSolidCells, marchingTets, sampleFieldTrilinear, type VoxelField } from '@ergalics/sci-kernels/gpu/mesh3d';
import { rampColor, scalarRampColors } from '@ergalics/sci-kernels/gpu/pointcloud-gpu';
import { setScienceOutputs, clearScienceOutputs, fmtMetric, type ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import { pushPanelsToFigure, panelPlace, panelTag, FIGURE_PANEL_HEIGHT, FIGURE_PANEL_WIDTH } from '@ergalics/plugin-sdk/bridges';
import type { PlotSpec, PlotSeries } from '@ergalics/plugin-sdk/plot';
import { bi } from '../../shared/chartStats';
import { clampNumber, dataFingerprint, readSeed, seedParam } from '../../shared/chartResearch';
import { viz3dZh, viz3dEn } from '../shared/viz3d-i18n';
import { figureActionButton, figureActionFired } from '../shared/figure';
import {
  actionButton,
  actionFired,
  exportRowsCsv,
} from '@ergalics/plugin-sdk/tools';
import {
  VOXEL_UNITS,
  cameraFingerprint,
  cameraPosition,
  cellCentre,
  isCubic,
  meshFingerprint,
  meshMetrics,
  opacityOf,
  parseVoxelSize,
  scalePositions,
  solidFraction,
  voxelFingerprint,
  voxelVolume,
  type MeshMetrics,
  type OpacityMap,
  type VoxelIsosurface,
  type VoxelUnit,
} from './volume';

export { voxel3DManifest } from './manifest';
import { voxel3DManifest } from './manifest';

/** Hard cap on field cells so a pathological file cannot OOM the scene. */
const MAX_VOXEL_CELLS = 2_000_000;

/**
 * Parse a 3-D scalar field from text. Accepts a JSON 3-D array (nested
 * x → y → z) or a {nx, ny, nz, values} wrapper (values flat, z fastest).
 * Ragged arrays are padded with 0; non-finite cells become 0. Returns null
 * when nothing parses as a field.
 */
export function parseVoxelField(text: string): VoxelField | null {
  const trimmed = text.trim();
  if (!(trimmed.startsWith('[') || trimmed.startsWith('{'))) return null;
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    parsed = null;
  }
  if (!parsed) return null;

  const toNum = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };

  if (Array.isArray(parsed)) {
    const slab = parsed[0];
    if (!Array.isArray(slab) || !Array.isArray(slab[0])) return null;
    const nx = Math.min(parsed.length, 256);
    const ny = Math.min((parsed[0] as unknown[]).length, 256);
    const nz = Math.min(((parsed[0] as unknown[])[0] as unknown[]).length, 256);
    if (nx * ny * nz > MAX_VOXEL_CELLS) return null;
    const values = new Float32Array(nx * ny * nz);
    for (let x = 0; x < nx; x += 1) {
      const plane = parsed[x] as unknown[] | undefined;
      for (let y = 0; y < ny; y += 1) {
        const row = (plane?.[y] ?? []) as unknown[];
        for (let z = 0; z < nz; z += 1) {
          values[(x * ny + y) * nz + z] = toNum(row[z]);
        }
      }
    }
    return { nx, ny, nz, values };
  }

  if (typeof parsed === 'object') {
    const o = parsed as { nx?: unknown; ny?: unknown; nz?: unknown; values?: unknown; data?: unknown };
    const nx = Number(o.nx);
    const ny = Number(o.ny);
    const nz = Number(o.nz);
    const flat = Array.isArray(o.values) ? o.values : Array.isArray(o.data) ? o.data : null;
    if (!Number.isInteger(nx) || !Number.isInteger(ny) || !Number.isInteger(nz)) return null;
    if (!flat || nx <= 0 || ny <= 0 || nz <= 0) return null;
    if (nx * ny * nz > MAX_VOXEL_CELLS || flat.length < nx * ny * nz) return null;
    const values = new Float32Array(nx * ny * nz);
    for (let i = 0; i < values.length; i += 1) values[i] = toNum(flat[i]);
    return { nx, ny, nz, values };
  }
  return null;
}

/** Field min/max (for the level slider mapping). */
export function fieldRange(field: VoxelField): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const v of field.values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1 };
  return { min, max };
}

interface State {
  mode: 'isosurface' | 'voxels';
  /** Normalized threshold in [0, 1] mapped onto the field range. */
  levelT: number;
  /** Absolute isosurface value; 'auto' follows the slider. */
  isoValue: string;
  opacity: number;
  /** Smooth interpolated isosurface (marching tets) instead of blocky faces. */
  smooth: boolean;
  /** Declared extraction route; the legacy `smooth` flag maps onto it. */
  isosurface: VoxelIsosurface;
  opacityMap: OpacityMap;
  voxelSize: string;
  unit: VoxelUnit;
  cameraAzimuth: number;
  cameraElevation: number;
  cameraFov: number;
  cameraDistance: number;
  seed: number;
  hasData: boolean;
}

export class Voxel3DPlugin implements Plugin {
  readonly manifest = voxel3DManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private three: Scene3DHandle | null = null;
  private field: VoxelField | null = null;
  private range: { min: number; max: number } = { min: 0, max: 1 };
  private object: THREE.Mesh | THREE.InstancedMesh | null = null;
  private source = '';
  /** Last extracted geometry, in lattice units (the source of the metrics). */
  /** Positions and indices of the last extraction; null indices = a soup. */
  private extracted: { positions: Float32Array; indices: Uint32Array | null } | null = null;
  private metrics: MeshMetrics | null = null;
  private solidCells = 0;
  /** Whether the last refresh already reported an empty solid set. */
  private warnedEmpty = false;
  private state: State = {
    mode: 'isosurface',
    levelT: 0.5,
    isoValue: 'auto',
    opacity: 0.45,
    smooth: true,
    isosurface: 'marching-cubes',
    opacityMap: 'linear',
    voxelSize: '1',
    unit: 'mm',
    cameraAzimuth: 35,
    cameraElevation: 28,
    cameraFov: 45,
    cameraDistance: 1.8,
    seed: 42,
    hasData: false,
  };

  async init(api: PluginApi) {
    this.api = api;
  }

  /** Translate a `viz3d.*` key with the module dictionary as fallback while
   *  the host catalog has not merged it yet (see modules.ts integration). */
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
    this.field = null;
    this.ctx = null;
    this.three = null;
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
    if (params.mode === 'isosurface' || params.mode === 'voxels') {
      if (params.mode !== this.state.mode) structural = true;
      this.state.mode = params.mode;
    }
    if (typeof params.level === 'number' && params.level !== this.state.levelT) {
      this.state.levelT = Math.min(1, Math.max(0, params.level));
      // A new slider position takes over from the absolute value.
      this.state.isoValue = 'auto';
      structural = true;
    }
    if (typeof params.isoValue === 'string' && params.isoValue !== this.state.isoValue) {
      this.state.isoValue = params.isoValue.slice(0, 24);
      structural = true;
    }
    if (typeof params.opacity === 'number' && params.opacity !== this.state.opacity) {
      this.state.opacity = Math.min(1, Math.max(0.05, params.opacity));
      structural = true;
    }
    if (typeof params.smooth === 'boolean' && params.smooth !== this.state.smooth) {
      this.state.smooth = params.smooth;
      this.state.isosurface = params.smooth ? 'marching-cubes' : 'direct';
      structural = true;
    }
    if (params.isosurface === 'marching-cubes' || params.isosurface === 'direct') {
      if (params.isosurface !== this.state.isosurface) structural = true;
      this.state.isosurface = params.isosurface;
      this.state.smooth = params.isosurface === 'marching-cubes';
    }
    if (params.opacityMap === 'linear' || params.opacityMap === 'constant' || params.opacityMap === 'sqrt' || params.opacityMap === 'log') {
      if (params.opacityMap !== this.state.opacityMap) structural = true;
      this.state.opacityMap = params.opacityMap;
    }
    if (typeof params.voxelSize === 'string' && params.voxelSize !== this.state.voxelSize) {
      this.state.voxelSize = params.voxelSize.slice(0, 24);
      structural = true;
    }
    if (typeof params.unit === 'string' && (VOXEL_UNITS as string[]).includes(params.unit)) {
      if (params.unit !== this.state.unit) structural = true;
      this.state.unit = params.unit as VoxelUnit;
    }
    let cameraMoved = false;
    if (params.cameraAzimuth !== undefined) {
      const value = clampNumber(params.cameraAzimuth, 0, 360, this.state.cameraAzimuth);
      if (value !== this.state.cameraAzimuth) cameraMoved = true;
      this.state.cameraAzimuth = value;
    }
    if (params.cameraElevation !== undefined) {
      const value = clampNumber(params.cameraElevation, -89, 89, this.state.cameraElevation);
      if (value !== this.state.cameraElevation) cameraMoved = true;
      this.state.cameraElevation = value;
    }
    if (params.cameraFov !== undefined) {
      const value = clampNumber(params.cameraFov, 15, 90, this.state.cameraFov);
      if (value !== this.state.cameraFov) cameraMoved = true;
      this.state.cameraFov = value;
    }
    if (params.cameraDistance !== undefined) {
      const value = clampNumber(params.cameraDistance, 0.5, 4, this.state.cameraDistance);
      if (value !== this.state.cameraDistance) cameraMoved = true;
      this.state.cameraDistance = value;
    }
    if (params.seed !== undefined) this.state.seed = readSeed(params.seed, this.state.seed);
    if (actionFired(params, 'fitView')) {
      this.fitCamera();
      this.publish();
      return;
    }
    if (structural) this.refresh();
    else if (cameraMoved) {
      this.fitCamera();
      this.publish();
      return;
    }
    if (actionFired(params, 'exportCsv')) this.exportCsv();
    if (figureActionFired(params)) void this.sendFigure();
    if (!structural && !cameraMoved) this.draw();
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
        key: 'mode',
        label: 'Mode',
        labelI18n: { 'zh-CN': '渲染模式', 'en-US': 'Mode' },
        type: 'select',
        options: [
          option('isosurface', 'Isosurface', '等值面'),
          option('voxels', 'Translucent voxels', '半透明体素'),
        ],
        value: this.state.mode,
      },
      {
        key: 'isosurface',
        label: 'Isosurface Method',
        labelI18n: { 'zh-CN': '等值面方法', 'en-US': 'Isosurface Method' },
        type: 'select',
        value: this.state.isosurface,
        options: [
          option('marching-cubes', 'Smooth (marching tets)', '平滑（marching tets）'),
          option('direct', 'Direct voxel faces', '直接体素面'),
        ],
        hint: zh
          ? '平滑路线使用内核的 marching tets（本项目未内置经典 15 例 Marching Cubes 表，输出条按实际方法标注）。'
          : 'The smooth route uses the kernel marching-tets extraction; the classic 15-case Marching Cubes tables are not shipped here, and the strip names the method actually used.',
      },
      {
        key: 'level',
        label: 'Level',
        labelI18n: { 'zh-CN': '归一化阈值', 'en-US': 'Level' },
        type: 'range',
        min: 0,
        max: 1,
        step: 0.01,
        value: this.state.levelT,
      },
      {
        key: 'isoValue',
        label: 'Iso Value',
        labelI18n: { 'zh-CN': '绝对等值', 'en-US': 'Iso Value' },
        type: 'text',
        value: this.state.isoValue,
        placeholder: 'auto',
        hint: zh ? '填数值则按绝对值取等值面（越界时钳制并标注）；auto 跟随上面滑块。' : 'A number takes the absolute iso value (clamped and reported when out of range); auto follows the slider.',
      },
      {
        key: 'voxelSize',
        label: 'Voxel Size',
        labelI18n: { 'zh-CN': '体素尺寸', 'en-US': 'Voxel Size' },
        type: 'text',
        value: this.state.voxelSize,
        placeholder: '1 | 0.5,0.5,2',
        hint: zh ? '一个数字表示立方体素；三个数字（x,y,z）表示非立方体素。' : 'One number for a cubic voxel; three (x,y,z) for an anisotropic lattice.',
      },
      {
        key: 'unit',
        label: 'Unit',
        labelI18n: { 'zh-CN': '物理单位', 'en-US': 'Unit' },
        type: 'select',
        value: this.state.unit,
        options: VOXEL_UNITS.map((unit) => option(unit, unit, unit)),
      },
      {
        key: 'opacity',
        label: 'Opacity',
        labelI18n: { 'zh-CN': '不透明度', 'en-US': 'Opacity' },
        type: 'range',
        min: 0.05,
        max: 1,
        step: 0.05,
        value: this.state.opacity,
      },
      {
        key: 'opacityMap',
        label: 'Opacity Map',
        labelI18n: { 'zh-CN': '透明度映射', 'en-US': 'Opacity Map' },
        type: 'select',
        value: this.state.opacityMap,
        options: [
          option('linear', 'Linear in value', '随数值线性'),
          option('sqrt', 'Square root', '平方根'),
          option('log', 'Logarithmic', '对数'),
          option('constant', 'Constant', '常数'),
        ],
      },
      { key: 'cameraAzimuth', label: 'Azimuth', labelI18n: { 'zh-CN': '方位角', 'en-US': 'Azimuth' }, type: 'range', min: 0, max: 360, step: 1, value: this.state.cameraAzimuth },
      { key: 'cameraElevation', label: 'Elevation', labelI18n: { 'zh-CN': '仰角', 'en-US': 'Elevation' }, type: 'range', min: -89, max: 89, step: 1, value: this.state.cameraElevation },
      { key: 'cameraFov', label: 'Field of View', labelI18n: { 'zh-CN': '视场角', 'en-US': 'Field of View' }, type: 'range', min: 15, max: 90, step: 1, value: this.state.cameraFov },
      { key: 'cameraDistance', label: 'Camera Distance', labelI18n: { 'zh-CN': '相机距离系数', 'en-US': 'Camera Distance' }, type: 'range', min: 0.5, max: 4, step: 0.1, value: this.state.cameraDistance },
      seedParam(this.state.seed, zh),
      actionButton('fitView', 'Auto-fit View', '自动适配视角'),
      actionButton('exportCsv', 'Export Field CSV', '导出体数据 CSV'),
      figureActionButton(),
    ];
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  async loadData(file: File) {
    const text = await file.text();
    this.source = text;
    const field = parseVoxelField(text);
    if (!field) {
      this.field = null;
      this.state.hasData = false;
      this.clearMesh();
      clearScienceOutputs(this.manifest.id);
      this.api.notify('warning', this.translate('viz3d.voxel.parse_failed', { name: file.name }));
      this.draw();
      return;
    }
    this.field = field;
    this.range = fieldRange(field);
    this.state.hasData = true;
    this.api.reportDataScale(field.nx * field.ny * field.nz);
    this.warnedEmpty = false;
    this.refresh();
    const tris = this.metrics?.triangles ?? 0;
    this.api.notify(
      'success',
      this.translate('viz3d.voxel.loaded', { nx: field.nx, ny: field.ny, nz: field.nz, tris }),
    );
  }

  /**
   * Absolute isosurface level: the declared value (reported as-is, so an
   * out-of-range value yields an empty surface instead of a silent clamp) or
   * the slider position mapped onto the field range.
   */
  private level(): number {
    const declared = Number(this.state.isoValue.trim());
    if (this.state.isoValue.trim() !== '' && Number.isFinite(declared)) return declared;
    const span = this.range.max - this.range.min;
    // A constant field has no span to slide across: the whole field is inside.
    if (!(span > 0)) return this.range.min;
    return this.range.min + this.state.levelT * span;
  }

  /** The declared per-axis voxel size (falls back to a unit cube). */
  private size(): [number, number, number] {
    return parseVoxelSize(this.state.voxelSize) ?? [1, 1, 1];
  }

  /** Rebuild the geometry, measure it, then draw and publish. */
  private refresh(): void {
    this.rebuildMesh();
    this.fitCamera();
    this.publish();
    // Report the empty state once per transition, not on every parameter tick.
    const empty = this.solidCells === 0 && this.state.hasData;
    if (empty && !this.warnedEmpty) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN'
          ? `等值面 ${fmtMetric(this.level())} 在数据范围 [${fmtMetric(this.range.min)}, ${fmtMetric(this.range.max)}] 内没有实体单元`
          : `Iso value ${fmtMetric(this.level())} leaves no solid cell inside the data range [${fmtMetric(this.range.min)}, ${fmtMetric(this.range.max)}]`,
      );
    }
    this.warnedEmpty = empty;
  }

  private publish(): void {
    const field = this.field;
    const metrics = this.metrics;
    if (!field || !metrics || !this.state.hasData) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const s = this.state;
    const size = this.size();
    const unit = s.unit;
    const level = this.level();
    const metricsList: ScienceMetric[] = [];
    const push = (key: string, label: string, value: string, severity: ScienceMetric['severity'], hint?: string) =>
      metricsList.push({ key, label, value, severity, ...(hint ? { hint } : {}) });
    push('voxelCount', 'solid voxels', String(this.solidCells), 'info', bi(api, `Of ${field.nx * field.ny * field.nz} cells (${fmtMetric(solidFraction(this.solidCells, field) * 100)} %).`, `共 ${field.nx * field.ny * field.nz} 个单元（占 ${fmtMetric(solidFraction(this.solidCells, field) * 100)}%）。`));
    push('volume', `volume (${unit}³)`, fmtMetric(Math.abs(metrics.volume)), 'info', bi(api, 'Enclosed volume from the divergence theorem over the drawn triangles.', '按散度定理对绘制三角形求得的封闭体积。'));
    push('voxelVolume', `voxel volume (${unit}³)`, fmtMetric(voxelVolume(this.solidCells, size)), 'info', bi(api, 'Solid cells times one cell volume — the blocky volume.', '实体单元数乘以单元体积——分块体积。'));
    push('surfaceArea', `area (${unit}²)`, fmtMetric(metrics.area), 'info', bi(api, `${metrics.triangles} triangles.`, `${metrics.triangles} 个三角形。`));
    push('isoValue', 'iso value', fmtMetric(level), level < this.range.min || level > this.range.max ? 'warn' : 'info', bi(api, `Field range ${fmtMetric(this.range.min)} … ${fmtMetric(this.range.max)}.`, `数据范围 ${fmtMetric(this.range.min)} … ${fmtMetric(this.range.max)}。`));
    push('unit', 'unit', unit, 'info');
    push(
      'voxelSize',
      'voxel size',
      isCubic(size) ? `${fmtMetric(size[0])} ${unit}` : `${size.map((value) => fmtMetric(value)).join(' × ')} ${unit}`,
      'info',
      bi(api, isCubic(size) ? 'Cubic lattice.' : 'Anisotropic lattice: x, y and z differ.', isCubic(size) ? '立方体素。' : '非立方体素：x/y/z 不相同。'),
    );
    push('isosurface', 'isosurface', s.isosurface === 'marching-cubes' ? 'smooth (marching tets)' : 'direct voxel faces', 'info', bi(api, 'The classic 15-case marching-cubes table is not shipped; the smooth route interpolates with marching tetrahedra and is named as such.', '本项目未内置经典 15 例 Marching Cubes 表；平滑路线用 marching tets 插值，并按实际方法命名。'));
    push('opacityMap', 'opacity map', s.opacityMap, 'info', bi(api, `Base opacity ${fmtMetric(s.opacity)}.`, `基础不透明度 ${fmtMetric(s.opacity)}。`));
    const bounds: [number, number, number] = [
      (metrics.max[0] - metrics.min[0]) / 2,
      (metrics.max[1] - metrics.min[1]) / 2,
      (metrics.max[2] - metrics.min[2]) / 2,
    ];
    const eye = cameraPosition(
      s.cameraAzimuth,
      s.cameraElevation,
      s.cameraDistance * Math.max(bounds[0], bounds[1], bounds[2], 1e-6) * 2,
      [0, 0, 0],
    );
    push('camera', 'camera', `az ${fmtMetric(s.cameraAzimuth)}° · el ${fmtMetric(s.cameraElevation)}° · fov ${fmtMetric(s.cameraFov)}°`, 'info', bi(api, `Eye at (${eye.map((value) => fmtMetric(value)).join(', ')}).`, `相机位于 (${eye.map((value) => fmtMetric(value)).join(', ')})。`));
    push('cameraFingerprint', 'camera fingerprint', cameraFingerprint(s.cameraAzimuth, s.cameraElevation, s.cameraFov), 'info');
    push('seed', 'seed', String(s.seed), 'info', bi(api, 'Recorded with the parameters; the pipeline is deterministic.', '随参数记录；管线是确定性的。'));
    push('meshFingerprint', 'mesh fingerprint', meshFingerprint(metrics), 'info', bi(api, 'Hash of the triangle count, the area, the volume and the bounds.', '三角形数、面积、体积与包围盒的哈希。'));
    push('fieldFingerprint', 'field fingerprint', voxelFingerprint(field, level, size, unit), 'info');
    push('dataHash', 'data fingerprint', dataFingerprint(this.source), 'info');
    setScienceOutputs(this.manifest.id, metricsList);
  }

  /** Export the scalar field with its physical position, membership and alpha. */
  private exportCsv() {
    const field = this.field;
    if (!field) return;
    const rows: Array<Array<string | number>> = [];
    const { nx, ny, nz, values } = field;
    const total = nx * ny * nz;
    const MAX_ROWS = 50_000;
    const stride = Math.max(1, Math.ceil(total / MAX_ROWS));
    const size = this.size();
    const level = this.level();
    let i = 0;
    for (let x = 0; x < nx; x += 1) {
      for (let y = 0; y < ny; y += 1) {
        for (let z = 0; z < nz; z += 1, i += 1) {
          if (i % stride !== 0) continue;
          const value = values[i] ?? 0;
          const [px, py, pz] = cellCentre(x, y, z, size);
          rows.push([
            x,
            y,
            z,
            px,
            py,
            pz,
            value,
            value >= level ? 'yes' : 'no',
            opacityOf(value, this.range.min, this.range.max, this.state.opacityMap).toPrecision(6),
          ]);
        }
      }
    }
    exportRowsCsv(
      this.api,
      'voxel3d',
      ['i', 'j', 'k', `x_${this.state.unit}`, `y_${this.state.unit}`, `z_${this.state.unit}`, 'value', 'inside', 'opacity'],
      rows,
    );
  }

  /** Vector panels: a projected slice of the field plus the surface footprint. */
  private figurePanels(): PlotSpec[] {
    const field = this.field;
    const metrics = this.metrics;
    if (!field || !metrics || !this.state.hasData) return [];
    const size = this.size();
    const level = this.level();
    // The middle z-slice as a shaded field, so the interior is visible in
    // Figure Studio (which has no 3-D primitive); the surface vertices are
    // projected on top as the footprint of the extraction.
    const k = Math.floor(field.nz / 2);
    const values: number[] = [];
    for (let x = 0; x < field.nx; x += 1) {
      for (let y = 0; y < field.ny; y += 1) {
        values.push(field.values[(x * field.ny + y) * field.nz + k] ?? 0);
      }
    }
    const series: PlotSeries[] = [
      {
        name: `slice k=${k}`,
        kind: 'field',
        color: '#2dd4bf',
        field: { values, rows: field.nx, cols: field.ny, surface: true, domain: [this.range.min, this.range.max] },
      },
    ];
    const footprint = this.extracted;
    if (footprint) {
      const step = Math.max(1, Math.ceil(footprint.positions.length / 3 / 4_000));
      const points: Array<{ x: number; y: number }> = [];
      for (let i = 0; i < footprint.positions.length / 3; i += step) {
        points.push({
          x: (footprint.positions[i * 3] ?? 0) * size[0],
          y: (footprint.positions[i * 3 + 1] ?? 0) * size[1],
        });
      }
      series.push({ name: 'surface projection', kind: 'scatter', color: '#fb7185', points });
    }
    return [
      {
        width: FIGURE_PANEL_WIDTH,
        height: FIGURE_PANEL_HEIGHT,
        title: `Voxel field · slice ${k} at iso ${fmtMetric(level)}`,
        xLabel: `x (${this.state.unit})`,
        yLabel: `y (${this.state.unit})`,
        legend: false,
        series,
      },
    ];
  }

  private async sendFigure(): Promise<void> {
    const panels = this.figurePanels();
    const metrics = this.metrics;
    if (panels.length === 0 || !metrics) {
      this.api.notify('warning', this.translate('viz3d.voxel.no_data'));
      return;
    }
    const size = this.size();
    await pushPanelsToFigure(
      this.api,
      { zh: '3D 体素', en: '3D Voxels' },
      {
        zh:
          `体素插件导出投影面板：实体体素 ${this.solidCells}（体素 ${size.map((value) => fmtMetric(value)).join('×')} ${this.state.unit}），` +
          `体积 ${fmtMetric(Math.abs(metrics.volume))} ${this.state.unit}³，表面积 ${fmtMetric(metrics.area)} ${this.state.unit}²，` +
          `等值 ${fmtMetric(this.level())}（${this.state.isosurface}）；相机指纹 ${cameraFingerprint(this.state.cameraAzimuth, this.state.cameraElevation, this.state.cameraFov)}，网格指纹 ${meshFingerprint(metrics)}。`,
        en:
          `Voxel plugin export of a projected panel: ${this.solidCells} solid voxels (voxel ${size.map((value) => fmtMetric(value)).join('×')} ${this.state.unit}), ` +
          `volume ${fmtMetric(Math.abs(metrics.volume))} ${this.state.unit}³, surface area ${fmtMetric(metrics.area)} ${this.state.unit}², ` +
          `iso ${fmtMetric(this.level())} (${this.state.isosurface}); camera fingerprint ${cameraFingerprint(this.state.cameraAzimuth, this.state.cameraElevation, this.state.cameraFov)}, mesh fingerprint ${meshFingerprint(metrics)}.`,
      },
      panels.map((spec, index) => ({ ...panelPlace(index), tag: panelTag(index), spec })),
    );
  }

  private clearMesh() {
    if (!this.object) return;
    this.three?.scene.remove(this.object);
    this.object.geometry.dispose();
    const material = this.object.material as THREE.Material;
    material.dispose();
    this.object = null;
  }

  private rebuildMesh() {
    if (!this.three) return;
    this.clearMesh();
    this.extracted = null;
    this.metrics = null;
    const field = this.field;
    if (!field) return;
    this.solidCells = voxelSolidCells(field, this.level()).length;
    if (this.state.mode === 'isosurface') this.buildIsosurface(field);
    else this.buildVoxelInstances(field);
    const size = this.size();
    // Read through an accessor: the builders above reassign the field, and a
    // method call keeps TypeScript from narrowing it to null here.
    const extracted = this.extractedGeometry();
    this.metrics = meshMetrics(
      scalePositions(extracted?.positions ?? new Float32Array(0), size),
      extracted?.indices ?? null,
    );
    this.three.render();
  }

  /** The geometry the last extraction produced (null indices = triangle soup). */
  private extractedGeometry(): { positions: Float32Array; indices: Uint32Array | null } | null {
    return this.extracted;
  }

  /** Isosurface mesh: smooth marching tets or the blocky face extraction. */
  private buildIsosurface(field: VoxelField) {
    if (!this.three) return;
    const geometry = new THREE.BufferGeometry();
    const level = this.level();
    if (this.state.isosurface === 'marching-cubes') {
      const surface = marchingTets(field, level);
      if (surface.positions.length === 0) return;
      // The smooth extraction is a triangle soup (no index buffer).
      this.extracted = { positions: surface.positions, indices: null };
      const values = new Float32Array(surface.positions.length / 3);
      for (let i = 0; i < values.length; i += 1) {
        values[i] = sampleFieldTrilinear(
          field,
          surface.positions[i * 3]!,
          surface.positions[i * 3 + 1]!,
          surface.positions[i * 3 + 2]!,
        );
      }
      geometry.setAttribute('position', new THREE.BufferAttribute(surface.positions, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(scalarRampColors(values, this.range.min, this.range.max), 3));
      geometry.computeVertexNormals();
    } else {
      const mesh = voxelIsosurface(field, level);
      if (mesh.indices.length === 0) return;
      this.extracted = { positions: mesh.positions, indices: mesh.indices };
      geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(scalarRampColors(mesh.values, this.range.min, this.range.max), 3));
      geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
      geometry.computeVertexNormals();
    }
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.05,
      roughness: 0.8,
      side: THREE.DoubleSide,
    });
    this.object = new THREE.Mesh(geometry, material);
    this.applyScale(field, this.object);
    this.three.scene.add(this.object);
  }

  /** Translucent voxels as one InstancedMesh (unit cubes, one submission). */
  private buildVoxelInstances(field: VoxelField) {
    if (!this.three) return;
    const cells = voxelSolidCells(field, this.level());
    if (cells.length === 0) return;
    // The blocky surface of the same cells gives the metrics a comparable mesh.
    const blocky = voxelIsosurface(field, this.level());
    this.extracted = { positions: blocky.positions, indices: blocky.indices };
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshStandardMaterial({
      transparent: true,
      opacity: this.state.opacity,
      depthWrite: false,
      metalness: 0.05,
      roughness: 0.7,
    });
    const instanced = new THREE.InstancedMesh(geometry, material, cells.length);
    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();
    const { ny, nz, values } = field;
    for (let i = 0; i < cells.length; i += 1) {
      const idx = cells[i]!;
      const x = Math.floor(idx / (ny * nz));
      const y = Math.floor(idx / nz) % ny;
      const z = idx % nz;
      matrix.setPosition(x, y, z);
      instanced.setMatrixAt(i, matrix);
      const v = values[idx] ?? 0;
      // The declared opacity map drives the alpha, the shared teal → amber
      // ramp the colour, so a translucent cloud still reads by value.
      const t = opacityOf(v, this.range.min, this.range.max, this.state.opacityMap);
      const [r, g, bl] = rampColor(t);
      color.setRGB(r, g, bl);
      instanced.setColorAt(i, color);
    }
    instanced.instanceMatrix.needsUpdate = true;
    if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;
    this.object = instanced;
    this.applyScale(field, instanced);
    this.three.scene.add(instanced);
  }

  /** Scale the drawn object by the declared voxel size and centre it. */
  private applyScale(field: VoxelField, object: THREE.Object3D) {
    const size = this.size();
    object.scale.set(size[0], size[1], size[2]);
    object.position.set((-field.nx / 2) * size[0], (-field.ny / 2) * size[1], (-field.nz / 2) * size[2]);
  }

  /** Move the host camera from the declared spherical parameters. */
  private fitCamera() {
    if (!this.three) return;
    const field = this.field;
    if (!field || !this.object) {
      this.three.render();
      return;
    }
    const { camera, controls } = this.three;
    const size = this.size();
    const radius =
      (Math.max(field.nx * size[0], field.ny * size[1], field.nz * size[2]) * Math.sqrt(3)) / 2;
    const eye = cameraPosition(
      this.state.cameraAzimuth,
      this.state.cameraElevation,
      radius * this.state.cameraDistance * 2.2,
      [0, 0, 0],
    );
    controls.target.set(0, 0, 0);
    camera.position.set(eye[0], eye[1], eye[2]);
    camera.fov = this.state.cameraFov;
    camera.near = Math.max(radius / 100, 1e-4);
    camera.far = Math.max(radius * 200, 100);
    camera.updateProjectionMatrix();
    controls.update();
    this.three.render();
  }

  private draw() {
    if (this.three) {
      if (this.state.hasData && !this.object) this.rebuildMesh();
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
    const msg = this.state.hasData
      ? this.translate('viz3d.no_container')
      : this.translate('viz3d.voxel.no_data');
    g.fillText(msg, canvas.width / 2, canvas.height / 2);
  }
}

export default function createVoxel3DPlugin(): Plugin {
  return new Voxel3DPlugin();
}
