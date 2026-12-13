// ==========================================================================
// Example plugin: Bar Chart (柱状图) — research-grade
//
// Renders numeric categories as bars. Input is a table whose first column is
// the category label and whose remaining columns are one or more numeric
// series (header optional; lines starting with `#` are comments):
//
//     month,revenue,cost
//     January,142.5,98.3
//     January,140.1,99.0      ← a repeated label is a replicate
//
// Rows sharing a label are aggregated (sum / mean / median) into one bar, and
// the replicates feed the error bars (SD / SE / CI). The legacy `label,value`
// and bare `value` formats load as a single series named "value".
// ==========================================================================

import type {
  ParamDefinition,
  Plugin,
  PluginApi,
  ContainerCapabilities,
} from '@ergalics/plugin-sdk';
import type { BarRect, PlotSpec, PlotSeries } from '@ergalics/plugin-sdk/plot';
import { actionButton, actionFired, exportRowsCsv } from '@ergalics/plugin-sdk/tools';
import {
  clearScienceOutputs,
  fmtMetric,
  setScienceOutputs,
  type ScienceMetric,
} from '@ergalics/plugin-sdk/bridges';
import { anovaOneWay, tTestTwoSample } from '@ergalics/sci-kernels/stats/tests';
import { bi, fmtP, meanOf, quantileSorted, sdOf, varianceOf } from '../../shared/chartStats';
import {
  BOOTSTRAP_RESAMPLES,
  bootstrapInterval,
  cellRng,
  clampNumber,
  dataFingerprint,
  holmAdjust,
  readSeed,
  seedParam,
  starsFor,
  studentInterval,
  type Interval,
} from '../../shared/chartResearch';
import { figureActionButton, figureActionFired, sendChartToFigure } from '../shared/figure';

export { barChartManifest } from './manifest';
import { barChartManifest } from './manifest';

type SortOrder = 'none' | 'asc' | 'desc';
type Aggregation = 'sum' | 'mean' | 'median';
type ErrorType = 'none' | 'sd' | 'se' | 'ci';
type StackMode = 'grouped' | 'stacked';

const ALPHA_MIN = 0.001;
const ALPHA_MAX = 0.5;
const MAX_ROWS = 20000;
/** Bars listed individually in the science-output strip (the CSV carries all). */
const DETAIL_BARS = 12;

/** Legacy flat row: `label,value`. */
export interface Bar {
  label: string;
  value: number;
}

/** Parsed source table: `cells[labelIndex][seriesIndex]` holds the replicates. */
export interface BarTable {
  /** Category labels in first-appearance order. */
  labels: string[];
  /** Value-column names (`value` for the legacy single-column format). */
  series: string[];
  cells: number[][][];
  /** Number of data rows that produced the table. */
  rows: number;
}

/** One plotted bar: an aggregated cell plus its uncertainty and source rows. */
export interface BarStat {
  label: string;
  series: string;
  /** Plotted height (the aggregate). */
  value: number;
  low: number;
  high: number;
  method: Interval['method'];
  n: number;
  /** Sample standard deviation of the replicates; NaN for a single row. */
  sd: number;
  replicates: readonly number[];
}

export interface BarModel {
  aggregation: Aggregation;
  errorType: ErrorType;
  alpha: number;
  seed: number;
}

export interface BarSignificance {
  /** The label every other label is compared with (the first one in the file). */
  reference: string;
  /** One-way ANOVA p across labels of the first series; NaN when undefined. */
  anovaP: number;
  /** Holm-adjusted Welch p of each label against the reference; NaN when untestable. */
  adjusted: number[];
  stars: string[];
}

interface State {
  orientation: 'vertical' | 'horizontal';
  palette: string;
  showLabels: boolean;
  order: SortOrder;
  hasData: boolean;
  aggregation: Aggregation;
  errorType: ErrorType;
  alpha: number;
  stackMode: StackMode;
  showPoints: boolean;
  seed: number;
}

/** A bar placed in slot / value coordinates, ready to map onto the canvas. */
interface DrawnBar {
  bar: BarStat;
  /** Label index in the source table. */
  li: number;
  /** Display position (slot). */
  k: number;
  si: number;
  /** Span on the category axis, in slots. */
  c0: number;
  c1: number;
  /** Span on the value axis (identical for a plain bar, offset when stacked). */
  v0: number;
  v1: number;
}

const PALETTES: Record<string, string[]> = {
  ocean: ['#60a5fa', '#3b82f6', '#2563eb', '#1d4ed8', '#1e40af'],
  sunset: ['#fbbf24', '#f59e0b', '#d97706', '#b45309', '#92400e'],
  forest: ['#34d399', '#10b981', '#059669', '#047857', '#065f46'],
  berry: ['#f472b6', '#ec4899', '#db2777', '#be185d', '#9d174d'],
};

const EMPTY_TABLE: BarTable = { labels: [], series: [], cells: [], rows: 0 };

const isNumeric = (token: string | undefined): boolean =>
  typeof token === 'string' && token !== '' && Number.isFinite(Number(token));

function splitRow(line: string): string[] {
  return line.includes(',') ? line.split(',').map((p) => p.trim()) : line.split(/\s+/);
}

/**
 * Parse the source table. Without a header the value columns are named
 * `col2…`; a lone value column keeps the legacy name `value`. Two all-numeric
 * columns without a header keep the legacy reading (value first, label second).
 */
export function parseBarTable(text: string): BarTable {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  if (lines.length === 0) return EMPTY_TABLE;

  const first = splitRow(lines[0]!);
  const header = first.length > 1 && first.slice(1).some((t) => !isNumeric(t));
  const rows: Array<{ label: string; values: number[] }> = [];
  let width = 1;
  let auto = 0;
  for (const line of header ? lines.slice(1) : lines) {
    if (rows.length >= MAX_ROWS) break;
    const tokens = splitRow(line);
    if (tokens.length < 2) {
      // Legacy: a bare number is its own category.
      if (isNumeric(tokens[0])) rows.push({ label: `#${++auto}`, values: [Number(tokens[0])] });
      continue;
    }
    if (!header && tokens.length === 2 && isNumeric(tokens[0]) && isNumeric(tokens[1])) {
      rows.push({ label: tokens[1]!, values: [Number(tokens[0])] });
      continue;
    }
    const values = tokens.slice(1).filter(isNumeric).map(Number);
    if (values.length === 0) continue;
    width = Math.max(width, values.length);
    rows.push({ label: tokens[0]!, values });
  }
  if (rows.length === 0) return EMPTY_TABLE;

  const series = header
    ? first.slice(1).map((name, i) => name || `col${i + 2}`)
    : width === 1
      ? ['value']
      : Array.from({ length: width }, (_, i) => `col${i + 2}`);

  const labels: string[] = [];
  const index = new Map<string, number>();
  const cells: number[][][] = [];
  for (const row of rows) {
    let li = index.get(row.label);
    if (li === undefined) {
      li = labels.length;
      labels.push(row.label);
      index.set(row.label, li);
      cells.push(series.map(() => []));
    }
    const target = cells[li]!;
    row.values.forEach((value, si) => {
      if (si < series.length) target[si]!.push(value);
    });
  }
  return { labels, series, cells, rows: rows.length };
}

/** Legacy flat view: one `label,value` row per source row of the first series. */
export function parseBars(text: string): Bar[] {
  const bars: Bar[] = [];
  for (const table of [parseBarTable(text)]) {
    table.cells.forEach((row, li) => {
      for (const value of row[0] ?? []) bars.push({ label: table.labels[li]!, value });
    });
  }
  return bars.slice(0, 500);
}

export function aggregate(values: readonly number[], aggregation: Aggregation): number {
  if (values.length === 0) return NaN;
  if (aggregation === 'sum') {
    let total = 0;
    for (const v of values) total += v;
    return total;
  }
  if (aggregation === 'mean') return meanOf(values);
  return medianOf(values);
}

function medianOf(values: readonly number[]): number {
  return quantileSorted([...values].sort((a, b) => a - b), 0.5);
}

/**
 * Factor that maps a standard error of the mean onto the plotted aggregate:
 * the sum of n independent rows has SE √n · SE(x̄), and the sample median has
 * the asymptotic SE √(π/2) · SE(x̄) under normality.
 */
function seScale(aggregation: Aggregation, n: number): number {
  if (aggregation === 'sum') return n;
  if (aggregation === 'median') return Math.sqrt(Math.PI / 2);
  return 1;
}

/**
 * Aggregate every cell and derive its error bars from the replicates:
 *   sd — sample standard deviation (spread of the source rows);
 *   se — standard error of the plotted aggregate;
 *   ci — (1 − α) interval: Student-t for sum / mean, a seeded percentile
 *         bootstrap for the median (no closed form). Asymmetric for medians.
 * A cell with a single row has no dispersion estimate: no whisker is drawn.
 */
export function barStats(table: BarTable, model: BarModel): BarStat[][] {
  return table.labels.map((label, li) =>
    table.series.map((name, si) => {
      const replicates = table.cells[li]?.[si] ?? [];
      const n = replicates.length;
      const value = aggregate(replicates, model.aggregation);
      const stat: BarStat = {
        label,
        series: name,
        value,
        low: value,
        high: value,
        method: 'none',
        n,
        sd: NaN,
        replicates,
      };
      if (n < 2) return stat;
      const sd = sdOf(replicates);
      const scale = seScale(model.aggregation, n);
      stat.sd = sd;
      let interval: Interval = { low: value, high: value, method: 'none' };
      if (model.errorType === 'sd') {
        interval = { low: value - sd, high: value + sd, method: 'analytic' };
      } else if (model.errorType === 'se') {
        const half = (scale * sd) / Math.sqrt(n);
        interval = { low: value - half, high: value + half, method: 'analytic' };
      } else if (model.errorType === 'ci') {
        interval =
          model.aggregation === 'median'
            ? bootstrapInterval(
                replicates,
                medianOf,
                model.alpha,
                BOOTSTRAP_RESAMPLES,
                cellRng(model.seed, li, si),
              )
            : studentInterval(replicates, model.alpha, scale);
      }
      if (interval.method !== 'none') {
        stat.low = interval.low;
        stat.high = interval.high;
        stat.method = interval.method;
      }
      return stat;
    }),
  );
}

function welchP(a: readonly number[], b: readonly number[]): number {
  // Two constant samples make Welch's SE zero; the difference is then exact.
  if (varianceOf(a) === 0 && varianceOf(b) === 0) {
    return meanOf(a) === meanOf(b) ? 1 : 0;
  }
  return tTestTwoSample([...a], [...b]).pValue;
}

/**
 * Significance of the first series: one-way ANOVA across labels plus, for
 * every other label, Welch's t-test against the first label (the reference),
 * Holm-adjusted over the family. Needs two labels with ≥ 2 replicates.
 */
export function barSignificance(table: BarTable, alpha: number): BarSignificance | null {
  if (table.labels.length < 2) return null;
  const groups = table.cells.map((row) => row[0] ?? []);
  const testable = groups.filter((g) => g.length >= 2);
  if (testable.length < 2) return null;
  const reference = groups[0]!;
  const raw = groups.map((g, i) =>
    i === 0 || g.length < 2 || reference.length < 2 ? NaN : welchP(g, reference),
  );
  const adjusted = holmAdjust(raw);
  return {
    reference: table.labels[0]!,
    anovaP: anovaOneWay(testable).pValue,
    adjusted,
    stars: adjusted.map((p) => starsFor(p, alpha)),
  };
}

/** Label indices in display order: file order, or by stacked total ascending / descending. */
export function labelOrder(stats: BarStat[][], order: SortOrder): number[] {
  const indices = stats.map((_, i) => i);
  if (order === 'none') return indices;
  const totals = stats.map((row) => {
    let total = 0;
    for (const bar of row) if (Number.isFinite(bar.value)) total += bar.value;
    return total;
  });
  return indices.sort((a, b) => (order === 'asc' ? totals[a]! - totals[b]! : totals[b]! - totals[a]!));
}

export class BarChartPlugin implements Plugin {
  readonly manifest = barChartManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  /** Raw source text, hashed into the published fingerprint. */
  private source = '';
  private table: BarTable = EMPTY_TABLE;
  private state: State = {
    orientation: 'vertical',
    palette: 'ocean',
    showLabels: true,
    order: 'none',
    hasData: false,
    aggregation: 'mean',
    errorType: 'ci',
    alpha: 0.05,
    stackMode: 'grouped',
    showPoints: true,
    seed: 42,
  };
  /** Statistics for the current data + parameters, indexed [label][series]. */
  private stats: BarStat[][] = [];
  /** Label indices in display order. */
  private order: number[] = [];
  private significance: BarSignificance | null = null;

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.ctx = null;
    this.table = EMPTY_TABLE;
    this.stats = [];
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
    if (params.orientation === 'vertical' || params.orientation === 'horizontal') {
      this.state.orientation = params.orientation;
    }
    if (typeof params.palette === 'string') this.state.palette = params.palette;
    if (params.order === 'none' || params.order === 'asc' || params.order === 'desc') {
      this.state.order = params.order;
    }
    if (typeof params.showLabels === 'boolean') this.state.showLabels = params.showLabels;
    if (params.aggregation === 'sum' || params.aggregation === 'mean' || params.aggregation === 'median') {
      this.state.aggregation = params.aggregation;
    }
    if (
      params.errorType === 'none' ||
      params.errorType === 'sd' ||
      params.errorType === 'se' ||
      params.errorType === 'ci'
    ) {
      this.state.errorType = params.errorType;
    }
    if (params.alpha !== undefined) {
      this.state.alpha = clampNumber(params.alpha, ALPHA_MIN, ALPHA_MAX, this.state.alpha);
    }
    if (params.stackMode === 'grouped' || params.stackMode === 'stacked') {
      this.state.stackMode = params.stackMode;
    }
    if (typeof params.showPoints === 'boolean') this.state.showPoints = params.showPoints;
    if (params.seed !== undefined) this.state.seed = readSeed(params.seed, this.state.seed);
    // Recompute first: the export and the Figure Studio panel must reflect the
    // parameters submitted in this very payload (order, stacking, intervals).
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
        key: 'orientation',
        label: 'Orientation',
        labelI18n: { 'zh-CN': '方向', 'en-US': 'Orientation' },
        type: 'select',
        value: this.state.orientation,
        options: [
          option('vertical', 'Vertical', '垂直'),
          option('horizontal', 'Horizontal', '水平'),
        ],
      },
      {
        key: 'palette',
        label: 'Palette',
        labelI18n: { 'zh-CN': '配色', 'en-US': 'Palette' },
        type: 'select',
        value: this.state.palette,
        options: [
          option('ocean', 'Ocean', '海洋'),
          option('sunset', 'Sunset', '日落'),
          option('forest', 'Forest', '森林'),
          option('berry', 'Berry', '莓果'),
        ],
      },
      {
        key: 'order',
        label: 'Sort',
        labelI18n: { 'zh-CN': '排序', 'en-US': 'Sort' },
        type: 'select',
        value: this.state.order,
        options: [
          option('none', 'None', '不排序'),
          option('asc', 'Ascending', '升序'),
          option('desc', 'Descending', '降序'),
        ],
      },
      {
        key: 'aggregation',
        label: 'Aggregation',
        labelI18n: { 'zh-CN': '聚合方式', 'en-US': 'Aggregation' },
        type: 'select',
        value: this.state.aggregation,
        options: [
          option('sum', 'Sum', '求和'),
          option('mean', 'Mean', '均值'),
          option('median', 'Median', '中位数'),
        ],
        hint: zh
          ? '标签相同的行合并为一根柱。'
          : 'Rows that share a label are combined into one bar.',
      },
      {
        key: 'errorType',
        label: 'Error Bars',
        labelI18n: { 'zh-CN': '误差棒', 'en-US': 'Error Bars' },
        type: 'select',
        value: this.state.errorType,
        options: [
          option('none', 'None', '无'),
          option('sd', 'Standard deviation', '标准差'),
          option('se', 'Standard error', '标准误'),
          option('ci', 'Confidence interval', '置信区间'),
        ],
        hint: zh
          ? '由每根柱背后的重复行计算；只有一行时不画误差棒。'
          : 'Computed from the replicates behind each bar; a single row gets no whisker.',
      },
      {
        key: 'alpha',
        label: 'Significance α',
        labelI18n: { 'zh-CN': '显著性水平 α', 'en-US': 'Significance α' },
        type: 'number',
        min: ALPHA_MIN,
        max: ALPHA_MAX,
        step: 0.01,
        value: this.state.alpha,
        group: 'interval',
        inline: true,
        hint: zh
          ? '置信水平为 1 − α；校正后 p < α 记为显著。'
          : 'The interval covers 1 − α; markers are significant below α.',
      },
      {
        ...seedParam(this.state.seed, zh),
        group: 'interval',
        inline: true,
      },
      {
        key: 'stackMode',
        label: 'Series Layout',
        labelI18n: { 'zh-CN': '系列布局', 'en-US': 'Series Layout' },
        type: 'select',
        value: this.state.stackMode,
        options: [
          option('grouped', 'Grouped', '并排'),
          option('stacked', 'Stacked', '堆叠'),
        ],
        hint: zh
          ? '多系列数据并排或堆叠显示；堆叠时不画误差棒与数据点。'
          : 'Series side by side or stacked; stacked bars carry no whiskers or points.',
      },
      {
        key: 'showLabels',
        label: 'Show Labels',
        labelI18n: { 'zh-CN': '显示标签', 'en-US': 'Show Labels' },
        type: 'checkbox',
        value: this.state.showLabels,
      },
      {
        key: 'showPoints',
        label: 'Show Source Rows',
        labelI18n: { 'zh-CN': '显示源数据行', 'en-US': 'Show Source Rows' },
        type: 'checkbox',
        value: this.state.showPoints,
        hint: zh
          ? '把每一行原始数据画在对应的柱上，便于逐行对账。'
          : 'Plot every source row on its bar for row-by-row reconciliation.',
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
    const table = parseBarTable(text);
    if (table.labels.length === 0) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN'
          ? '未找到可用的分类数据（格式：标签,数值）'
          : 'No valid categorical data found (format: label,value)',
      );
      return;
    }
    this.source = text;
    this.table = table;
    this.state.hasData = true;
    this.api.reportDataScale(table.rows);
    this.refresh();
  }

  /** Bars in display order (the order they are drawn and exported in). */
  private displayBars(): BarStat[] {
    const out: BarStat[] = [];
    for (const li of this.order) out.push(...(this.stats[li] ?? []));
    return out;
  }

  /** Recompute everything that depends on data + parameters, then draw and publish. */
  private refresh(): void {
    this.stats = barStats(this.table, this.state);
    this.order = labelOrder(this.stats, this.state.order);
    this.significance = barSignificance(this.table, this.state.alpha);
    this.draw();
    this.publish();
  }

  /**
   * Publish one structured conclusion per plotted bar (value, interval, n),
   * the model settings that produced it, the significance family and the
   * source fingerprint, so the strip, the ResultRecord and the CSV agree.
   */
  private publish(): void {
    if (!this.state.hasData || this.table.labels.length === 0) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const metrics: ScienceMetric[] = [];
    this.displayBars().slice(0, DETAIL_BARS).forEach((bar) => {
      const tag = `${bar.series}:${bar.label}`;
      metrics.push({ key: `value:${tag}`, label: `value ${tag}`, value: fmtMetric(bar.value), severity: 'info' });
      if (bar.method !== 'none') {
        metrics.push({ key: `low:${tag}`, label: `low ${tag}`, value: fmtMetric(bar.low), severity: 'info' });
        metrics.push({ key: `high:${tag}`, label: `high ${tag}`, value: fmtMetric(bar.high), severity: 'info' });
      }
      metrics.push({ key: `n:${tag}`, label: `n ${tag}`, value: String(bar.n), severity: 'info' });
    });
    metrics.push({
      key: 'aggregation',
      label: 'aggregation',
      value: this.state.aggregation,
      severity: 'info',
      hint: bi(api, 'Rows sharing a label are aggregated into one bar.', '标签相同的行聚合为一根柱。'),
    });
    metrics.push({
      key: 'errorType',
      label: 'error bars',
      value: this.state.errorType,
      severity: 'info',
      hint: bi(
        api,
        'sd: spread of the rows; se: standard error of the bar; ci: (1 − α) interval, bootstrapped for medians.',
        'sd：源数据的离散度；se：柱值的标准误；ci：1 − α 置信区间，中位数用自助法。',
      ),
    });
    metrics.push({ key: 'alpha', label: 'α', value: fmtMetric(this.state.alpha), severity: 'info' });
    metrics.push({ key: 'seed', label: 'seed', value: String(this.state.seed), severity: 'info' });
    const sig = this.significance;
    if (sig) {
      if (Number.isFinite(sig.anovaP)) {
        metrics.push({
          key: 'pAnova',
          label: 'p(ANOVA)',
          value: fmtP(sig.anovaP),
          severity: sig.anovaP < this.state.alpha ? 'warn' : 'ok',
          hint: bi(api, 'One-way ANOVA across labels of the first series.', '第一个系列各分类间的单因素方差分析。'),
        });
      }
      this.table.labels.forEach((label, li) => {
        const p = sig.adjusted[li] ?? NaN;
        if (li === 0 || !Number.isFinite(p)) return;
        metrics.push({
          key: `p:${label}`,
          label: `p(${label})`,
          value: fmtP(p),
          severity: p < this.state.alpha ? 'warn' : 'ok',
          hint: bi(
            api,
            `Welch's t-test against “${sig.reference}”, Holm-adjusted.`,
            `与「${sig.reference}」比较的 Welch t 检验，经 Holm 校正。`,
          ),
        });
      });
    }
    metrics.push({
      key: 'dataHash',
      label: 'data fingerprint',
      value: dataFingerprint(this.source),
      severity: 'info',
      hint: bi(api, 'FNV-1a ×2 of the source text; identifies the loaded rows.', '源文本的双重 FNV-1a 指纹，标识已载入的数据行。'),
    });
    setScienceOutputs(this.manifest.id, metrics);
  }

  private exportCsv() {
    const rows = this.displayBars().map((bar) => [
      bar.label,
      bar.series,
      bar.value,
      bar.method === 'none' ? '' : bar.low,
      bar.method === 'none' ? '' : bar.high,
      bar.n,
      this.state.aggregation,
      this.state.errorType,
      this.state.alpha,
    ]);
    exportRowsCsv(
      this.api,
      'bar-chart',
      ['label', 'series', 'value', 'errorLow', 'errorHigh', 'n', 'aggregation', 'errorType', 'alpha'],
      rows,
    );
  }

  private figureSpec(): PlotSpec | null {
    if (!this.state.hasData || this.order.length === 0) return null;
    const stacked = this.state.stackMode === 'stacked';
    const nS = this.table.series.length;
    const palette = PALETTES[this.state.palette] ?? PALETTES.ocean ?? ['#60a5fa'];
    const posTop = new Array<number>(this.order.length).fill(0);
    const negTop = new Array<number>(this.order.length).fill(0);
    const series: PlotSeries[] = [];
    const width = stacked ? 0.76 : 0.76 / nS;

    this.order.forEach((li, k) => {
      for (let si = 0; si < nS; si += 1) {
        const bar = this.stats[li]?.[si];
        if (!bar || !Number.isFinite(bar.value)) continue;
        const c0 = k - 0.38 + 0.12 + (stacked ? 0 : si * width);
        const c1 = c0 + width;
        const center = (c0 + c1) / 2;
        const rect: BarRect = { x0: c0, x1: c1, y: bar.value, y0: 0 };
        if (stacked) {
          const base = bar.value >= 0 ? posTop[k]! : negTop[k]!;
          rect.y0 = base;
          rect.y = base + bar.value;
          if (bar.value >= 0) posTop[k] = rect.y;
          else negTop[k] = rect.y;
        }
        const name = nS === 1 ? bar.label : bar.series;
        const color = palette[(nS === 1 ? k : si) % palette.length]!;
        series.push({ name, kind: 'bar', color, bars: [rect] });
        if (!stacked && bar.method !== 'none') {
          series.push({
            name: `${name} ±`,
            kind: 'line',
            color: '#1f2937',
            points: [
              { x: center - 0.06, y: bar.high },
              { x: center + 0.06, y: bar.high },
              { x: center, y: bar.high },
              { x: center, y: bar.low },
              { x: center - 0.06, y: bar.low },
              { x: center + 0.06, y: bar.low },
            ],
          });
        }
        if (!stacked && this.state.showPoints && bar.replicates.length >= 2) {
          const rng = cellRng(this.state.seed, li, si);
          series.push({
            name: `${name} rows`,
            kind: 'scatter',
            color: '#0f172a',
            points: bar.replicates.map((value) => ({ x: center + (rng() - 0.5) * width * 0.6, y: value })),
          });
        }
      }
    });

    let lo = 0;
    let hi = 0;
    for (const s of series) {
      for (const b of s.bars ?? []) {
        lo = Math.min(lo, b.y, b.y0 ?? 0);
        hi = Math.max(hi, b.y, b.y0 ?? 0);
      }
      for (const p of s.points ?? []) {
        lo = Math.min(lo, p.y);
        hi = Math.max(hi, p.y);
      }
    }
    const pad = (hi - lo || 1) * 0.08;
    const spec: PlotSpec = {
      width: 336,
      height: 252,
      title: 'Bar chart',
      yLabel: 'value',
      yDomain: [lo - (lo < 0 ? pad : 0), hi + pad],
      grid: true,
      legend: nS > 1,
      series,
    };
    spec.xTicksOverride = this.order.map((li, k) => {
      const label = this.state.showLabels ? this.table.labels[li]! : '';
      return { pos: k, label };
    });
    return spec;
  }

  private async sendFigure(): Promise<void> {
    const spec = this.figureSpec();
    if (!spec) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载分类数据。' : 'Load categorical data first.');
      return;
    }
    const s = this.state;
    const errorZh = { none: '不画误差棒', sd: '误差棒为标准差', se: '误差棒为标准误', ci: `${1 - s.alpha} 置信区间` };
    const errorEn = {
      none: 'no error bars',
      sd: '±1 SD whiskers',
      se: '±1 SE whiskers',
      ci: `${1 - s.alpha} confidence whiskers`,
    };
    const orderZh = { none: '文件', asc: '升序', desc: '降序' }[s.order];
    const orderEn = { none: 'file', asc: 'ascending', desc: 'descending' }[s.order];
    await sendChartToFigure(
      this.api,
      spec,
      { zh: '柱状图', en: 'Bar Chart' },
      {
        zh:
          `柱状图插件导出 ${this.order.length} 个类别 × ${this.table.series.length} 个系列，` +
          `按${{ sum: '求和', mean: '均值', median: '中位数' }[s.aggregation]}聚合，${errorZh[s.errorType]}` +
          `${s.stackMode === 'stacked' ? '，系列堆叠' : ''}，按${orderZh}顺序排列。` +
          `${this.significance ? '显著性星号无法在矢量面板中还原，见科学输出条。' : ''}`,
        en:
          `Bar-chart plugin export of ${this.order.length} categories × ${this.table.series.length} series, ` +
          `${s.aggregation}-aggregated with ${errorEn[s.errorType]}` +
          `${s.stackMode === 'stacked' ? ', series stacked' : ''}, in ${orderEn} order. ` +
          `${this.significance ? 'Significance stars are not reproducible as vectors; see the science strip.' : ''}`,
      },
    );
  }

  /** Display positions and nesting tiers of the significance brackets. */
  private markerLayout(): {
    items: Array<{ k: number; stars: string; tier: number }>;
    kRef: number;
    maxTier: number;
    gap: number;
  } | null {
    const sig = this.significance;
    const kRef = this.order.indexOf(0);
    if (!sig || kRef < 0) return null;
    const items = this.order
      .map((li, k) => ({ k, adjusted: sig.adjusted[li] ?? NaN }))
      .filter((item) => item.k !== kRef && Number.isFinite(item.adjusted))
      .sort((a, b) => Math.abs(a.k - kRef) - Math.abs(b.k - kRef));
    if (items.length === 0 || items.length > 60) return null;
    const maxTier = items.length;
    const gap = Math.max(4, Math.min(11, 110 / maxTier));
    return {
      items: items.map((item, i) => ({
        k: item.k,
        stars: starsFor(item.adjusted, this.state.alpha) || 'ns',
        tier: i + 1,
      })),
      kRef,
      maxTier,
      gap,
    };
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

    if (!this.state.hasData || this.order.length === 0) {
      this.drawEmpty(g, canvas);
      return;
    }
    const zh = this.api.locale === 'zh-CN';
    const family = zh ? "'Microsoft YaHei'" : 'Consolas';
    const font = `10px ${family}, monospace`;
    const vertical = this.state.orientation === 'vertical';
    const stacked = this.state.stackMode === 'stacked';
    const palette = PALETTES[this.state.palette] ?? PALETTES.ocean ?? ['#60a5fa'];
    const nL = this.order.length;
    const nS = this.table.series.length;

    // Reserve room for the significance brackets above (or right of) the plot.
    const markers = this.markerLayout();
    const reserve = markers ? markers.maxTier * markers.gap : 0;
    const margin = vertical
      ? { left: 56, right: 14, top: 16 + reserve, bottom: nL > 8 ? 58 : 40 }
      : { left: 56, right: 30 + reserve, top: 22, bottom: 22 };
    const plotW = Math.max(10, canvas.width - margin.left - margin.right);
    const plotH = Math.max(10, canvas.height - margin.top - margin.bottom);
    const slot = (vertical ? plotW : plotH) / nL;

    // --- value domain ------------------------------------------------------
    let lo = 0;
    let hi = 0;
    const posTop = new Array<number>(nL).fill(0);
    const negTop = new Array<number>(nL).fill(0);
    this.order.forEach((li, k) => {
      for (const bar of this.stats[li] ?? []) {
        if (!Number.isFinite(bar.value)) continue;
        if (stacked) {
          if (bar.value >= 0) posTop[k] = posTop[k]! + bar.value;
          else negTop[k] = negTop[k]! + bar.value;
        } else {
          lo = Math.min(lo, bar.value, bar.low);
          hi = Math.max(hi, bar.value, bar.high);
        }
        if (this.state.showPoints && !stacked) {
          for (const v of bar.replicates) {
            lo = Math.min(lo, v);
            hi = Math.max(hi, v);
          }
        }
      }
    });
    for (let k = 0; k < nL; k += 1) {
      lo = Math.min(lo, negTop[k]!);
      hi = Math.max(hi, posTop[k]!);
    }
    if (hi <= lo) hi = lo + 1;
    const pad = (hi - lo) * 0.06;
    const dLo = lo < 0 ? lo - pad : lo;
    const dHi = hi + pad;
    const dSpan = dHi - dLo;

    // --- mappers: category coordinate c ∈ [0, nL], value v in data units ----
    const vPix = (v: number): number =>
      vertical ? margin.top + plotH * (1 - (v - dLo) / dSpan) : margin.left + plotW * ((v - dLo) / dSpan);
    const cPix = (c: number): number => (vertical ? margin.left : margin.top) + c * slot;
    const px = (c: number, v: number): [number, number] => (vertical ? [cPix(c), vPix(v)] : [vPix(v), cPix(c)]);
    const rect = (c0: number, c1: number, v0: number, v1: number): void => {
      if (vertical) {
        g.fillRect(cPix(c0), vPix(Math.max(v0, v1)), cPix(c1) - cPix(c0), Math.abs(vPix(v1) - vPix(v0)));
      } else {
        g.fillRect(vPix(Math.min(v0, v1)), cPix(c0), Math.abs(vPix(v1) - vPix(v0)), cPix(c1) - cPix(c0));
      }
    };
    const segment = (a: [number, number], b: [number, number]): void => {
      g.beginPath();
      g.moveTo(a[0], a[1]);
      g.lineTo(b[0], b[1]);
      g.stroke();
    };

    // --- grid, value-axis labels, axes, zero line ---------------------------
    g.font = font;
    g.lineWidth = 1;
    for (let t = 0; t <= 4; t += 1) {
      const v = dLo + (dSpan * t) / 4;
      const label = short(v);
      g.strokeStyle = 'rgba(148, 163, 184, 0.15)';
      if (vertical) {
        g.beginPath();
        g.moveTo(margin.left, vPix(v));
        g.lineTo(margin.left + plotW, vPix(v));
        g.stroke();
        g.fillStyle = 'rgba(148, 163, 184, 0.7)';
        g.textAlign = 'right';
        g.fillText(label, margin.left - 6, vPix(v) + 3);
      } else {
        g.beginPath();
        g.moveTo(vPix(v), margin.top);
        g.lineTo(vPix(v), margin.top + plotH);
        g.stroke();
        g.fillStyle = 'rgba(148, 163, 184, 0.7)';
        g.textAlign = 'center';
        g.fillText(label, vPix(v), margin.top + plotH + 14);
      }
    }
    g.strokeStyle = 'rgba(148, 163, 184, 0.4)';
    if (vertical) {
      segment([margin.left, margin.top], [margin.left, margin.top + plotH]);
      segment([margin.left, margin.top + plotH], [margin.left + plotW, margin.top + plotH]);
    } else {
      segment([margin.left, margin.top], [margin.left, margin.top + plotH]);
      segment([margin.left, margin.top + plotH], [margin.left + plotW, margin.top + plotH]);
    }
    const zero = vPix(0);
    if (lo < 0) {
      g.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      if (vertical) segment([margin.left, zero], [margin.left + plotW, zero]);
      else segment([zero, margin.top], [zero, margin.top + plotH]);
    }

    // --- bar geometry ------------------------------------------------------
    const width = stacked ? 0.76 : 0.76 / nS;
    const drawn: DrawnBar[] = [];
    this.order.forEach((li, k) => {
      let pos = 0;
      let neg = 0;
      for (let si = 0; si < nS; si += 1) {
        const bar = this.stats[li]?.[si];
        if (!bar || !Number.isFinite(bar.value)) continue;
        const c0 = k + 0.12 + (stacked ? 0 : si * width);
        const c1 = c0 + width;
        let v0 = 0;
        let v1 = bar.value;
        if (stacked) {
          if (bar.value >= 0) {
            v0 = pos;
            v1 = pos + bar.value;
            pos = v1;
          } else {
            v0 = neg;
            v1 = neg + bar.value;
            neg = v1;
          }
        }
        drawn.push({ bar, li, k, si, c0, c1, v0, v1 });
      }
    });
    for (const d of drawn) {
      g.fillStyle = palette[(nS === 1 ? d.k : d.si) % palette.length]!;
      rect(d.c0, d.c1, d.v0, d.v1);
    }

    // --- error whiskers ----------------------------------------------------
    if (!stacked && this.state.errorType !== 'none') {
      g.strokeStyle = 'rgba(226, 232, 240, 0.9)';
      g.lineWidth = 1.2;
      for (const d of drawn) {
        if (d.bar.method === 'none') continue;
        const c = (d.c0 + d.c1) / 2;
        const cap = (d.c1 - d.c0) * 0.25;
        segment(px(c, d.bar.low), px(c, d.bar.high));
        segment(px(c - cap, d.bar.low), px(c + cap, d.bar.low));
        segment(px(c - cap, d.bar.high), px(c + cap, d.bar.high));
      }
      g.lineWidth = 1;
    }

    // --- source rows (row-by-row reconciliation) ---------------------------
    if (!stacked && this.state.showPoints) {
      g.fillStyle = 'rgba(8, 12, 20, 0.55)';
      for (const d of drawn) {
        if (d.bar.replicates.length < 2) continue;
        const rng = cellRng(this.state.seed, d.li, d.si);
        const c = (d.c0 + d.c1) / 2;
        for (const value of d.bar.replicates) {
          const jitter = (rng() - 0.5) * (d.c1 - d.c0) * 0.6;
          const [x, y] = px(c + jitter, value);
          g.beginPath();
          g.arc(x, y, 2, 0, Math.PI * 2);
          g.fill();
        }
      }
    }

    // --- significance brackets ---------------------------------------------
    if (markers) {
      const center = (k: number): number => k + 0.12 + (stacked ? 0.38 : 0.38 / nS);
      g.strokeStyle = 'rgba(226, 232, 240, 0.85)';
      g.fillStyle = 'rgba(226, 232, 240, 0.95)';
      g.font = `bold 11px ${family}, monospace`;
      for (const m of markers.items) {
        const ref = this.stats[0]?.[0];
        const bar = this.stats[this.order[m.k]!]?.[0];
        const refHigh = stacked ? (posTop[markers.kRef]! || negTop[markers.kRef]!) : (ref?.high ?? 0);
        const barHigh = stacked ? (posTop[m.k]! || negTop[m.k]!) : (bar?.high ?? 0);
        const cA = center(markers.kRef);
        const cB = center(m.k);
        const level = (m.tier - 1) * markers.gap;
        if (vertical) {
          const yA = vPix(refHigh) - 4 - level;
          const yB = vPix(barHigh) - 4 - level;
          const y = Math.min(yA, yB);
          g.beginPath();
          g.moveTo(cPix(cA), vPix(refHigh) - 1);
          g.lineTo(cPix(cA), y);
          g.lineTo(cPix(cB), y);
          g.lineTo(cPix(cB), vPix(barHigh) - 1);
          g.stroke();
          g.textAlign = 'center';
          g.fillText(m.stars, (cPix(cA) + cPix(cB)) / 2, y - 3);
        } else {
          const xA = vPix(refHigh) + 4 + level;
          const xB = vPix(barHigh) + 4 + level;
          const x = Math.max(xA, xB);
          g.beginPath();
          g.moveTo(vPix(refHigh) + 1, cPix(cA));
          g.lineTo(x, cPix(cA));
          g.lineTo(x, cPix(cB));
          g.lineTo(vPix(barHigh) + 1, cPix(cB));
          g.stroke();
          g.textAlign = 'left';
          g.fillText(m.stars, x + 3, (cPix(cA) + cPix(cB)) / 2 + 4);
        }
      }
    }

    // --- category labels ---------------------------------------------------
    g.font = font;
    g.fillStyle = 'rgba(200, 214, 228, 0.85)';
    for (let k = 0; k < nL; k += 1) {
      const label = this.table.labels[this.order[k]!]!.slice(0, 14);
      if (vertical) {
        const x = cPix(k + 0.5);
        const y = margin.top + plotH + 14;
        if (nL > 8) {
          g.save();
          g.translate(x, y);
          g.rotate(-Math.PI / 6);
          g.textAlign = 'right';
          g.fillText(label, 0, 0);
          g.restore();
        } else {
          g.textAlign = 'center';
          g.fillText(label, x, y);
        }
      } else {
        g.textAlign = 'right';
        g.fillText(label, margin.left - 6, cPix(k + 0.5) + 3);
      }
    }

    // --- value labels ------------------------------------------------------
    if (this.state.showLabels) {
      g.textAlign = vertical ? 'center' : 'left';
      for (let k = 0; k < nL; k += 1) {
        const label = short(stacked ? posTop[k]! || negTop[k]! : (this.stats[this.order[k]!]?.[0]?.value ?? 0));
        if (stacked || nS === 1) {
          const c = stacked ? k + 0.5 : k + 0.12 + 0.38;
          const top = stacked ? posTop[k]! || negTop[k]! : (this.stats[this.order[k]!]?.[0]?.high ?? 0);
          const [x, y] = vertical ? [cPix(c), vPix(top) - 3] : [vPix(top) + 4, cPix(c)];
          g.fillText(label, x, y);
        } else if (!stacked) {
          for (let si = 0; si < nS; si += 1) {
            const bar = this.stats[this.order[k]!]?.[si];
            if (!bar || !Number.isFinite(bar.value)) continue;
            const c = k + 0.12 + (si + 0.5) * width;
            const [x, y] = vertical ? [cPix(c), vPix(bar.value) - 3] : [vPix(bar.value) + 4, cPix(c)];
            g.fillText(short(bar.value), x, y);
          }
        }
      }
    }

    // --- legend ------------------------------------------------------------
    if (nS > 1) {
      let x = margin.left + 8;
      const y = margin.top + 6;
      for (let si = 0; si < nS; si += 1) {
        g.fillStyle = palette[si % palette.length]!;
        g.fillRect(x, y, 8, 8);
        g.fillStyle = 'rgba(200, 214, 228, 0.85)';
        g.textAlign = 'left';
        const name = this.table.series[si]!.slice(0, 14);
        g.fillText(name, x + 12, y + 8);
        x += 12 + name.length * 6 + 14;
      }
    }
  }

  private drawEmpty(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement) {
    g.fillStyle = 'rgba(150, 165, 185, 0.85)';
    g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'center';
    const msg =
      this.api.locale === 'zh-CN'
        ? '未加载柱状图数据 — 拖入 .csv 文件（标签,数值）'
        : 'No bar data — drop a .csv file (label,value)';
    g.fillText(msg, canvas.width / 2, canvas.height / 2);
  }
}

function short(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}k`;
  if (a >= 100) return Number.isInteger(v) ? v.toFixed(0) : v.toPrecision(4);
  return v.toFixed(1);
}

export default function createBarChartPlugin(): Plugin {
  return new BarChartPlugin();
}
