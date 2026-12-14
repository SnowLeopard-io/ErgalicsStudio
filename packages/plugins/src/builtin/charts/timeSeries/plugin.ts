// ==========================================================================
// Example plugin: Time Series Plotter (时序图) — research-grade
//
// Loads .csv columns and draws each numeric series against its time axis. The
// research layer (spec 019) declares what the first column means (timestamp /
// relative / period) and in which unit, cleans the values with an explicit
// missing-value and outlier policy, discloses the smoothing and decomposition
// methods, and publishes the Mann–Kendall trend p-value, Sen's slope and the
// residual diagnostics next to the data fingerprint.
// ==========================================================================

import type {
  ParamDefinition,
  Plugin,
  PluginApi,
  ContainerCapabilities,
  ComputeProgress,
  ComputeResult,
} from '@ergalics/plugin-sdk';

import { setScienceOutputs, clearScienceOutputs, fmtMetric, type ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import type { PlotSpec, PlotSeries } from '@ergalics/plugin-sdk/plot';
import { actionButton, actionFired, exportRowsCsv } from '@ergalics/plugin-sdk/tools';
import { pushPanelsToFigure, panelPlace, panelTag, FIGURE_PANEL_HEIGHT, FIGURE_PANEL_WIDTH } from '@ergalics/plugin-sdk/bridges';
import { mannKendall, bi, fmtP } from '../../shared/chartStats';
import { clampNumber, dataFingerprint, isMissingToken, readNumericToken, readSeed, seedParam } from '../../shared/chartResearch';
import { figureActionButton, figureActionFired } from '../shared/figure';
import {
  MAX_DECOMPOSE_POINTS,
  applyMissingPolicy,
  applyOutlierPolicy,
  decompose,
  movingAverage,
  parseTimeToken,
  parseTimeColumn,
  residualStatsOf,
  savitzkyGolay,
  senSlope,
  seriesFingerprint,
  sortByTime,
  timeLabel,
  timeRangeOf,
  type DecomposeKind,
  type Decomposition,
  type MissingPolicy,
  type OutlierPolicy,
  type SmoothKind,
  type TimeKind,
  type TimeRange,
  type TimeUnit,
} from './series';

export { timeSeriesManifest } from './manifest';
import { timeSeriesManifest } from './manifest';

interface SeriesCol {
  name: string;
  /** Values after the missing-value and outlier policies. */
  values: number[];
  /** Analysis smoothing of `values` (the same as `values` when smoothing is off). */
  smoothed: number[];
  /** How many cells the policy had to fill in. */
  imputed: number;
  /** Indices flagged as outliers. */
  outliers: number[];
}

interface State {
  cols: SeriesCol[];
  time: number[];
  timeKind: TimeKind;
  timeUnit: TimeUnit;
  selected: string; // 'all' or a column name
  palette: string;
  width: number;
  grid: boolean;
  normalize: boolean;
  rollWindow: number;
  missingPolicy: MissingPolicy;
  outlierPolicy: OutlierPolicy;
  smooth: SmoothKind;
  smoothWindow: number;
  decomposeKind: DecomposeKind;
  period: number;
  trendTest: 'none' | 'mann-kendall';
  alpha: number;
  seed: number;
  range: TimeRange | null;
  decomposition: Decomposition | null;
  timeQuality: { unparsable: number; missing: number; duplicates: number; outOfOrder: number };
}

const PALETTES: Record<string, string[]> = {
  multi: ['#2dd4bf', '#fbbf24', '#60a5fa', '#a78bfa', '#34d399'],
  teal: ['#2dd4bf'],
  amber: ['#fbbf24'],
  blue: ['#60a5fa'],
};

const ALPHA_MIN = 0.001;
const ALPHA_MAX = 0.5;

export class TimeSeriesPlugin implements Plugin {
  readonly manifest = timeSeriesManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private source = '';
  private state: State = {
    cols: [],
    time: [],
    timeKind: 'relative',
    timeUnit: 's',
    selected: 'all',
    palette: 'multi',
    width: 1.5,
    grid: true,
    normalize: false,
    rollWindow: 0,
    missingPolicy: 'skip',
    outlierPolicy: 'keep',
    smooth: 'none',
    smoothWindow: 7,
    decomposeKind: 'none',
    period: 12,
    trendTest: 'mann-kendall',
    alpha: 0.05,
    seed: 42,
    range: null,
    decomposition: null,
    timeQuality: { unparsable: 0, missing: 0, duplicates: 0, outOfOrder: 0 },
  };

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.ctx = null;
    clearScienceOutputs(this.manifest.id);
  }

  async activate(context: { container: ContainerCapabilities }) {
    this.ctx = context.container;
  }

  async deactivate() {
    this.ctx = null;
  }

  async render(container: ContainerCapabilities) {
    this.ctx = container;
    this.draw();
  }

  updateParams(params: Record<string, unknown>) {
    let structural = false;
    const policyChanged =
      (params.missingPolicy === 'skip' || params.missingPolicy === 'interpolate' || params.missingPolicy === 'hold') &&
      params.missingPolicy !== this.state.missingPolicy;
    const outlierChanged =
      (params.outlierPolicy === 'keep' || params.outlierPolicy === 'clip' || params.outlierPolicy === 'drop') &&
      params.outlierPolicy !== this.state.outlierPolicy;
    if (typeof params.palette === 'string') this.state.palette = params.palette;
    if (typeof params.width === 'number') this.state.width = params.width;
    if (typeof params.grid === 'boolean') this.state.grid = params.grid;
    if (typeof params.normalize === 'boolean') this.state.normalize = params.normalize;
    if (typeof params.selected === 'string') this.state.selected = params.selected;
    if (typeof params.rollWindow === 'number') {
      this.state.rollWindow = Math.max(0, Math.min(40, Math.round(params.rollWindow)));
    }
    if (policyChanged && typeof params.missingPolicy === 'string') {
      this.state.missingPolicy = params.missingPolicy as MissingPolicy;
      structural = true;
      // The policy decides which cells exist, so the source text is re-read.
      if (this.source) this.applySource(this.source);
    }
    if (outlierChanged && typeof params.outlierPolicy === 'string') {
      this.state.outlierPolicy = params.outlierPolicy as OutlierPolicy;
      structural = true;
      if (this.source) this.applySource(this.source);
    }
    if (params.timeKind === 'timestamp' || params.timeKind === 'relative' || params.timeKind === 'period') {
      if (params.timeKind !== this.state.timeKind) {
        this.state.timeKind = params.timeKind;
        structural = true;
        if (this.source) this.applySource(this.source);
      }
    }
    if (isTimeUnit(params.timeUnit) && params.timeUnit !== this.state.timeUnit) {
      this.state.timeUnit = params.timeUnit;
      structural = true;
      if (this.source) this.applySource(this.source);
    }
    if (params.smooth === 'none' || params.smooth === 'moving' || params.smooth === 'savitzky-golay') {
      if (params.smooth !== this.state.smooth) structural = true;
      this.state.smooth = params.smooth;
    }
    if (params.smoothWindow !== undefined) {
      const window = Math.round(clampNumber(params.smoothWindow, 3, 101, this.state.smoothWindow));
      if (window !== this.state.smoothWindow) structural = true;
      this.state.smoothWindow = window;
    }
    if (params.decompose === 'none' || params.decompose === 'classical' || params.decompose === 'stl') {
      if (params.decompose !== this.state.decomposeKind) structural = true;
      this.state.decomposeKind = params.decompose;
    }
    if (params.period !== undefined) {
      const period = Math.round(clampNumber(params.period, 2, 1000, this.state.period));
      if (period !== this.state.period) structural = true;
      this.state.period = period;
    }
    if (params.trendTest === 'none' || params.trendTest === 'mann-kendall') {
      if (params.trendTest !== this.state.trendTest) structural = true;
      this.state.trendTest = params.trendTest;
    }
    if (params.alpha !== undefined) {
      const alpha = clampNumber(params.alpha, ALPHA_MIN, ALPHA_MAX, this.state.alpha);
      if (alpha !== this.state.alpha) structural = true;
      this.state.alpha = alpha;
    }
    if (params.seed !== undefined) this.state.seed = readSeed(params.seed, this.state.seed);
    if (structural) this.refresh();
    else this.draw();
    if (actionFired(params, 'exportCsv')) this.exportCsv();
    if (figureActionFired(params)) void this.sendFigure();
  }

  getParams(): ParamDefinition[] {
    const zh = this.api?.locale === 'zh-CN';
    const all = this.state.cols.length > 0 ? this.state.cols.map((c) => c.name) : [];
    const option = (value: string, en: string, zhLabel: string) => ({
      value,
      label: en,
      labelI18n: { 'zh-CN': zhLabel, 'en-US': en },
    });
    return [
      {
        key: 'selected',
        label: 'Series',
        labelI18n: { 'zh-CN': '序列', 'en-US': 'Series' },
        type: 'select',
        value: this.state.selected,
        options: [
          { value: 'all', label: 'All', labelI18n: { 'zh-CN': '全部', 'en-US': 'All' } },
          ...all.map((name) => ({ value: name, label: name })),
        ],
      },
      {
        key: 'timeKind',
        label: 'Time Semantics',
        labelI18n: { 'zh-CN': '时间语义', 'en-US': 'Time Semantics' },
        type: 'select',
        value: this.state.timeKind,
        options: [
          option('relative', 'Elapsed time', '相对时间'),
          option('timestamp', 'Timestamp (ISO)', '时间戳（ISO）'),
          option('period', 'Period label', '周期标签'),
        ],
        hint: zh
          ? '第一列按该语义解释；时间戳支持 ISO 字符串，数值按所选单位直接使用。'
          : 'The first column is read with this meaning; timestamps accept ISO strings, numbers are taken in the unit below.',
      },
      {
        key: 'timeUnit',
        label: 'Time Unit',
        labelI18n: { 'zh-CN': '时间单位', 'en-US': 'Time Unit' },
        type: 'select',
        value: this.state.timeUnit,
        options: [option('ms', 'ms', 'ms'), option('s', 's', 's'), option('min', 'min', 'min'), option('h', 'h', 'h'), option('d', 'd', 'd')],
      },
      {
        key: 'missingPolicy',
        label: 'Missing Cells',
        labelI18n: { 'zh-CN': '缺失单元', 'en-US': 'Missing Cells' },
        type: 'select',
        value: this.state.missingPolicy,
        options: [
          option('skip', 'Leave a gap', '保留缺口'),
          option('interpolate', 'Linear interpolation', '线性插值'),
          option('hold', 'Hold last value', '前值保持'),
        ],
      },
      {
        key: 'outlierPolicy',
        label: 'Outliers',
        labelI18n: { 'zh-CN': '异常值', 'en-US': 'Outliers' },
        type: 'select',
        value: this.state.outlierPolicy,
        options: [
          option('keep', 'Keep (count only)', '保留（仅计数）'),
          option('clip', 'Clip to 3×IQR fences', '裁剪到 3×IQR 围栏'),
          option('drop', 'Drop (gap)', '剔除（缺口）'),
        ],
        hint: zh ? '围栏为 Q1 − 3×IQR 与 Q3 + 3×IQR。' : 'Fences are Q1 − 3×IQR and Q3 + 3×IQR.',
      },
      {
        key: 'smooth',
        label: 'Smoothing',
        labelI18n: { 'zh-CN': '平滑方法', 'en-US': 'Smoothing' },
        type: 'select',
        value: this.state.smooth,
        options: [
          option('none', 'None', '不平滑'),
          option('moving', 'Moving average', '移动平均'),
          option('savitzky-golay', 'Savitzky–Golay (quadratic)', 'Savitzky–Golay（二次）'),
        ],
        hint: zh
          ? '平滑后的序列用于趋势检验与分解；Savitzky–Golay 能精确重现二次曲线。'
          : 'The smoothed series feeds the trend test and the decomposition; Savitzky–Golay reproduces a quadratic exactly.',
      },
      {
        key: 'smoothWindow',
        label: 'Smoothing Window',
        labelI18n: { 'zh-CN': '平滑窗口', 'en-US': 'Smoothing Window' },
        type: 'number',
        min: 3,
        max: 101,
        step: 2,
        value: this.state.smoothWindow,
      },
      {
        key: 'decompose',
        label: 'Decomposition',
        labelI18n: { 'zh-CN': '分解方法', 'en-US': 'Decomposition' },
        type: 'select',
        value: this.state.decomposeKind,
        options: [
          option('none', 'None', '不分解'),
          option('classical', 'Classical (MA trend)', '经典（滑动平均趋势）'),
          option('stl', 'STL (loess inner loop)', 'STL（loess 内层）'),
        ],
        hint: zh
          ? '分解需要声明周期长度，因此默认关闭；两法都满足 y = 趋势 + 季节 + 残差。'
          : 'A decomposition needs a declared period, so it is off by default; both methods satisfy y = trend + seasonal + residual.',
      },
      {
        key: 'period',
        label: 'Period',
        labelI18n: { 'zh-CN': '周期长度', 'en-US': 'Period' },
        type: 'number',
        min: 2,
        max: 1000,
        step: 1,
        value: this.state.period,
        hint: zh ? '一个周期包含的采样点数（如日周期 24、周周期 7）。' : 'Samples per cycle (24 for a daily cycle, 7 for a weekly one).',
      },
      {
        key: 'trendTest',
        label: 'Trend Test',
        labelI18n: { 'zh-CN': '趋势检验', 'en-US': 'Trend Test' },
        type: 'select',
        value: this.state.trendTest,
        options: [option('mann-kendall', 'Mann–Kendall', 'Mann–Kendall'), option('none', 'None', '不检验')],
        hint: zh ? '并列修正方差 + 连续性校正的正态近似（与 R 一致）。' : 'Tie-corrected variance with the continuity correction (as in R).',
      },
      {
        key: 'alpha',
        label: 'Significance α',
        labelI18n: { 'zh-CN': '显著性水平 α', 'en-US': 'Significance α' },
        type: 'number',
        min: ALPHA_MIN,
        max: ALPHA_MAX,
        step: 0.005,
        value: this.state.alpha,
      },
      {
        key: 'palette',
        label: 'Color',
        labelI18n: { 'zh-CN': '颜色', 'en-US': 'Color' },
        type: 'select',
        value: this.state.palette,
        options: [
          { value: 'multi', label: 'Multi', labelI18n: { 'zh-CN': '多彩', 'en-US': 'Multi' } },
          { value: 'teal', label: 'Teal', labelI18n: { 'zh-CN': '青绿', 'en-US': 'Teal' } },
          { value: 'amber', label: 'Amber', labelI18n: { 'zh-CN': '琥珀', 'en-US': 'Amber' } },
          { value: 'blue', label: 'Blue', labelI18n: { 'zh-CN': '蓝', 'en-US': 'Blue' } },
        ],
      },
      { key: 'width', label: 'Width', labelI18n: { 'zh-CN': '线宽', 'en-US': 'Width' }, type: 'range', min: 1, max: 4, step: 0.5, value: this.state.width },
      { key: 'grid', label: 'Grid', labelI18n: { 'zh-CN': '网格线', 'en-US': 'Grid' }, type: 'checkbox', value: this.state.grid },
      { key: 'normalize', label: 'Normalize', labelI18n: { 'zh-CN': '归一化', 'en-US': 'Normalize' }, type: 'checkbox', value: this.state.normalize },
      {
        key: 'rollWindow',
        label: 'Rolling Mean',
        labelI18n: { 'zh-CN': '移动平均叠加', 'en-US': 'Rolling Mean' },
        hint: zh ? '叠加绘制用的尾部移动平均；0 = 关闭' : 'Display-only trailing mean overlay; 0 = off',
        type: 'range',
        min: 0,
        max: 40,
        step: 1,
        value: this.state.rollWindow,
      },
      seedParam(this.state.seed, zh),
      actionButton('exportCsv', 'Export Series CSV', '导出时序表 CSV'),
      figureActionButton(),
    ];
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  async loadData(file: File) {
    const text = await file.text();
    this.source = text;
    if (!this.applySource(text)) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN' ? 'CSV 中没有可绘制的数值列' : 'No numeric columns found in CSV',
      );
    }
  }

  /**
   * Parse the source, apply the policies and refresh. Returns false when the
   * file carries no usable column (the canvas then stays empty).
   */
  private applySource(text: string): boolean {
    const table = parseSeriesTable(text);
    if (table.columns.length === 0) {
      this.state.cols = [];
      this.state.time = [];
      this.state.range = null;
      this.state.decomposition = null;
      this.refresh();
      return false;
    }
    const timeParse = parseTimeColumn(table.timeTokens, this.state.timeUnit, this.state.timeKind);
    // A row without a usable time cannot be placed on the axis, so the whole
    // row is dropped — for every column at once, keeping them aligned.
    const times: number[] = [];
    const kept: number[][] = table.columns.map(() => []);
    table.timeTokens.forEach((token, row) => {
      const t = parseTimeToken(token, this.state.timeUnit, this.state.timeKind);
      if (t === null) return;
      times.push(t);
      table.columns.forEach((column, index) => {
        kept[index]!.push(readNumericToken(column.tokens[row] ?? '') ?? Number.NaN);
      });
    });
    // Keep the time axis and the values together when the rows arrive shuffled.
    const sorted = sortByTime(times, kept);
    const time = sorted.time;
    const processed: SeriesCol[] = table.columns.map((column, index) => {
      const raw = sorted.series[index] ?? [];
      const missing = applyMissingPolicy(raw, this.state.missingPolicy);
      const outliers = applyOutlierPolicy(missing.values, this.state.outlierPolicy);
      const values = outliers.values;
      const smoothed =
        this.state.smooth === 'none'
          ? values
          : this.state.smooth === 'moving'
            ? movingAverage(values, this.state.smoothWindow)
            : savitzkyGolay(values, this.state.smoothWindow);
      return {
        name: column.name,
        values,
        smoothed,
        imputed: missing.imputed,
        outliers: outliers.outlierIndices,
      };
    });
    this.state.cols = processed;
    this.state.time = time;
    this.state.timeQuality = {
      unparsable: timeParse.unparsable,
      missing: timeParse.missing,
      duplicates: timeParse.duplicates,
      outOfOrder: timeParse.outOfOrder,
    };
    this.state.range = timeRangeOf(time, this.state.timeUnit, this.state.timeKind);
    if (this.state.selected !== 'all' && !processed.some((column) => column.name === this.state.selected)) {
      this.state.selected = 'all';
    }
    this.api.reportDataScale(processed.reduce((sum, column) => sum + column.values.length, 0));
    this.refresh();
    return true;
  }

  /** Recompute the decomposition and the diagnostics, then draw and publish. */
  private refresh(): void {
    const first = this.analysisSeries();
    const affordable = first !== null && first.values.length <= MAX_DECOMPOSE_POINTS;
    const decomposition =
      first && affordable && this.state.decomposeKind !== 'none'
        ? decompose(first.smoothed, this.state.decomposeKind, this.state.period)
        : null;
    this.state.decomposition = decomposition;
    this.draw();
    this.publish();
  }

  /** The series the trend test and the decomposition run on (the first visible). */
  private analysisSeries(): SeriesCol | null {
    const visible = this.visibleSeries();
    return visible[0] ?? null;
  }

  /**
   * Publish the time contract and the trend diagnostics: the declared
   * semantics, the time range, the quality census, the smoothing and
   * decomposition methods, the Mann–Kendall p-value with Sen's slope, the
   * residual statistics and the fingerprints.
   */
  private publish() {
    if (this.state.cols.length === 0) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const s = this.state;
    const metrics: ScienceMetric[] = [];
    const push = (key: string, label: string, value: string, severity: ScienceMetric['severity'], hint?: string) =>
      metrics.push({ key, label, value, severity, ...(hint ? { hint } : {}) });
    let n = 0;
    for (const column of this.state.cols) n += column.values.length;
    push('n', 'n', String(n), 'info');
    push(
      'timeSemantics',
      'time',
      `${s.timeKind} · ${s.timeUnit}`,
      'info',
      bi(api, 'How the first column is read and in which unit it is expressed.', '第一列的时间语义与单位。'),
    );
    if (s.range) {
      push('timeRange', 'range', s.range.label, 'info', bi(api, `Span ${fmtMetric(s.range.span)} ${s.timeUnit}.`, `跨度 ${fmtMetric(s.range.span)} ${s.timeUnit}。`));
      push('cadence', 'cadence', `${fmtMetric(s.range.cadence)} ${s.timeUnit}`, 'info', bi(api, 'Median sampling interval.', '采样间隔的中位数。'));
    }
    const quality = s.timeQuality;
    if (quality.outOfOrder > 0 || quality.duplicates > 0 || quality.unparsable > 0) {
      push(
        'timeQuality',
        'time issues',
        `${quality.outOfOrder} unordered · ${quality.duplicates} duplicate · ${quality.unparsable} unreadable`,
        'warn',
        bi(api, 'Rows were sorted by time; duplicates and unreadable cells are counted, not silently dropped.', '数据行已按时间排序；重复与不可读单元仅计数，未静默丢弃。'),
      );
    }
    let imputed = 0;
    let outliers = 0;
    for (const column of this.state.cols) {
      imputed += column.imputed;
      outliers += column.outliers.length;
    }
    if (imputed > 0 || outliers > 0) {
      push(
        'cleaning',
        'cleaning',
        `${imputed} imputed · ${outliers} outliers`,
        'warn',
        bi(api, `Policy: missing = ${s.missingPolicy}, outliers = ${s.outlierPolicy} (3×IQR fences).`, `策略：缺失 ${s.missingPolicy}，异常值 ${s.outlierPolicy}（3×IQR 围栏）。`),
      );
    }
    push(
      'smoothing',
      'smoothing',
      s.smooth === 'none' ? 'none' : `${s.smooth} (${s.smoothWindow})`,
      'info',
      bi(api, 'Applied before the trend test and the decomposition.', '在趋势检验与分解之前施加。'),
    );
    const first = this.analysisSeries();
    if (first) {
      const mk = s.trendTest === 'mann-kendall' && first.values.length <= 5000 ? mannKendall(first.smoothed) : null;
      const slope = senSlope(s.time, first.smoothed);
      if (mk) {
        push('trendP', 'trend p', fmtP(mk.p), mk.p < s.alpha ? 'info' : 'warn', bi(api, `Mann–Kendall S = ${mk.s}, var(S) = ${fmtMetric(mk.varS)}; two-sided p with the continuity correction.`, `Mann–Kendall S = ${mk.s}，var(S) = ${fmtMetric(mk.varS)}；含连续性校正的双侧 p 值。`));
      }
      if (slope !== null) {
        push('slope', 'slope', `${fmtMetric(slope)} / ${s.timeUnit}`, 'info', bi(api, 'Sen slope: the median of the pairwise slopes, robust to outliers.', 'Sen 斜率：成对斜率的中位数，对离群点稳健。'));
      }
      if (this.state.decomposeKind === 'none') {
        push('residualStats', 'residual', '—', 'info', bi(api, 'Enable a decomposition to publish residual diagnostics.', '启用分解后发布残差诊断。'));
      }
    }
    const d = s.decomposition;
    if (d) {
      const residual = residualStatsOf(d.residual);
      push(
        'decompose',
        'decomposition',
        `${d.method} · period ${d.period}`,
        'info',
        bi(api, `y = trend + seasonal + residual holds to ${d.reconstructionError.toExponential(1)}.`, `y = 趋势 + 季节 + 残差 的恒等式误差为 ${d.reconstructionError.toExponential(1)}。`),
      );
      push(
        'residualStats',
        'residual',
        `sd ${fmtMetric(residual.sd)} · [${fmtMetric(residual.min)}, ${fmtMetric(residual.max)}]`,
        'info',
        bi(api, `n = ${residual.n}${residual.lag1 === null ? '' : `, lag-1 autocorrelation ${fmtMetric(residual.lag1)}`}.`, `n = ${residual.n}${residual.lag1 === null ? '' : `，滞后 1 阶自相关 ${fmtMetric(residual.lag1)}`}。`),
      );
      push('reconstructionError', 'reconstruction', d.reconstructionError.toExponential(2), 'info');
      push('seasonalAmplitude', 'seasonal', fmtMetric(seasonalAmplitude(d)), 'info', bi(api, 'Peak-to-peak amplitude of the seasonal component.', '季节分量的峰峰值。'));
    }
    push('seed', 'seed', String(s.seed), 'info', bi(api, 'Recorded with the parameters; the pipeline is deterministic.', '随参数记录；管线是确定性的。'));
    push(
      'seriesFingerprint',
      'series fingerprint',
      seriesFingerprint(s.time, this.state.cols, `${s.timeKind}|${s.timeUnit}|${s.missingPolicy}|${s.outlierPolicy}|${s.smooth}|${s.smoothWindow}|${s.decomposeKind}|${s.period}`),
      'info',
      bi(api, 'Hash of the time axis and the processed values.', '时间轴与处理后取值的哈希。'),
    );
    push('dataHash', 'data fingerprint', dataFingerprint(this.source), 'info');
    setScienceOutputs(this.manifest.id, metrics);
  }

  async compute(_input: unknown, onProgress?: (p: ComputeProgress) => void): Promise<ComputeResult> {
    const total = 8;
    for (let i = 0; i < total; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      onProgress?.({ done: i + 1, total });
    }
    if (this.state.cols.length === 0) return { ok: false, error: 'no data' };
    const stats = this.state.cols.map((c) => {
      // Iterate instead of Math.min(...array): spreading a large array throws
      // RangeError (maximum call stack size exceeded).
      let min = Infinity;
      let max = -Infinity;
      for (const v of c.values) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
      return { name: c.name, count: c.values.length, min, max };
    });
    return { ok: true, output: { series: stats } };
  }

  /** Export the processed table: time, value, smoothed, components, flags. */
  private exportCsv(): void {
    if (this.state.cols.length === 0) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载时间序列数据。' : 'Load time-series data first.');
      return;
    }
    const d = this.state.decomposition;
    const analysis = this.analysisSeries();
    const rows: Array<Array<string | number>> = [];
    for (const column of this.state.cols) {
      const isAnalysis = column === analysis;
      column.values.forEach((value, index) => {
        rows.push([
          this.state.time[index] ?? '',
          column.name,
          Number.isFinite(value) ? value : '',
          Number.isFinite(column.smoothed[index]!) ? column.smoothed[index]! : '',
          isAnalysis && d && Number.isFinite(d.trend[index]!) ? d.trend[index]! : '',
          isAnalysis && d && Number.isFinite(d.seasonal[index]!) ? d.seasonal[index]! : '',
          isAnalysis && d && Number.isFinite(d.residual[index]!) ? d.residual[index]! : '',
          Number.isFinite(value) ? 'no' : 'yes',
          column.outliers.includes(index) ? 'yes' : 'no',
        ]);
      });
    }
    exportRowsCsv(
      this.api,
      'timeseries',
      ['t', 'series', 'value', 'smoothed', 'trend', 'seasonal', 'residual', 'missing', 'outlier'],
      rows,
    );
  }

  /** Vector panels: the traces, plus the decomposition when it is enabled. */
  private figurePanels(): PlotSpec[] {
    const visible = this.visibleSeries();
    if (visible.length === 0) return [];
    const colours = (PALETTES[this.state.palette] ?? PALETTES.multi) as string[];
    const step = Math.max(1, Math.ceil(this.state.time.length / 5_000));
    const series: PlotSeries[] = [];
    visible.forEach((column, index) => {
      const colour = colours[index % colours.length] ?? '#2dd4bf';
      const values = this.state.normalize ? normalizeOf(column.values) : column.values;
      series.push({
        name: column.name,
        kind: 'line',
        color: colour,
        points: this.state.time.flatMap((t, i) =>
          i % step === 0 && Number.isFinite(values[i]!) ? [{ x: t, y: values[i]! }] : [],
        ),
      });
      if (this.state.smooth !== 'none') {
        series.push({
          name: `${column.name} · ${this.state.smooth}`,
          kind: 'line',
          color: colour,
          dash: [5, 3],
          points: this.state.time.flatMap((t, i) =>
            i % step === 0 && Number.isFinite(column.smoothed[i]!) ? [{ x: t, y: column.smoothed[i]! }] : [],
          ),
        });
      }
    });
    const xLabel = this.state.timeKind === 'timestamp' ? 'time' : `${this.state.timeKind} (${this.state.timeUnit})`;
    const panels: PlotSpec[] = [
      {
        width: FIGURE_PANEL_WIDTH,
        height: FIGURE_PANEL_HEIGHT,
        title: 'Time series',
        xLabel,
        yLabel: this.state.normalize ? 'normalised value' : 'value',
        grid: this.state.grid,
        legend: series.length > 1 && series.length <= 8,
        series,
      },
    ];
    const d = this.state.decomposition;
    if (d) {
      const components: PlotSeries[] = [
        { name: 'trend', kind: 'line', color: '#fbbf24', points: componentPoints(this.state.time, d.trend) },
        { name: 'seasonal', kind: 'line', color: '#60a5fa', points: componentPoints(this.state.time, d.seasonal) },
        { name: 'residual', kind: 'line', color: '#fb7185', points: componentPoints(this.state.time, d.residual) },
      ];
      panels.push({
        width: FIGURE_PANEL_WIDTH,
        height: FIGURE_PANEL_HEIGHT,
        title: `${d.method} decomposition (period ${d.period})`,
        xLabel,
        yLabel: 'component',
        grid: true,
        legend: true,
        series: components,
      });
    }
    return panels;
  }

  private async sendFigure(): Promise<void> {
    const panels = this.figurePanels();
    if (panels.length === 0) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载时间序列数据。' : 'Load time-series data first.');
      return;
    }
    const d = this.state.decomposition;
    const range = this.state.range;
    await pushPanelsToFigure(
      this.api,
      { zh: '时间序列图', en: 'Time Series' },
      {
        zh:
          `时间序列插件导出 ${panels.length} 个矢量面板：${this.state.cols.length} 条序列（${this.state.timeKind}，单位 ${this.state.timeUnit}）` +
          `${range ? `，时间范围 ${range.label}，采样间隔中位数 ${fmtMetric(range.cadence)} ${this.state.timeUnit}` : ''}` +
          `${d ? `；${d.method} 分解（周期 ${d.period}），恒等式误差 ${d.reconstructionError.toExponential(1)}` : ''}；` +
          `序列指纹 ${seriesFingerprint(this.state.time, this.state.cols, d ? d.method : 'none')}。`,
        en:
          `Time-series plugin export of ${panels.length} vector panels: ${this.state.cols.length} series (${this.state.timeKind}, unit ${this.state.timeUnit})` +
          `${range ? `, range ${range.label}, median cadence ${fmtMetric(range.cadence)} ${this.state.timeUnit}` : ''}` +
          `${d ? `; ${d.method} decomposition (period ${d.period}), identity error ${d.reconstructionError.toExponential(1)}` : ''}; ` +
          `series fingerprint ${seriesFingerprint(this.state.time, this.state.cols, d ? d.method : 'none')}.`,
      },
      panels.map((spec, index) => ({ ...panelPlace(index), tag: panelTag(index), spec })),
    );
  }

  private draw() {
    if (!this.ctx?.canvas2d) return;
    const canvas = this.ctx.canvas2d;
    canvas.width = canvas.clientWidth || 400;
    canvas.height = canvas.clientHeight || 300;
    const g = canvas.getContext('2d');
    if (!g) return;
    const bg = getComputedStyle(canvas).backgroundColor || '#0a0e13';
    g.fillStyle = bg;
    g.fillRect(0, 0, canvas.width, canvas.height);

    const visible = this.visibleSeries();
    if (visible.length === 0) {
      clearScienceOutputs(this.manifest.id);
      this.drawHint(g, canvas);
      return;
    }

    // The Normalize toggle maps each series to its own [0, 1] range so series
    // with wildly different scales become comparable.
    const series: SeriesCol[] = this.state.normalize
      ? visible.map((column) => ({ ...column, values: normalizeOf(column.values), smoothed: normalizeOf(column.smoothed) }))
      : visible;

    const padL = 8;
    const padR = 8;
    const padT = 10;
    const padB = 20;
    const plotW = canvas.width - padL - padR;
    const plotH = canvas.height - padT - padB;

    const range = this.state.range;
    const tMin = range ? range.start : 0;
    const tMax = range && range.end > range.start ? range.end : tMin + 1;

    let minY = 0;
    let maxY = 1;
    for (const s of series) {
      for (const v of s.values) {
        if (!Number.isFinite(v)) continue;
        if (v < minY) minY = v;
        if (v > maxY) maxY = v;
      }
    }
    const spanY = maxY - minY || 1;

    if (this.state.grid) {
      g.strokeStyle = 'rgba(127, 140, 160, 0.1)';
      g.lineWidth = 1;
      g.beginPath();
      for (let i = 0; i <= 5; i += 1) {
        const y = padT + (plotH * i) / 5;
        g.moveTo(padL, y);
        g.lineTo(canvas.width - padR, y);
      }
      g.stroke();
    }

    // axes
    g.strokeStyle = 'rgba(127, 140, 160, 0.35)';
    g.beginPath();
    g.moveTo(padL, padT);
    g.lineTo(padL, canvas.height - padB);
    g.lineTo(canvas.width - padR, canvas.height - padB);
    g.stroke();

    const toX = (t: number) => padL + ((t - tMin) / (tMax - tMin || 1)) * plotW;
    const toY = (v: number) => {
      const n = (v - minY) / spanY;
      return canvas.height - padB - n * plotH;
    };

    // Time tick labels: the declared semantics decide the formatting.
    g.fillStyle = 'rgba(148, 163, 184, 0.8)';
    g.font = `10px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'center';
    for (let i = 0; i <= 2; i += 1) {
      const t = tMin + ((tMax - tMin) * i) / 2;
      const label = timeLabel(t, this.state.timeUnit, this.state.timeKind);
      g.fillText(label.replace('T', ' ').replace(/\.000Z?$/, '').slice(0, 20), toX(t), canvas.height - 6);
    }

    const colors = (PALETTES[this.state.palette] ?? PALETTES.multi) as string[];
    for (let s = 0; s < series.length; s += 1) {
      const col = series[s]!;
      const color = colors[s % colors.length] ?? '#2dd4bf';
      g.strokeStyle = color;
      g.lineWidth = this.state.width;
      g.lineJoin = 'round';
      g.beginPath();
      let started = false;
      col.values.forEach((v, i) => {
        const t = this.state.time[i];
        if (t === undefined || !Number.isFinite(v)) {
          // A gap breaks the polyline instead of inventing a bridge.
          started = false;
          return;
        }
        const x = toX(t);
        const y = toY(v);
        if (!started) {
          g.moveTo(x, y);
          started = true;
        } else g.lineTo(x, y);
      });
      g.stroke();
      // Analysis smoothing (solid, thin) sits on top of the raw trace.
      if (this.state.smooth !== 'none') {
        g.strokeStyle = `${color}aa`;
        g.lineWidth = this.state.width + 1;
        g.beginPath();
        started = false;
        col.smoothed.forEach((v, i) => {
          const t = this.state.time[i];
          if (t === undefined || !Number.isFinite(v)) {
            started = false;
            return;
          }
          const x = toX(t);
          const y = toY(v);
          if (!started) {
            g.moveTo(x, y);
            started = true;
          } else g.lineTo(x, y);
        });
        g.stroke();
      }
      // Outlier markers keep the flagged points visible after clipping.
      for (const index of col.outliers) {
        const t = this.state.time[index];
        const v = this.state.cols[s]?.values[index];
        if (t === undefined || v === undefined || !Number.isFinite(v)) continue;
        g.strokeStyle = '#fb7185';
        g.lineWidth = 1;
        g.beginPath();
        g.arc(toX(t), toY(v), 3, 0, Math.PI * 2);
        g.stroke();
      }
    }

    // Optional rolling-mean overlay (trailing window; 0/1 = off).
    if (this.state.rollWindow > 1) {
      const w = this.state.rollWindow;
      g.setLineDash([5, 3]);
      g.lineWidth = this.state.width + 0.5;
      for (let s = 0; s < series.length; s += 1) {
        const col = series[s]!;
        const color = colors[s % colors.length] ?? '#2dd4bf';
        g.strokeStyle = color;
        g.beginPath();
        let sum = 0;
        col.values.forEach((v, i) => {
          sum += Number.isFinite(v) ? v : 0;
          if (i >= w) sum -= Number.isFinite(col.values[i - w]!) ? col.values[i - w]! : 0;
          const m = i < w - 1 ? sum / (i + 1) : sum / w;
          const t = this.state.time[i];
          if (t === undefined) return;
          const x = toX(t);
          const y = toY(m);
          if (i === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        });
        g.stroke();
      }
      g.setLineDash([]);
    }

    // legend
    g.textAlign = 'left';
    g.font = `11px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    let lx = padL;
    for (let s = 0; s < series.length; s += 1) {
      const col = series[s]!;
      const color = colors[s % colors.length] ?? '#2dd4bf';
      const label = col.name;
      g.fillStyle = color;
      g.fillRect(lx, 4, 10, 2);
      g.fillStyle = 'rgba(200, 214, 228, 0.9)';
      g.fillText(label, lx + 14, 9);
      lx += 18 + g.measureText(label).width;
      if (lx > canvas.width - 60) break;
    }
  }

  private visibleSeries(): SeriesCol[] {
    if (this.state.selected === 'all') return this.state.cols;
    return this.state.cols.filter((c) => c.name === this.state.selected);
  }

  private drawHint(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement) {
    g.fillStyle = 'rgba(150, 165, 185, 0.85)';
    g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'center';
    const msg =
      this.api.locale === 'zh-CN'
        ? '未加载数据 — 拖入 .csv 文件或打开「示例数据」'
        : 'No data — drop a .csv file or load sample data';
    g.fillText(msg, canvas.width / 2, canvas.height / 2);
  }
}

/** One parsed column: its name and the value tokens of every data row. */
export interface ParsedSeriesColumn {
  name: string;
  tokens: string[];
}

export interface SeriesTable {
  /** The first column of every data row, unparsed. */
  timeTokens: string[];
  columns: ParsedSeriesColumn[];
}

/**
 * Split a CSV into the time column and the value columns. The first column is
 * the time axis (spec 019); the remaining columns are series. A token that is
 * blank or a known missing marker becomes NaN, other unreadable cells are kept
 * as NaN too but the cleaning census reports them.
 */
export function parseSeriesTable(text: string): SeriesTable {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  if (lines.length < 2) return { timeTokens: [], columns: [] };
  const split = (line: string) => line.split(',').map((cell) => cell.trim());
  const first = split(lines[0]!);
  const hasHeader = first.some((cell) => readNumericToken(cell) === null && !isMissingToken(cell));
  const dataLines = hasHeader ? lines.slice(1) : lines;
  const names = hasHeader ? first : first.map((_, i) => `col${i + 1}`);
  const width = Math.max(...dataLines.map((line) => split(line).length));
  if (width < 2) {
    // A single-column file keeps the legacy reading: the row index is the
    // time axis and the column itself is the series.
    const tokens = dataLines.map((line) => split(line)[0] ?? '');
    return { timeTokens: dataLines.map((_, index) => String(index)), columns: [{ name: names[0] ?? 'col1', tokens }] };
  }
  const columns: ParsedSeriesColumn[] = [];
  for (let index = 1; index < width; index += 1) {
    columns.push({ name: names[index] ?? `col${index + 1}`, tokens: [] });
  }
  const timeTokens: string[] = [];
  for (const line of dataLines) {
    const parts = split(line);
    timeTokens.push(parts[0] ?? '');
    columns.forEach((column, index) => {
      column.tokens.push(parts[index + 1] ?? '');
    });
  }
  return {
    timeTokens,
    columns: columns.filter((column) => column.tokens.some((token) => readNumericToken(token) !== null)),
  };
}

/** Tokens → numbers, with missing and unreadable cells becoming NaN. */
function normalizeOf(values: readonly number[]): number[] {
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const span = max - min || 1;
  return values.map((value) => (Number.isFinite(value) ? (value - min) / span : Number.NaN));
}

function componentPoints(time: readonly number[], component: readonly number[]): Array<{ x: number; y: number }> {
  const step = Math.max(1, Math.ceil(time.length / 5_000));
  const points: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < time.length; i += step) {
    const value = component[i];
    if (value === undefined || !Number.isFinite(value)) continue;
    points.push({ x: time[i]!, y: value });
  }
  return points;
}

function seasonalAmplitude(decomposition: Decomposition): number {
  let min = Infinity;
  let max = -Infinity;
  for (const value of decomposition.seasonal) {
    if (!Number.isFinite(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return Number.isFinite(min) && Number.isFinite(max) ? max - min : Number.NaN;
}

function isTimeUnit(value: unknown): value is TimeUnit {
  return value === 'ms' || value === 's' || value === 'min' || value === 'h' || value === 'd';
}

export default function createTimeSeriesPlugin(): Plugin {
  return new TimeSeriesPlugin();
}
