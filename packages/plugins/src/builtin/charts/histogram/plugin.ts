// ==========================================================================
// Example plugin: Histogram — research-grade
//
// Reads a 1-D numeric series and renders a histogram with an explicit bin
// rule (Sturges / Freedman–Diaconis / Scott / manual), a normalisation mode
// (count / probability / density), a Gaussian KDE overlay with a selectable
// bandwidth, and an outlier policy (keep / clip / exclude). The strip
// publishes the binning, the bandwidth, the normality statistic and the data
// fingerprint; the CSV reconciles every bin.
//
// Normality: the spec asks for Shapiro–Wilk. R and its coefficient tables are
// not available here, so the plugin uses the Shapiro–Francia W′ (the squared
// correlation of the sorted sample with Blom normal scores) with a seeded
// Monte Carlo null distribution — distribution-free in n and reproducible.
// ==========================================================================

import type {
  ParamDefinition,
  Plugin,
  PluginApi,
  ContainerCapabilities,
  ComputeProgress,
  ComputeResult,
} from '@ergalics/plugin-sdk';
import {
  actionButton,
  actionFired,
  exportRowsCsv,
} from '@ergalics/plugin-sdk/tools';
import { setScienceOutputs, clearScienceOutputs, fmtMetric, type ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import type { PlotSpec, PlotSeries } from '@ergalics/plugin-sdk/plot';
import {
  meanOf, sdOf, skewnessOf, excessKurtosisOf, sturgesK, freedmanDiaconisW, silvermanBw, quantileSorted,
  bi, normQuantile, pearson,
} from '../../shared/chartStats';
import { cellRng, clampNumber, dataFingerprint, readSeed, seedParam } from '../../shared/chartResearch';
import { figureActionButton, figureActionFired, sendChartToFigure } from '../shared/figure';

export { histogramManifest } from './manifest';
import { histogramManifest } from './manifest';

export type BinRule = 'manual' | 'sturges' | 'fd' | 'scott';
export type DensityMode = 'count' | 'probability' | 'density';
export type OutlierPolicy = 'keep' | 'clip' | 'exclude';

interface State {
  values: number[];
  /** Values after the outlier policy; the bins and every statistic use these. */
  effective: number[];
  outliers: number;
  fences: [number, number];
  bins: number;
  binRule: BinRule;
  palette: string;
  log: boolean;
  densityMode: DensityMode;
  cumulative: boolean;
  showKde: boolean;
  /** Manual KDE bandwidth; 0 keeps Silverman's rule. */
  kdeBandwidth: number;
  outlierPolicy: OutlierPolicy;
  hasData: boolean;
  seed: number;
}

const PALETTES: Record<string, string> = {
  teal: '#2dd4bf',
  blue: '#60a5fa',
  amber: '#fbbf24',
  violet: '#a78bfa',
};

const MIN_BINS = 2;
const MAX_BINS = 200;
const MC_RESAMPLES = 999;
/** Beyond this sample size the Monte Carlo normality p is skipped (cost). */
const NORMALITY_LIMIT = 5000;

/** Scott's rule bin width 3.49·s·n^(−1/3); null for degenerate data. */
export function scottWidth(values: readonly number[]): number | null {
  const n = values.length;
  if (n < 2) return null;
  const sd = sdOf(values);
  if (!(sd > 0)) return null;
  return 3.49 * sd * Math.cbrt(1 / n);
}

/**
 * Bin the values under a rule. Every rule lands between 2 and 200 bins; a
 * zero-IQR Freedman–Diaconis request falls back to Sturges and says so in the
 * returned rule.
 */
export function binSeries(
  values: readonly number[],
  rule: BinRule,
  manualBins: number,
): { min: number; binW: number; counts: number[]; rule: BinRule } | null {
  if (values.length === 0) return null;
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min || 1;
  const clampBins = (count: number): number => Math.max(MIN_BINS, Math.min(MAX_BINS, Math.round(count)));
  let bins = clampBins(manualBins);
  let used: BinRule = 'manual';
  if (rule === 'sturges') {
    bins = clampBins(sturgesK(values.length));
    used = 'sturges';
  } else if (rule === 'fd' || rule === 'scott') {
    const sorted = [...values].sort((a, b) => a - b);
    const width = rule === 'fd' ? freedmanDiaconisW(sorted) : scottWidth(sorted);
    if (width !== null && width > 0) {
      bins = clampBins(Math.ceil(span / width - 1e-9));
      used = rule;
    } else {
      bins = clampBins(sturgesK(values.length));
      used = 'sturges';
    }
  }
  const counts = new Array<number>(bins).fill(0);
  for (const v of values) {
    let index = Math.floor(((v - min) / span) * bins);
    if (index >= bins) index = bins - 1;
    if (index < 0) index = 0;
    counts[index]! += 1;
  }
  return { min, binW: span / bins, counts, rule: used };
}

/** Far-out Tukey fences (3·IQR) and the policy applied to the values. */
export function applyOutlierPolicy(
  values: readonly number[],
  policy: OutlierPolicy,
): { values: number[]; outliers: number; fences: [number, number] } {
  if (values.length < 4) return { values: [...values], outliers: 0, fences: [Number.NaN, Number.NaN] };
  const sorted = [...values].sort((a, b) => a - b);
  const q1 = quantileSorted(sorted, 0.25);
  const q3 = quantileSorted(sorted, 0.75);
  const iqr = q3 - q1;
  const low = q1 - 3 * iqr;
  const high = q3 + 3 * iqr;
  let outliers = 0;
  const kept: number[] = [];
  for (const v of values) {
    const isOutlier = v < low || v > high;
    if (isOutlier) outliers += 1;
    if (policy === 'exclude' && isOutlier) continue;
    kept.push(policy === 'clip' ? Math.min(high, Math.max(low, v)) : v);
  }
  return { values: kept, outliers, fences: [low, high] };
}

/** Correlation of the sorted sample with the Blom normal scores (Shapiro–Francia W′). */
export function normalScoreCorrelation(sorted: readonly number[]): number {
  const n = sorted.length;
  if (n < 3) return Number.NaN;
  const scores = Array.from({ length: n }, (_, i) => normQuantile((i + 1 - 0.375) / (n + 0.25)));
  const r = pearson(scores, sorted);
  return r ? r.r : Number.NaN;
}

const normalityCache = new Map<string, { p: number; w: number }>();

/**
 * Normality p-value: the null distribution of W′ depends only on n, so a
 * seeded Monte Carlo of standard-normal samples gives a distribution-free
 * p-value: p = (1 + #{W′_sim ≤ W′_obs}) / (B + 1). Deterministic for a seed
 * and cached by (n, seed, sample).
 */
export function normalityP(
  values: readonly number[],
  seed: number,
  resamples = MC_RESAMPLES,
): { p: number; w: number } {
  const n = values.length;
  if (n < 3 || n > NORMALITY_LIMIT) return { p: Number.NaN, w: Number.NaN };
  const sorted = [...values].sort((a, b) => a - b);
  const w = normalScoreCorrelation(sorted);
  if (!Number.isFinite(w)) return { p: Number.NaN, w };
  const key = `${n}|${seed}|${resamples}|${dataFingerprint(sorted.join(','))}`;
  const cached = normalityCache.get(key);
  if (cached) return cached;
  const rng = cellRng(seed, n, 3);
  const sample = new Array<number>(n);
  let atMost = 0;
  for (let r = 0; r < resamples; r += 1) {
    for (let i = 0; i < n; i += 2) {
      const u1 = Math.max(rng(), 1e-300);
      const u2 = rng();
      const radius = Math.sqrt(-2 * Math.log(u1));
      sample[i] = radius * Math.cos(2 * Math.PI * u2);
      if (i + 1 < n) sample[i + 1] = radius * Math.sin(2 * Math.PI * u2);
    }
    sample.sort((a, b) => a - b);
    const sim = normalScoreCorrelation(sample);
    if (Number.isFinite(sim) && sim <= w) atMost += 1;
  }
  const result = { p: (1 + atMost) / (resamples + 1), w };
  if (normalityCache.size > 32) normalityCache.delete(normalityCache.keys().next().value as string);
  normalityCache.set(key, result);
  return result;
}

export class HistogramPlugin implements Plugin {
  readonly manifest = histogramManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private state: State = {
    values: [],
    effective: [],
    outliers: 0,
    fences: [Number.NaN, Number.NaN],
    bins: 30,
    binRule: 'manual',
    palette: 'teal',
    log: false,
    densityMode: 'count',
    cumulative: false,
    showKde: false,
    kdeBandwidth: 0,
    outlierPolicy: 'keep',
    hasData: false,
    seed: 42,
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
    if (typeof params.bins === 'number') this.state.bins = Math.round(clampNumber(params.bins, 5, 100, this.state.bins));
    if (
      params.binRule === 'manual' ||
      params.binRule === 'sturges' ||
      params.binRule === 'fd' ||
      params.binRule === 'scott'
    ) {
      this.state.binRule = params.binRule;
    }
    if (typeof params.palette === 'string') this.state.palette = params.palette;
    if (typeof params.log === 'boolean') this.state.log = params.log;
    // New select plus the legacy boolean: `density: true` meant density mode.
    if (params.densityMode === 'count' || params.densityMode === 'probability' || params.densityMode === 'density') {
      this.state.densityMode = params.densityMode;
    } else if (typeof params.density === 'boolean') {
      this.state.densityMode = params.density ? 'density' : 'count';
    }
    if (typeof params.cumulative === 'boolean') this.state.cumulative = params.cumulative;
    if (typeof params.showKde === 'boolean') this.state.showKde = params.showKde;
    if (params.kdeBandwidth !== undefined) {
      this.state.kdeBandwidth = clampNumber(params.kdeBandwidth, 0, 1e6, this.state.kdeBandwidth);
    }
    if (params.outlierPolicy === 'keep' || params.outlierPolicy === 'clip' || params.outlierPolicy === 'exclude') {
      this.state.outlierPolicy = params.outlierPolicy;
    }
    if (params.seed !== undefined) this.state.seed = readSeed(params.seed, this.state.seed);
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
      { key: 'bins', label: 'Bins', labelI18n: { 'zh-CN': '分箱数', 'en-US': 'Bins' }, type: 'range', min: 5, max: 100, step: 1, value: this.state.bins },
      {
        key: 'binRule',
        label: 'Bin Rule',
        labelI18n: { 'zh-CN': '分箱规则', 'en-US': 'Bin Rule' },
        type: 'select',
        value: this.state.binRule,
        options: [
          option('manual', 'Manual (slider)', '手动（滑块）'),
          option('sturges', 'Sturges', 'Sturges'),
          option('fd', 'Freedman–Diaconis', 'Freedman–Diaconis'),
          option('scott', 'Scott', 'Scott'),
        ],
        hint: zh
          ? 'Sturges、FD 与 Scott 按样本量与离散度选箱数；零 IQR 的 FD 请求回退 Sturges 并标注。'
          : 'Sturges, FD and Scott derive the bin count from n and the spread; a zero-IQR FD request falls back to Sturges and says so.',
      },
      {
        key: 'palette',
        label: 'Color',
        labelI18n: { 'zh-CN': '颜色', 'en-US': 'Color' },
        type: 'select',
        value: this.state.palette,
        options: [
          option('teal', 'Teal', '青绿'),
          option('blue', 'Blue', '蓝'),
          option('amber', 'Amber', '琥珀'),
          option('violet', 'Violet', '紫'),
        ],
      },
      { key: 'log', label: 'Log scale', labelI18n: { 'zh-CN': '对数纵轴', 'en-US': 'Log scale' }, type: 'checkbox', value: this.state.log },
      {
        key: 'densityMode',
        label: 'Normalisation',
        labelI18n: { 'zh-CN': '归一化', 'en-US': 'Normalisation' },
        type: 'select',
        value: this.state.densityMode,
        options: [
          option('count', 'Count', '计数'),
          option('probability', 'Probability', '概率'),
          option('density', 'Density', '密度'),
        ],
        hint: zh
          ? '概率之和为 1；密度模式的面积 Σ 密度·箱宽 为 1。'
          : 'Probabilities sum to 1; in density mode the area Σ density·width equals 1.',
      },
      {
        key: 'cumulative',
        label: 'Cumulative',
        labelI18n: { 'zh-CN': '累积分布', 'en-US': 'Cumulative' },
        type: 'checkbox',
        value: this.state.cumulative,
      },
      {
        key: 'showKde',
        label: 'KDE Overlay',
        labelI18n: { 'zh-CN': 'KDE 叠加', 'en-US': 'KDE Overlay' },
        type: 'checkbox',
        value: this.state.showKde,
        hint: zh ? '高斯核密度估计。' : 'Gaussian kernel density estimate.',
      },
      {
        key: 'kdeBandwidth',
        label: 'KDE Bandwidth',
        labelI18n: { 'zh-CN': 'KDE 带宽', 'en-US': 'KDE Bandwidth' },
        type: 'number',
        value: this.state.kdeBandwidth,
        group: 'kde',
        inline: true,
        hint: zh ? '0 表示按 Silverman 规则自动选择。' : '0 selects the Silverman bandwidth automatically.',
      },
      {
        key: 'outlierPolicy',
        label: 'Outliers',
        labelI18n: { 'zh-CN': '离群点策略', 'en-US': 'Outliers' },
        type: 'select',
        value: this.state.outlierPolicy,
        options: [
          option('keep', 'Keep', '保留'),
          option('clip', 'Clip to fences', '裁剪到围栏'),
          option('exclude', 'Exclude', '剔除'),
        ],
        hint: zh
          ? '围栏为 Q1 − 3·IQR 与 Q3 + 3·IQR（远外侧）；策略对分箱与全部统计量生效。'
          : 'Fences are Q1 − 3·IQR and Q3 + 3·IQR (far out); the policy applies to the bins and every statistic.',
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
    const values = parseValues(text);
    if (values.length < 4) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN' ? '未找到足够的数值数据' : 'Not enough numeric values',
      );
      return;
    }
    this.state.values = values;
    this.state.hasData = true;
    this.api.reportDataScale(values.length);
    this.refresh();
  }

  /** Apply the outlier policy, bin, draw and publish. */
  private refresh(): void {
    const applied = applyOutlierPolicy(this.state.values, this.state.outlierPolicy);
    this.state.effective = applied.values;
    this.state.outliers = applied.outliers;
    this.state.fences = applied.fences;
    this.draw();
    this.publishStats();
  }

  private effectiveBandwidth(): number {
    if (this.state.kdeBandwidth > 0) return this.state.kdeBandwidth;
    return silvermanBw(this.state.effective);
  }

  private buildBins(): { min: number; binW: number; counts: number[]; rule: BinRule } | null {
    return binSeries(this.state.effective, this.state.binRule, this.state.bins);
  }

  /** Bar height in the selected normalisation unit. */
  private barValue(count: number, binW: number): number {
    const n = this.state.effective.length;
    if (n === 0) return 0;
    if (this.state.densityMode === 'probability') return count / n;
    if (this.state.densityMode === 'density') return count / (n * binW);
    return count;
  }

  private publishStats(): void {
    const values = this.state.effective;
    if (this.state.values.length === 0 || values.length === 0) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const s = this.state;
    const metrics: ScienceMetric[] = [];
    const push = (key: string, label: string, value: string, severity: ScienceMetric['severity'], hint?: string) =>
      metrics.push({ key, label, value, severity, ...(hint ? { hint } : {}) });
    push('n', 'n', String(s.values.length), 'info');
    push('nUsed', 'n(binned)', String(values.length), 'info', bi(api, 'Values left after the outlier policy.', '应用离群策略后参与分箱的样本数。'));
    push('mean', 'μ', fmtMetric(meanOf(values)), 'info', bi(api, 'Sample mean.', '样本均值。'));
    push('sd', 's', fmtMetric(sdOf(values)), 'info', bi(api, 'Sample standard deviation (n−1).', '样本标准差（n−1）。'));
    const skew = skewnessOf(values);
    if (Number.isFinite(skew)) {
      push('skew', 'g1', fmtMetric(skew), 'info', bi(api, 'Fisher–Pearson standardized skewness (normal ≡ 0).', 'Fisher–Pearson 标准化偏度（正态为 0）。'));
    }
    const kurt = excessKurtosisOf(values);
    if (Number.isFinite(kurt)) {
      push('kurt', 'g2', fmtMetric(kurt), 'info', bi(api, 'Excess kurtosis (normal ≡ 0).', '超额峰度（正态为 0）。'));
    }
    const built = this.buildBins();
    if (built) {
      push('bins', 'bins', `${built.counts.length}·${built.rule}`, 'info', bi(api, 'Bin count actually drawn and the rule that chose it.', '实际绘制的分箱数及所选规则。'));
      push('binWidth', 'width', fmtMetric(built.binW), 'info');
      push('binEdges', 'edges', `${fmtMetric(built.min)} … ${fmtMetric(built.min + built.binW * built.counts.length)}`, 'info');
    }
    push('densityMode', 'normalisation', s.densityMode, 'info');
    push('outlierPolicy', 'outliers', s.outlierPolicy, s.outliers > 0 && s.outlierPolicy !== 'keep' ? 'warn' : 'info',
      bi(api, `${s.outliers} values beyond the far-out fences.`, `${s.outliers} 个值超出远外侧围栏。`));
    if (s.outliers > 0 && Number.isFinite(s.fences[0])) {
      push('fences', 'fences', `${fmtMetric(s.fences[0])} … ${fmtMetric(s.fences[1])}`, 'info');
    }
    if (s.showKde) {
      const h = this.effectiveBandwidth();
      if (h > 0) {
        push('hKde', 'h(KDE)', fmtMetric(h), 'info', bi(api, '0.9·min(s, IQR/1.34)·n^(−1/5), or the manual bandwidth.', 'Silverman 规则 0.9·min(s, IQR/1.34)·n^(−1/5)，或手动带宽。'));
      }
    }
    const normality = normalityP(values, s.seed);
    if (Number.isFinite(normality.p)) {
      push('normalityP', 'p(normality)', fmtMetric(normality.p), normality.p < 0.05 ? 'warn' : 'ok', bi(api, 'Shapiro–Francia W′ with a seeded Monte Carlo null distribution (Shapiro–Wilk needs R coefficient tables).', 'Shapiro–Francia W′，固定种子蒙特卡洛零分布（Shapiro–Wilk 需要 R 的系数表）。'));
      push('normalityW', "W′", fmtMetric(normality.w), 'info');
    }
    push('seed', 'seed', String(s.seed), 'info');
    push('dataHash', 'data fingerprint', dataFingerprint(s.values.join(',')), 'info', bi(api, 'FNV-1a ×2 of the loaded values.', '已载入数值的双重 FNV-1a 指纹。'));
    setScienceOutputs(this.manifest.id, metrics);
  }

  async compute(_input: unknown, onProgress?: (p: ComputeProgress) => void): Promise<ComputeResult> {
    const total = 8;
    for (let i = 0; i < total; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      onProgress?.({ done: i + 1, total });
    }
    if (this.state.effective.length === 0) return { ok: false, error: 'no data' };
    const values = this.state.effective;
    let min = Infinity;
    let max = -Infinity;
    for (const v of values) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return {
      ok: true,
      output: { count: values.length, min, max, mean: meanOf(values) },
    };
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

    const values = this.state.effective;
    const built = this.buildBins();
    if (!this.state.hasData || values.length === 0 || !built) {
      clearScienceOutputs(this.manifest.id);
      g.fillStyle = 'rgba(150, 165, 185, 0.85)';
      g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
      g.textAlign = 'center';
      const msg =
        this.api.locale === 'zh-CN'
          ? '未加载数据 — 拖入 .csv/.dat/.json 文件或打开「示例数据」'
          : 'No data — drop a .csv/.dat/.json file or load sample data';
      g.fillText(msg, canvas.width / 2, canvas.height / 2);
      return;
    }

    const { min: binMin, binW, counts } = built;
    const bins = counts.length;
    const total = values.length;
    const heights = counts.map((c) => this.barValue(c, binW));
    const maxHeight = Math.max(1e-12, ...heights);

    const padL = 34;
    const padB = 18;
    const plotW = canvas.width - padL - 8;
    const plotH = canvas.height - padB - 10;
    const barW = plotW / bins;

    g.strokeStyle = 'rgba(127, 140, 160, 0.35)';
    g.beginPath();
    g.moveTo(padL, 10);
    g.lineTo(padL, canvas.height - padB);
    g.lineTo(canvas.width - 8, canvas.height - padB);
    g.stroke();

    const color = PALETTES[this.state.palette] ?? PALETTES.teal ?? '#2dd4bf';
    const barHeight = (index: number): number => {
      if (this.state.densityMode !== 'count') return (heights[index]! / maxHeight) * plotH;
      return this.state.log
        ? (Math.log2(counts[index]! + 1) / Math.log2(Math.max(1, ...counts) + 1)) * plotH
        : (counts[index]! / Math.max(1, ...counts)) * plotH;
    };
    for (let i = 0; i < bins; i += 1) {
      const h = barHeight(i);
      if (h <= 0) continue;
      const x = padL + i * barW;
      g.fillStyle = i % 2 === 0 ? color : shade(color, 0.82);
      g.fillRect(x + 1, canvas.height - padB - h, Math.max(1, barW - 2), h);
    }

    // Gaussian KDE overlay; skipped on the log axis where a density curve
    // would be meaningless.
    if (this.state.showKde && !this.state.log) {
      const h = this.effectiveBandwidth();
      if (h > 0) {
        const spanAll = binW * bins;
        const steps = 120;
        g.strokeStyle = '#a78bfa';
        g.lineWidth = 1.5;
        g.beginPath();
        for (let s = 0; s <= steps; s += 1) {
          const x = binMin + (spanAll * s) / steps;
          let d = 0;
          for (const v of values) {
            const u = (x - v) / h;
            d += Math.exp(-0.5 * u * u);
          }
          d /= total * h;
          // Convert the density to the plotted unit before normalising.
          const scaled = this.state.densityMode === 'density'
            ? d
            : this.state.densityMode === 'probability'
              ? d * binW
              : d * total * binW;
          const frac = scaled / maxHeight;
          const xPix = padL + ((x - binMin) / spanAll) * plotW;
          const yPix = canvas.height - padB - Math.max(0, frac) * plotH;
          if (s === 0) g.moveTo(xPix, yPix);
          else g.lineTo(xPix, yPix);
        }
        g.stroke();
        g.lineWidth = 1;
      }
    }

    if (this.state.cumulative) {
      g.strokeStyle = '#fbbf24';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(padL, canvas.height - padB);
      let cum = 0;
      for (let i = 0; i < bins; i += 1) {
        cum += counts[i]!;
        const x = padL + (i + 1) * barW;
        const y = canvas.height - padB - (cum / total) * plotH;
        g.lineTo(x, y);
      }
      g.stroke();
      g.lineWidth = 1;
    }

    g.textAlign = 'left';
    g.font = `11px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.fillStyle = 'rgba(200, 214, 228, 0.85)';
    const note = this.state.outliers > 0 && this.state.outlierPolicy !== 'keep'
      ? `${values.length} samples · ${this.state.outliers} outliers (${this.state.outlierPolicy})`
      : `${values.length} samples`;
    g.fillText(note, padL + 2, canvas.height - 5);
  }

  /** Vector histogram: bars in the selected units plus optional overlays. */
  private figureSpec(): PlotSpec | null {
    const built = this.buildBins();
    if (!built) return null;
    const { min, binW, counts } = built;
    const values = this.state.effective;
    const total = values.length;
    const color = PALETTES[this.state.palette] ?? PALETTES.teal ?? '#2dd4bf';
    const barUnits = (count: number): number => this.barValue(count, binW);
    const series: PlotSeries[] = [{
      name: this.state.densityMode,
      kind: 'histogram',
      color,
      bars: counts.map((c, i) => ({ x0: min + i * binW, x1: min + (i + 1) * binW, y: barUnits(c) })),
    }];
    let peak = Math.max(1e-12, ...counts.map(barUnits));
    if (this.state.showKde) {
      const h = this.effectiveBandwidth();
      if (h > 0) {
        const span = binW * counts.length;
        const points = [];
        for (let s = 0; s <= 120; s += 1) {
          const x = min + (span * s) / 120;
          let d = 0;
          for (const v of values) {
            const u = (x - v) / h;
            d += Math.exp(-0.5 * u * u);
          }
          d /= total * h;
          const scaled = this.state.densityMode === 'density'
            ? d
            : this.state.densityMode === 'probability'
              ? d * binW
              : d * total * binW;
          points.push({ x, y: scaled });
        }
        peak = Math.max(peak, ...points.map((p) => p.y));
        series.push({ name: 'Gaussian KDE', kind: 'line', color: '#a78bfa', points });
      }
    }
    if (this.state.cumulative) {
      let cum = 0;
      const points = counts.map((c, i) => {
        cum += c;
        return { x: min + (i + 1) * binW, y: (cum / total) * peak };
      });
      series.push({ name: 'cumulative fraction', kind: 'line', color: '#fbbf24', points });
    }
    return {
      width: 336,
      height: 252,
      title: 'Histogram',
      xLabel: 'value',
      yLabel: this.state.densityMode,
      grid: true,
      legend: series.length > 1,
      series,
    };
  }

  private async sendFigure(): Promise<void> {
    const spec = this.figureSpec();
    if (!spec) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载数值数据。' : 'Load numeric data first.');
      return;
    }
    const modeZh = { count: '计数', probability: '概率', density: '密度' }[this.state.densityMode];
    await sendChartToFigure(
      this.api,
      spec,
      { zh: '直方图', en: 'Histogram' },
      {
        zh: `直方图插件导出 ${this.state.effective.length} 个样本、${spec.series[0]?.bars?.length ?? 0} 个分箱（${modeZh}）。`,
        en: `Histogram plugin export of ${this.state.effective.length} samples in ${spec.series[0]?.bars?.length ?? 0} bins (${this.state.densityMode}).`,
      },
    );
  }

  private exportCsv() {
    const built = this.buildBins();
    if (!built) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载数值数据。' : 'Load numeric data first.');
      return;
    }
    const { min, binW, counts } = built;
    const rows: Array<Array<number>> = counts.map((c, i) => {
      const start = min + i * binW;
      const end = start + binW;
      const base = [start, end, c];
      if (this.state.densityMode === 'probability') return [...base, this.barValue(c, binW)];
      if (this.state.densityMode === 'density') return [...base, this.barValue(c, binW)];
      return base;
    });
    const header = this.state.densityMode === 'probability'
      ? ['binStart', 'binEnd', 'count', 'probability']
      : this.state.densityMode === 'density'
        ? ['binStart', 'binEnd', 'count', 'density']
        : ['binStart', 'binEnd', 'count'];
    exportRowsCsv(this.api, 'histogram', header, rows);
  }
}

function parseValues(text: string): number[] {
  const trimmed = text.trim();
  // JSON: extract every number (metadata + observations).
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return text.match(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)?.map(Number) ?? [];
  }
  const values: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    const lineTrim = line.trim();
    if (!lineTrim) continue;
    // CSV row: take the first numeric token (handles multi-column rows).
    const tokens = lineTrim.split(/[,\s]+/);
    for (const tok of tokens) {
      const v = parseFloat(tok);
      if (Number.isFinite(v)) {
        values.push(v);
        break;
      }
    }
  }
  if (values.length < 4) {
    return text.match(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)?.map(Number) ?? [];
  }
  return values;
}

function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.round(((n >> 16) & 255) * k);
  const g = Math.round(((n >> 8) & 255) * k);
  const b = Math.round((n & 255) * k);
  return `rgb(${r},${g},${b})`;
}

export default function createHistogramPlugin(): Plugin {
  return new HistogramPlugin();
}
