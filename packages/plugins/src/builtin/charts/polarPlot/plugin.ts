// ==========================================================================
// Example plugin: Polar/Radar Plot (雷达图) — research-grade
//
// Multi-series radar plot from a CSV matrix (first cell of each row = the
// series name, headers = axis labels). The standardisation (per axis / global
// / none), the missing-angle policy (zero / circular interpolation / drop the
// axis), the radial domain and the angular scale are explicit; the strip
// publishes the distortion index, the missing counts, the axis values and the
// fingerprint, and the prepared matrix exports as CSV.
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
import { clampNumber, dataFingerprint, isMissingToken, readNumericToken, readSeed, seedParam } from '../../shared/chartResearch';
import { figureActionButton, figureActionFired, sendChartToFigure } from '../shared/figure';
import {
  prepareRadar,
  radarFingerprint,
  type MissingAngle,
  type RadarPrepared,
  type RadarNormalize,
  type RadarSeries,
} from './radar';

export { polarPlotManifest } from './manifest';
import { polarPlotManifest } from './manifest';

interface State {
  fill: number;
  showLabels: boolean;
  normalize: RadarNormalize;
  missingAngle: MissingAngle;
  thetaScale: number;
  rMin: number;
  rMax: number;
  seed: number;
  hasData: boolean;
}

const COLORS = ['#60a5fa', '#f472b6', '#34d399', '#fbbf24', '#a78bfa', '#fb7185'];

export class PolarPlotPlugin implements Plugin {
  readonly manifest = polarPlotManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private labels: string[] = [];
  private series: RadarSeries[] = [];
  private source = '';
  private state: State = {
    fill: 0.25,
    showLabels: true,
    normalize: 'perAxis',
    missingAngle: 'zero',
    thetaScale: 1,
    rMin: 0,
    rMax: 1,
    seed: 42,
    hasData: false,
  };
  private prepared: RadarPrepared | null = null;

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.ctx = null;
    this.labels = [];
    this.series = [];
    this.prepared = null;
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
    if (params.fill !== undefined) this.state.fill = clampNumber(params.fill, 0, 1, this.state.fill);
    if (typeof params.showLabels === 'boolean') this.state.showLabels = params.showLabels;
    if (params.normalize === 'perAxis' || params.normalize === 'global' || params.normalize === 'none') {
      this.state.normalize = params.normalize;
    }
    if (params.missingAngle === 'zero' || params.missingAngle === 'interpolate' || params.missingAngle === 'drop') {
      this.state.missingAngle = params.missingAngle;
    }
    if (params.thetaScale !== undefined) this.state.thetaScale = clampNumber(params.thetaScale, 0.25, 1, this.state.thetaScale);
    if (params.rMin !== undefined) this.state.rMin = clampNumber(params.rMin, -1e12, 1e12, this.state.rMin);
    if (params.rMax !== undefined) this.state.rMax = clampNumber(params.rMax, -1e12, 1e12, this.state.rMax);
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
        key: 'normalize',
        label: 'Normalisation',
        labelI18n: { 'zh-CN': '归一化', 'en-US': 'Normalisation' },
        type: 'select',
        value: this.state.normalize,
        options: [
          option('perAxis', 'Per axis', '逐轴'),
          option('global', 'Global', '全局'),
          option('none', 'None', '原值'),
        ],
        hint: zh
          ? '逐轴把每个轴缩放到 [0, 1]；全局用同一尺度；原值则直接用数据与 rMin/rMax 域。'
          : 'Per axis scales each axis to [0, 1]; global shares one scale; none keeps the raw values against the rMin/rMax domain.',
      },
      {
        key: 'missingAngle',
        label: 'Missing Angles',
        labelI18n: { 'zh-CN': '缺失角处理', 'en-US': 'Missing Angles' },
        type: 'select',
        value: this.state.missingAngle,
        options: [
          option('zero', 'Map to the centre', '置零（中心）'),
          option('interpolate', 'Interpolate circularly', '环形插值'),
          option('drop', 'Drop the axis', '删除该轴'),
        ],
      },
      {
        key: 'thetaScale',
        label: 'Angular Scale',
        labelI18n: { 'zh-CN': '角度范围', 'en-US': 'Angular Scale' },
        type: 'range',
        min: 0.25,
        max: 1,
        step: 0.05,
        value: this.state.thetaScale,
        hint: zh ? '1 为整圆，0.5 为半圆。' : '1 is the full circle, 0.5 a half circle.',
      },
      {
        key: 'rMin',
        label: 'Radius Min',
        labelI18n: { 'zh-CN': '半径下限', 'en-US': 'Radius Min' },
        type: 'number',
        value: this.state.rMin,
        group: 'radius',
        inline: true,
      },
      {
        key: 'rMax',
        label: 'Radius Max',
        labelI18n: { 'zh-CN': '半径上限', 'en-US': 'Radius Max' },
        type: 'number',
        value: this.state.rMax,
        group: 'radius',
        inline: true,
        hint: zh ? '下限不小于上限时回退到 [0, 1] 并标注。' : 'A low bound not below the high one falls back to [0, 1] and says so.',
      },
      {
        key: 'fill',
        label: 'Fill Opacity',
        labelI18n: { 'zh-CN': '填充透明度', 'en-US': 'Fill Opacity' },
        type: 'range',
        min: 0,
        max: 1,
        step: 0.05,
        value: this.state.fill,
      },
      {
        key: 'showLabels',
        label: 'Show Axis Labels',
        labelI18n: { 'zh-CN': '显示轴标签', 'en-US': 'Show Axis Labels' },
        type: 'checkbox',
        value: this.state.showLabels,
      },
      seedParam(this.state.seed, zh),
      actionButton('exportCsv', 'Export CSV', '导出 CSV'),
      figureActionButton(),
    ];
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  async loadData(file: File) {
    const text = await file.text();
    const { labels, series } = parseRadar(text);
    if (labels.length < 3 || series.length === 0) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN'
          ? '需要至少 3 个维度和 1 个系列'
          : 'Need at least 3 dimensions and 1 series',
      );
      return;
    }
    this.source = text;
    this.labels = labels;
    this.series = series;
    this.state.hasData = true;
    this.api.reportDataScale(labels.length * series.length);
    this.refresh();
  }

  /** Apply the radar policies, draw and publish. */
  private refresh(): void {
    if (!this.state.hasData) {
      this.prepared = null;
      this.draw();
      this.publish();
      return;
    }
    const prepared = prepareRadar(
      { labels: this.labels, series: this.series },
      {
        normalize: this.state.normalize,
        missingAngle: this.state.missingAngle,
        rMin: this.state.rMin,
        rMax: this.state.rMax,
        seed: this.state.seed,
      },
    );
    this.prepared = prepared;
    this.draw();
    this.publish();
  }

  private publish(): void {
    const prepared = this.prepared;
    if (!this.state.hasData || !prepared) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const s = this.state;
    const metrics: ScienceMetric[] = [];
    const push = (key: string, label: string, value: string, severity: ScienceMetric['severity'], hint?: string) =>
      metrics.push({ key, label, value, severity, ...(hint ? { hint } : {}) });
    push('axes', 'axes', String(prepared.labels.length), 'info', bi(api, 'Radar dimensions after the axis policy.', '应用轴策略后的维度数。'));
    push('series', 'series', String(prepared.series.length), 'info');
    if (prepared.missingCount > 0) {
      push(
        'missingCount',
        'missing',
        String(prepared.missingCount),
        'warn',
        bi(api, `${prepared.filled} cells filled, ${prepared.droppedAxes} axes dropped.`, `填充 ${prepared.filled} 个单元格，删除 ${prepared.droppedAxes} 个轴。`),
      );
    }
    push('normalize', 'normalisation', s.normalize, 'info');
    push('missingAngle', 'missing angles', s.missingAngle, 'info');
    push('thetaScale', 'angular scale', fmtMetric(s.thetaScale), 'info');
    push('rMin', 'rMin', fmtMetric(prepared.rMin), 'info');
    push('rMax', 'rMax', fmtMetric(prepared.rMax), 'info');
    if (prepared.invalidDomain) {
      push('invalidDomain', 'rMin ≥ rMax', 'fallback [0, 1]', 'warn', bi(api, 'The radial domain fell back to [0, 1].', '半径域已回退到 [0, 1]。'));
    }
    if (Number.isFinite(prepared.distortionIndex)) {
      push(
        'distortionIndex',
        'distortion',
        fmtMetric(prepared.distortionIndex),
        'info',
        bi(api, '1 − polygon area / regular n-gon area, averaged over the series (0 = a full circle).', '1 − 多边形面积 / 正 n 边形面积（按系列平均，0 表示整圆）。'),
      );
    }
    const first = prepared.series[0];
    prepared.labels.forEach((label, i) => {
      const value = first?.values[i];
      if (value !== undefined) push(`axis:${label}`, `axis ${label}`, fmtMetric(value), 'info');
    });
    push('seed', 'seed', String(s.seed), 'info');
    push('radarFingerprint', 'radar fingerprint', radarFingerprint(prepared), 'info', bi(api, 'Hash of the prepared matrix.', '预处理矩阵的哈希。'));
    push('dataHash', 'data fingerprint', dataFingerprint(this.source), 'info', bi(api, 'FNV-1a ×2 of the source text.', '源文本的双重 FNV-1a 指纹。'));
    setScienceOutputs(this.manifest.id, metrics);
  }

  private exportCsv() {
    const prepared = this.prepared;
    if (!this.state.hasData || !prepared) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载雷达图数据。' : 'Load radar data first.');
      return;
    }
    const header = ['axis', ...prepared.series.map((entry) => entry.name)];
    const rows = prepared.labels.map((label, i) => [
      label,
      ...prepared.series.map((entry) => (Number.isFinite(entry.values[i]) ? entry.values[i]! : '')),
    ]);
    exportRowsCsv(this.api, 'radar', header, rows);
  }

  /** Vector export: every series as a closed polyline in x–y space. */
  private figureSpec(): PlotSpec | null {
    const prepared = this.prepared;
    if (!prepared || prepared.series.length === 0) return null;
    const n = prepared.labels.length;
    const span = prepared.rMax - prepared.rMin || 1;
    const series: PlotSeries[] = prepared.series.map((entry, index) => {
      const points = prepared.labels.map((_, i) => {
        const radius = (entry.values[i]! - prepared.rMin) / span;
        const angle = ((2 * Math.PI * i) / n - Math.PI / 2) * this.state.thetaScale;
        return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
      });
      if (points.length > 0) points.push(points[0]!);
      return { name: entry.name, kind: 'line', color: COLORS[index % COLORS.length]!, points };
    });
    return {
      width: 336,
      height: 252,
      title: 'Radar chart',
      legend: series.length > 1,
      series,
    };
  }

  private async sendFigure(): Promise<void> {
    const spec = this.figureSpec();
    if (!spec) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载雷达图数据。' : 'Load radar data first.');
      return;
    }
    await sendChartToFigure(
      this.api,
      spec,
      { zh: '雷达图', en: 'Radar Chart' },
      {
        zh: `雷达图插件导出 ${this.prepared!.labels.length} 个轴 × ${this.prepared!.series.length} 个系列的矢量折线（${this.state.normalize} 归一化，角范围 ${this.state.thetaScale}）。`,
        en: `Radar plugin export of ${this.prepared!.labels.length} axes × ${this.prepared!.series.length} series as vector polylines (${this.state.normalize} normalisation, angular scale ${this.state.thetaScale}).`,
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

    const prepared = this.prepared;
    if (!this.state.hasData || !prepared || prepared.labels.length === 0) {
      this.drawEmpty(g, canvas);
      return;
    }

    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const radius = Math.min(canvas.width, canvas.height) / 2 - 30;
    const n = prepared.labels.length;
    const thetaScale = this.state.thetaScale;
    const angleOf = (i: number): number => ((2 * Math.PI * i) / n - Math.PI / 2) * thetaScale;
    const font = `10px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;

    // Grid rings and axes.
    g.strokeStyle = 'rgba(148, 163, 184, 0.15)';
    g.lineWidth = 1;
    for (let ring = 1; ring <= 4; ring += 1) {
      const r = (radius * ring) / 4;
      g.beginPath();
      for (let i = 0; i <= n; i += 1) {
        const angle = angleOf(i % n);
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
    g.strokeStyle = 'rgba(148, 163, 184, 0.3)';
    for (let i = 0; i < n; i += 1) {
      const angle = angleOf(i);
      g.beginPath();
      g.moveTo(cx, cy);
      g.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
      g.stroke();
    }

    if (this.state.showLabels) {
      g.font = font;
      g.fillStyle = 'rgba(200, 214, 228, 0.85)';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      for (let i = 0; i < n; i += 1) {
        const angle = angleOf(i);
        g.fillText(prepared.labels[i]!.slice(0, 12), cx + Math.cos(angle) * (radius + 16), cy + Math.sin(angle) * (radius + 16));
      }
    }

    const span = prepared.rMax - prepared.rMin || 1;
    prepared.series.forEach((entry, s) => {
      const color = COLORS[s % COLORS.length]!;
      g.strokeStyle = color;
      g.fillStyle = color;
      g.lineWidth = 1.5;
      g.beginPath();
      for (let i = 0; i <= n; i += 1) {
        const idx = i % n;
        const value = entry.values[idx] ?? 0;
        const fraction = Math.max(0, Math.min(1, (value - prepared.rMin) / span));
        const angle = angleOf(idx);
        const x = cx + Math.cos(angle) * fraction * radius;
        const y = cy + Math.sin(angle) * fraction * radius;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.closePath();
      g.globalAlpha = this.state.fill;
      g.fill();
      g.globalAlpha = 1;
      g.stroke();
    });
  }

  private drawEmpty(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement) {
    g.fillStyle = 'rgba(150, 165, 185, 0.85)';
    g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'center';
    const msg =
      this.api.locale === 'zh-CN'
        ? '未加载雷达图数据 — 拖入 .csv 文件'
        : 'No polar data — drop a .csv file';
    g.fillText(msg, canvas.width / 2, canvas.height / 2);
  }
}

/**
 * Parse CSV-like text for radar data.
 * First row = column headers (axis labels).
 * Each subsequent row = a series (first cell = series name, rest = values).
 * Missing markers stay NaN and are handled by the missing-angle policy.
 */
export function parseRadar(text: string): {
  labels: string[];
  series: RadarSeries[];
} {
  const lines = text.trim().split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) return { labels: [], series: [] };

  const sep = lines[0]!.includes(',') ? ',' : /\s+/;
  const headers = lines[0]!.split(sep).map((header) => header.trim());
  const firstToken = headers[0]!;
  const hasHeaderRow = isMissingToken(firstToken) || readNumericToken(firstToken) === null;
  // The first row lists the axes; its first cell is a corner label. Without a
  // header row the axes are named A1…Ak.
  const labels = hasHeaderRow ? headers.slice(1) : headers.map((_, i) => `A${i + 1}`);

  const series: RadarSeries[] = [];
  const dataStart = hasHeaderRow ? 1 : 0;
  for (let i = dataStart; i < lines.length; i += 1) {
    const parts = lines[i]!.split(sep).map((token) => token.trim());
    const firstName = parts[0]!;
    const numericFirst = readNumericToken(firstName) !== null;
    const name = numericFirst ? `S${series.length + 1}` : firstName;
    const valueTokens = numericFirst ? parts : parts.slice(1);
    const values = valueTokens.map((token) => {
      if (token === '' || isMissingToken(token)) return Number.NaN;
      return readNumericToken(token) ?? Number.NaN;
    });
    if (values.length !== labels.length) continue;
    if (values.filter((value) => Number.isFinite(value)).length >= 3) series.push({ name, values });
  }
  return { labels, series };
}

export type { MissingAngle, RadarNormalize, RadarSeries } from './radar';
export { prepareRadar, radarArea, radarFingerprint, shapeDistortion } from './radar';

export default function createPolarPlotPlugin(): Plugin {
  return new PolarPlotPlugin();
}
