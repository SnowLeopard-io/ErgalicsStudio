// ==========================================================================
// Example plugin: Q–Q Plot (分位数-分位数图) — research-grade
//
// Compares a numeric sample against a fitted theoretical distribution:
// normal / exponential / gamma / Weibull, fitted by MLE or moments. The plot
// carries the y = x reference, the delta-method confidence band and the
// chosen test (Shapiro–Francia, Anderson–Darling or Kolmogorov–Smirnov); the
// strip publishes the fitted parameters, the statistic, the p-value and the
// effect size, and the CSV reconciles every plotted point.
// ==========================================================================

import type {
  ParamDefinition,
  Plugin,
  PluginApi,
  ContainerCapabilities,
} from '@ergalics/plugin-sdk';
import type { PlotSpec, PlotSeries } from '@ergalics/plugin-sdk/plot';
import {
  actionButton,
  actionFired,
  exportRowsCsv,
} from '@ergalics/plugin-sdk/tools';
import { setScienceOutputs, clearScienceOutputs, fmtMetric, type ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import { bi } from '../../shared/chartStats';
import { clampNumber, dataFingerprint, readNumericToken, readSeed, seedParam } from '../../shared/chartResearch';
import { figureActionButton, figureActionFired, sendChartToFigure } from '../shared/figure';
import {
  adTest,
  distributionQuantile,
  fitDistribution,
  fitFingerprint,
  ksTest,
  normalScoreCorrelation,
  qqBand,
  shapiroFranciaTest,
  type Distribution,
  type FitMethod,
  type FitResult,
  type NormalityTest,
  type TestResult,
} from './distributions';

export { qqplotManifest } from './manifest';
import { qqplotManifest } from './manifest';

interface State {
  distribution: Distribution;
  fitMethod: FitMethod;
  test: NormalityTest;
  alpha: number;
  ciBand: boolean;
  showRef: boolean;
  seed: number;
  hasData: boolean;
}

const MAX_POINTS = 20_000;

export class QQPlotPlugin implements Plugin {
  readonly manifest = qqplotManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private sorted: number[] = [];
  private source = '';
  private fit: FitResult | null = null;
  private test: TestResult | null = null;
  /** Theoretical quantiles, one per sampled sorted value. */
  private theoretical: number[] = [];
  private band: Array<{ p: number; theoretical: number; low: number; high: number }> = [];
  private state: State = {
    distribution: 'normal',
    fitMethod: 'mle',
    test: 'shapiro',
    alpha: 0.05,
    ciBand: true,
    showRef: true,
    seed: 42,
    hasData: false,
  };

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.ctx = null;
    this.sorted = [];
    this.fit = null;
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
    if (
      params.distribution === 'normal' ||
      params.distribution === 'exponential' ||
      params.distribution === 'gamma' ||
      params.distribution === 'weibull'
    ) {
      this.state.distribution = params.distribution;
    }
    if (params.fitMethod === 'mle' || params.fitMethod === 'mom') this.state.fitMethod = params.fitMethod;
    if (params.test === 'shapiro' || params.test === 'ad' || params.test === 'ks') {
      this.state.test = params.test;
    }
    if (params.alpha !== undefined) this.state.alpha = clampNumber(params.alpha, 0.001, 0.5, this.state.alpha);
    if (typeof params.ciBand === 'boolean') this.state.ciBand = params.ciBand;
    if (typeof params.showRef === 'boolean') this.state.showRef = params.showRef;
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
        key: 'distribution',
        label: 'Distribution',
        labelI18n: { 'zh-CN': '理论分布', 'en-US': 'Distribution' },
        type: 'select',
        value: this.state.distribution,
        options: [
          option('normal', 'Normal', '正态'),
          option('exponential', 'Exponential (positive data)', '指数（正值数据）'),
          option('gamma', 'Gamma (positive data)', 'Gamma（正值数据）'),
          option('weibull', 'Weibull (positive data)', 'Weibull（正值数据）'),
        ],
        hint: zh
          ? '指数 / Gamma / Weibull 只接受正样本；非正样本会按非法拟合处理。'
          : 'Exponential / gamma / Weibull accept positive samples only; non-positive values make the fit undefined.',
      },
      {
        key: 'fitMethod',
        label: 'Fit Method',
        labelI18n: { 'zh-CN': '参数估计', 'en-US': 'Fit Method' },
        type: 'select',
        value: this.state.fitMethod,
        options: [
          option('mle', 'Maximum likelihood', '极大似然（ML）'),
          option('mom', 'Moments', '矩估计（MOM）'),
        ],
      },
      {
        key: 'test',
        label: 'Test',
        labelI18n: { 'zh-CN': '检验', 'en-US': 'Test' },
        type: 'select',
        value: this.state.test,
        options: [
          option('shapiro', 'Shapiro–Francia', 'Shapiro–Francia'),
          option('ad', 'Anderson–Darling', 'Anderson–Darling'),
          option('ks', 'Kolmogorov–Smirnov', 'Kolmogorov–Smirnov'),
        ],
        hint: zh
          ? '清单要求 Shapiro–Wilk；本机没有 R 的系数表，改用同族的 Shapiro–Francia W′ 与固定种子蒙特卡洛 p 值（AD / KS 与所选分布对拍）。'
          : 'The spec asks for Shapiro–Wilk; R’s coefficient tables are unavailable here, so the Shapiro–Francia W′ with a seeded Monte Carlo p-value is used (AD / KS test the selected distribution).',
      },
      {
        key: 'alpha',
        label: 'Significance α',
        labelI18n: { 'zh-CN': '显著性水平 α', 'en-US': 'Significance α' },
        type: 'number',
        min: 0.001,
        max: 0.5,
        step: 0.01,
        value: this.state.alpha,
        group: 'test',
        inline: true,
      },
      {
        key: 'ciBand',
        label: 'Confidence Band',
        labelI18n: { 'zh-CN': '置信带', 'en-US': 'Confidence Band' },
        type: 'checkbox',
        value: this.state.ciBand,
        hint: zh ? '分位数的 delta 方法区间（1 − α）。' : 'Delta-method interval for the sample quantiles (1 − α).',
      },
      {
        key: 'showRef',
        label: 'Reference Line',
        labelI18n: { 'zh-CN': '参考线', 'en-US': 'Reference Line' },
        type: 'checkbox',
        value: this.state.showRef,
      },
      { ...seedParam(this.state.seed, zh), group: 'test', inline: true },
      actionButton('exportCsv', 'Export CSV', '导出 CSV'),
      figureActionButton(),
    ];
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  async loadData(file: File) {
    const text = await file.text();
    const values = parseNumericColumn(text);
    if (values.length < 4) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN'
          ? '需要至少 4 个数值'
          : 'Need at least 4 numeric values',
      );
      return;
    }
    this.source = text;
    this.sorted = [...values].sort((a, b) => a - b);
    this.state.hasData = true;
    this.api.reportDataScale(values.length);
    this.refresh();
  }

  /** Fit, test, band, draw and publish. */
  private refresh(): void {
    if (!this.state.hasData || this.sorted.length === 0) {
      this.fit = null;
      this.test = null;
      this.theoretical = [];
      this.band = [];
      this.draw();
      this.publish();
      return;
    }
    this.fit = fitDistribution(this.sorted, this.state.distribution, this.state.fitMethod);
    const fit = this.fit;
    if (Number.isFinite(fit.params[0])) {
      this.test =
        this.state.test === 'shapiro'
          ? shapiroFranciaTest(this.sorted, this.state.seed)
          : this.state.test === 'ad'
            ? adTest(this.sorted, fit)
            : ksTest(this.sorted, fit);
    } else {
      this.test = null;
    }
    const n = this.sorted.length;
    const step = Math.max(1, Math.ceil(n / MAX_POINTS));
    const sampled: number[] = [];
    for (let i = 0; i < n; i += step) sampled.push(this.sorted[i]!);
    this.theoretical = sampled.map((_, i) => distributionQuantile(fit, (i + 0.5) / sampled.length));
    this.band = this.state.ciBand ? qqBand(fit, sampled.length, this.state.alpha) : [];
    this.draw();
    this.publish();
  }

  private publish(): void {
    const fit = this.fit;
    if (!this.state.hasData || !fit) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const s = this.state;
    const n = this.sorted.length;
    const metrics: ScienceMetric[] = [];
    const push = (key: string, label: string, value: string, severity: ScienceMetric['severity'], hint?: string) =>
      metrics.push({ key, label, value, severity, ...(hint ? { hint } : {}) });
    push('n', 'n', String(n), 'info');
    push('distribution', 'distribution', `${s.distribution} · ${s.fitMethod}`, 'info');
    const names: Record<Distribution, string[]> = {
      normal: ['μ', 'σ'],
      exponential: ['λ'],
      gamma: ['k', 'θ'],
      weibull: ['k', 'λ'],
    };
    fit.params.forEach((value, i) => {
      push(`param:${i}`, names[s.distribution][i] ?? `p${i + 1}`, fmtMetric(value), 'info');
    });
    if (Number.isFinite(fit.logLikelihood)) push('logLik', 'log L', fmtMetric(fit.logLikelihood), 'info');
    if (this.test) {
      push('test', 'test', this.test.test, 'info', bi(api, 'KS and AD test the fitted distribution; Shapiro–Francia tests normality.', 'KS 与 AD 检验所选分布；Shapiro–Francia 检验正态性。'));
      if (Number.isFinite(this.test.statistic)) {
        const symbol = this.test.test === 'ks' ? 'D' : this.test.test === 'ad' ? 'A²' : 'W′';
        push('statistic', symbol, fmtMetric(this.test.statistic), 'info');
      }
      if (Number.isFinite(this.test.pValue)) {
        push('pValue', 'p', fmtMetric(this.test.pValue), this.test.pValue < s.alpha ? 'warn' : 'ok');
      } else {
        push('pValue', 'p', '—', 'warn', bi(api, 'The sample is too small or constant for this test.', '样本过小或为常量，无法给出该检验。'));
      }
    } else {
      push('fit', 'fit', 'undefined', 'warn', bi(api, s.distribution === 'normal' ? 'A constant sample has no scale.' : 'The selected distribution needs strictly positive values.', s.distribution === 'normal' ? '常量样本没有尺度。' : '所选分布需要严格为正的样本。'));
    }
    const r = normalScoreCorrelation(this.sorted);
    if (Number.isFinite(r)) {
      push('effectSize', 'r² (Q–Q)', fmtMetric(r * r), 'info', bi(api, 'Squared correlation of the sorted sample with the normal scores.', '排序样本与正态得分的相关系数平方。'));
    }
    push('alpha', 'α', fmtMetric(s.alpha), 'info');
    push('seed', 'seed', String(s.seed), 'info');
    push('fitFingerprint', 'model fingerprint', fitFingerprint(fit, this.sorted), 'info', bi(api, 'Hash of the fitted model and the sample.', '拟合模型与样本的哈希。'));
    push('dataHash', 'data fingerprint', dataFingerprint(this.source), 'info', bi(api, 'FNV-1a ×2 of the source text.', '源文本的双重 FNV-1a 指纹。'));
    setScienceOutputs(this.manifest.id, metrics);
  }

  private exportCsv() {
    if (!this.state.hasData || !this.fit) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载样本数据。' : 'Load a sample first.');
      return;
    }
    const rows = this.theoretical.map((theoretical, i) => {
      const band = this.band[i];
      return [
        theoretical,
        this.sorted[i] ?? Number.NaN,
        band && Number.isFinite(band.low) ? band.low : '',
        band && Number.isFinite(band.high) ? band.high : '',
      ];
    });
    exportRowsCsv(this.api, 'qq-plot', ['theoretical', 'sample', 'bandLow', 'bandHigh'], rows);
  }

  private figureSpec(): PlotSpec | null {
    if (!this.state.hasData || !this.fit || this.theoretical.length === 0) return null;
    const points = this.theoretical.map((theoretical, i) => ({ x: theoretical, y: this.sorted[i] ?? Number.NaN }));
    const series: PlotSeries[] = [{ name: 'sample', kind: 'scatter', color: '#60a5fa', points }];
    if (this.state.showRef) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const point of points) {
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
        lo = Math.min(lo, point.x, point.y);
        hi = Math.max(hi, point.x, point.y);
      }
      if (Number.isFinite(lo)) {
        series.push({ name: 'reference', kind: 'line', color: '#fbbf24', dash: [6, 4], points: [{ x: lo, y: lo }, { x: hi, y: hi }] });
      }
    }
    if (this.state.ciBand && this.band.length > 0) {
      series.push({
        name: `band ${(1 - this.state.alpha) * 100}% (lower)`,
        kind: 'line',
        color: '#94a3b8',
        dash: [3, 3],
        points: this.band.map((entry) => ({ x: entry.theoretical, y: entry.low })),
      });
      series.push({
        name: `band ${(1 - this.state.alpha) * 100}% (upper)`,
        kind: 'line',
        color: '#94a3b8',
        dash: [3, 3],
        points: this.band.map((entry) => ({ x: entry.theoretical, y: entry.high })),
      });
    }
    return {
      width: 336,
      height: 252,
      title: `${this.state.distribution} Q–Q plot`,
      xLabel: 'theoretical quantile',
      yLabel: 'sample quantile',
      grid: true,
      legend: series.length > 1,
      series,
    };
  }

  private async sendFigure(): Promise<void> {
    const spec = this.figureSpec();
    if (!spec) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载样本数据。' : 'Load a sample first.');
      return;
    }
    await sendChartToFigure(
      this.api,
      spec,
      { zh: 'Q–Q 图', en: 'Q–Q Plot' },
      {
        zh: `Q–Q 图插件导出 ${this.theoretical.length} 个分位点（${this.state.distribution}，${this.state.fitMethod}）${this.state.ciBand ? '及置信带' : ''}。`,
        en: `Q–Q plugin export of ${this.theoretical.length} quantiles (${this.state.distribution}, ${this.state.fitMethod})${this.state.ciBand ? ' with the confidence band' : ''}.`,
      },
    );
  }

  private draw() {
    const canvas = this.ctx?.canvas2d;
    if (!canvas) return;
    const w = (canvas.width = canvas.clientWidth || 480);
    const h = (canvas.height = canvas.clientHeight || 360);
    const g = canvas.getContext('2d');
    if (!g) return;
    g.fillStyle = getComputedStyle(canvas).backgroundColor || '#0a0e13';
    g.fillRect(0, 0, w, h);

    if (!this.state.hasData || !this.fit || this.theoretical.length === 0) {
      this.drawEmpty(g, w, h);
      return;
    }

    const margin = { left: 52, right: 16, top: 16, bottom: 40 };
    const plotW = w - margin.left - margin.right;
    const plotH = h - margin.top - margin.bottom;
    const font = `10px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    const points = this.theoretical.map((theoretical, i) => ({ x: theoretical, y: this.sorted[i] ?? Number.NaN }));

    let lo = Infinity;
    let hi = -Infinity;
    for (const point of points) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
      lo = Math.min(lo, point.x, point.y);
      hi = Math.max(hi, point.x, point.y);
    }
    for (const entry of this.band) {
      if (Number.isFinite(entry.low)) lo = Math.min(lo, entry.low);
      if (Number.isFinite(entry.high)) hi = Math.max(hi, entry.high);
    }
    if (!Number.isFinite(lo)) {
      lo = 0;
      hi = 1;
    }
    const pad = (hi - lo) * 0.05 || 1;
    lo -= pad;
    hi += pad;
    const px = (value: number): number => margin.left + ((value - lo) / (hi - lo)) * plotW;
    const py = (value: number): number => margin.top + (1 - (value - lo) / (hi - lo)) * plotH;

    g.strokeStyle = 'rgba(148, 163, 184, 0.15)';
    g.lineWidth = 1;
    g.fillStyle = 'rgba(148, 163, 184, 0.7)';
    g.font = font;
    g.textAlign = 'right';
    for (let k = 0; k <= 4; k += 1) {
      const value = lo + ((hi - lo) * k) / 4;
      const y = py(value);
      g.beginPath();
      g.moveTo(margin.left, y);
      g.lineTo(w - margin.right, y);
      g.stroke();
      g.fillText(short(value), margin.left - 6, y + 3);
    }
    g.textAlign = 'center';
    for (let k = 0; k <= 4; k += 1) {
      const value = lo + ((hi - lo) * k) / 4;
      g.fillText(short(value), px(value), h - margin.bottom + 16);
    }

    if (this.state.showRef) {
      g.strokeStyle = 'rgba(251, 191, 36, 0.65)';
      g.lineWidth = 1.5;
      g.setLineDash([6, 4]);
      g.beginPath();
      g.moveTo(px(lo), py(lo));
      g.lineTo(px(hi), py(hi));
      g.stroke();
      g.setLineDash([]);
    }

    if (this.state.ciBand && this.band.length > 0) {
      g.strokeStyle = 'rgba(148, 163, 184, 0.6)';
      g.lineWidth = 1;
      g.setLineDash([3, 3]);
      for (const edge of ['low', 'high'] as const) {
        g.beginPath();
        this.band.forEach((entry, i) => {
          const x = px(entry.theoretical);
          const y = py(entry[edge]);
          if (i === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        });
        g.stroke();
      }
      g.setLineDash([]);
    }

    g.fillStyle = '#60a5fa';
    const radius = Math.max(1.5, Math.min(3, Math.sqrt(plotW * plotH) / 220));
    for (const point of points) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
      g.beginPath();
      g.arc(px(point.x), py(point.y), radius, 0, Math.PI * 2);
      g.fill();
    }

    if (this.test && Number.isFinite(this.test.pValue)) {
      g.fillStyle = 'rgba(200, 214, 228, 0.85)';
      g.textAlign = 'left';
      const symbol = this.test.test === 'ks' ? 'D' : this.test.test === 'ad' ? 'A²' : 'W′';
      g.fillText(
        `${this.state.distribution} · ${this.state.fitMethod} · ${symbol} ${this.test.statistic.toFixed(4)} · p ${this.test.pValue.toFixed(4)}`,
        margin.left,
        12,
      );
    }
  }

  private drawEmpty(g: CanvasRenderingContext2D, w: number, h: number) {
    g.fillStyle = 'rgba(150, 165, 185, 0.85)';
    g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'center';
    const msg =
      this.api.locale === 'zh-CN'
        ? '未加载 QQ 图数据 — 拖入单列数值文件'
        : 'No QQ data — drop a single-column numeric file';
    g.fillText(msg, w / 2, h / 2);
  }
}

/** Read one numeric column from CSV / whitespace text (header tolerated). */
export function parseNumericColumn(text: string): number[] {
  const lines = text.trim().split(/\r?\n/).filter((l) => l.trim());
  const out: number[] = [];
  for (const line of lines) {
    const parts = line.split(/[\s,]+/);
    for (const p of parts) {
      const value = readNumericToken(p);
      if (value !== null) out.push(value);
    }
  }
  return out;
}

/** Inverse standard-normal CDF (Acklam's rational approximation). */
export function probit(p: number): number {
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const plow = 0.02425;
  const phigh = 1 - plow;

  let q: number;
  let r: number;
  let x: number;
  if (p < plow) {
    q = Math.sqrt(-2 * Math.log(p));
    x = (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  } else if (p <= phigh) {
    q = p - 0.5;
    r = q * q;
    x = (((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q /
      (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
  } else {
    q = Math.sqrt(-2 * Math.log(1 - p));
    x = -(((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  return x;
}

function short(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}k`;
  if (a >= 100) return Number.isInteger(v) ? v.toFixed(0) : v.toPrecision(4);
  if (a >= 1) return v.toFixed(1);
  return v.toFixed(2);
}

export type { Distribution, FitMethod, NormalityTest } from './distributions';
export { fitDistribution, qqBand, shapiroFranciaTest } from './distributions';

export default function createQQPlotPlugin(): Plugin {
  return new QQPlotPlugin();
}
