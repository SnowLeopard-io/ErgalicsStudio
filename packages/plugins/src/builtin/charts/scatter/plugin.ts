// ==========================================================================
// Example plugin: Scatter Plot (散点图) — research-grade
//
// `x y [c|label]` columns drawn with the regression diagnostics of spec 017:
// the correlation (Pearson / Spearman / Kendall) with its interval, least
// squares or Theil–Sen regression, the mean-response band, and a residual
// table with leverage, standardized residuals and Cook's distance so an
// influential point can be named instead of merely seen.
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
import { actionButton, actionFired, exportRowsCsv } from '@ergalics/plugin-sdk/tools';
import { pushPanelsToFigure, panelPlace, panelTag, FIGURE_PANEL_HEIGHT, FIGURE_PANEL_WIDTH } from '@ergalics/plugin-sdk/bridges';
import { bi, fmtP } from '../../shared/chartStats';
import { clampNumber, dataFingerprint, readSeed, seedParam } from '../../shared/chartResearch';
import { figureActionButton, figureActionFired } from '../shared/figure';

import { scatterManifest } from './manifest';
import {
  MAX_SCATTER_POINTS,
  bandCurve,
  bootstrapCorrelation,
  correlation,
  parseScatterTable,
  regressionFit,
  residualTable,
  scatterFingerprint,
  xsOf,
  ysOf,
  type CorrMethod,
  type CorrelationResult,
  type MissingPolicy,
  type Regression,
  type RegressionFit,
  type ResidualRow,
  type ScatterPoint,
  type ScatterTable,
} from './regression';

export { scatterManifest } from './manifest';
export { extractHeaders, parseScatterTable } from './regression';

/** Legacy row shape kept for the built-in plugin tests. */
interface Row {
  x: number;
  y: number;
  c?: number;
}

interface State {
  size: number;
  colorBy: 'auto' | 'solid';
  showTrendline: boolean;
  regression: Regression;
  corrMethod: CorrMethod;
  alpha: number;
  missingPolicy: MissingPolicy;
  xUnit: string;
  yUnit: string;
  pointLabel: boolean;
  seed: number;
  hasData: boolean;
}

const ALPHA_MIN = 0.001;
const ALPHA_MAX = 0.5;
/** Cook's distance above which a point is called influential. */
const COOK_LIMIT = 4;

export class ScatterPlugin implements Plugin {
  readonly manifest = scatterManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private points: ScatterPoint[] = [];
  private table: ScatterTable | null = null;
  private source = '';
  /** Column names captured from a leading header line, used as axis titles. */
  private headers: string[] | null = null;
  private cMin = 0;
  private cMax = 1;
  private corr: CorrelationResult | null = null;
  private bootstrap: { low: number; high: number } | null = null;
  private fit: RegressionFit | null = null;
  private residuals: ResidualRow[] = [];
  private band: Array<{ x: number; y: number; low: number; high: number }> = [];
  private state: State = {
    size: 2,
    colorBy: 'auto',
    showTrendline: true,
    regression: 'ols',
    corrMethod: 'pearson',
    alpha: 0.05,
    missingPolicy: 'drop',
    xUnit: '',
    yUnit: '',
    pointLabel: false,
    seed: 42,
    hasData: false,
  };

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.ctx = null;
    this.points = [];
    this.table = null;
    this.fit = null;
    this.residuals = [];
    this.band = [];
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
    let structural = false;
    if (typeof params.size === 'number') {
      this.state.size = Math.max(1, Math.min(8, Math.round(params.size)));
    }
    if (params.colorBy === 'auto' || params.colorBy === 'solid') this.state.colorBy = params.colorBy;
    if (typeof params.showTrendline === 'boolean' && params.showTrendline !== this.state.showTrendline) {
      this.state.showTrendline = params.showTrendline;
      // The band is part of the model, so the strip is republished with it.
      structural = true;
    }
    if (params.regression === 'ols' || params.regression === 'robust' || params.regression === 'none') {
      if (params.regression !== this.state.regression) structural = true;
      this.state.regression = params.regression;
    }
    if (params.corrMethod === 'pearson' || params.corrMethod === 'spearman' || params.corrMethod === 'kendall') {
      if (params.corrMethod !== this.state.corrMethod) structural = true;
      this.state.corrMethod = params.corrMethod;
    }
    if (params.alpha !== undefined) {
      const alpha = clampNumber(params.alpha, ALPHA_MIN, ALPHA_MAX, this.state.alpha);
      if (alpha !== this.state.alpha) structural = true;
      this.state.alpha = alpha;
    }
    if (params.missingPolicy === 'drop' || params.missingPolicy === 'zero' || params.missingPolicy === 'mean') {
      if (params.missingPolicy !== this.state.missingPolicy) {
        this.state.missingPolicy = params.missingPolicy;
        // The policy decides which rows exist, so the source text is re-read.
        if (this.source) this.applyTable(parseScatterTable(this.source, this.state.missingPolicy));
      }
    }
    if (typeof params.xUnit === 'string' && params.xUnit.slice(0, 16) !== this.state.xUnit) {
      this.state.xUnit = params.xUnit.slice(0, 16);
      // The strip publishes the declared units, so they republish the record.
      structural = true;
    }
    if (typeof params.yUnit === 'string' && params.yUnit.slice(0, 16) !== this.state.yUnit) {
      this.state.yUnit = params.yUnit.slice(0, 16);
      structural = true;
    }
    if (typeof params.pointLabel === 'boolean') this.state.pointLabel = params.pointLabel;
    if (params.seed !== undefined) {
      const seed = readSeed(params.seed, this.state.seed);
      if (seed !== this.state.seed) structural = true;
      this.state.seed = seed;
    }
    // Recompute first: the export and the panel must reflect this very payload.
    if (structural) this.refresh();
    else this.draw();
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
        key: 'regression',
        label: 'Regression',
        labelI18n: { 'zh-CN': '回归方法', 'en-US': 'Regression' },
        type: 'select',
        value: this.state.regression,
        options: [
          option('ols', 'Ordinary least squares', '最小二乘'),
          option('robust', 'Theil–Sen (robust)', 'Theil–Sen（稳健）'),
          option('none', 'None', '不拟合'),
        ],
        hint: zh
          ? '稳健回归取成对斜率的中位数，对离群点不敏感；残差表的杠杆与 Cook 距离按最小二乘帽子矩阵给出。'
          : 'The robust fit is the median of the pairwise slopes, insensitive to outliers; the leverage and Cook columns come from the least-squares hat matrix.',
      },
      {
        key: 'corrMethod',
        label: 'Correlation',
        labelI18n: { 'zh-CN': '相关系数', 'en-US': 'Correlation' },
        type: 'select',
        value: this.state.corrMethod,
        options: [
          option('pearson', 'Pearson r', 'Pearson r'),
          option('spearman', 'Spearman ρ', 'Spearman ρ'),
          option('kendall', 'Kendall τ_b', 'Kendall τ_b'),
        ],
        hint: zh
          ? '区间由 Fisher z 变换给出（近似）；Kendall 的 p 在样本小时枚举全部排列，否则用固定种子蒙特卡洛。'
          : 'The interval uses the Fisher z transform (approximate); Kendall p enumerates every permutation for small samples and falls back to seeded Monte Carlo.',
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
        hint: zh ? '置信水平为 1 − α。' : 'The confidence level is 1 − α.',
      },
      {
        key: 'missingPolicy',
        label: 'Missing Cells',
        labelI18n: { 'zh-CN': '缺失单元', 'en-US': 'Missing Cells' },
        type: 'select',
        value: this.state.missingPolicy,
        options: [
          option('drop', 'Drop the row', '删除整行'),
          option('zero', 'Impute 0', '以 0 填补'),
          option('mean', 'Impute column mean', '以列均值填补'),
        ],
        hint: zh
          ? '空单元、NA、短横线按缺失处理；补值行数与删除行数都会随图发布。'
          : 'Blank cells, NA and dashes count as missing; the imputed and dropped row counts reach the strip.',
      },
      { key: 'xUnit', label: 'X Unit', labelI18n: { 'zh-CN': 'X 单位', 'en-US': 'X Unit' }, type: 'text', value: this.state.xUnit, placeholder: 's' },
      { key: 'yUnit', label: 'Y Unit', labelI18n: { 'zh-CN': 'Y 单位', 'en-US': 'Y Unit' }, type: 'text', value: this.state.yUnit, placeholder: 'm' },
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
        labelI18n: { 'zh-CN': '趋势线与置信带', 'en-US': 'Trend Line & Band' },
        type: 'checkbox',
        value: this.state.showTrendline,
      },
      {
        key: 'pointLabel',
        label: 'Label Influential Points',
        labelI18n: { 'zh-CN': '标注影响点', 'en-US': 'Label Influential Points' },
        type: 'checkbox',
        value: this.state.pointLabel,
        hint: zh
          ? `Cook 距离大于 ${COOK_LIMIT}/n 的点会画圈并标注行号或第三列名称。`
          : `Points with a Cook distance above ${COOK_LIMIT}/n are ringed and named by their row or third column.`,
      },
      seedParam(this.state.seed, zh),
      actionButton('exportCsv', 'Export Residual CSV', '导出残差表 CSV'),
      figureActionButton(),
    ];
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  async loadData(file: File) {
    const text = await file.text();
    this.source = text;
    const table = parseScatterTable(text, this.state.missingPolicy);
    this.headers = table.headers;
    this.applyTable(table);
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
    const points: ScatterPoint[] = data
      .slice(0, MAX_SCATTER_POINTS)
      .map((row, index) => ({
        row: index + 1,
        x: row.x,
        y: row.y,
        ...(typeof row.value === 'number' ? { c: row.value } : {}),
      }));
    this.source = points.map((point) => `${point.x},${point.y}`).join('\n');
    this.applyTable({ points, dropped: [], headers: this.headers, xMissing: 0, yMissing: 0, xImputed: 0, yImputed: 0 });
  }

  /** Shared ingestion tail: empty-check, color range, diagnostics + render. */
  private applyTable(table: ScatterTable) {
    if (table.points.length < 2) {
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
    this.table = table;
    this.points = table.points;
    this.state.hasData = true;
    let cMin = Infinity;
    let cMax = -Infinity;
    for (const point of this.points) {
      if (point.c !== undefined) {
        if (point.c < cMin) cMin = point.c;
        if (point.c > cMax) cMax = point.c;
      }
    }
    if (Number.isFinite(cMin)) {
      this.cMin = cMin;
      this.cMax = cMax;
    }
    this.api.reportDataScale(this.points.length);
    this.refresh();
    const removed = table.dropped.length + table.xImputed + table.yImputed;
    if (removed > 0) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN'
          ? `缺失数据处理：删除 ${table.dropped.length} 行，补值 ${table.xImputed + table.yImputed} 个单元`
          : `Missing cells: ${table.dropped.length} rows dropped, ${table.xImputed + table.yImputed} cells imputed`,
      );
    }
  }

  /** Recompute the diagnostics, then draw and publish. */
  private refresh(): void {
    if (!this.state.hasData || this.points.length < 2) {
      this.fit = null;
      this.corr = null;
      this.bootstrap = null;
      this.residuals = [];
      this.band = [];
      this.draw();
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const xs = xsOf(this.points);
    const ys = ysOf(this.points);
    this.fit = regressionFit(xs, ys, this.state.regression, this.state.alpha);
    this.corr = correlation(xs, ys, this.state.corrMethod, this.state.alpha, { seed: this.state.seed });
    const boot = bootstrapCorrelation(xs, ys, this.state.corrMethod, this.state.alpha, this.state.seed);
    this.bootstrap = boot.method === 'bootstrap' ? { low: boot.low, high: boot.high } : null;
    this.residuals = this.fit && this.fit.n >= 3 ? residualTable(this.points, this.fit, this.state.alpha) : [];
    this.band = this.fit && this.fit.method === 'ols' && this.state.showTrendline ? bandCurve(this.points, this.fit, this.state.alpha) : [];
    this.draw();
    this.publish();
  }

  /**
   * Publish the diagnostics: n, the correlation with its interval and p, the
   * slope / intercept / RMSE of the requested fit, and the influence count.
   */
  private publish(): void {
    if (!this.state.hasData || this.points.length < 2) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const metrics: ScienceMetric[] = [];
    const s = this.state;
    metrics.push({ key: 'n', label: 'n', value: String(this.points.length), severity: 'info' });
    const corr = this.corr;
    if (corr) {
      const label = corr.method === 'pearson' ? 'r' : corr.method === 'spearman' ? 'ρ' : 'τ_b';
      metrics.push({
        key: 'r',
        label,
        value: fmtMetric(corr.value),
        severity: 'info',
        hint: bi(api, `${corr.method} correlation of x and y.`, `x 与 y 的 ${corr.method} 相关系数。`),
      });
      metrics.push({ key: 'pValue', label: 'p', value: fmtP(corr.p), severity: 'info', hint: bi(api, `Two-sided p (${corr.pMethod === 't' ? 't approximation' : corr.pMethod === 'exact' ? 'exact permutation' : 'normal approximation with ties'}).`, `双侧 p 值（${corr.pMethod === 't' ? 't 近似' : corr.pMethod === 'exact' ? '精确排列' : '带并列校正的正态近似'}）。`) });
      metrics.push({
        key: 'ciLow',
        label: 'CI low',
        value: fmtMetric(corr.low),
        severity: 'info',
        hint: bi(api, `Fisher-z interval at ${((1 - s.alpha) * 100).toFixed(1)}% (approximate for ρ / τ).`, `Fisher z 区间（置信水平 ${((1 - s.alpha) * 100).toFixed(1)}%，ρ / τ 为近似）。`),
      });
      metrics.push({ key: 'ciHigh', label: 'CI high', value: fmtMetric(corr.high), severity: 'info' });
      if (this.bootstrap) {
        metrics.push({
          key: 'ciBootstrap',
          label: 'bootstrap CI',
          value: `${fmtMetric(this.bootstrap.low)} … ${fmtMetric(this.bootstrap.high)}`,
          severity: 'info',
          hint: bi(api, `Percentile bootstrap resampling the paired rows (seed ${s.seed}).`, `对成对行做百分位自助（种子 ${s.seed}）。`),
        });
      }
    }
    const fit = this.fit;
    if (fit) {
      metrics.push({
        key: 'slope',
        label: 'slope',
        value: `${fmtMetric(fit.slope)} [${fmtMetric(fit.slopeLow)}, ${fmtMetric(fit.slopeHigh)}]`,
        severity: 'info',
        hint: fit.method === 'ols'
          ? bi(api, `Least-squares slope with its ${((1 - s.alpha) * 100).toFixed(1)}% t interval.`, `最小二乘斜率及其 ${((1 - s.alpha) * 100).toFixed(1)}% t 区间。`)
          : bi(api, 'Theil–Sen slope (median of the pairwise slopes) with Sen\'s order-statistic interval.', 'Theil–Sen 斜率（成对斜率的中位数）与 Sen 次序统计量区间。'),
      });
      metrics.push({ key: 'intercept', label: 'intercept', value: fmtMetric(fit.intercept), severity: 'info' });
      metrics.push({
        key: 'rmse',
        label: 'RMSE',
        value: fmtMetric(fit.rmse),
        severity: 'info',
        hint: bi(api, 'Residual standard error √(SSE/(n−2)).', '残差标准误 √(SSE/(n−2))。'),
      });
      metrics.push({ key: 'r2', label: 'R²', value: fmtMetric(fit.r2), severity: 'info' });
      const influential = this.residuals.filter((row) => row.influential);
      metrics.push({
        key: 'influential',
        label: `Cook D > ${COOK_LIMIT}/n`,
        value: String(influential.length),
        severity: influential.length > 0 ? 'warn' : 'info',
        hint: bi(api, 'Points whose Cook distance exceeds 4/n; they are named in the residual table.', 'Cook 距离超过 4/n 的点；残差表逐行给出。'),
      });
      if (influential.length > 0) {
        const named = influential
          .slice(0, 3)
          .map((row) => `${row.label ?? `#${row.row}`} (D=${row.cooks.toPrecision(3)})`)
          .join(', ');
        metrics.push({ key: 'influentialPoints', label: 'worst', value: named, severity: 'warn' });
      }
    } else if (s.regression === 'none') {
      metrics.push({ key: 'regression', label: 'regression', value: 'none', severity: 'info' });
    } else {
      metrics.push({
        key: 'regression',
        label: 'regression',
        value: 'undefined',
        severity: 'warn',
        hint: bi(api, 'A fit needs at least three distinct x values.', '拟合至少需要三个不同的 x 值。'),
      });
    }
    metrics.push({ key: 'corrMethod', label: 'method', value: s.corrMethod, severity: 'info' });
    metrics.push({ key: 'alpha', label: 'α', value: fmtMetric(s.alpha), severity: 'info' });
    if (this.table && (this.table.xMissing > 0 || this.table.yMissing > 0)) {
      metrics.push({
        key: 'missing',
        label: 'missing cells',
        value: `${this.table.xMissing}x / ${this.table.yMissing}y`,
        severity: this.table.dropped.length > 0 ? 'warn' : 'info',
        hint: bi(api, `Policy "${s.missingPolicy}": ${this.table.dropped.length} rows dropped, ${this.table.xImputed + this.table.yImputed} cells imputed.`, `策略「${s.missingPolicy}」：删除 ${this.table.dropped.length} 行，补值 ${this.table.xImputed + this.table.yImputed} 个单元。`),
      });
    }
    if (s.xUnit || s.yUnit) {
      metrics.push({ key: 'units', label: 'units', value: `x: ${s.xUnit || '—'} · y: ${s.yUnit || '—'}`, severity: 'info' });
    }
    metrics.push({ key: 'seed', label: 'seed', value: String(s.seed), severity: 'info' });
    metrics.push({
      key: 'scatterFingerprint',
      label: 'model fingerprint',
      value: scatterFingerprint(this.points, this.fit, s.corrMethod),
      severity: 'info',
      hint: bi(api, 'Hash of the model and the rounded points; identical for a rerun.', '模型与取整后数据点的哈希；重跑一致。'),
    });
    metrics.push({ key: 'dataHash', label: 'data fingerprint', value: dataFingerprint(this.source), severity: 'info' });
    setScienceOutputs(this.manifest.id, metrics);
  }

  /** Residual table: one row per plotted point, reconciling with the CSV. */
  private exportCsv(): void {
    if (!this.state.hasData || this.points.length < 2) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载散点数据。' : 'Load scatter data first.');
      return;
    }
    const byRow = new Map(this.residuals.map((row) => [row.row, row]));
    const rows = this.points.map((point) => {
      const diagnostic = byRow.get(point.row);
      return [
        point.row,
        point.x,
        point.y,
        diagnostic?.fitted ?? '',
        diagnostic?.residual ?? '',
        diagnostic?.standardized ?? '',
        diagnostic?.leverage ?? '',
        diagnostic?.cooks ?? '',
        diagnostic?.low ?? '',
        diagnostic?.high ?? '',
        diagnostic ? (diagnostic.influential ? 'yes' : 'no') : '',
        point.label ?? '',
      ];
    });
    exportRowsCsv(
      this.api,
      'scatter-residuals',
      ['row', 'x', 'y', 'fitted', 'residual', 'standardized', 'leverage', 'cooks', 'low', 'high', 'influential', 'label'],
      rows,
    );
  }

  /** Scatter panel + residual panel, as the spec's figure-sheet link asks. */
  private scatterSpec(): PlotSpec {
    const step = Math.max(1, Math.ceil(this.points.length / 20_000));
    const points = this.points.filter((_, i) => i % step === 0).map((point) => ({ x: point.x, y: point.y }));
    const series: PlotSeries[] = [{
      name: this.headers?.[2] ?? 'value',
      kind: 'scatter',
      color: '#2dd4bf',
      points,
    }];
    if (this.state.showTrendline && this.fit) {
      if (this.band.length > 1) {
        series.push({
          name: `${((1 - this.state.alpha) * 100).toFixed(0)}% band`,
          kind: 'line',
          color: 'rgba(251, 191, 36, 0.45)',
          points: this.band.map((entry) => ({ x: entry.x, y: entry.high })),
        });
        series.push({
          name: `${((1 - this.state.alpha) * 100).toFixed(0)}% band`,
          kind: 'line',
          color: 'rgba(251, 191, 36, 0.45)',
          points: this.band.map((entry) => ({ x: entry.x, y: entry.low })),
        });
      }
      series.push({
        name: this.fit.method === 'ols' ? 'OLS fit' : 'Theil–Sen fit',
        kind: 'line',
        color: '#fbbf24',
        dash: this.fit.method === 'ols' ? [6, 4] : [3, 3],
        points: this.band.length > 1
          ? this.band.map((entry) => ({ x: entry.x, y: entry.y }))
          : this.points.slice(0, 2).map((point) => ({ x: point.x, y: this.fit!.intercept + this.fit!.slope * point.x })),
      });
    }
    return {
      width: FIGURE_PANEL_WIDTH,
      height: FIGURE_PANEL_HEIGHT,
      title: 'Scatter plot',
      xLabel: this.state.xUnit ? `${this.headers?.[0] ?? 'x'} (${this.state.xUnit})` : this.headers?.[0] ?? 'x',
      yLabel: this.state.yUnit ? `${this.headers?.[1] ?? 'y'} (${this.state.yUnit})` : this.headers?.[1] ?? 'y',
      grid: true,
      legend: series.length > 1,
      series,
    };
  }

  /** Residuals against the fitted value, with the zero line. */
  private residualSpec(): PlotSpec | null {
    if (this.residuals.length === 0) return null;
    const series: PlotSeries[] = [{
      name: 'residuals',
      kind: 'scatter',
      color: '#60a5fa',
      points: this.residuals.map((row) => ({ x: row.fitted, y: row.residual })),
    }];
    const influential = this.residuals.filter((row) => row.influential);
    if (influential.length > 0) {
      series.push({
        name: 'Cook D > 4/n',
        kind: 'scatter',
        color: '#fb7185',
        points: influential.map((row) => ({ x: row.fitted, y: row.residual })),
      });
    }
    const fitted = this.residuals.map((row) => row.fitted);
    const low = Math.min(...fitted);
    const high = Math.max(...fitted);
    series.push({
      name: 'zero',
      kind: 'line',
      color: 'rgba(148, 163, 184, 0.7)',
      dash: [4, 4],
      points: [{ x: low, y: 0 }, { x: high, y: 0 }],
    });
    return {
      width: FIGURE_PANEL_WIDTH,
      height: FIGURE_PANEL_HEIGHT,
      title: 'Residuals vs fitted',
      xLabel: 'fitted',
      yLabel: 'residual',
      grid: true,
      legend: true,
      series,
    };
  }

  private async sendFigure(): Promise<void> {
    if (!this.state.hasData || this.points.length < 2) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载散点数据。' : 'Load scatter data first.');
      return;
    }
    const panels = [this.scatterSpec()];
    const residualPanel = this.residualSpec();
    if (residualPanel) panels.push(residualPanel);
    const corr = this.corr;
    const fit = this.fit;
    const summary = [
      corr ? `${corr.method} ${fmtMetric(corr.value)} (p ${fmtP(corr.p)}, ${((1 - this.state.alpha) * 100).toFixed(0)}% CI ${fmtMetric(corr.low)}…${fmtMetric(corr.high)})` : 'no correlation',
      fit ? `${fit.method} slope ${fmtMetric(fit.slope)}, RMSE ${fmtMetric(fit.rmse)}` : 'no fit',
    ].join('; ');
    await pushPanelsToFigure(
      this.api,
      { zh: '散点图', en: 'Scatter Plot' },
      {
        zh: `散点图插件导出 ${this.points.length} 个点${residualPanel ? '与残差面板' : ''}；${summary}；模型指纹 ${scatterFingerprint(this.points, fit, this.state.corrMethod)}。`,
        en: `Scatter plugin export of ${this.points.length} points${residualPanel ? ' plus the residual panel' : ''}; ${summary}; model fingerprint ${scatterFingerprint(this.points, fit, this.state.corrMethod)}.`,
      },
      panels.map((spec, index) => ({ ...panelPlace(index), tag: panelTag(index), spec })),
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

    if (!this.state.hasData || this.points.length === 0) {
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
    for (const point of this.points) {
      if (point.x < minX) minX = point.x;
      if (point.x > maxX) maxX = point.x;
      if (point.y < minY) minY = point.y;
      if (point.y > maxY) maxY = point.y;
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
    // plus the declared unit when one was given.
    const titleColor = 'rgba(226, 232, 240, 0.9)';
    const titleFont = `11px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    const xTitle = `${this.headers?.[0] ?? 'x'}${this.state.xUnit ? ` (${this.state.xUnit})` : ''}`;
    const yTitle = `${this.headers?.[1] ?? 'y'}${this.state.yUnit ? ` (${this.state.yUnit})` : ''}`;
    g.fillStyle = titleColor;
    g.font = titleFont;
    g.fillText(xTitle, margin.left + plotW / 2, h - 6);
    g.save();
    g.translate(12, margin.top + plotH / 2);
    g.rotate(-Math.PI / 2);
    g.fillText(yTitle, 0, 0);
    g.restore();

    // Mean-response band (least squares only).
    if (this.state.showTrendline && this.band.length > 1) {
      g.fillStyle = 'rgba(251, 191, 36, 0.16)';
      g.beginPath();
      this.band.forEach((entry, index) => {
        const x = px(entry.x);
        const y = py(entry.high);
        if (index === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      });
      for (let index = this.band.length - 1; index >= 0; index -= 1) {
        const entry = this.band[index]!;
        g.lineTo(px(entry.x), py(entry.low));
      }
      g.closePath();
      g.fill();
    }

    // Points.
    const size = this.state.size;
    const span = Math.max(this.cMax - this.cMin, 1e-9);
    const step = Math.max(1, Math.floor(this.points.length / 25_000));
    for (let i = 0; i < this.points.length; i += step) {
      const point = this.points[i];
      if (!point) continue;
      const cx = px(point.x);
      const cy = py(point.y);
      if (cx < margin.left || cx > w - margin.right || cy < margin.top || cy > h - margin.bottom) continue;
      if (this.state.colorBy === 'solid' || point.c === undefined) {
        g.fillStyle = '#2dd4bf';
      } else {
        const t = Math.max(0, Math.min(1, (point.c - this.cMin) / span));
        const c = ramp(t);
        g.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
      }
      g.fillRect(cx - size / 2, cy - size / 2, size, size);
    }

    // Fitted line, then the influential points on top.
    if (this.state.showTrendline && this.fit) {
      g.strokeStyle = '#fbbf24';
      g.lineWidth = 1.5;
      g.setLineDash(this.fit.method === 'ols' ? [6, 4] : [3, 3]);
      g.beginPath();
      if (this.band.length > 1) {
        this.band.forEach((entry, index) => {
          const x = px(entry.x);
          const y = py(entry.y);
          if (index === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        });
      } else {
        g.moveTo(px(minX), py(this.fit.intercept + this.fit.slope * minX));
        g.lineTo(px(maxX), py(this.fit.intercept + this.fit.slope * maxX));
      }
      g.stroke();
      g.setLineDash([]);
    }
    if (this.state.pointLabel) {
      g.font = `9px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      for (const residual of this.residuals) {
        if (!residual.influential) continue;
        const cx = px(residual.x);
        const cy = py(residual.y);
        g.strokeStyle = '#fb7185';
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(cx, cy, size + 3, 0, Math.PI * 2);
        g.stroke();
        g.fillStyle = 'rgba(251, 113, 133, 0.95)';
        const point = this.points[residual.row - 1];
        g.fillText(point?.label ?? `#${residual.row}`, cx + size + 5, cy);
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
 * Legacy parser for `x y [c]` kept for the built-in plugin tests: it drops
 * unreadable rows and returns the bare triple. New code uses
 * `parseScatterTable()`, which also reports what it removed.
 */
export function parseScatter(text: string): Row[] {
  return parseScatterTable(text, 'drop').points.map((point) => ({
    x: point.x,
    y: point.y,
    c: point.c,
  }));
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
