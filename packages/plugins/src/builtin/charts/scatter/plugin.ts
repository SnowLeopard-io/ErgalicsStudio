// ==========================================================================
// Example plugin: Scatter Plot (散点图)
//
// Renders numeric columns (x y [value]) as a 2-D scatter with an optional
// third-column color ramp. Accepts .dat/.csv/.xyz delimited data.
// ==========================================================================

import type {
  ParamDefinition,
  Plugin,
  PluginApi,
  ContainerCapabilities,
} from '@ergalics/plugin-sdk';
import type { ValidatedDataPayload } from '@ergalics/plugin-sdk/types';

import { setScienceOutputs, clearScienceOutputs, fmtMetric, type ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import type { PlotSpec, PlotSeries } from '@ergalics/plugin-sdk/plot';
import { pearson, spearman, ols, bi, pm, fmtP, isZh } from '../../shared/chartStats';
import { figureActionButton, figureActionFired, sendChartToFigure } from '../shared/figure';

import { scatterManifest } from './manifest';

const MAX_POINTS = 60_000;

interface Row {
  x: number;
  y: number;
  c?: number;
}

interface State {
  size: number;
  colorBy: 'auto' | 'solid';
  showTrendline: boolean;
  hasData: boolean;
}

export class ScatterPlugin implements Plugin {
  readonly manifest = scatterManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private rows: Row[] = [];
  /** Column names captured from a leading header line, used as axis titles. */
  private headers: string[] | null = null;
  private cMin = 0;
  private cMax = 1;
  private state: State = { size: 2, colorBy: 'auto', showTrendline: false, hasData: false };

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.ctx = null;
    this.rows = [];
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
    if (typeof params.size === 'number' && params.size !== this.state.size) {
      this.state.size = Math.max(1, Math.min(8, Math.round(params.size)));
      this.draw();
    }
    if (params.colorBy === 'auto' || params.colorBy === 'solid') {
      if (params.colorBy !== this.state.colorBy) {
        this.state.colorBy = params.colorBy;
        this.draw();
      }
    }
    if (typeof params.showTrendline === 'boolean' && params.showTrendline !== this.state.showTrendline) {
      this.state.showTrendline = params.showTrendline;
      this.draw();
    }
    if (figureActionFired(params)) void this.sendFigure();
  }

  getParams(): ParamDefinition[] {
    return [
      { key: 'size', label: 'Point Size', labelI18n: { 'zh-CN': '点大小', 'en-US': 'Point Size' }, type: 'range', min: 1, max: 8, step: 1, value: this.state.size },
      {
        key: 'colorBy',
        label: 'Color',
        labelI18n: { 'zh-CN': '颜色', 'en-US': 'Color' },
        type: 'select',
        options: [
          { value: 'auto', label: 'By value (3rd col)', labelI18n: { 'zh-CN': '按第三列值', 'en-US': 'By value (3rd col)' } },
          { value: 'solid', label: 'Solid', labelI18n: { 'zh-CN': '单色', 'en-US': 'Solid' } },
        ],
        value: this.state.colorBy,
      },
      {
        key: 'showTrendline',
        label: 'Trend Line',
        labelI18n: { 'zh-CN': '趋势线', 'en-US': 'Trend Line' },
        type: 'checkbox',
        value: this.state.showTrendline,
      },
      figureActionButton(),
    ];
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  async loadData(file: File) {
    const text = await file.text();
    const rows = this.parse(text);
    this.applyRows(rows);
  }

  /** Structured ingestion (schema-mapped): data is already validated rows,
   *  and `columnMapping` carries the ORIGINAL source headers (mapping.x is
   *  e.g. `time_s`), which become the axis titles — the normalized file the
   *  legacy path sees only has schema keys (`x,y`), so without this the
   *  header-capture axis titles never reached the mapped pipeline. */
  async loadValidatedData(payload: ValidatedDataPayload) {
    const mapping = payload.source.columnMapping;
    this.headers =
      mapping && (mapping.x || mapping.y)
        ? [mapping.x, mapping.y].filter((h): h is string => Boolean(h))
        : null;
    const data = payload.data as Array<{ x: number; y: number; value?: number }>;
    const rows: Row[] = data.map((r) => ({
      x: r.x,
      y: r.y,
      c: typeof r.value === 'number' ? r.value : undefined,
    }));
    this.applyRows(rows);
  }

  /** Shared ingestion tail: empty-check, color range, stats + render. */
  private applyRows(rows: Row[]) {
    if (rows.length < 2) {
      // A file with no usable points used to fail silently — the canvas just
      // stayed empty with no feedback, looking like a hung plugin.
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN'
          ? '文件中没有可用的数值点（至少需要 2 个）'
          : 'No numeric points found in file (need at least 2)',
      );
      return;
    }
    this.rows = rows;
    this.state.hasData = true;
    let cMin = Infinity;
    let cMax = -Infinity;
    for (const r of rows) {
      if (r.c !== undefined) {
        if (r.c < cMin) cMin = r.c;
        if (r.c > cMax) cMax = r.c;
      }
    }
    if (Number.isFinite(cMin)) {
      this.cMin = cMin;
      this.cMax = cMax;
    }
    this.api.reportDataScale(rows.length);
    this.draw();
    this.publishStats();
  }

  /**
   * Publish the bivariate summary (Pearson r + two-sided p, Spearman ρ,
   * OLS slope ± 95% CI, n) to the science strip. Suppressed below n = 3,
   * where no published statistic is defined.
   */
  private publishStats() {
    if (this.rows.length < 3) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const xs = this.rows.map((r) => r.x);
    const ys = this.rows.map((r) => r.y);
    const metrics: ScienceMetric[] = [];
    const zh = isZh(this.api);
    const pr = pearson(xs, ys);
    if (pr) {
      metrics.push({
        key: 'r',
        label: 'r',
        value: fmtMetric(pr.r),
        severity: 'info',
        hint: bi(this.api, 'Pearson correlation of (x, y).', 'x 与 y 的 Pearson 相关系数。'),
      });
      metrics.push({
        key: 'p_r',
        label: 'p(r)',
        value: fmtP(pr.p),
        severity: 'info',
        hint: bi(this.api, 'Two-sided p for r ≠ 0 (t approximation, df = n−2).', 'r ≠ 0 的双侧 p 值（t 分布近似，df = n−2）。'),
      });
    }
    const sp = spearman(xs, ys);
    if (sp) {
      metrics.push({
        key: 'rho',
        label: 'ρ',
        value: fmtMetric(sp.r),
        severity: 'info',
        hint: bi(this.api, 'Spearman rank correlation (monotonic association).', 'Spearman 秩相关系数（单调关联）。'),
      });
    }
    const fit = ols(xs, ys);
    if (fit) {
      const half = (fit.ci95[1]! - fit.ci95[0]!) / 2;
      metrics.push({
        key: 'slope',
        label: 'slope',
        value: pm(fit.slope, half),
        severity: 'info',
        hint: zh ? 'OLS 斜率 ± 95% 置信区间半宽（t 分布，df = n−2）。' : 'OLS slope ± half of the 95% CI (t, df = n−2).',
      });
    }
    metrics.push({ key: 'n', label: 'n', value: String(this.rows.length), severity: 'info' });
    setScienceOutputs(this.manifest.id, metrics);
  }

  /** Vector PlotSpec for Figure Studio — data series, not a canvas snapshot. */
  private figureSpec(): PlotSpec | null {
    if (this.rows.length === 0) return null;
    const step = Math.max(1, Math.ceil(this.rows.length / 20_000));
    const points = this.rows.filter((_, i) => i % step === 0).map((r) => ({ x: r.x, y: r.y }));
    if (points.length === 0) return null;
    const series: PlotSeries[] = [{
      name: this.headers?.[2] ?? 'value',
      kind: 'scatter',
      color: '#2dd4bf',
      points,
    }];
    if (this.state.showTrendline) {
      const fit = linearFit(this.rows);
      if (fit) {
        const xs = points.map((p) => p.x);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        series.push({
          name: 'OLS trend',
          kind: 'line',
          color: '#fbbf24',
          dash: [6, 4],
          points: [{ x: minX, y: fit.a + fit.b * minX }, { x: maxX, y: fit.a + fit.b * maxX }],
        });
      }
    }
    return {
      width: 336, height: 252,
      title: 'Scatter plot',
      xLabel: this.headers?.[0] ?? 'x',
      yLabel: this.headers?.[1] ?? 'y',
      grid: true,
      legend: series.length > 1,
      series,
    };
  }

  private async sendFigure(): Promise<void> {
    const spec = this.figureSpec();
    if (!spec) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载散点数据。' : 'Load scatter data first.');
      return;
    }
    await sendChartToFigure(
      this.api,
      spec,
      { zh: '散点图', en: 'Scatter Plot' },
      {
        zh: `散点图插件导出 ${this.rows.length} 个数据点${this.state.showTrendline ? '与最小二乘趋势线' : ''}。`,
        en: `Scatter plugin export of ${this.rows.length} points${this.state.showTrendline ? ' with an OLS trend line' : ''}.`,
      },
    );
  }

  /** Parse delimited numeric columns: x y [c]. Header lines and non-numeric
   *  tokens are skipped, but a leading non-numeric line is captured as the
   *  column names for axis titles. */
  private parse(text: string): Row[] {
    this.headers = extractHeaders(text);
    return parseScatter(text);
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

    if (!this.state.hasData || this.rows.length === 0) {
      clearScienceOutputs(this.manifest.id);
      this.drawEmpty(g, canvas);
      return;
    }

    // Bounds + margins for axes.
    const w = canvas.width;
    const h = canvas.height;
    // right: 30 (not 14) — the last x tick label is drawn centered on the
    // axis end, so a 4-char label like "19.0" needs ~2× its half-width of
    // room or it clips at the canvas edge.
    const margin = { left: 46, right: 30, top: 14, bottom: 34 };
    const plotW = w - margin.left - margin.right;
    const plotH = h - margin.top - margin.bottom;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const r of this.rows) {
      if (r.x < minX) minX = r.x;
      if (r.x > maxX) maxX = r.x;
      if (r.y < minY) minY = r.y;
      if (r.y > maxY) maxY = r.y;
    }
    const rangeX = maxX - minX || 1;
    const rangeY = maxY - minY || 1;
    const px = (v: number) => margin.left + ((v - minX) / rangeX) * plotW;
    const py = (v: number) => margin.top + (1 - (v - minY) / rangeY) * plotH;

    // Axes.
    g.strokeStyle = 'rgba(148, 163, 184, 0.5)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(margin.left, margin.top);
    g.lineTo(margin.left, h - margin.bottom);
    g.lineTo(w - margin.right, h - margin.bottom);
    g.stroke();
    g.fillStyle = 'rgba(148, 163, 184, 0.8)';
    g.font = `10px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'center';
    // Tick precision follows the STEP, not the magnitude: y ∈ [23.10, 23.20]
    // has ticks 0.025 apart and every magnitude-based formatter renders them
    // identically ("23.1"). decimals = ceil(-log10(step)).
    const fmtX = tickFormatter(rangeX / 4);
    const fmtY = tickFormatter(rangeY / 4);
    for (let k = 0; k <= 4; k += 1) {
      const t = k / 4;
      const xv = minX + rangeX * t;
      const yv = minY + rangeY * t;
      g.fillText(fmtX(xv), px(xv), h - margin.bottom + 14);
      g.fillText(fmtY(yv), margin.left - 8, py(yv) + 3);
    }

    // Axis titles: real column names when the data carried a header row,
    // generic x/y otherwise.
    const titleColor = 'rgba(226, 232, 240, 0.9)';
    const titleFont = `11px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    const xTitle = this.headers?.[0] ?? 'x';
    const yTitle = this.headers?.[1] ?? 'y';
    g.fillStyle = titleColor;
    g.font = titleFont;
    g.fillText(xTitle, margin.left + plotW / 2, h - 6);
    g.save();
    g.translate(12, margin.top + plotH / 2);
    g.rotate(-Math.PI / 2);
    g.fillText(yTitle, 0, 0);
    g.restore();

    // Points.
    const size = this.state.size;
    const span = Math.max(this.cMax - this.cMin, 1e-9);
    const step = Math.max(1, Math.floor(this.rows.length / 25_000));
    for (let i = 0; i < this.rows.length; i += step) {
      const r = this.rows[i];
      if (!r) continue;
      const cx = px(r.x);
      const cy = py(r.y);
      if (cx < margin.left || cx > w - margin.right || cy < margin.top || cy > h - margin.bottom) continue;
      if (this.state.colorBy === 'solid' || r.c === undefined) {
        g.fillStyle = '#2dd4bf';
      } else {
        const t = Math.max(0, Math.min(1, (r.c - this.cMin) / span));
        const c = ramp(t);
        g.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
      }
      g.fillRect(cx - size / 2, cy - size / 2, size, size);
    }

    // Optional least-squares trend line y = a + b*x.
    if (this.state.showTrendline) {
      const fit = linearFit(this.rows);
      if (fit) {
        g.strokeStyle = '#fbbf24';
        g.lineWidth = 1.5;
        g.setLineDash([6, 4]);
        g.beginPath();
        g.moveTo(px(minX), py(fit.a + fit.b * minX));
        g.lineTo(px(maxX), py(fit.a + fit.b * maxX));
        g.stroke();
        g.setLineDash([]);
      }
    }
  }

  private drawEmpty(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement) {
    g.fillStyle = 'rgba(150, 165, 185, 0.85)';
    g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'center';
    const msg =
      this.api.locale === 'zh-CN'
        ? '未加载散点数据 — 拖入 .dat/.csv 文件或从「示例数据」加载'
        : 'No scatter data — drop a .dat/.csv file or load sample data';
    g.fillText(msg, canvas.width / 2, canvas.height / 2);
  }
}

/**
 * Parse delimited numeric columns: `x y [c]`. Header lines and non-numeric
 * tokens are skipped. Exported for unit tests.
 */
export function parseScatter(text: string): Row[] {
  const rows: Row[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (rows.length >= MAX_POINTS) break;
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Drop empty tokens so a trailing delimiter — schema-mapped CSVs emit an
    // empty optional column as `0.00,101.4,` — never poisons the row.
    const parts = trimmed.split(/[\s,]+/).filter((s) => s !== '');
    const nums = parts.map(Number);
    if (nums.length < 2 || !Number.isFinite(nums[0]!) || !Number.isFinite(nums[1]!)) continue;
    rows.push({
      x: nums[0]!,
      y: nums[1]!,
      c: nums[2] !== undefined && Number.isFinite(nums[2]!) ? nums[2]! : undefined,
    });
  }
  return rows;
}

/**
 * Capture axis titles from the first line when it is a header row: a
 * non-empty line whose tokens are all non-numeric (e.g. `time_s displacement_m`).
 * Returns null when the file starts directly with numbers.
 */
export function extractHeaders(text: string): string[] | null {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/[\s,]+/).filter(Boolean);
    if (parts.length < 2) return null;
    return parts.every((p) => !Number.isFinite(parseFloat(p))) ? parts : null;
  }
  return null;
}

/** Ordinary least-squares fit y = a + b*x. Null when x is degenerate. */
function linearFit(points: Array<{ x: number; y: number }>): { a: number; b: number } | null {
  const n = points.length;
  if (n < 2) return null;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
    sxx += p.x * p.x;
    sxy += p.x * p.y;
  }
  const den = n * sxx - sx * sx;
  if (den === 0) return null;
  const b = (n * sxy - sx * sy) / den;
  const a = (sy - b * sx) / n;
  return { a, b };
}

/** teal → amber ramp for the value channel. */
function ramp(t: number): [number, number, number] {
  const a: [number, number, number] = [45, 212, 191];
  const b: [number, number, number] = [251, 191, 36];
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

/** Tick labels whose precision follows the tick STEP, not the magnitude:
 *  y ∈ [23.10, 23.20] has ticks 0.025 apart and any magnitude-based
 *  formatter renders them all as "23.1". decimals = ceil(-log10(step)). */
function tickFormatter(step: number): (v: number) => string {
  const s = Math.abs(step) || 1;
  if (s >= 1e6) return (v) => `${(v / 1e6).toFixed(1)}M`;
  if (s >= 1e4) return (v) => `${(v / 1e3).toFixed(1)}k`;
  const decimals = Math.min(6, Math.max(0, Math.ceil(-Math.log10(s))));
  return (v) => v.toFixed(decimals);
}

export default function createScatterPlugin(): Plugin {
  return new ScatterPlugin();
}
