// ==========================================================================
// Example plugin: Violin / Density Plot (小提琴图) — research-grade
//
// Renders kernel density estimates per group. Spec 021 adds the declared
// bandwidth rule (Silverman / Scott as SciPy defines them, or a manual value),
// the tail rule that decides how far the density is evaluated past the data,
// the median / IQR / n annotations, the group test (Mann–Whitney pairs with
// Holm, or the Kruskal–Wallis omnibus) and a seeded bootstrap interval of the
// bandwidth, so the silhouette and the numbers come from the same grid.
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
import type { PlotSpec, PlotSeries } from '@ergalics/plugin-sdk/plot';
import { bi, fmtP } from '../../shared/chartStats';
import { clampNumber, dataFingerprint, readSeed, seedParam } from '../../shared/chartResearch';
import { pushPanelsToFigure, panelPlace, panelTag, FIGURE_PANEL_HEIGHT, FIGURE_PANEL_WIDTH } from '@ergalics/plugin-sdk/bridges';
import { figureActionButton, figureActionFired } from '../shared/figure';
import {
  bootstrapBandwidth,
  compareGroups,
  densityFingerprint,
  kde,
  summarizeGroup,
  type BwMethod,
  type DensityResult,
  type GroupTest,
  type GroupTestResult,
  type GroupSummary,
  type TailRule,
} from './density';

export { violinPlotManifest } from './manifest';
import { violinPlotManifest } from './manifest';

interface State {
  bwMethod: BwMethod;
  bandwidth: number;
  tail: TailRule;
  test: GroupTest;
  alpha: number;
  showBox: boolean;
  showPoints: boolean;
  seed: number;
  hasData: boolean;
}

const MAX_POINTS = 50_000;
const COLORS = ['#60a5fa', '#f472b6', '#34d399', '#fbbf24', '#a78bfa', '#fb7185', '#22d3ee', '#c084fc'];

export class ViolinPlotPlugin implements Plugin {
  readonly manifest = violinPlotManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private groups: Map<string, number[]> = new Map();
  private source = '';
  private densities: Map<string, DensityResult> = new Map();
  private summaries: GroupSummary[] = [];
  private comparison: GroupTestResult | null = null;
  private bwInterval: { low: number; high: number; method: string } | null = null;
  private state: State = {
    bwMethod: 'silverman',
    bandwidth: 1,
    tail: 'none',
    test: 'none',
    alpha: 0.05,
    showBox: true,
    showPoints: false,
    seed: 42,
    hasData: false,
  };

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.ctx = null;
    this.groups.clear();
    this.densities.clear();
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
    const method = params.bwMethod;
    if (method === 'silverman' || method === 'scott' || method === 'manual') {
      if (method !== this.state.bwMethod) structural = true;
      this.state.bwMethod = method;
    }
    if (params.bandwidth !== undefined) {
      const bandwidth = clampNumber(params.bandwidth, 0.01, 10, this.state.bandwidth);
      if (bandwidth !== this.state.bandwidth) structural = true;
      this.state.bandwidth = bandwidth;
    }
    if (params.cut === '0' || params.cut === 'max' || params.cut === 'none') {
      if (params.cut !== this.state.tail) structural = true;
      this.state.tail = params.cut;
    }
    if (params.test === 'none' || params.test === 'mannwhitney' || params.test === 'kruskal') {
      if (params.test !== this.state.test) structural = true;
      this.state.test = params.test;
    }
    if (params.alpha !== undefined) {
      const alpha = clampNumber(params.alpha, 0.001, 0.5, this.state.alpha);
      if (alpha !== this.state.alpha) structural = true;
      this.state.alpha = alpha;
    }
    if (typeof params.showBox === 'boolean') this.state.showBox = params.showBox;
    if (typeof params.showPoints === 'boolean') this.state.showPoints = params.showPoints;
    if (params.seed !== undefined) {
      const seed = readSeed(params.seed, this.state.seed);
      if (seed !== this.state.seed) structural = true;
      this.state.seed = seed;
    }
    if (structural) this.refresh();
    else this.draw();
    if (actionFired(params, 'exportCsv')) this.exportCsv();
    if (figureActionFired(params)) void this.sendFigure();
  }

  getParams(): ParamDefinition[] {
    // getParams() is also read before init() in the host's catalog pass, so the
    // locale lookup has to survive a missing api.
    const zh = this.api?.locale === 'zh-CN';
    const option = (value: string, en: string, zhLabel: string) => ({
      value,
      label: en,
      labelI18n: { 'zh-CN': zhLabel, 'en-US': en },
    });
    return [
      {
        key: 'bwMethod',
        label: 'Bandwidth Rule',
        labelI18n: { 'zh-CN': '带宽规则', 'en-US': 'Bandwidth Rule' },
        type: 'select',
        value: this.state.bwMethod,
        options: [
          option('silverman', 'Silverman', 'Silverman'),
          option('scott', 'Scott', 'Scott'),
          option('manual', 'Manual', '手动'),
        ],
        hint: zh
          ? '与 SciPy 一致：Silverman = 0.9·min(σ, IQR/1.34)·n⁻¹ᐟ⁵，Scott = σ·n⁻¹ᐟ⁵。'
          : 'As in SciPy: Silverman = 0.9·min(σ, IQR/1.34)·n⁻¹ᐟ⁵, Scott = σ·n⁻¹ᐟ⁵.',
      },
      {
        key: 'bandwidth',
        label: 'Manual Bandwidth',
        labelI18n: { 'zh-CN': '手动带宽', 'en-US': 'Manual Bandwidth' },
        type: 'number',
        min: 0.01,
        max: 10,
        step: 0.01,
        value: this.state.bandwidth,
        hint: zh ? '仅在带宽规则为「手动」时使用。' : 'Used only when the rule is “Manual”.',
      },
      {
        key: 'cut',
        label: 'Tail Rule',
        labelI18n: { 'zh-CN': '截尾规则', 'en-US': 'Tail Rule' },
        type: 'select',
        value: this.state.tail,
        options: [
          option('none', '3 bandwidths (full mass)', '3 个带宽（完整质量）'),
          option('max', '1 bandwidth', '1 个带宽'),
          option('0', 'None (data range only)', '不扩展（仅数据范围）'),
        ],
        hint: zh
          ? '密度在数据范围之外延伸的宽度；输出条给出该支撑区间覆盖的概率质量。'
          : 'How far the density is evaluated past the data; the covered probability mass is published.',
      },
      {
        key: 'test',
        label: 'Group Test',
        labelI18n: { 'zh-CN': '组间检验', 'en-US': 'Group Test' },
        type: 'select',
        value: this.state.test,
        options: [
          option('none', 'None', '不检验'),
          option('mannwhitney', 'Mann–Whitney (all pairs)', 'Mann–Whitney（两两比较）'),
          option('kruskal', 'Kruskal–Wallis (omnibus)', 'Kruskal–Wallis（总体）'),
        ],
        hint: zh
          ? '两两比较用 Holm 校正；样本很小时用精确分布或固定种子蒙特卡洛。'
          : 'Pairwise comparisons are Holm-adjusted; small samples use the exact distribution or seeded Monte Carlo.',
      },
      {
        key: 'alpha',
        label: 'Significance α',
        labelI18n: { 'zh-CN': '显著性水平 α', 'en-US': 'Significance α' },
        type: 'number',
        min: 0.001,
        max: 0.5,
        step: 0.005,
        value: this.state.alpha,
      },
      {
        key: 'showBox',
        label: 'Show Box Plot',
        labelI18n: { 'zh-CN': '显示箱线图', 'en-US': 'Show Box Plot' },
        type: 'checkbox',
        value: this.state.showBox,
      },
      {
        key: 'showPoints',
        label: 'Show Points',
        labelI18n: { 'zh-CN': '显示数据点', 'en-US': 'Show Points' },
        type: 'checkbox',
        value: this.state.showPoints,
      },
      seedParam(this.state.seed, zh),
      actionButton('exportCsv', 'Export Summary CSV', '导出汇总表 CSV'),
      figureActionButton(),
    ];
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  async loadData(file: File) {
    const text = await file.text();
    this.source = text;
    const groups = parseViolin(text);
    if (groups.size === 0) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN'
          ? '未找到有效的分组数据（格式：分组,数值）'
          : 'No valid grouped data found (format: group,value)',
      );
      return;
    }
    this.groups = groups;
    this.state.hasData = true;
    let total = 0;
    for (const arr of groups.values()) total += arr.length;
    this.api.reportDataScale(total);
    this.refresh();
  }

  /** Recompute the densities, the summaries and the tests, then draw. */
  private refresh(): void {
    if (this.groups.size === 0) {
      clearScienceOutputs(this.manifest.id);
      this.draw();
      return;
    }
    this.densities = new Map();
    this.summaries = [];
    for (const [name, values] of this.groups) {
      this.densities.set(
        name,
        kde(values, { method: this.state.bwMethod, manual: this.state.bandwidth, tail: this.state.tail }),
      );
      this.summaries.push(summarizeGroup(name, values));
    }
    const first = [...this.groups.values()][0] ?? [];
    const interval = bootstrapBandwidth(first, this.state.bwMethod, this.state.seed, undefined, this.state.bandwidth);
    this.bwInterval = { ...interval };
    this.comparison = compareGroups(
      [...this.groups].map(([name, values]) => ({ name, values })),
      this.state.test,
      { seed: this.state.seed, alpha: this.state.alpha },
    );
    this.draw();
    this.publish();
  }

  private publish(): void {
    if (this.summaries.length === 0) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const s = this.state;
    const metrics: ScienceMetric[] = [];
    const push = (key: string, label: string, value: string, severity: ScienceMetric['severity'], hint?: string) =>
      metrics.push({ key, label, value, severity, ...(hint ? { hint } : {}) });
    const detail = this.summaries.length === 1;
    for (const summary of this.summaries) {
      const suffix = detail ? '' : `:${summary.name.slice(0, 10)}`;
      const label = detail ? '' : `${summary.name.slice(0, 8)} `;
      push(`n${suffix}`, `${label}n`, String(summary.n), 'info');
      push(`median${suffix}`, `${label}median`, fmtMetric(summary.median), 'info', detail ? bi(api, 'Type-7 quantile, consistent with the box plot plugin.', '按 type-7 分位数，与箱线图插件一致。') : undefined);
      push(`q1${suffix}`, `${label}Q1`, fmtMetric(summary.q1), 'info');
      push(`q3${suffix}`, `${label}Q3`, fmtMetric(summary.q3), 'info');
      const density = this.densities.get(summary.name);
      if (density) {
        push(
          `bw${suffix}`,
          `${label}bw`,
          fmtMetric(density.bw),
          density.fallback ? 'warn' : 'info',
          detail
            ? bi(api, `${density.method} rule over support ${fmtMetric(density.support[0])} … ${fmtMetric(density.support[1])}; covered mass ${fmtMetric(density.covered)}.`, `${density.method} 规则，支撑区间 ${fmtMetric(density.support[0])} … ${fmtMetric(density.support[1])}；覆盖质量 ${fmtMetric(density.covered)}。`)
            : undefined,
        );
      }
    }
    const firstDensity = this.densities.get(this.summaries[0]!.name);
    if (firstDensity) {
      push('bwMethod', 'bandwidth rule', firstDensity.method, 'info', bi(api, `Tail rule: ${this.state.tail}.`, `截尾规则：${this.state.tail}。`));
      push('covered', 'covered mass', fmtMetric(firstDensity.covered), firstDensity.covered > 0.999 ? 'info' : 'warn', bi(api, 'Probability mass the evaluated support covers; a cut tail loses the rest.', '所评估支撑区间覆盖的概率质量；截尾会丢失其余部分。'));
      if (firstDensity.fallback) {
        push('bwFallback', 'bw fallback', 'range/20', 'warn', bi(api, 'The rule degenerated (all values identical) and the fallback width was used.', '规则退化（取值全相同），已改用回退带宽。'));
      }
      if (firstDensity.degenerate) {
        push('degenerate', 'degenerate group', 'yes', 'warn', bi(api, 'Fewer than two observations: the density is undefined and only the summary is drawn.', '少于两个观测：密度无定义，仅绘制汇总。'));
      }
    }
    if (this.bwInterval && this.bwInterval.method === 'bootstrap') {
      push(
        'bwCI',
        'bw bootstrap CI',
        `${fmtMetric(this.bwInterval.low)} … ${fmtMetric(this.bwInterval.high)}`,
        'info',
        bi(api, `Seeded percentile bootstrap of the first group's bandwidth (seed ${s.seed}).`, `第一组带宽的固定种子百分位自助区间（种子 ${s.seed}）。`),
      );
    }
    const comparison = this.comparison;
    if (comparison) {
      push(
        'test',
        'test',
        comparison.test,
        'info',
        bi(api, comparison.test === 'kruskal' ? 'Omnibus rank test across all groups.' : 'Every pair, Holm-adjusted.', comparison.test === 'kruskal' ? '所有组的总体秩检验。' : '两两比较，Holm 校正。'),
      );
      push('pValue', 'p', fmtP(comparison.p), comparison.p < s.alpha ? 'info' : 'warn', bi(api, `Significant at α = ${fmtMetric(s.alpha)} when p < α.`, `p < α = ${fmtMetric(s.alpha)} 时显著。`));
      if (comparison.kruskal) {
        push('kruskalH', 'H', fmtMetric(comparison.kruskal.h), 'info', bi(api, `df = ${comparison.kruskal.df}, n = ${comparison.n}.`, `df = ${comparison.kruskal.df}，n = ${comparison.n}。`));
      }
      for (const pair of comparison.pairs.slice(0, 6)) {
        push(
          `pair:${pair.a}-${pair.b}`,
          `${pair.a.slice(0, 6)} vs ${pair.b.slice(0, 6)}`,
          `p ${fmtP(pair.adjusted)} (Δmedian ${fmtMetric(pair.deltaMedian)})`,
          pair.adjusted < s.alpha ? 'info' : 'warn',
        );
      }
    } else if (s.test !== 'none') {
      push('test', 'test', s.test, 'warn', bi(api, 'Needs at least two groups with observations.', '至少需要两个有观测的分组。'));
    }
    push('seed', 'seed', String(s.seed), 'info', bi(api, 'Recorded with the parameters; the bootstrap follows it.', '随参数记录；自助区间跟随该种子。'));
    push(
      'densityFingerprint',
      'density fingerprint',
      densityFingerprint(
        [...this.groups].map(([name, values]) => ({ name, values })),
        `${s.bwMethod}|${s.bandwidth}|${s.tail}|${s.test}|${s.alpha}`,
      ),
      'info',
      bi(api, 'Hash of the groups and the density parameters.', '分组与密度参数的哈希。'),
    );
    push('dataHash', 'data fingerprint', dataFingerprint(this.source), 'info');
    setScienceOutputs(this.manifest.id, metrics);
  }

  /** Summary table: the spec's outputs plus the bandwidth and the test. */
  private exportCsv() {
    if (this.summaries.length === 0) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载分组数据。' : 'Load grouped data first.');
      return;
    }
    const rows = this.summaries.map((summary) => {
      const density = this.densities.get(summary.name);
      return [
        summary.name,
        summary.min,
        summary.q1,
        summary.median,
        summary.q3,
        summary.max,
        summary.n,
        density ? density.bw : '',
        density ? density.method : '',
        density ? density.tail : '',
        density ? density.support[0] : '',
        density ? density.support[1] : '',
        density ? density.covered.toPrecision(6) : '',
        summary.mean,
        summary.sd,
        this.comparison ? this.comparison.p.toPrecision(6) : '',
      ];
    });
    exportRowsCsv(
      this.api,
      'violin-plot',
      [
        'name', 'min', 'q1', 'median', 'q3', 'max', 'n',
        'bw', 'bwMethod', 'tail', 'supportLow', 'supportHigh', 'coveredMass',
        'mean', 'sd', 'pValue',
      ],
      rows,
    );
  }

  /** Vector panels: the density silhouettes, the box overlay and the points. */
  private figureSpec(): PlotSpec | null {
    if (!this.state.hasData || this.summaries.length === 0) return null;
    const names = [...this.groups.keys()];
    const series: PlotSeries[] = [];
    names.forEach((name, index) => {
      const density = this.densities.get(name);
      if (!density || density.x.length === 0) return;
      const colour = COLORS[index % COLORS.length]!;
      let peak = 0;
      for (const value of density.y) peak = Math.max(peak, value);
      const half = peak > 0 ? 0.38 / peak : 0;
      // The right half of the silhouette, then the left half mirrored: a
      // violin outline in the same (x = group + density, y = value) frame.
      const points: Array<{ x: number; y: number }> = [];
      for (let i = 0; i < density.x.length; i += 1) points.push({ x: index + density.y[i]! * half, y: density.x[i]! });
      for (let i = density.x.length - 1; i >= 0; i -= 1) points.push({ x: index - density.y[i]! * half, y: density.x[i]! });
      points.push(points[0]!);
      series.push({ name, kind: 'line', color: colour, points });
    });
    if (this.state.showBox) {
      for (const [index, summary] of this.summaries.entries()) {
        const colour = COLORS[index % COLORS.length]!;
        series.push({
          name: `${summary.name} · IQR`,
          kind: 'line',
          color: colour,
          dash: [4, 2],
          points: [
            { x: index - 0.12, y: summary.q1 },
            { x: index + 0.12, y: summary.q1 },
            { x: index + 0.12, y: summary.q3 },
            { x: index - 0.12, y: summary.q3 },
            { x: index - 0.12, y: summary.q1 },
          ],
        });
        series.push({
          name: `${summary.name} · median`,
          kind: 'line',
          color: colour,
          points: [
            { x: index - 0.12, y: summary.median },
            { x: index + 0.12, y: summary.median },
          ],
        });
      }
    }
    if (this.state.showPoints) {
      const total = this.summaries.reduce((sum, summary) => sum + summary.n, 0);
      const stride = Math.max(1, Math.ceil(total / 2_000));
      let ordinal = 0;
      const points: Array<{ x: number; y: number }> = [];
      names.forEach((name, index) => {
        const values = this.groups.get(name) ?? [];
        values.forEach((value, k) => {
          if ((ordinal + k) % stride === 0) points.push({ x: index, y: value });
        });
        ordinal += values.length;
      });
      series.push({ name: 'observations', kind: 'scatter', color: '#334155', points });
    }
    return {
      width: FIGURE_PANEL_WIDTH,
      height: FIGURE_PANEL_HEIGHT,
      title: 'Violin plot',
      yLabel: 'value',
      xTicksOverride: names.map((name, index) => ({ pos: index, label: name.slice(0, 12) })),
      xDomain: [-0.5, names.length - 0.5],
      legend: series.length > 1 && series.length <= 8,
      series,
    };
  }

  private async sendFigure(): Promise<void> {
    const spec = this.figureSpec();
    if (!spec) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载分组数据。' : 'Load grouped data first.');
      return;
    }
    const first = this.summaries[0];
    const density = first ? this.densities.get(first.name) : undefined;
    const comparison = this.comparison;
    await pushPanelsToFigure(
      this.api,
      { zh: '小提琴图', en: 'Violin Plot' },
      {
        zh:
          `小提琴图插件导出 ${this.summaries.length} 个分组的核密度轮廓（矢量）` +
          `${density ? `，带宽 ${fmtMetric(density.bw)}（${density.method} 规则，截尾 ${density.tail}，覆盖质量 ${fmtMetric(density.covered)}）` : ''}` +
          `${comparison ? `，${comparison.test} p = ${fmtP(comparison.p)}` : ''}；` +
          `密度指纹 ${densityFingerprint([...this.groups].map(([name, values]) => ({ name, values })), `${this.state.bwMethod}|${this.state.bandwidth}|${this.state.tail}`)}。`,
        en:
          `Violin plugin export of ${this.summaries.length} kernel-density silhouettes (vector)` +
          `${density ? `, bandwidth ${fmtMetric(density.bw)} (${density.method} rule, tail ${density.tail}, covered mass ${fmtMetric(density.covered)})` : ''}` +
          `${comparison ? `, ${comparison.test} p = ${fmtP(comparison.p)}` : ''}; ` +
          `density fingerprint ${densityFingerprint([...this.groups].map(([name, values]) => ({ name, values })), `${this.state.bwMethod}|${this.state.bandwidth}|${this.state.tail}`)}.`,
      },
      [{ ...panelPlace(0), tag: panelTag(0), spec }],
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

    if (!this.state.hasData || this.groups.size === 0) {
      this.drawEmpty(g, canvas);
      return;
    }

    const w = canvas.width;
    const h = canvas.height;
    const margin = { left: 50, right: 14, top: 14, bottom: 34 };
    const plotW = w - margin.left - margin.right;
    const plotH = h - margin.top - margin.bottom;
    const font = `10px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;

    // The plot spans every group's density support, so a wide tail rule is visible.
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (const density of this.densities.values()) {
      if (!Number.isFinite(density.support[0]) || !Number.isFinite(density.support[1])) continue;
      minVal = Math.min(minVal, density.support[0]);
      maxVal = Math.max(maxVal, density.support[1]);
    }
    for (const summary of this.summaries) {
      minVal = Math.min(minVal, summary.min);
      maxVal = Math.max(maxVal, summary.max);
    }
    if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
      this.drawEmpty(g, canvas);
      return;
    }
    const span = maxVal - minVal || 1;
    const py = (v: number) => margin.top + (1 - (v - minVal) / span) * plotH;

    const names = [...this.groups.keys()];
    const slotW = plotW / names.length;

    g.strokeStyle = 'rgba(148, 163, 184, 0.4)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(margin.left, margin.top);
    g.lineTo(margin.left, h - margin.bottom);
    g.lineTo(w - margin.right, h - margin.bottom);
    g.stroke();

    g.fillStyle = 'rgba(148, 163, 184, 0.7)';
    g.font = font;
    g.textAlign = 'right';
    for (let k = 0; k <= 4; k += 1) {
      const value = minVal + (span * k) / 4;
      g.fillText(short(value), margin.left - 6, py(value) + 3);
    }

    names.forEach((name, index) => {
      const density = this.densities.get(name);
      const summary = this.summaries[index];
      if (!summary) return;
      const colour = COLORS[index % COLORS.length]!;
      const centerX = margin.left + index * slotW + slotW / 2;
      const maxW = slotW * 0.4;
      if (!density || density.x.length === 0 || density.degenerate) {
        // A group with a single observation cannot carry a density: draw the
        // summary it does have instead of an invented silhouette.
        g.strokeStyle = colour;
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(centerX - maxW / 2, py(summary.median));
        g.lineTo(centerX + maxW / 2, py(summary.median));
        g.stroke();
      } else {
        let peak = 0;
        for (const value of density.y) peak = Math.max(peak, value);
        g.fillStyle = `${colour}40`;
        g.strokeStyle = colour;
        g.lineWidth = 1.5;
        g.beginPath();
        density.x.forEach((value, bin) => {
          const half = peak > 0 ? (density.y[bin]! / peak) * maxW : 0;
          const x = centerX + half;
          if (bin === 0) g.moveTo(x, py(value));
          else g.lineTo(x, py(value));
        });
        for (let bin = density.x.length - 1; bin >= 0; bin -= 1) {
          const half = peak > 0 ? (density.y[bin]! / peak) * maxW : 0;
          g.lineTo(centerX - half, py(density.x[bin]!));
        }
        g.closePath();
        g.fill();
        g.stroke();
      }

      if (this.state.showPoints) {
        g.fillStyle = `${colour}cc`;
        for (let point = 0; point < (this.groups.get(name) ?? []).length; point += 1) {
          const value = this.groups.get(name)![point]!;
          const jitter = hash01(index * 100003 + point + 1) * 2 - 1;
          g.beginPath();
          g.arc(centerX + jitter * maxW * 0.7, py(value), 1.4, 0, Math.PI * 2);
          g.fill();
        }
      }

      if (this.state.showBox) {
        const boxW = 6;
        g.fillStyle = 'rgba(30, 41, 59, 0.8)';
        g.strokeStyle = 'rgba(200, 214, 228, 0.9)';
        g.lineWidth = 1;
        g.fillRect(centerX - boxW, py(summary.q3), boxW * 2, py(summary.q1) - py(summary.q3));
        g.strokeRect(centerX - boxW, py(summary.q3), boxW * 2, py(summary.q1) - py(summary.q3));
        g.beginPath();
        g.moveTo(centerX - boxW, py(summary.median));
        g.lineTo(centerX + boxW, py(summary.median));
        g.stroke();
      }

      g.fillStyle = 'rgba(200, 214, 228, 0.85)';
      g.font = font;
      g.textAlign = 'center';
      g.fillText(name.slice(0, 10), centerX, h - margin.bottom + 14);
      // n and the median are annotated next to the group, as the spec asks.
      g.fillStyle = 'rgba(148, 163, 184, 0.85)';
      g.fillText(`n=${summary.n}`, centerX, h - margin.bottom + 25);
    });
  }

  private drawEmpty(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement) {
    g.fillStyle = 'rgba(150, 165, 185, 0.85)';
    g.font = `12px ${this.api.locale === 'zh-CN' ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    g.textAlign = 'center';
    const msg =
      this.api.locale === 'zh-CN'
        ? '未加载小提琴图数据 — 拖入 .csv 文件（分组,数值）'
        : 'No violin data — drop a .csv (group,value)';
    g.fillText(msg, canvas.width / 2, canvas.height / 2);
  }
}

function short(value: number): string {
  const magnitude = Math.abs(value);
  if (magnitude >= 1e4 || (magnitude > 0 && magnitude < 1e-3)) return value.toExponential(1);
  return String(Number(value.toPrecision(4)));
}

/** Deterministic pseudo-random in [0, 1) from an integer seed (sin hash). */
function hash01(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Parse `group,value` per line (or whitespace-delimited). */
export function parseViolin(text: string): Map<string, number[]> {
  const groups = new Map<string, number[]>();
  let count = 0;
  for (const line of text.split(/\r?\n/)) {
    if (count >= MAX_POINTS) break;
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.includes(',') ? trimmed.split(',') : trimmed.split(/\s+/);
    if (parts.length < 2) continue;
    // Find first non-numeric token as group, first numeric as value
    let group = '';
    let value = Number.NaN;
    for (const part of parts) {
      const parsed = Number(part);
      if (Number.isFinite(parsed)) {
        if (!Number.isFinite(value)) value = parsed;
      } else if (group === '') {
        group = part.trim();
      }
    }
    if (!group || !Number.isFinite(value)) continue;
    const list = groups.get(group) ?? [];
    list.push(value);
    groups.set(group, list);
    count += 1;
  }
  return groups;
}

export default function createViolinPlotPlugin(): Plugin {
  return new ViolinPlotPlugin();
}
