// ==========================================================================
// Example plugin: Box Plot (箱线图)
//
// Renders box-and-whisker plots for grouped numeric data. Accepts CSV with
// "group,value" per line or multi-column numeric CSV (one box per column).
// ==========================================================================

import type {
  ParamDefinition,
  Plugin,
  PluginApi,
  ContainerCapabilities,
} from '@ergalics/plugin-sdk';
import {
  actionButton,
  actionFired,
  exportRowsCsv,
} from '@ergalics/plugin-sdk/tools';
import { setScienceOutputs, clearScienceOutputs, fmtMetric, type ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import { boxPlotSpec, type GroupSample } from '@ergalics/plugin-sdk/plot';
import { kruskalWallis, bi, fmtP } from '../../shared/chartStats';
import { figureActionButton, figureActionFired, sendChartToFigure } from '../shared/figure';

export { boxPlotManifest } from './manifest';
import { boxPlotManifest } from './manifest';

interface BoxStats {
  name: string;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  mean: number;
  n: number;
  outliers: number[];
  /** Raw values retained so the Kruskal-Wallis test can run across groups. */
  values?: number[];
}

interface State {
  showOutliers: boolean;
  showMean: boolean;
  hasData: boolean;
}

const MAX_POINTS = 50_000;
const COLORS = ['#60a5fa', '#f472b6', '#34d399', '#fbbf24', '#a78bfa', '#fb7185', '#22d3ee', '#c084fc'];

export class BoxPlotPlugin implements Plugin {
  readonly manifest = boxPlotManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private boxes: BoxStats[] = [];
  private state: State = { showOutliers: true, showMean: false, hasData: false };

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.ctx = null;
    this.boxes = [];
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
    if (typeof params.showOutliers === 'boolean') this.state.showOutliers = params.showOutliers;
    if (typeof params.showMean === 'boolean') this.state.showMean = params.showMean;

    if (actionFired(params, 'exportCsv')) this.exportCsv();
    if (figureActionFired(params)) void this.sendFigure();
    this.draw();
  }

  getParams(): ParamDefinition[] {
    return [
      {
        key: 'showOutliers',
        label: 'Show Outliers',
        labelI18n: { 'zh-CN': '显示离群点', 'en-US': 'Show Outliers' },
        type: 'checkbox',
        value: this.state.showOutliers,
      },
      {
        key: 'showMean',
        label: 'Show Mean',
        labelI18n: { 'zh-CN': '显示均值', 'en-US': 'Show Mean' },
        type: 'checkbox',
        value: this.state.showMean,
      },
      actionButton('exportCsv', 'Export CSV', '导出 CSV'),
      figureActionButton(),
    ];
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  async loadData(file: File) {
    const text = await file.text();
    const boxes = parseBoxData(text);
    if (boxes.length === 0) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN'
          ? '未找到有效的数值数据'
          : 'No valid numeric data found',
      );
      return;
    }
    this.boxes = boxes;
    this.state.hasData = true;
    let total = 0;
    for (const b of boxes) total += (b.outliers.length || 0) + 5;
    this.api.reportDataScale(total);
    this.draw();
    this.publishStats();
  }

  /**
   * Publish per-group five-number summaries (n, median, Q1/Q3 via the IQR
   * chip, Tukey outlier count; capped at 6 groups to keep the strip
   * readable) plus the Kruskal-Wallis H test across groups when ≥ 2 groups.
   */
  private publishStats() {
    if (this.boxes.length === 0) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const metrics: ScienceMetric[] = [];
    let nTotal = 0;
    let outTotal = 0;
    for (const b of this.boxes) {
      nTotal += b.n;
      outTotal += b.outliers.length;
    }
    const detail = this.boxes.slice(0, 6);
    for (const b of detail) {
      const shortName = b.name.length > 8 ? `${b.name.slice(0, 8)}…` : b.name;
      metrics.push({ key: `n:${b.name}`, label: `n:${shortName}`, value: String(b.n), severity: 'info' });
      metrics.push({
        key: `med:${b.name}`,
        label: `med:${shortName}`,
        value: fmtMetric(b.median),
        severity: 'info',
      });
      metrics.push({
        key: `iqr:${b.name}`,
        label: `IQR:${shortName}`,
        value: fmtMetric(b.q3 - b.q1),
        severity: 'info',
        hint: bi(this.api, `Q1 = ${fmtMetric(b.q1)}, Q3 = ${fmtMetric(b.q3)}.`, `Q1 = ${fmtMetric(b.q1)}，Q3 = ${fmtMetric(b.q3)}。`),
      });
      metrics.push({
        key: `out:${b.name}`,
        label: `out:${shortName}`,
        value: String(b.outliers.length),
        severity: b.outliers.length > 0 ? 'warn' : 'ok',
        hint: bi(this.api, 'Tukey fence outliers (1.5·IQR beyond the box).', 'Tukey 围栏离群点数（超出箱体 1.5·IQR）。'),
      });
    }
    const kw = kruskalWallis(
      this.boxes
        .map((b) => b.values ?? [])
        .filter((vals) => vals.length > 0),
    );
    if (kw) {
      metrics.push({
        key: 'kwH',
        label: 'H',
        value: fmtMetric(kw.h),
        severity: kw.p < 0.05 ? 'warn' : 'ok',
        hint: bi(
          this.api,
          `Kruskal-Wallis H across ${kw.df + 1} groups (χ² approximation, df = ${kw.df}).`,
          `${kw.df + 1} 组间的 Kruskal-Wallis H（χ² 近似，df = ${kw.df}）。`,
        ),
      });
      metrics.push({
        key: 'kwP',
        label: 'p(H)',
        value: fmtP(kw.p),
        severity: kw.p < 0.05 ? 'warn' : 'ok',
        hint: bi(this.api, 'Two-sided p: at least one group tends to differ.', '双侧 p 值：至少有一组分布趋于不同。'),
      });
    }
    metrics.push({
      key: 'outTotal',
      label: 'outΣ',
      value: String(outTotal),
      severity: outTotal > 0 ? 'warn' : 'ok',
    });
    metrics.push({ key: 'n', label: 'n', value: String(nTotal), severity: 'info' });
    setScienceOutputs(this.manifest.id, metrics);
  }

  private figureSpec() {
    if (!this.state.hasData || this.boxes.length === 0) return null;
    // `values` is retained on parsed groups; when the source only supplied
    // summaries we synthesize the five-number summary so the shared Tukey
    // adapter can still emit a valid vector box.
    const groups: GroupSample[] = this.boxes.map((b) => ({
      name: b.name,
      values: b.values?.length
        ? b.values
        : [b.min, b.q1, b.median, b.q3, b.max, ...b.outliers],
    }));
    const spec = boxPlotSpec(groups, { title: 'Box plot', yLabel: 'value' });
    spec.legend = groups.length <= 6;
    if (!this.state.showOutliers) spec.series = spec.series.filter((s) => !s.name.includes('outlier'));
    if (this.state.showMean) {
      spec.series.push({
        name: 'mean', kind: 'scatter', color: '#fbbf24',
        points: this.boxes.map((b, i) => ({ x: i, y: b.mean })),
      });
    }
    return spec;
  }

  private async sendFigure(): Promise<void> {
    const spec = this.figureSpec();
    if (!spec) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载分组数据。' : 'Load grouped data first.');
      return;
    }
    await sendChartToFigure(
      this.api,
      spec,
      { zh: '箱线图', en: 'Box Plot' },
      {
        zh: `箱线图插件导出 ${this.boxes.length} 个分组的 Tukey 箱体、须线与${this.state.showOutliers ? '离群点' : '离群点（已隐藏）'}${this.state.showMean ? '及均值标记' : ''}。`,
        en: `Box-plot plugin export of Tukey boxes and whiskers for ${this.boxes.length} groups${this.state.showOutliers ? ' with outliers' : ' (outliers hidden)'}${this.state.showMean ? ' and mean markers' : ''}.`,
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

    if (!this.state.hasData || this.boxes.length === 0) {
      clearScienceOutputs(this.manifest.id);
      this.drawEmpty(g, canvas);
      return;
    }

    const w = canvas.width;
    const h = canvas.height;
    const margin = { left: 50, right: 14, top: 14, bottom: 40 };
    const plotW = w - margin.left - margin.right;
    const plotH = h - margin.top - margin.bottom;
    const font = `10px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;

    let minVal = Infinity;
    let maxVal = -Infinity;
    for (const b of this.boxes) {
      if (b.min < minVal) minVal = b.min;
      if (b.max > maxVal) maxVal = b.max;
      for (const o of b.outliers) {
        if (o < minVal) minVal = o;
        if (o > maxVal) maxVal = o;
      }
    }
    const span = maxVal - minVal || 1;
    minVal -= span * 0.05;
    maxVal += span * 0.05;
    const range = maxVal - minVal;
    const py = (v: number) => margin.top + (1 - (v - minVal) / range) * plotH;

    // Grid + y labels
    g.strokeStyle = 'rgba(148, 163, 184, 0.15)';
    g.lineWidth = 1;
    g.fillStyle = 'rgba(148, 163, 184, 0.7)';
    g.font = font;
    g.textAlign = 'right';
    for (let k = 0; k <= 4; k += 1) {
      const t = k / 4;
      const v = minVal + range * t;
      const y = py(v);
      g.beginPath();
      g.moveTo(margin.left, y);
      g.lineTo(w - margin.right, y);
      g.stroke();
      g.fillText(short(v), margin.left - 6, y + 3);
    }

    const n = this.boxes.length;
    const slotW = plotW / n;
    for (let i = 0; i < n; i += 1) {
      const box = this.boxes[i]!;
      const color = COLORS[i % COLORS.length]!;
      const centerX = margin.left + i * slotW + slotW / 2;
      const boxW = Math.min(44, slotW * 0.6);

      // Whiskers (min → q1, q3 → max)
      g.strokeStyle = color;
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(centerX, py(box.min));
      g.lineTo(centerX, py(box.q1));
      g.moveTo(centerX, py(box.q3));
      g.lineTo(centerX, py(box.max));
      g.stroke();

      // Whisker caps
      g.beginPath();
      g.moveTo(centerX - boxW / 3, py(box.min));
      g.lineTo(centerX + boxW / 3, py(box.min));
      g.moveTo(centerX - boxW / 3, py(box.max));
      g.lineTo(centerX + boxW / 3, py(box.max));
      g.stroke();

      // Box (q1 → q3)
      const y1 = py(box.q3);
      const y2 = py(box.q1);
      g.fillStyle = color + '40';
      g.fillRect(centerX - boxW / 2, y1, boxW, y2 - y1);
      g.strokeRect(centerX - boxW / 2, y1, boxW, y2 - y1);

      // Median
      g.beginPath();
      g.moveTo(centerX - boxW / 2, py(box.median));
      g.lineTo(centerX + boxW / 2, py(box.median));
      g.lineWidth = 2;
      g.stroke();
      g.lineWidth = 1.5;

      // Outliers
      if (this.state.showOutliers) {
        g.fillStyle = color;
        for (const o of box.outliers) {
          g.beginPath();
          g.arc(centerX, py(o), 2, 0, Math.PI * 2);
          g.fill();
        }
      }

      // Mean marker (diamond).
      if (this.state.showMean) {
        const my = py(box.mean);
        const r = 4;
        g.beginPath();
        g.moveTo(centerX, my - r);
        g.lineTo(centerX + r, my);
        g.lineTo(centerX, my + r);
        g.lineTo(centerX - r, my);
        g.closePath();
        g.fillStyle = '#f8fafc';
        g.fill();
        g.strokeStyle = color;
        g.lineWidth = 1.5;
        g.stroke();
      }

      // Label
      g.fillStyle = 'rgba(200, 214, 228, 0.85)';
      g.font = font;
      g.textAlign = 'center';
      g.fillText(box.name.slice(0, 10), centerX, h - margin.bottom + 14);
    }
  }

  private drawEmpty(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement) {
    g.fillStyle = 'rgba(150, 165, 185, 0.85)';
    g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'center';
    const msg =
      this.api.locale === 'zh-CN'
        ? '未加载箱线图数据 — 拖入 .csv 文件'
        : 'No box data — drop a .csv file';
    g.fillText(msg, canvas.width / 2, canvas.height / 2);
  }

  private exportCsv() {
    const rows = this.boxes.map((b) => [b.name, b.min, b.q1, b.median, b.q3, b.max, b.n]);
    exportRowsCsv(this.api, 'box-plot', ['name', 'min', 'q1', 'median', 'q3', 'max', 'n'], rows);
  }
}

/** Compute box statistics from a sorted array. */
function stats(values: number[]): { min: number; q1: number; median: number; q3: number; max: number; mean: number; n: number; outliers: number[] } {
  const sorted = [...values].sort((a, b) => a - b);
  const q = (p: number) => {
    const idx = (sorted.length - 1) * p;
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    return (sorted[lo]! + sorted[hi]!) / 2;
  };
  const q1 = q(0.25);
  const median = q(0.5);
  const q3 = q(0.75);
  const iqr = q3 - q1;
  const loFence = q1 - 1.5 * iqr;
  const hiFence = q3 + 1.5 * iqr;
  const inliers = sorted.filter((v) => v >= loFence && v <= hiFence);
  const outliers = sorted.filter((v) => v < loFence || v > hiFence);
  let sum = 0;
  for (const v of sorted) sum += v;
  return {
    min: inliers[0] ?? sorted[0]!,
    q1,
    median,
    q3,
    max: inliers[inliers.length - 1] ?? sorted[sorted.length - 1]!,
    mean: sum / sorted.length,
    n: sorted.length,
    outliers,
  };
}

/** Parse grouped CSV (`group,value`) or multi-column numeric CSV into boxes. */
export function parseBoxData(text: string): BoxStats[] {
  const lines = text.trim().split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];

  // Detect: first line with a non-numeric first token → grouped format.
  const firstTokens = lines[0]!.trim().split(/[\s,]+/);
  const firstNumeric = Number.isFinite(Number(firstTokens[0]));
  const sep = lines[0]!.includes(',') ? ',' : /\s+/;

  if (!firstNumeric) {
    // Grouped: group,value[,value...]. Line 0 is only a header when its value
    // columns are non-numeric too — otherwise it is the first data row
    // (e.g. `A,1.5`) and starting the loop at 1 silently dropped it.
    const restHasNumeric = firstTokens.slice(1).some((t) => Number.isFinite(Number(t)));
    const start = restHasNumeric ? 0 : 1;
    const groups = new Map<string, number[]>();
    let count = 0;
    for (let i = start; i < lines.length; i += 1) {
      if (count >= MAX_POINTS) break;
      const parts = lines[i]!.split(sep).map((p) => p.trim());
      if (parts.length < 2) continue;
      const group = parts[0]!;
      const vals = parts.slice(1).map((p) => Number(p)).filter(Number.isFinite);
      if (!group || vals.length === 0) continue;
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group)!.push(...vals);
      count += vals.length;
    }
    return Array.from(groups.entries()).map(([name, values]) => ({
      name,
      ...stats(values),
      values,
    }));
  }

  // Multi-column numeric: one box per column (header row optional).
  const hasHeader = lines[0]!.split(sep).some((t) => !Number.isFinite(Number(t)));
  const header = hasHeader ? lines[0]!.split(sep).map((t) => t.trim()) : null;
  const dataStart = hasHeader ? 1 : 0;
  const columns: number[][] = [];
  for (let i = dataStart; i < lines.length; i += 1) {
    const nums = lines[i]!.split(sep).map((p) => Number(p));
    if (nums.some((n) => !Number.isFinite(n))) continue;
    for (let c = 0; c < nums.length; c += 1) {
      (columns[c] ??= []).push(nums[c]!);
    }
  }
  return columns
    .filter((c) => c.length > 0)
    .map((values, i) => ({
      name: header?.[i] ?? `col${i + 1}`,
      ...stats(values),
      values,
    }));
}

function short(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}k`;
  if (a >= 100) return Number.isInteger(v) ? v.toFixed(0) : v.toPrecision(4);
  if (a >= 1) return v.toFixed(1);
  return v.toFixed(2);
}

export default function createBoxPlotPlugin(): Plugin {
  return new BoxPlotPlugin();
}
