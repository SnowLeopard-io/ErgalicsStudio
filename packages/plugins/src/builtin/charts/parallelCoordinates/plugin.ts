// ==========================================================================
// Example plugin: Parallel Coordinates (平行坐标图) — research-grade
//
// Multi-variate rows as one polyline across parallel vertical axes. The
// standardisation (z-score / min-max / robust / none), the missing-value
// policy (drop / interpolate / flag) and the axis order are explicit; the
// strip publishes the per-column summaries, the strongest correlation pair and
// the axis-order fingerprint, and the standardised table exports as CSV.
// ==========================================================================

import type {
  ParamDefinition,
  Plugin,
  PluginApi,
  ContainerCapabilities,
} from '@ergalics/plugin-sdk';
import type { PlotSpec } from '@ergalics/plugin-sdk/plot';
import { actionButton, actionFired, exportRowsCsv } from '@ergalics/plugin-sdk/tools';
import { setScienceOutputs, clearScienceOutputs, fmtMetric, type ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import { bi } from '../../shared/chartStats';
import { dataFingerprint, isMissingToken, readNumericToken, readSeed, seedParam, clampNumber } from '../../shared/chartResearch';
import { figureActionButton, figureActionFired, sendChartToFigure } from '../shared/figure';
import {
  axisOrderFingerprint,
  columnStats,
  correlationMatrix,
  normalizeMatrix,
  resolveAxisOrder,
  summariseColumns,
  type MissingPolicy,
  type Normalize,
} from './stats';

export { parallelCoordinatesManifest } from './manifest';
import { parallelCoordinatesManifest } from './manifest';

interface State {
  opacity: number;
  showLabels: boolean;
  normalize: Normalize;
  missingPolicy: MissingPolicy;
  axisOrder: string;
  seed: number;
  hasData: boolean;
}

const MAX_ROWS = 20_000;
const MAX_VECTOR_ROWS = 200;

export class ParallelCoordinatesPlugin implements Plugin {
  readonly manifest = parallelCoordinatesManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private columns: string[] = [];
  private rows: number[][] = [];
  private categories: string[] = [];
  private source = '';
  private state: State = {
    opacity: 0.25,
    showLabels: true,
    normalize: 'minmax',
    missingPolicy: 'drop',
    axisOrder: '',
    seed: 42,
    hasData: false,
  };
  private normalized: number[][] = [];
  private dropped = 0;
  private missing = 0;
  private interpolated = 0;
  private correlations: number[][] = [];

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.ctx = null;
    this.rows = [];
    this.normalized = [];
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
    if (params.opacity !== undefined) this.state.opacity = clampNumber(params.opacity, 0.05, 1, this.state.opacity);
    if (typeof params.showLabels === 'boolean') this.state.showLabels = params.showLabels;
    if (params.normalize === 'zscore' || params.normalize === 'minmax' || params.normalize === 'robust' || params.normalize === 'none') {
      this.state.normalize = params.normalize;
    }
    if (params.missingPolicy === 'drop' || params.missingPolicy === 'interpolate' || params.missingPolicy === 'flag') {
      this.state.missingPolicy = params.missingPolicy;
    }
    if (typeof params.axisOrder === 'string') this.state.axisOrder = params.axisOrder;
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
        label: 'Standardisation',
        labelI18n: { 'zh-CN': '标准化', 'en-US': 'Standardisation' },
        type: 'select',
        value: this.state.normalize,
        options: [
          option('minmax', 'Min–max', '最小–最大'),
          option('zscore', 'z-score', 'z-score'),
          option('robust', 'Robust (median / IQR)', '稳健（中位数 / IQR）'),
          option('none', 'None', '不标准化'),
        ],
        hint: zh
          ? 'z-score 后每列均值为 0、标准差为 1；稳健标准化以中位数与 IQR 为中心和尺度。'
          : 'After the z-score each column has mean 0 and SD 1; the robust rule centres and scales on the median and IQR.',
      },
      {
        key: 'missingPolicy',
        label: 'Missing Values',
        labelI18n: { 'zh-CN': '缺失值策略', 'en-US': 'Missing Values' },
        type: 'select',
        value: this.state.missingPolicy,
        options: [
          option('drop', 'Drop the row', '删除整行'),
          option('interpolate', 'Interpolate along the row', '沿该行插值'),
          option('flag', 'Keep the gap', '保留缺口'),
        ],
        hint: zh
          ? '插值在该行相邻的已知值之间线性进行；保留缺口时折线在缺失处断开。'
          : 'Interpolation runs linearly between the finite values of that row; keeping the gap breaks the polyline there.',
      },
      {
        key: 'axisOrder',
        label: 'Axis Order',
        labelI18n: { 'zh-CN': '轴顺序', 'en-US': 'Axis Order' },
        type: 'text',
        value: this.state.axisOrder,
        hint: zh
          ? '逗号分隔的列名或 1 起的序号；未列出的列按原顺序补在后面。'
          : 'Comma-separated column names or 1-based indices; unlisted columns follow in their original order.',
      },
      {
        key: 'opacity',
        label: 'Line Opacity',
        labelI18n: { 'zh-CN': '线透明度', 'en-US': 'Line Opacity' },
        type: 'range',
        min: 0.05,
        max: 1,
        step: 0.05,
        value: this.state.opacity,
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
    const { columns, rows, categories } = parseParallel(text);
    if (columns.length < 2 || rows.length === 0) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN'
          ? '需要至少 2 个数值列和 1 行数据'
          : 'Need at least 2 numeric columns and 1 row',
      );
      return;
    }
    this.source = text;
    this.columns = columns;
    this.rows = rows;
    this.categories = categories;
    this.state.hasData = true;
    this.api.reportDataScale(rows.length);
    this.refresh();
  }

  /** Standardise, correlate, draw and publish. */
  private refresh(): void {
    if (!this.state.hasData) {
      this.normalized = [];
      this.draw();
      this.publish();
      return;
    }
    const width = this.columns.length;
    const result = normalizeMatrix(this.rows, width, this.state.normalize, this.state.missingPolicy);
    this.normalized = result.rows;
    this.dropped = result.dropped;
    this.missing = result.missing;
    this.interpolated = result.interpolated;
    this.correlations = correlationMatrix(this.normalized, width);
    this.draw();
    this.publish();
  }

  private order(): number[] {
    return resolveAxisOrder(this.state.axisOrder, this.columns);
  }

  private publish(): void {
    if (!this.state.hasData || this.columns.length === 0) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const s = this.state;
    const width = this.columns.length;
    const stats = summariseColumns(this.normalized, width);
    const order = this.order();
    const metrics: ScienceMetric[] = [];
    const push = (key: string, label: string, value: string, severity: ScienceMetric['severity'], hint?: string) =>
      metrics.push({ key, label, value, severity, ...(hint ? { hint } : {}) });
    push('n', 'n', String(this.normalized.length), 'info', bi(api, 'Rows used after the missing-value policy.', '应用缺失值策略后参与绘制的行数。'));
    push('columns', 'columns', String(width), 'info');
    if (this.missing > 0) {
      push(
        'missingCount',
        'missing',
        String(this.missing),
        'warn',
        bi(api, `${this.dropped} rows dropped, ${this.interpolated} cells interpolated.`, `删除 ${this.dropped} 行，插值 ${this.interpolated} 个单元格。`),
      );
    }
    const constant = stats.filter((stat) => stat.constant).length;
    if (constant > 0) {
      push('constantColumns', 'constant', String(constant), 'warn', bi(api, 'Constant columns carry no information after standardisation.', '常数列标准化后不含信息。'));
    }
    this.columns.forEach((column, c) => {
      const stat = stats[c]!;
      push(`mean:${column}`, `μ ${column}`, fmtMetric(stat.mean), 'info');
      push(`sd:${column}`, `s ${column}`, fmtMetric(stat.sd), 'info');
    });
    if (width >= 2) {
      let best = { a: '', b: '', r: 0 };
      let strong = 0;
      for (let a = 0; a < width; a += 1) {
        for (let b = a + 1; b < width; b += 1) {
          const r = this.correlations[a]?.[b] ?? Number.NaN;
          if (!Number.isFinite(r)) continue;
          if (Math.abs(r) > 0.7) strong += 1;
          if (Math.abs(r) > Math.abs(best.r)) best = { a: this.columns[a]!, b: this.columns[b]!, r };
        }
      }
      if (best.a) {
        push('strongestCorrelation', 'max |r|', `${fmtMetric(best.r)} (${best.a} · ${best.b})`, 'info', bi(api, 'Largest pairwise Pearson correlation.', '最大的两两 Pearson 相关系数。'));
      }
      push('strongPairs', '|r|>0.7', String(strong), 'info');
    }
    push('normalize', 'standardisation', s.normalize, 'info');
    push('missingPolicy', 'missing', s.missingPolicy, 'info');
    push('axisOrder', 'axis order', order.map((c) => this.columns[c] ?? '').join(' → '), 'info');
    push('axisOrderFingerprint', 'order fingerprint', axisOrderFingerprint(order, this.columns), 'info', bi(api, 'Hash of the displayed axis order.', '显示轴顺序的哈希。'));
    push('seed', 'seed', String(s.seed), 'info', bi(api, 'Recorded with the parameters; the computation is deterministic.', '随参数记录；计算是确定性的。'));
    push('dataHash', 'data fingerprint', dataFingerprint(this.source), 'info', bi(api, 'FNV-1a ×2 of the source text.', '源文本的双重 FNV-1a 指纹。'));
    setScienceOutputs(this.manifest.id, metrics);
  }

  private exportCsv() {
    if (!this.state.hasData || this.normalized.length === 0) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载多列数据。' : 'Load multi-column data first.');
      return;
    }
    const order = this.order();
    const header = ['row', ...order.map((c) => this.columns[c] ?? ''), 'category'];
    const rows = this.normalized.map((row, r) => [
      r + 1,
      ...order.map((c) => (Number.isFinite(row[c]) ? row[c]! : '')),
      this.categories[r] ?? '',
    ]);
    exportRowsCsv(this.api, 'parallel-coordinates', header, rows);
  }

  /** Every row becomes a standardised polyline; category colours persist. */
  private figureSpec(): PlotSpec | null {
    if (!this.state.hasData || this.normalized.length === 0) return null;
    const order = this.order();
    const colours = ['#2dd4bf', '#fbbf24', '#60a5fa', '#a78bfa', '#f472b6', '#34d399'];
    const categoryColours = new Map<string, string>();
    const step = Math.max(1, Math.ceil(this.normalized.length / MAX_VECTOR_ROWS));
    const series: PlotSpec['series'] = [];
    this.normalized.forEach((row, i) => {
      if (i % step !== 0) return;
      const category = this.categories[i] ?? '';
      if (category && !categoryColours.has(category)) {
        categoryColours.set(category, colours[categoryColours.size % colours.length]!);
      }
      const points = order.map((c, position) => ({
        x: position,
        y: Number.isFinite(row[c]) ? row[c]! : 0,
      }));
      series.push({
        name: category || `row ${i + 1}`,
        kind: 'line',
        color: category ? categoryColours.get(category)! : '#64748b',
        points,
      });
    });
    const spec: PlotSpec = {
      width: 336,
      height: 252,
      title: 'Parallel coordinates',
      yLabel: `${this.state.normalize} standardised`,
      legend: categoryColours.size > 1 && categoryColours.size <= 8,
      series,
    };
    spec.xTicksOverride = order.map((c, position) => ({
      pos: position,
      label: this.state.showLabels ? this.columns[c] ?? '' : '',
    }));
    return spec;
  }

  private async sendFigure(): Promise<void> {
    const spec = this.figureSpec();
    if (!spec) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载多列数据。' : 'Load multi-column data first.');
      return;
    }
    await sendChartToFigure(
      this.api,
      spec,
      { zh: '平行坐标图', en: 'Parallel Coordinates' },
      {
        zh: `平行坐标图插件导出 ${spec.series.length} 条（最多 ${MAX_VECTOR_ROWS} 条）${this.state.normalize} 标准化折线，轴顺序按当前设置。`,
        en: `Parallel-coordinates plugin export of ${spec.series.length} ${this.state.normalize}-standardised polylines (cap ${MAX_VECTOR_ROWS}), in the current axis order.`,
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

    if (!this.state.hasData || this.normalized.length === 0) {
      this.drawEmpty(g, canvas);
      return;
    }

    const w = canvas.width;
    const h = canvas.height;
    const margin = { left: 30, right: 30, top: 20, bottom: 20 };
    const plotW = w - margin.left - margin.right;
    const plotH = h - margin.top - margin.bottom;
    const order = this.order();
    const n = order.length;
    // The standardised values share one vertical scale.
    let lo = Infinity;
    let hi = -Infinity;
    for (const row of this.normalized) {
      for (const c of order) {
        const value = row[c];
        if (!Number.isFinite(value)) continue;
        if (value! < lo) lo = value!;
        if (value! > hi) hi = value!;
      }
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
      lo = 0;
      hi = 1;
    }
    if (hi === lo) hi = lo + 1;
    const xOf = (position: number): number =>
      n === 1 ? margin.left + plotW / 2 : margin.left + (position / (n - 1)) * plotW;
    const yOf = (value: number): number => margin.top + (1 - (value - lo) / (hi - lo)) * plotH;

    // Axes and labels.
    const font = `10px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    g.lineWidth = 1;
    order.forEach((c, position) => {
      const x = xOf(position);
      g.beginPath();
      g.moveTo(x, margin.top);
      g.lineTo(x, margin.top + plotH);
      g.stroke();
      if (this.state.showLabels) {
        g.fillStyle = 'rgba(200, 214, 228, 0.85)';
        g.font = font;
        g.textAlign = 'center';
        g.fillText((this.columns[c] ?? '').slice(0, 12), x, margin.top + plotH + 14);
      }
    });

    // Category colours.
    const categories = new Set(this.categories.filter(Boolean));
    const categoryIndex = new Map<string, number>();
    let ci = 0;
    for (const category of categories) categoryIndex.set(category, ci++);
    const hasCategory = categoryIndex.size > 0;

    // Polylines; a missing cell starts a new subpath when the gap is kept.
    this.normalized.forEach((row, r) => {
      const category = this.categories[r];
      if (hasCategory && category) {
        const color = palette(categoryIndex.get(category)!);
        g.strokeStyle = `rgba(${color[0]},${color[1]},${color[2]},${Math.min(1, this.state.opacity + 0.15)})`;
      } else {
        g.strokeStyle = `rgba(45, 212, 191, ${this.state.opacity})`;
      }
      g.beginPath();
      let started = false;
      order.forEach((c, position) => {
        const value = row[c];
        if (!Number.isFinite(value)) {
          started = false;
          return;
        }
        const x = xOf(position);
        const y = yOf(value!);
        if (!started) {
          g.moveTo(x, y);
          started = true;
        } else {
          g.lineTo(x, y);
        }
      });
      g.stroke();
    });

    if (hasCategory) {
      let lx = margin.left;
      g.font = font;
      for (const [category, index] of categoryIndex) {
        const color = palette(index);
        g.fillStyle = `rgb(${color[0]},${color[1]},${color[2]})`;
        g.fillRect(lx, 4, 8, 8);
        g.fillStyle = 'rgba(200, 214, 228, 0.85)';
        g.textAlign = 'left';
        g.fillText(category.slice(0, 10), lx + 11, 11);
        lx += 23 + category.slice(0, 10).length * 6;
        if (lx > w - margin.right) break;
      }
    }
  }

  private drawEmpty(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement) {
    g.fillStyle = 'rgba(150, 165, 185, 0.85)';
    g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'center';
    const msg =
      this.api.locale === 'zh-CN'
        ? '未加载平行坐标数据 — 拖入多列 .csv 文件'
        : 'No parallel data — drop a multi-column .csv';
    g.fillText(msg, canvas.width / 2, canvas.height / 2);
  }
}

/** Distinct categorical palette. */
function palette(i: number): [number, number, number] {
  const colors: [number, number, number][] = [
    [96, 165, 250],
    [244, 114, 182],
    [52, 211, 153],
    [251, 191, 36],
    [167, 139, 250],
    [251, 113, 133],
  ];
  return colors[i % colors.length]!;
}

/**
 * Parse multi-column CSV. The last column is treated as a categorical colour
 * column when it is non-numeric; missing markers become NaN (counted by the
 * missing-value policy), and rows with no finite value at all are skipped.
 */
export function parseParallel(text: string): {
  columns: string[];
  rows: number[][];
  categories: string[];
} {
  const lines = text.trim().split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) return { columns: [], rows: [], categories: [] };

  const sep = lines[0]!.includes(',') ? ',' : /\s+/;
  const headerTokens = lines[0]!.split(sep).map((token) => token.trim());
  const sampleRows = lines.slice(1, Math.min(8, lines.length)).map((line) => line.split(sep).map((token) => token.trim()));
  const width = Math.max(headerTokens.length, ...sampleRows.map((row) => row.length));
  // A column is numeric when every non-missing sample cell parses as a number.
  const numericFlags: boolean[] = [];
  for (let c = 0; c < width; c += 1) {
    numericFlags[c] = sampleRows.every((row) => {
      const token = row[c];
      if (token === undefined || token === '') return true;
      return isMissingToken(token) || readNumericToken(token) !== null;
    });
  }
  const hasHeader = headerTokens.some((token) => !isMissingToken(token) && readNumericToken(token) === null);
  const dataStart = hasHeader ? 1 : 0;

  let colorCol = -1;
  for (let c = width - 1; c >= 0; c -= 1) {
    if (!numericFlags[c]) {
      colorCol = c;
      break;
    }
  }
  const numericCols: number[] = [];
  for (let c = 0; c < width; c += 1) {
    if (c !== colorCol && numericFlags[c]) numericCols.push(c);
  }
  if (numericCols.length < 2) {
    numericCols.length = 0;
    for (let c = 0; c < width; c += 1) numericCols.push(c);
    colorCol = -1;
  }

  const columns = numericCols.map((c) => headerTokens[c] ?? `col${c + 1}`);
  const rows: number[][] = [];
  const categories: string[] = [];
  for (let i = dataStart; i < lines.length; i += 1) {
    if (rows.length >= MAX_ROWS) break;
    const parts = lines[i]!.split(sep).map((token) => token.trim());
    const row = numericCols.map((c) => {
      const token = parts[c];
      if (token === undefined || token === '' || isMissingToken(token)) return Number.NaN;
      return readNumericToken(token) ?? Number.NaN;
    });
    if (!row.some((value) => Number.isFinite(value))) continue;
    rows.push(row);
    categories.push(colorCol >= 0 ? (parts[colorCol] ?? '') : '');
  }
  return { columns, rows, categories };
}

/** Re-exported so callers can type the parsed statistics. */
export type { ColumnStats, MissingPolicy, Normalize } from './stats';
export { columnStats };

export default function createParallelCoordinatesPlugin(): Plugin {
  return new ParallelCoordinatesPlugin();
}
