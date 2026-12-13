// ==========================================================================
// Example plugin: Error Band Chart (误差带图) — research-grade
//
// Renders a line plus a shaded uncertainty band. Two data models:
//   replicates — repeated x values are repeated observations; the band is
//                derived per x from SD / SE / confidence / prediction rules,
//                analytically or by a seeded bootstrap of the endpoints;
//   given      — `x,y,err` (symmetric) or `x,y,ymin,ymax` columns supply the
//                band directly (the legacy formats).
// The strip publishes the band range, the observed coverage against the
// nominal 1 − α, the sample sizes and the model, so a figure can be audited.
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
import { bi, meanOf, sdOf, tQuantile } from '../../shared/chartStats';
import {
  clampNumber,
  cellRng,
  dataFingerprint,
  isMissingToken,
  readNumericToken,
  readSeed,
  seedParam,
} from '../../shared/chartResearch';
import { figureActionButton, figureActionFired, sendChartToFigure } from '../shared/figure';

export { errorbandManifest } from './manifest';
import { errorbandManifest } from './manifest';

const MAX_POINTS = 20_000;
const ALPHA_MIN = 0.001;
const ALPHA_MAX = 0.5;
const BOOTSTRAP_MAX = 5000;

export type ErrorKind = 'sd' | 'se' | 'ci' | 'prediction';
export type BandMethod = 'analytic' | 'bootstrap';

/** One x position with its observations (and a given band, when the file carries one). */
export interface BandSample {
  x: number;
  values: number[];
  given?: { lo: number; hi: number };
}

export interface BandModel {
  errorKind: ErrorKind;
  method: BandMethod;
  /** Bootstrap resamples; values below 2 fall back to the analytic band. */
  bootstrapN: number;
  alpha: number;
  seed: number;
}

export interface BandPoint {
  x: number;
  /** Centre of the band (the mean of the observations). */
  y: number;
  lo: number;
  hi: number;
  /** Observations behind this point (1 for a given band). */
  n: number;
}

export interface BandResult {
  points: BandPoint[];
  source: 'replicates' | 'given';
  /** Share of observations inside their band; NaN when nothing has a band. */
  coverage: number;
  nominal: number;
  /** Points whose observations cannot form a band (a single value). */
  uncovered: number;
  /** Points where the bootstrap could not run and the analytic rule was used. */
  fallbacks: number;
}

interface State extends BandModel {
  showGrid: boolean;
  showN: boolean;
  hasData: boolean;
}

/**
 * Analytic half-width of the band:
 *   sd         — sample standard deviation (spread of the observations);
 *   se         — standard error of the mean;
 *   ci         — Student-t interval for the mean (covers it with 1 − α);
 *   prediction — interval for a new observation, sd·√(1 + 1/n).
 * NaN when fewer than two observations leave the width undefined.
 */
export function analyticHalfWidth(values: readonly number[], kind: ErrorKind, alpha: number): number {
  const n = values.length;
  if (n < 2) return Number.NaN;
  const sd = sdOf(values);
  if (kind === 'sd') return sd;
  if (kind === 'se') return sd / Math.sqrt(n);
  const t = tQuantile(1 - alpha / 2, n - 1);
  return kind === 'ci' ? (t * sd) / Math.sqrt(n) : t * sd * Math.sqrt(1 + 1 / n);
}

/**
 * Band around the mean of `values`. The bootstrap resamples the observations:
 *   se — the SD of the resampled means (a bootstrap standard error);
 *   sd — the upper α/2 quantile of the resampled spreads;
 *   ci / prediction — bootstrap-t: the percentiles of the studentised
 *   statistic (mean* − mean)/scale*, applied to the observed scale, which
 *   tracks the analytic width while allowing for skew.
 * Deterministic for a given generator. Fewer than two resamples fall back to
 * the analytic band.
 */
export function bandEndpoints(
  values: readonly number[],
  model: Pick<BandModel, 'errorKind' | 'method' | 'bootstrapN' | 'alpha'>,
  rng: () => number,
): { lo: number; hi: number; fallback: boolean } {
  const n = values.length;
  const mean = meanOf(values);
  if (n < 2) return { lo: Number.NaN, hi: Number.NaN, fallback: false };
  const resamples = Math.round(model.bootstrapN);
  if (model.method === 'analytic' || resamples < 2) {
    const half = analyticHalfWidth(values, model.errorKind, model.alpha);
    return { lo: mean - half, hi: mean + half, fallback: model.method === 'bootstrap' && resamples < 2 };
  }
  const kind = model.errorKind;
  const sample = new Array<number>(n);
  const sd = sdOf(values);
  const stats: number[] = [];
  const spreads: number[] = [];
  const quantileOf = (sorted: readonly number[], p: number): number =>
    sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))]!;
  let seEstimate = 0;
  for (let r = 0; r < resamples; r += 1) {
    for (let i = 0; i < n; i += 1) sample[i] = values[Math.min(n - 1, Math.floor(rng() * n))]!;
    const centre = meanOf(sample);
    seEstimate += (centre - mean) ** 2;
    if (kind === 'sd' || kind === 'ci' || kind === 'prediction') {
      const spreadR = sdOf(sample);
      if (kind === 'sd') {
        spreads.push(spreadR);
      } else if (spreadR > 0) {
        const scaleR = kind === 'ci' ? spreadR / Math.sqrt(n) : spreadR * Math.sqrt(1 + 1 / n);
        stats.push((centre - mean) / scaleR);
      }
    }
  }
  if (kind === 'se') {
    const se = Math.sqrt(seEstimate / Math.max(1, resamples - 1));
    return { lo: mean - se, hi: mean + se, fallback: !(se > 0) };
  }
  if (kind === 'sd') {
    if (spreads.length < 2) return { lo: Number.NaN, hi: Number.NaN, fallback: true };
    spreads.sort((a, b) => a - b);
    const half = quantileOf(spreads, 1 - model.alpha / 2);
    return { lo: mean - half, hi: mean + half, fallback: !(half > 0) };
  }
  if (stats.length < 2) return { lo: Number.NaN, hi: Number.NaN, fallback: true };
  stats.sort((a, b) => a - b);
  const scale = sd > 0 ? (kind === 'ci' ? sd / Math.sqrt(n) : sd * Math.sqrt(1 + 1 / n)) : 0;
  const lowQ = quantileOf(stats, model.alpha / 2);
  const highQ = quantileOf(stats, 1 - model.alpha / 2);
  return { lo: mean - highQ * scale, hi: mean - lowQ * scale, fallback: !(scale > 0) };
}

/**
 * Parse the source. `x,y` rows with a repeated x are treated as replicates at
 * that x (every numeric token after x is an observation). Unique-x rows with a
 * third column keep the legacy reading: `x,y,err` or `x,y,lo,hi`.
 */
export function parseBandSamples(text: string): {
  samples: BandSample[];
  source: 'replicates' | 'given';
  ignored: number;
} {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith('#'));
  if (lines.length === 0) return { samples: [], source: 'given', ignored: 0 };
  const tokensOf = (line: string): string[] =>
    line.includes(',') ? line.split(',').map((p) => p.trim()) : line.trim().split(/\s+/);
  const rows: Array<{ x: number; nums: number[] }> = [];
  let ignored = 0;
  for (const line of lines) {
    const tokens = tokensOf(line);
    const x = readNumericToken(tokens[0] ?? '');
    if (x === null) {
      // A header only when the line carries text that is not a missing marker.
      if (!tokens.some((token) => readNumericToken(token) !== null || isMissingToken(token))) continue;
      ignored += 1;
      continue;
    }
    const nums: number[] = [];
    for (const token of tokens.slice(1)) {
      const value = readNumericToken(token);
      if (value !== null) nums.push(value);
    }
    if (nums.length === 0) {
      ignored += 1;
      continue;
    }
    rows.push({ x, nums });
    if (rows.length >= MAX_POINTS) break;
  }
  if (rows.length === 0) return { samples: [], source: 'given', ignored };
  const counts = new Map<number, number>();
  for (const row of rows) counts.set(row.x, (counts.get(row.x) ?? 0) + 1);
  const source: 'replicates' | 'given' = [...counts.values()].some((count) => count > 1) ? 'replicates' : 'given';
  let samples: BandSample[];
  if (source === 'replicates') {
    const merged = new Map<number, number[]>();
    for (const row of rows) {
      const bucket = merged.get(row.x);
      if (bucket) bucket.push(...row.nums);
      else merged.set(row.x, [...row.nums]);
    }
    samples = [...merged].map(([x, values]) => ({ x, values }));
  } else {
    samples = rows.map(({ x, nums }) => {
      const y = nums[0]!;
      // `nums` already excludes x: [y], [y, err] or [y, lo, hi].
      if (nums.length >= 3) {
        return { x, values: [y], given: { lo: Math.min(nums[1]!, nums[2]!), hi: Math.max(nums[1]!, nums[2]!) } };
      }
      const err = Math.abs(nums[1] ?? 0);
      return { x, values: [y], given: { lo: y - err, hi: y + err } };
    });
  }
  samples.sort((a, b) => a.x - b.x);
  return { samples, source, ignored };
}

/**
 * Legacy parser for the given-band formats (`x,y,err` / `x,y,ymin,ymax`).
 * Kept for callers that want only the explicit band rows.
 */
export function parseBandData(text: string): Array<{ x: number; y: number; lo: number; hi: number }> {
  const lines = text.trim().split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const sep = lines[0]!.includes(',') ? ',' : /\s+/;
  const firstNumeric = Number.isFinite(Number(lines[0]!.split(sep)[0]));
  const start = firstNumeric ? 0 : 1;
  const rows: Array<{ x: number; y: number; lo: number; hi: number }> = [];
  for (let i = start; i < lines.length && rows.length < MAX_POINTS; i += 1) {
    const parts = lines[i]!.split(sep).map((p) => p.trim());
    const nums = parts.map(Number);
    if (nums.length < 3 || nums.slice(0, 3).some((n) => !Number.isFinite(n))) continue;
    const x = nums[0]!;
    const y = nums[1]!;
    if (nums.length >= 4 && Number.isFinite(nums[2]!) && Number.isFinite(nums[3]!)) {
      rows.push({ x, y, lo: nums[2]!, hi: nums[3]! });
    } else {
      const err = Math.abs(nums[2]!);
      rows.push({ x, y, lo: y - err, hi: y + err });
    }
  }
  rows.sort((a, b) => a.x - b.x);
  return rows;
}

/** Compute every band and the observed coverage of the observations. */
export function computeBands(samples: readonly BandSample[], model: BandModel): BandResult {
  const points: BandPoint[] = [];
  let uncovered = 0;
  let fallbacks = 0;
  let inside = 0;
  let total = 0;
  samples.forEach((sample, index) => {
    const values = sample.values;
    const n = values.length;
    if (sample.given) {
      points.push({ x: sample.x, y: values[0]!, lo: sample.given.lo, hi: sample.given.hi, n });
      total += n;
      for (const value of values) if (value >= sample.given.lo && value <= sample.given.hi) inside += 1;
      return;
    }
    const endpoints = bandEndpoints(values, model, cellRng(model.seed, index, 11));
    if (endpoints.fallback) fallbacks += 1;
    const y = meanOf(values);
    if (!Number.isFinite(endpoints.lo) || !Number.isFinite(endpoints.hi)) {
      uncovered += 1;
      points.push({ x: sample.x, y, lo: y, hi: y, n });
      return;
    }
    points.push({ x: sample.x, y, lo: endpoints.lo, hi: endpoints.hi, n });
    total += n;
    for (const value of values) if (value >= endpoints.lo && value <= endpoints.hi) inside += 1;
  });
  return {
    points,
    source: samples.some((sample) => sample.given) ? 'given' : 'replicates',
    coverage: total > 0 ? inside / total : Number.NaN,
    nominal: 1 - model.alpha,
    uncovered,
    fallbacks,
  };
}

export class ErrorBandPlugin implements Plugin {
  readonly manifest = errorbandManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private source = '';
  private samples: BandSample[] = [];
  private band: BandResult | null = null;
  private state: State = {
    errorKind: 'ci',
    method: 'analytic',
    bootstrapN: 1000,
    alpha: 0.05,
    seed: 42,
    showGrid: true,
    showN: true,
    hasData: false,
  };

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.ctx = null;
    this.samples = [];
    this.band = null;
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
    if (params.errorKind === 'sd' || params.errorKind === 'se' || params.errorKind === 'ci' || params.errorKind === 'prediction') {
      this.state.errorKind = params.errorKind;
    }
    if (params.method === 'analytic' || params.method === 'bootstrap') this.state.method = params.method;
    if (params.bootstrapN !== undefined) {
      this.state.bootstrapN = Math.round(clampNumber(params.bootstrapN, 0, BOOTSTRAP_MAX, this.state.bootstrapN));
    }
    if (params.alpha !== undefined) {
      this.state.alpha = clampNumber(params.alpha, ALPHA_MIN, ALPHA_MAX, this.state.alpha);
    }
    if (params.seed !== undefined) this.state.seed = readSeed(params.seed, this.state.seed);
    if (typeof params.showGrid === 'boolean') this.state.showGrid = params.showGrid;
    if (typeof params.showN === 'boolean') this.state.showN = params.showN;
    // Recompute first: the export and the Figure Studio panel must reflect the
    // model submitted in this very payload.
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
        key: 'errorKind',
        label: 'Error Kind',
        labelI18n: { 'zh-CN': '误差类型', 'en-US': 'Error Kind' },
        type: 'select',
        value: this.state.errorKind,
        options: [
          option('sd', 'SD (spread)', '标准差（离散度）'),
          option('se', 'SE of the mean', '均值标准误'),
          option('ci', 'Confidence interval', '置信区间'),
          option('prediction', 'Prediction interval', '预测区间'),
        ],
        hint: zh
          ? '由每个 x 的重复观测计算；单条观测无法给出宽度，会单独计数。'
          : 'Derived from the repeated observations at each x; a single observation gives no width and is counted.',
      },
      {
        key: 'method',
        label: 'Method',
        labelI18n: { 'zh-CN': '方法', 'en-US': 'Method' },
        type: 'select',
        value: this.state.method,
        options: [
          option('analytic', 'Analytic', '解析法'),
          option('bootstrap', 'Bootstrap', '自助法'),
        ],
        hint: zh
          ? '自助法对区间端点做重抽样并取分位数；重采样次数小于 2 时回退解析法并计数。'
          : 'The bootstrap resamples the observations and takes endpoint percentiles; fewer than two resamples fall back to the analytic rule and are counted.',
      },
      {
        key: 'bootstrapN',
        label: 'Bootstrap Resamples',
        labelI18n: { 'zh-CN': '自助重采样次数', 'en-US': 'Bootstrap Resamples' },
        type: 'range',
        min: 0,
        max: BOOTSTRAP_MAX,
        step: 100,
        value: this.state.bootstrapN,
        group: 'band',
        inline: true,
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
        group: 'band',
        inline: true,
        hint: zh ? '名义覆盖率为 1 − α。' : 'The nominal coverage is 1 − α.',
      },
      { ...seedParam(this.state.seed, zh), group: 'band', inline: true },
      {
        key: 'showN',
        label: 'Show Sample Size',
        labelI18n: { 'zh-CN': '显示样本量', 'en-US': 'Show Sample Size' },
        type: 'checkbox',
        value: this.state.showN,
        hint: zh
          ? '在 x 轴下标注每个点的重复观测数；带宽随 n 变化（SE ∝ 1/√n）。'
          : 'Annotate the replicates behind each point; the width follows n (SE ∝ 1/√n).',
      },
      {
        key: 'showGrid',
        label: 'Grid',
        labelI18n: { 'zh-CN': '网格线', 'en-US': 'Grid' },
        type: 'checkbox',
        value: this.state.showGrid,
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
    const parsed = parseBandSamples(text);
    if (parsed.samples.length === 0) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN' ? '未找到有效的 x,y,err 数据' : 'No valid x,y,err data found',
      );
      return;
    }
    this.source = text;
    this.samples = parsed.samples;
    this.state.hasData = true;
    this.band = computeBands(this.samples, this.state);
    this.api.reportDataScale(parsed.samples.reduce((sum, sample) => sum + sample.values.length, 0));
    this.refresh();
  }

  /** Recompute the band, then draw and publish. */
  private refresh(): void {
    this.band = this.state.hasData ? computeBands(this.samples, this.state) : null;
    this.draw();
    this.publish();
  }

  private publish(): void {
    if (!this.state.hasData || !this.band) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const s = this.state;
    const band = this.band;
    const points = band.points;
    const metrics: ScienceMetric[] = [];
    const push = (key: string, label: string, value: string, severity: ScienceMetric['severity'], hint?: string) =>
      metrics.push({ key, label, value, severity, ...(hint ? { hint } : {}) });
    let low = Infinity;
    let high = -Infinity;
    let observations = 0;
    let repMin = Infinity;
    let repMax = -Infinity;
    for (const point of points) {
      low = Math.min(low, point.lo);
      high = Math.max(high, point.hi);
      observations += point.n;
      repMin = Math.min(repMin, point.n);
      repMax = Math.max(repMax, point.n);
    }
    push('points', 'points', String(points.length), 'info');
    push('n', 'n', String(observations), 'info', bi(api, 'Observations behind the bands.', '支撑误差带的观测总数。'));
    if (band.source === 'replicates' && repMin !== repMax) {
      push('repRange', 'replicates', `${repMin}–${repMax}`, 'info', bi(api, 'Observations per x; the width follows n.', '每个 x 的观测数；带宽随 n 变化。'));
    }
    push('bandLow', 'band low', fmtMetric(low), 'info');
    push('bandHigh', 'band high', fmtMetric(high), 'info');
    if (Number.isFinite(band.coverage)) {
      push(
        'coverage',
        'coverage',
        fmtMetric(band.coverage),
        Math.abs(band.coverage - band.nominal) > 0.1 ? 'warn' : 'ok',
        bi(
          api,
          `Share of observations inside their band; nominal ${(band.nominal * 100).toFixed(1)}% for the ${s.errorKind} rule.`,
          `落入各自误差带的观测比例；${s.errorKind} 规则的名义值为 ${(band.nominal * 100).toFixed(1)}%。`,
        ),
      );
      push('nominal', 'nominal', fmtMetric(band.nominal), 'info');
      push('coverageGap', 'coverage − nominal', fmtMetric(band.coverage - band.nominal), 'info');
    }
    if (band.uncovered > 0) {
      push('uncovered', 'no band', String(band.uncovered), 'warn', bi(api, 'Points with a single observation: no width to draw.', '只有一条观测的点：无法给出带宽。'));
    }
    if (band.fallbacks > 0) {
      push('fallbacks', 'fallbacks', String(band.fallbacks), 'warn', bi(api, 'Bootstrap resamples below 2: the analytic rule was used.', '自助重采样次数小于 2，已改用解析法。'));
    }
    push('source', 'data', band.source, 'info', bi(api, 'replicates: bands derived per x; given: band columns in the file.', 'replicates：按 x 的重复观测计算；given：文件中直接给出带边界。'));
    push('errorKind', 'error kind', s.errorKind, 'info');
    push('method', 'method', s.method, 'info');
    push('bootstrapN', 'bootstrap N', String(s.bootstrapN), 'info');
    push('alpha', 'α', fmtMetric(s.alpha), 'info');
    push('seed', 'seed', String(s.seed), 'info');
    points.slice(0, 8).forEach((point) => {
      push(`lo:${fmtMetric(point.x)}`, `lo(${fmtMetric(point.x)})`, fmtMetric(point.lo), 'info');
      push(`hi:${fmtMetric(point.x)}`, `hi(${fmtMetric(point.x)})`, fmtMetric(point.hi), 'info');
    });
    push(
      'dataHash',
      'data fingerprint',
      dataFingerprint(this.source),
      'info',
      bi(api, 'FNV-1a ×2 of the source text; identifies the loaded rows.', '源文本的双重 FNV-1a 指纹，标识已载入的数据行。'),
    );
    setScienceOutputs(this.manifest.id, metrics);
  }

  private exportCsv() {
    if (!this.band) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载误差带数据。' : 'Load error-band data first.');
      return;
    }
    const s = this.state;
    const band = this.band;
    const rows = band.points.map((point) => [
      point.x,
      point.y,
      point.lo,
      point.hi,
      point.n,
      band.source,
      s.errorKind,
      s.method,
      s.alpha,
      s.bootstrapN,
    ]);
    exportRowsCsv(
      this.api,
      'error-band',
      ['x', 'y', 'lo', 'hi', 'n', 'source', 'errorKind', 'method', 'alpha', 'bootstrapN'],
      rows,
    );
  }

  /** Vector export: the shaded band becomes two dashed boundary traces. */
  private figureSpec(): PlotSpec | null {
    if (!this.band || this.band.points.length === 0) return null;
    const step = Math.max(1, Math.ceil(this.band.points.length / 5_000));
    const sample = this.band.points.filter((_, i) => i % step === 0);
    const series: PlotSeries[] = [
      { name: 'central value', kind: 'line', color: '#2dd4bf', points: sample.map((point) => ({ x: point.x, y: point.y })) },
      { name: 'upper bound', kind: 'line', color: '#60a5fa', dash: [4, 3], points: sample.map((point) => ({ x: point.x, y: point.hi })) },
      { name: 'lower bound', kind: 'line', color: '#60a5fa', dash: [4, 3], points: sample.map((point) => ({ x: point.x, y: point.lo })) },
    ];
    return {
      width: 336,
      height: 252,
      title: 'Error band',
      xLabel: 'x',
      yLabel: 'value',
      grid: this.state.showGrid,
      legend: true,
      series,
    };
  }

  private async sendFigure(): Promise<void> {
    const spec = this.figureSpec();
    if (!spec || !this.band) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载误差带数据。' : 'Load error-band data first.');
      return;
    }
    const s = this.state;
    const percent = ((1 - s.alpha) * 100).toFixed(1);
    const kindZh = { sd: '标准差', se: '标准误', ci: `${percent}% 置信区间`, prediction: `${percent}% 预测区间` }[s.errorKind];
    const kindEn = { sd: 'standard deviation', se: 'standard error', ci: `${percent}% confidence interval`, prediction: `${percent}% prediction interval` }[s.errorKind];
    await sendChartToFigure(
      this.api,
      spec,
      { zh: '误差带图', en: 'Error Band' },
      {
        zh:
          `误差带图插件导出 ${this.band.points.length} 个点的中心线与上下界（${kindZh}，` +
          `${s.method === 'bootstrap' ? `自助法 ${s.bootstrapN} 次` : '解析法'}）；` +
          'Figure Studio 以虚线表示上下界，不导出半透明填充。',
        en:
          `Error-band plugin export of ${this.band.points.length} points with central values and dashed bounds (${kindEn}, ` +
          `${s.method === 'bootstrap' ? `${s.bootstrapN} bootstrap resamples` : 'analytic'}). ` +
          'Figure Studio draws the bounds as dashed lines (no translucent fill).',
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

    if (!this.state.hasData || !this.band || this.band.points.length === 0) {
      this.drawEmpty(g, w, h);
      return;
    }

    const zh = this.api.locale === 'zh-CN';
    const margin = { left: 52, right: 16, top: 46, bottom: this.state.showN ? 52 : 40 };
    const plotW = w - margin.left - margin.right;
    const plotH = h - margin.top - margin.bottom;
    const font = `10px ${zh ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    const points = this.band.points;

    let xMin = Infinity;
    let xMax = -Infinity;
    let yMin = Infinity;
    let yMax = -Infinity;
    for (const point of points) {
      if (point.x < xMin) xMin = point.x;
      if (point.x > xMax) xMax = point.x;
      if (point.lo < yMin) yMin = point.lo;
      if (point.hi > yMax) yMax = point.hi;
    }
    if (xMax === xMin) xMax = xMin + 1;
    if (yMax === yMin) yMax = yMin + 1;
    const padY = (yMax - yMin) * 0.05;
    yMin -= padY;
    yMax += padY;
    const px = (v: number): number => margin.left + ((v - xMin) / (xMax - xMin)) * plotW;
    const py = (v: number): number => margin.top + (1 - (v - yMin) / (yMax - yMin)) * plotH;

    if (this.state.showGrid) {
      g.strokeStyle = 'rgba(148, 163, 184, 0.15)';
      g.lineWidth = 1;
      g.fillStyle = 'rgba(148, 163, 184, 0.7)';
      g.font = font;
      g.textAlign = 'right';
      for (let k = 0; k <= 4; k += 1) {
        const v = yMin + (yMax - yMin) * (k / 4);
        const y = py(v);
        g.beginPath();
        g.moveTo(margin.left, y);
        g.lineTo(w - margin.right, y);
        g.stroke();
        g.fillText(short(v), margin.left - 6, y + 3);
      }
      g.textAlign = 'center';
      for (let k = 0; k <= 4; k += 1) {
        const v = xMin + (xMax - xMin) * (k / 4);
        g.fillText(short(v), px(v), h - margin.bottom + 16);
      }
    }

    // Model and coverage annotation.
    g.textAlign = 'left';
    g.fillStyle = 'rgba(148, 163, 184, 0.85)';
    const kindZh = { sd: '标准差', se: '标准误', ci: '置信区间', prediction: '预测区间' }[this.state.errorKind];
    const kindEn = { sd: 'SD', se: 'SE', ci: `${((1 - this.state.alpha) * 100).toFixed(1)}% CI`, prediction: `${((1 - this.state.alpha) * 100).toFixed(1)}% prediction` }[this.state.errorKind];
    const methodNote = this.state.method === 'bootstrap' ? `bootstrap ${this.state.bootstrapN}` : 'analytic';
    g.fillText(`${zh ? kindZh : kindEn} · ${methodNote}`, margin.left, 12);
    if (Number.isFinite(this.band.coverage)) {
      g.fillText(
        zh
          ? `覆盖率 ${(this.band.coverage * 100).toFixed(1)}%（名义 ${(this.band.nominal * 100).toFixed(1)}%）`
          : `coverage ${(this.band.coverage * 100).toFixed(1)}% (nominal ${(this.band.nominal * 100).toFixed(1)}%)`,
        margin.left,
        24,
      );
    }
    if (this.band.uncovered > 0) {
      g.fillText(zh ? `${this.band.uncovered} 个点无带宽` : `${this.band.uncovered} points without a band`, margin.left, 36);
    }

    const n = points.length;
    // Band fill: out along hi, back along lo.
    g.beginPath();
    for (let i = 0; i < n; i += 1) {
      const x = px(points[i]!.x);
      if (i === 0) g.moveTo(x, py(points[i]!.hi));
      else g.lineTo(x, py(points[i]!.hi));
    }
    for (let i = n - 1; i >= 0; i -= 1) g.lineTo(px(points[i]!.x), py(points[i]!.lo));
    g.closePath();
    g.fillStyle = '#60a5fa38';
    g.fill();

    // Bounds and the central line.
    g.strokeStyle = '#60a5fa55';
    g.lineWidth = 1;
    for (const edge of ['hi', 'lo'] as const) {
      g.beginPath();
      for (let i = 0; i < n; i += 1) {
        const x = px(points[i]!.x);
        const y = py(points[i]![edge]);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
    g.strokeStyle = '#93c5fd';
    g.lineWidth = 2;
    g.beginPath();
    for (let i = 0; i < n; i += 1) {
      const x = px(points[i]!.x);
      const y = py(points[i]!.y);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();

    if (this.state.showN && n <= 40) {
      g.font = font;
      g.fillStyle = 'rgba(148, 163, 184, 0.75)';
      g.textAlign = 'center';
      for (const point of points) g.fillText(`n=${point.n}`, px(point.x), h - margin.bottom + 30);
    }
  }

  private drawEmpty(g: CanvasRenderingContext2D, w: number, h: number) {
    g.fillStyle = 'rgba(150, 165, 185, 0.85)';
    g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'center';
    const msg =
      this.api.locale === 'zh-CN'
        ? '未加载误差带数据 — 拖入 .csv (x,y[,err]) 文件；重复 x 视为重复观测'
        : 'No band data — drop a .csv (x,y[,err]); repeated x values are replicates';
    g.fillText(msg, w / 2, h / 2);
  }
}

function short(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}k`;
  if (a >= 100) return Number.isInteger(v) ? v.toFixed(0) : v.toPrecision(4);
  if (a >= 1) return v.toFixed(1);
  return v.toFixed(2);
}

export default function createErrorBandPlugin(): Plugin {
  return new ErrorBandPlugin();
}
