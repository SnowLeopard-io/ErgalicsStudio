// ==========================================================================
// Example plugin: Point Cloud Viewer (点云查看器) — research-grade
//
// Renders a 3-D point cloud projected onto the x–y plane with an explicit
// sampling strategy: none, seeded random subsampling or a voxel-grid centroid
// downsample. The strip publishes the exact 3-D bbox, density, a robust
// outlier count, the sampling settings and a cloud fingerprint; the drawn
// points export as CSV.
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
import {
  bbox3,
  cloudFingerprint,
  densityOf,
  outlierCount,
  sampleCloud,
  type Point3,
  type Sampling,
} from './cloud';

export { pointCloudManifest } from './manifest';
import { pointCloudManifest } from './manifest';

export type CloudUnit = 'mm' | 'cm' | 'm' | 'um' | 'nm';
export type CoordinateSystem = 'cartesian' | 'cylindrical' | 'spherical';

interface State {
  unit: CloudUnit;
  coordinateSystem: CoordinateSystem;
  sampling: Sampling;
  sampleN: number;
  voxelSize: number;
  seed: number;
  size: number;
  color: string;
  hasData: boolean;
}

const MAX_POINTS = 200_000;

export class PointCloudPlugin implements Plugin {
  readonly manifest = pointCloudManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private state: State = {
    unit: 'mm',
    coordinateSystem: 'cartesian',
    sampling: 'none',
    sampleN: 5000,
    voxelSize: 1,
    seed: 42,
    size: 2,
    color: '#2563eb',
    hasData: false,
  };
  private points: Point3[] = [];
  private drawn: Point3[] = [];
  private source = '';
  private voxels: number | null = null;
  private fallback = false;

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.ctx = null;
    this.points = [];
    this.drawn = [];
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
    if (params.unit === 'mm' || params.unit === 'cm' || params.unit === 'm' || params.unit === 'um' || params.unit === 'nm') {
      this.state.unit = params.unit;
    }
    if (params.coordinateSystem === 'cartesian' || params.coordinateSystem === 'cylindrical' || params.coordinateSystem === 'spherical') {
      this.state.coordinateSystem = params.coordinateSystem;
    }
    if (params.sampling === 'none' || params.sampling === 'random' || params.sampling === 'voxel') {
      this.state.sampling = params.sampling;
    }
    if (params.sampleN !== undefined) {
      this.state.sampleN = Math.round(clampNumber(params.sampleN, 10, MAX_POINTS, this.state.sampleN));
    }
    if (params.voxelSize !== undefined) {
      this.state.voxelSize = clampNumber(params.voxelSize, 0, 1e12, this.state.voxelSize);
    }
    if (params.seed !== undefined) this.state.seed = readSeed(params.seed, this.state.seed);
    if (params.size !== undefined) this.state.size = clampNumber(params.size, 1, 20, this.state.size);
    if (typeof params.color === 'string') this.state.color = params.color;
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
        key: 'sampling',
        label: 'Sampling',
        labelI18n: { 'zh-CN': '抽样策略', 'en-US': 'Sampling' },
        type: 'select',
        value: this.state.sampling,
        options: [
          option('none', 'All points', '全部点'),
          option('random', 'Random subsample', '随机抽稀'),
          option('voxel', 'Voxel centroids', '体素中心'),
        ],
        hint: zh
          ? '体素抽样每个占用体素保留一个质心点，点数等于占用体素数；随机抽样由 seed 决定。'
          : 'Voxel sampling keeps one centroid per occupied voxel (the count equals the occupied voxels); the random subsample is seeded.',
      },
      {
        key: 'sampleN',
        label: 'Sample Size',
        labelI18n: { 'zh-CN': '抽样点数', 'en-US': 'Sample Size' },
        type: 'range',
        min: 10,
        max: 20000,
        step: 10,
        value: this.state.sampleN,
      },
      {
        key: 'voxelSize',
        label: 'Voxel Size',
        labelI18n: { 'zh-CN': '体素尺寸', 'en-US': 'Voxel Size' },
        type: 'number',
        value: this.state.voxelSize,
        group: 'voxel',
        inline: true,
        hint: zh ? '非正值时退回不抽样并标注。' : 'A non-positive size falls back to no sampling and says so.',
      },
      {
        key: 'unit',
        label: 'Unit',
        labelI18n: { 'zh-CN': '单位', 'en-US': 'Unit' },
        type: 'select',
        value: this.state.unit,
        options: [
          option('mm', 'mm', '毫米'),
          option('cm', 'cm', '厘米'),
          option('m', 'm', '米'),
          option('um', 'µm', '微米'),
          option('nm', 'nm', '纳米'),
        ],
      },
      {
        key: 'coordinateSystem',
        label: 'Coordinates',
        labelI18n: { 'zh-CN': '坐标系声明', 'en-US': 'Coordinates' },
        type: 'select',
        value: this.state.coordinateSystem,
        options: [
          option('cartesian', 'Cartesian', '笛卡尔'),
          option('cylindrical', 'Cylindrical', '柱坐标'),
          option('spherical', 'Spherical', '球坐标'),
        ],
        hint: zh ? '只做声明与记录，不做坐标变换。' : 'A declaration recorded with the reading; no transform is applied.',
      },
      seedParam(this.state.seed, zh),
      { key: 'size', label: 'Size', labelI18n: { 'zh-CN': '点大小', 'en-US': 'Size' }, type: 'range', min: 1, max: 20, step: 1, value: this.state.size },
      { key: 'color', label: 'Color', labelI18n: { 'zh-CN': '颜色', 'en-US': 'Color' }, type: 'text', value: this.state.color },
      actionButton('exportCsv', 'Export Points CSV', '导出点云 CSV'),
      figureActionButton(),
    ];
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  async loadData(file: File) {
    const text = await file.text();
    const points = parsePoints(text);
    this.source = text;
    this.points = points;
    this.state.hasData = points.length > 0;
    this.api.reportDataScale(points.length);
    if (points.length === 0) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN'
          ? `未能从 ${file.name} 解析出任何坐标点（支持 "x,y[,z]" 或标准 XYZ "元素 x y z" 格式）`
          : `Parsed 0 points from ${file.name} (expected "x,y[,z]" rows or standard XYZ "element x y z" rows)`,
      );
      this.refresh();
      return;
    }
    this.refresh();
  }

  /** Sample, measure, draw and publish. */
  private refresh(): void {
    const sampled = sampleCloud(this.points, this.state);
    this.drawn = sampled.points;
    this.voxels = sampled.voxels;
    this.fallback = sampled.fallback;
    this.draw();
    this.publish();
  }

  private publish(): void {
    if (!this.state.hasData || this.points.length === 0) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const s = this.state;
    const bbox = bbox3(this.points);
    const sampleBox = bbox3(this.drawn);
    const metrics: ScienceMetric[] = [];
    const push = (key: string, label: string, value: string, severity: ScienceMetric['severity'], hint?: string) =>
      metrics.push({ key, label, value, severity, ...(hint ? { hint } : {}) });
    push('pointCount', 'points', String(this.points.length), 'info');
    push('drawn', 'drawn', String(this.drawn.length), 'info', bi(api, 'Points after the sampling strategy.', '抽样后实际绘制的点数。'));
    push('unit', 'unit', s.unit, 'info');
    push('coordinateSystem', 'coordinates', s.coordinateSystem, 'info', bi(api, 'Declared coordinate system; no transform is applied.', '声明的坐标系；不做坐标变换。'));
    push(
      'bbox',
      'bbox',
      bbox.size.map((value) => fmtMetric(value)).join(' × '),
      'info',
      bi(api, `Min ${bbox.min.map((v) => fmtMetric(v)).join(', ')}; max ${bbox.max.map((v) => fmtMetric(v)).join(', ')} ${s.unit}.`, `最小 ${bbox.min.map((v) => fmtMetric(v)).join(', ')}；最大 ${bbox.max.map((v) => fmtMetric(v)).join(', ')} ${s.unit}。`),
    );
    push('bboxExact', 'bbox exact', bbox.size.map((value) => value.toPrecision(12)).join(','), 'info');
    const density = densityOf(this.points, bbox);
    if (Number.isFinite(density)) {
      push('density', 'density', `${fmtMetric(density)} / ${s.unit}³`, 'info');
    }
    const outliers = outlierCount(this.points);
    if (outliers > 0) {
      push('outlierCount', 'outliers', String(outliers), 'warn', bi(api, 'Points beyond 3× the median distance from the centroid.', '到质心距离超过中位数 3 倍的点。'));
    }
    push('sampling', 'sampling', s.sampling, 'info');
    if (s.sampling === 'random') push('sampleN', 'sample N', String(s.sampleN), 'info');
    if (s.sampling === 'voxel') {
      push('voxelSize', 'voxel', fmtMetric(s.voxelSize), 'info');
      if (this.voxels !== null) push('voxels', 'voxels', String(this.voxels), 'info', bi(api, 'The drawn count equals the occupied voxels.', '绘制点数等于占用体素数。'));
      if (sampleBox.diagonal !== bbox.diagonal) {
        push('sampleBbox', 'sample bbox', sampleBox.size.map((value) => fmtMetric(value)).join(' × '), 'warn', bi(api, 'Voxel centroids shrink the bbox; the published bbox is the exact source extent.', '体素质心会略微收缩包围盒；发布的是源点云的精确范围。'));
      }
    }
    if (this.fallback) {
      push('fallback', 'fallback', 'none', 'warn', bi(api, 'A non-positive voxel size fell back to no sampling.', '体素尺寸非正，已退回不抽样。'));
    }
    push('seed', 'seed', String(s.seed), 'info');
    push('cloudFingerprint', 'cloud fingerprint', cloudFingerprint(this.drawn), 'info', bi(api, 'Hash of the drawn coordinates.', '已绘制坐标的哈希。'));
    push('dataHash', 'data fingerprint', dataFingerprint(this.source), 'info', bi(api, 'FNV-1a ×2 of the source text.', '源文本的双重 FNV-1a 指纹。'));
    setScienceOutputs(this.manifest.id, metrics);
  }

  private exportCsv() {
    if (!this.state.hasData || this.drawn.length === 0) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载点云数据。' : 'Load point-cloud data first.');
      return;
    }
    const rows = this.drawn.map((point) => [point.x, point.y, point.z]);
    exportRowsCsv(this.api, 'point-cloud', ['x', 'y', 'z'], rows);
  }

  private figureSpec(): PlotSpec | null {
    if (!this.state.hasData || this.drawn.length === 0) return null;
    const step = Math.max(1, Math.ceil(this.drawn.length / 5_000));
    const points = this.drawn.filter((_, i) => i % step === 0).map((point) => ({ x: point.x, y: point.y }));
    return {
      width: 336,
      height: 252,
      title: 'Point cloud (x–y projection)',
      xLabel: `${this.state.unit} · x`,
      yLabel: `${this.state.unit} · y`,
      grid: true,
      legend: false,
      series: [{ name: 'points', kind: 'scatter', color: this.state.color, points }],
    };
  }

  private async sendFigure(): Promise<void> {
    const spec = this.figureSpec();
    if (!spec) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载点云数据。' : 'Load point-cloud data first.');
      return;
    }
    await sendChartToFigure(
      this.api,
      spec,
      { zh: '点云查看器', en: 'Point Cloud' },
      {
        zh: `点云插件导出 ${this.drawn.length} 个点的 x–y 投影（源点云 ${this.points.length} 个，抽样 ${this.state.sampling}，单位 ${this.state.unit}）。`,
        en: `Point-cloud plugin export of ${this.drawn.length} points projected on x–y (source ${this.points.length}, sampling ${this.state.sampling}, unit ${this.state.unit}).`,
      },
    );
  }

  async compute(_input: unknown, onProgress?: (p: ComputeProgress) => void): Promise<ComputeResult> {
    const total = 10;
    for (let i = 0; i < total; i += 1) {
      await new Promise((r) => setTimeout(r, 30));
      onProgress?.({ done: i + 1, total });
    }
    return { ok: true, output: { processed: this.points.length, drawn: this.drawn.length, voxels: this.voxels } };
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

    if (!this.state.hasData || this.drawn.length === 0) {
      this.drawGrid(g, canvas);
      g.fillStyle = 'rgba(150, 165, 185, 0.85)';
      g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
      g.textAlign = 'center';
      const msg =
        this.api.locale === 'zh-CN'
          ? '未加载点云 — 拖入 .xyz 文件或从「示例数据」加载'
          : 'No point cloud — drop an .xyz file or load sample data';
      g.fillText(msg, canvas.width / 2, canvas.height / 2 - 8);
      return;
    }

    const bbox = bbox3(this.drawn);
    const rangeX = bbox.size[0] || 1;
    const rangeY = bbox.size[1] || 1;
    const w = canvas.width;
    const h = canvas.height;
    const pad = 0.12;
    const scale = Math.min(w / (rangeX * (1 + pad * 2)), h / (rangeY * (1 + pad * 2)));
    const cx = (bbox.min[0] + bbox.max[0]) / 2;
    const cy = (bbox.min[1] + bbox.max[1]) / 2;
    const ox = w / 2 - cx * scale;
    const oy = h / 2 + cy * scale; // flip Y so +y points up

    g.fillStyle = this.state.color;
    const step = Math.max(1, Math.floor(this.drawn.length / 20_000));
    const size = Math.max(1, this.state.size);
    for (let i = 0; i < this.drawn.length; i += step) {
      const point = this.drawn[i];
      if (!point) continue;
      const sx = ox + point.x * scale;
      const sy = oy - point.y * scale;
      g.fillRect(sx - size / 2, sy - size / 2, size, size);
    }

    g.font = `10px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.fillStyle = 'rgba(200, 214, 228, 0.8)';
    g.textAlign = 'left';
    const note = `${this.drawn.length}/${this.points.length} points · ${this.state.sampling} · ${this.state.unit}`;
    g.fillText(note, 8, 14);
  }

  private drawGrid(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement) {
    g.strokeStyle = 'rgba(127, 140, 160, 0.08)';
    g.lineWidth = 1;
    const step = 48;
    g.beginPath();
    for (let x = 0.5; x < canvas.width; x += step) {
      g.moveTo(x, 0);
      g.lineTo(x, canvas.height);
    }
    for (let y = 0.5; y < canvas.height; y += step) {
      g.moveTo(0, y);
      g.lineTo(canvas.width, y);
    }
    g.stroke();
  }
}

/**
 * Parse `x y [z]` rows (CSV or whitespace) and standard XYZ molecular rows
 * (`Element x y z`). Missing z is 0; missing markers and invalid rows are
 * counted by being skipped. NaN coordinates never enter the cloud.
 */
export function parsePoints(text: string): Point3[] {
  const points: Point3[] = [];
  const lines = text.split(/\r?\n/).slice(0, MAX_POINTS);
  for (const line of lines) {
    const parts = line.trim().split(/[\s,]+/).filter(Boolean);
    if (parts.length < 2) continue;
    let x: number | null = readNumericToken(parts[0] ?? '');
    let y: number | null;
    let z: number | null = null;
    if (x !== null) {
      y = readNumericToken(parts[1] ?? '');
      z = parts.length >= 3 ? readNumericToken(parts[2] ?? '') : 0;
      if (z === null) continue;
    } else {
      // XYZ molecular row: element, x, y, z.
      if (parts.length < 4) continue;
      x = readNumericToken(parts[1] ?? '');
      y = readNumericToken(parts[2] ?? '');
      z = readNumericToken(parts[3] ?? '');
      if (x === null || y === null || z === null) continue;
    }
    if (y === null) continue;
    if (isMissingToken(parts[0] ?? '') && parts.length >= 4) continue;
    points.push({ x, y, z });
  }
  return points;
}

export { bbox3, cloudFingerprint, densityOf, outlierCount, sampleCloud, voxelCount, voxelize } from './cloud';
export type { Bbox3, CloudModel, Point3, Sampling } from './cloud';

export default function createPointCloudPlugin(): Plugin {
  return new PointCloudPlugin();
}
