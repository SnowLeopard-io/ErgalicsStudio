// ==========================================================================
// Example plugin: Box Plot (箱线图) — research-grade
//
// Renders box-and-whisker plots for grouped numeric data. Accepts CSV with
// "group,value" per line or multi-column numeric CSV (one box per column).
// The quartile algorithm, the whisker rule and the group test are explicit
// parameters, and every published number (science strip, ResultRecord, CSV,
// Figure Studio panel) comes from the same summary under those rules.
// ==========================================================================

import type {
  ParamDefinition,
  Plugin,
  PluginApi,
  ContainerCapabilities,
} from '@ergalics/plugin-sdk';
import type { BoxSummary, PlotSpec } from '@ergalics/plugin-sdk/plot';
import { actionButton, actionFired, exportRowsCsv } from '@ergalics/plugin-sdk/tools';
import { setScienceOutputs, clearScienceOutputs, fmtMetric, type ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import { boxPlotSpecFromStats } from '@ergalics/plugin-sdk/plot';
import { kruskalWallis, bi, fmtP, meanOf, quantileSorted } from '../../shared/chartStats';
import {
  cellRng,
  clampNumber,
  dataFingerprint,
  holmAdjust,
  isMissingToken,
  mannWhitneyP,
  readNumericToken,
  readSeed,
  seedParam,
  starsFor,
  type MannWhitneyResult,
} from '../../shared/chartResearch';
import { figureActionButton, figureActionFired, sendChartToFigure } from '../shared/figure';

export { boxPlotManifest } from './manifest';
import { boxPlotManifest } from './manifest';

export type QuartileMethod = 'tukey' | 'type7' | 'nearest';
export type WhiskerRule = '1.5iqr' | 'minmax' | 'percentile';
export type OutlierRule = 'tukey' | 'farout';
export type BoxTest = 'none' | 'kruskal' | 'mannwhitney';

/** One source group: its numeric observations and the cells that held none. */
export interface BoxGroup {
  name: string;
  values: number[];
  /** Cells that were not numbers (blank, NA, NaN, …). */
  missing: number;
}

export interface BoxOptions {
  quartileMethod: QuartileMethod;
  whisker: WhiskerRule;
  outlierRule: OutlierRule;
}

/** Five-number summary under the active rules; `min` / `max` are the whisker ends. */
export interface BoxStats {
  name: string;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  iqr: number;
  mean: number;
  n: number;
  missing: number;
  outliers: number[];
  /** Raw values, retained for the group tests. */
  values: number[];
}

export interface BoxTests {
  kruskal: { h: number; df: number; p: number } | null;
  /** The group every other group is compared with (the first one in the file). */
  reference: string;
  /** Holm-adjusted Mann–Whitney p of each group against the reference; NaN when untestable. */
  adjusted: number[];
  stars: string[];
  /** How each p-value was obtained; null for the reference group. */
  methods: Array<MannWhitneyResult['method'] | null>;
}

interface State extends BoxOptions {
  showOutliers: boolean;
  showMean: boolean;
  hasData: boolean;
  test: BoxTest;
  alpha: number;
  seed: number;
}

const ALPHA_MIN = 0.001;
const ALPHA_MAX = 0.5;
const MAX_POINTS = 50_000;
/** Groups listed individually in the science-output strip (the CSV carries all). */
const DETAIL_GROUPS = 6;
const COLORS = ['#60a5fa', '#f472b6', '#34d399', '#fbbf24', '#a78bfa', '#fb7185', '#22d3ee', '#c084fc'];

const DEFAULT_OPTIONS: BoxOptions = { quartileMethod: 'type7', whisker: '1.5iqr', outlierRule: 'tukey' };

/** Cells of one CSV line: comma-separated, or whitespace-separated without commas. */
const split = (line: string): string[] =>
  line.includes(',') ? line.split(',').map((part) => part.trim()) : line.trim().split(/\s+/);

/** Text that is neither a number nor a missing-value marker — a header cell. */
const isText = (token: string): boolean => readNumericToken(token) === null && !isMissingToken(token);

/**
 * Quantile of an ascending sample under one of three definitions:
 *   type7   — linear interpolation at (n − 1)·p (R and Excel default);
 *   tukey   — hinges: the median of the half that contains the overall median;
 *   nearest — nearest rank: the ⌈p·n⌉-th observation, never interpolated.
 */
export function quantileBy(sorted: readonly number[], p: number, method: QuartileMethod): number {
  const n = sorted.length;
  if (n === 0) return NaN;
  if (method === 'type7') return quantileSorted(sorted, p);
  if (method === 'nearest') {
    // p·n lands a few ulp off an integer for some n; round the rank, not the value.
    const rank = Math.ceil(p * n - 1e-9);
    return sorted[Math.min(n, Math.max(1, rank)) - 1]!;
  }
  if (p === 0.5) return quantileSorted(sorted, 0.5);
  // An odd sample shares its middle observation between the two halves.
  const half = n % 2 ? (n + 1) / 2 : n / 2;
  const from = p < 0.5 ? 0 : n - half;
  return quantileSorted(sorted.slice(from, from + half), 0.5);
}

/**
 * Five-number summary of one group. Whiskers end at the furthest observation
 * inside the fences (1.5·IQR rule), at the sample extremes (min-max) or at
 * the 10th / 90th percentile; whatever lies beyond them is an outlier.
 */
export function boxStats(group: BoxGroup, options: BoxOptions): BoxStats {
  const sorted = [...group.values].sort((a, b) => a - b);
  const n = sorted.length;
  const method = options.quartileMethod;
  const q1 = quantileBy(sorted, 0.25, method);
  const median = quantileBy(sorted, 0.5, method);
  const q3 = quantileBy(sorted, 0.75, method);
  const iqr = q3 - q1;
  let whiskerLow = n > 0 ? sorted[0]! : NaN;
  let whiskerHigh = n > 0 ? sorted[n - 1]! : NaN;
  let outliers: number[] = [];
  if (n > 0 && options.whisker === 'percentile') {
    whiskerLow = quantileBy(sorted, 0.1, method);
    whiskerHigh = quantileBy(sorted, 0.9, method);
    outliers = sorted.filter((v) => v < whiskerLow || v > whiskerHigh);
  } else if (n > 0 && options.whisker === '1.5iqr') {
    const reach = options.outlierRule === 'farout' ? 3 : 1.5;
    const lowFence = q1 - reach * iqr;
    const highFence = q3 + reach * iqr;
    // An observation exactly on the fence stays inside; floating point may
    // otherwise put it 1e-16 outside.
    const tolLow = 1e-12 * (1 + Math.abs(lowFence));
    const tolHigh = 1e-12 * (1 + Math.abs(highFence));
    whiskerLow = sorted.find((v) => v >= lowFence - tolLow) ?? q1;
    whiskerHigh = q3;
    for (let k = sorted.length - 1; k >= 0; k -= 1) {
      if (sorted[k]! <= highFence + tolHigh) {
        whiskerHigh = sorted[k]!;
        break;
      }
    }
    outliers = sorted.filter((v) => v < lowFence - tolLow || v > highFence + tolHigh);
  }
  return {
    name: group.name,
    min: whiskerLow,
    q1,
    median,
    q3,
    max: whiskerHigh,
    iqr,
    mean: meanOf(sorted),
    n,
    missing: group.missing,
    outliers,
    values: group.values,
  };
}

/**
 * Rank tests across the groups: Kruskal–Wallis (omnibus) and, for every other
 * group, Mann–Whitney against the first group that holds observations,
 * Holm-adjusted. `adjusted`, `stars` and `methods` are indexed like `groups`
 * (NaN / '' / null for the reference and for empty groups). Null for fewer
 * than two groups with observations.
 */
export function boxTests(groups: readonly BoxGroup[], alpha: number, seed: number): BoxTests | null {
  const reference = groups.find((group) => group.values.length > 0);
  if (!reference || groups.filter((group) => group.values.length > 0).length < 2) return null;
  const results = groups.map((group, i) =>
    group === reference || group.values.length === 0
      ? null
      : mannWhitneyP(group.values, reference.values, { rng: cellRng(seed, i) }),
  );
  const adjusted = holmAdjust(results.map((result) => result?.p ?? NaN));
  return {
    kruskal: kruskalWallis(
      groups.filter((group) => group.values.length > 0).map((group) => group.values),
    ),
    reference: reference.name,
    adjusted,
    stars: adjusted.map((p) => starsFor(p, alpha)),
    methods: results.map((result) => result?.method ?? null),
  };
}

/**
 * Parse grouped CSV (`group,value[,value…]`) or multi-column numeric CSV into
 * one group per group label / column. A cell that is not a number is counted
 * in `missing` and left out of the statistics; a first line is treated as a
 * header only when it carries text that is not a missing-value marker.
 */
export function parseBoxGroups(text: string): BoxGroup[] {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) return [];
  const first = split(lines[0]!);
  const lead = first[0] ?? '';
  const cells = lines.map(split);

  if (lead !== '' && readNumericToken(lead) === null) {
    // Grouped: line 0 is data unless its value cells are header text
    // (`group,value`); starting the loop at 1 silently dropped `A,1.5`.
    const header = first.slice(1).some(isText);
    const groups = new Map<string, BoxGroup>();
    let count = 0;
    for (const tokens of header ? cells.slice(1) : cells) {
      if (tokens.length < 2) continue;
      const name = tokens[0]!;
      let group = groups.get(name);
      if (!group) {
        group = { name, values: [], missing: 0 };
        groups.set(name, group);
      }
      for (const token of tokens.slice(1)) {
        if (count >= MAX_POINTS) break;
        const value = readNumericToken(token);
        if (value === null) group.missing += 1;
        else group.values.push(value);
        count += 1;
      }
    }
    return [...groups.values()];
  }

  // Multi-column numeric: one box per column, header optional. A blank first
  // cell names an index / label column, which is not an observation.
  const header = first.some(isText);
  const names = header ? first : null;
  const offset = lead === '' ? 1 : 0;
  const columns: BoxGroup[] = [];
  for (const tokens of header ? cells.slice(1) : cells) {
    tokens.forEach((token, c) => {
      if (c < offset) return;
      const index = c - offset;
      const column = (columns[index] ??= {
        name: names?.[c] || `col${index + 1}`,
        values: [],
        missing: 0,
      });
      const value = readNumericToken(token);
      if (value === null) column.missing += 1;
      else column.values.push(value);
    });
  }
  return columns;
}

/** Legacy view: every group that holds an observation, under the default rules. */
export function parseBoxData(text: string): BoxStats[] {
  return parseBoxGroups(text)
    .filter((group) => group.values.length > 0)
    .map((group) => boxStats(group, DEFAULT_OPTIONS));
}

export class BoxPlotPlugin implements Plugin {
  readonly manifest = boxPlotManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  /** Raw source text, hashed into the published fingerprint. */
  private source = '';
  private groups: BoxGroup[] = [];
  private state: State = {
    showOutliers: true,
    showMean: false,
    hasData: false,
    quartileMethod: 'type7',
    whisker: '1.5iqr',
    outlierRule: 'tukey',
    test: 'kruskal',
    alpha: 0.05,
    seed: 42,
  };
  /** Summaries of the current data under the current rules. */
  private boxes: BoxStats[] = [];
  private tests: BoxTests | null = null;

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.ctx = null;
    this.groups = [];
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
    if (params.quartileMethod === 'tukey' || params.quartileMethod === 'type7' || params.quartileMethod === 'nearest') {
      this.state.quartileMethod = params.quartileMethod;
    }
    if (params.whisker === '1.5iqr' || params.whisker === 'minmax' || params.whisker === 'percentile') {
      this.state.whisker = params.whisker;
    }
    if (params.outlierRule === 'tukey' || params.outlierRule === 'farout') {
      this.state.outlierRule = params.outlierRule;
    }
    if (params.test === 'none' || params.test === 'kruskal' || params.test === 'mannwhitney') {
      this.state.test = params.test;
    }
    if (params.alpha !== undefined) {
      this.state.alpha = clampNumber(params.alpha, ALPHA_MIN, ALPHA_MAX, this.state.alpha);
    }
    if (params.seed !== undefined) this.state.seed = readSeed(params.seed, this.state.seed);
    // Recompute first: the export and the Figure Studio panel must reflect the
    // rules submitted in this very payload.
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
        key: 'quartileMethod',
        label: 'Quartiles',
        labelI18n: { 'zh-CN': '四分位算法', 'en-US': 'Quartiles' },
        type: 'select',
        value: this.state.quartileMethod,
        options: [
          option('type7', 'Type 7 (linear)', 'type-7（线性插值）'),
          option('tukey', 'Tukey hinges', 'Tukey 折点'),
          option('nearest', 'Nearest rank', '最近秩'),
        ],
        hint: zh
          ? '箱体与中位数的计算定义；三者的差异在小样本上最明显。'
          : 'How the box and the median are defined; the three differ most on small samples.',
      },
      {
        key: 'whisker',
        label: 'Whiskers',
        labelI18n: { 'zh-CN': '须线规则', 'en-US': 'Whiskers' },
        type: 'select',
        value: this.state.whisker,
        options: [
          option('1.5iqr', '1.5 × IQR', '1.5 × IQR'),
          option('minmax', 'Min–max', '最小值–最大值'),
          option('percentile', '10th / 90th percentile', '第 10 / 90 百分位'),
        ],
        hint: zh
          ? '须线延伸到规则允许的最远观测值，其外的点记为离群点；最小–最大规则下没有离群点。'
          : 'Whiskers reach the furthest observation the rule allows; points beyond are outliers. Min–max leaves none.',
      },
      {
        key: 'outlierRule',
        label: 'Outlier Rule',
        labelI18n: { 'zh-CN': '离群点规则', 'en-US': 'Outlier Rule' },
        type: 'select',
        value: this.state.outlierRule,
        options: [
          option('tukey', '1.5 × IQR (outside)', '1.5 × IQR（外侧）'),
          option('farout', '3 × IQR (far out)', '3 × IQR（远外侧）'),
        ],
        visibleWhen: { key: 'whisker', in: ['1.5iqr'] },
        hint: zh
          ? '围栏倍数：3 × IQR 只把远外侧的点记为离群点，须线相应延长。'
          : 'Fence reach: 3 × IQR flags only far-out points and lengthens the whiskers.',
      },
      {
        key: 'test',
        label: 'Group Test',
        labelI18n: { 'zh-CN': '组间检验', 'en-US': 'Group Test' },
        type: 'select',
        value: this.state.test,
        options: [
          option('none', 'None', '不做检验'),
          option('kruskal', 'Kruskal–Wallis (all groups)', 'Kruskal–Wallis（全体）'),
          option('mannwhitney', 'Mann–Whitney vs first group', 'Mann–Whitney（对比首组）'),
        ],
        hint: zh
          ? '秩检验，不要求正态。Mann–Whitney 以文件中的第一组为参照，经 Holm 校正后标注星号。'
          : 'Rank tests, no normality assumed. Mann–Whitney compares each group with the first one, Holm-adjusted, and draws stars.',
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
        group: 'test',
        inline: true,
        hint: zh ? '校正后 p < α 记为显著。' : 'Significant when the adjusted p is below α.',
      },
      { ...seedParam(this.state.seed, zh), group: 'test', inline: true },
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
    const groups = parseBoxGroups(text).filter((group) => group.values.length > 0);
    if (groups.length === 0) {
      this.api.notify(
        'warning',
        this.api.locale === 'zh-CN'
          ? '未找到有效的数值数据'
          : 'No valid numeric data found',
      );
      return;
    }
    this.source = text;
    this.groups = groups;
    this.state.hasData = true;
    let total = 0;
    for (const group of groups) total += group.values.length + group.missing;
    this.api.reportDataScale(total);
    this.refresh();
  }

  /** Recompute everything that depends on data + rules, then draw and publish. */
  private refresh(): void {
    this.boxes = this.state.hasData ? this.groups.map((group) => boxStats(group, this.state)) : [];
    this.tests = boxTests(this.groups, this.state.alpha, this.state.seed);
    this.draw();
    this.publishStats();
  }

  /**
   * Publish each group's summary (n, median, Q1, Q3, IQR, whisker ends,
   * outlier and missing counts), the selected test's p-values, the rules that
   * produced them and the source fingerprint, so the strip, the ResultRecord
   * and the CSV agree. Groups beyond DETAIL_GROUPS are in the CSV only.
   */
  private publishStats(): void {
    if (!this.state.hasData || this.boxes.length === 0) {
      clearScienceOutputs(this.manifest.id);
      return;
    }
    const api = this.api;
    const s = this.state;
    const tests = this.tests;
    const significant = (p: number): ScienceMetric['severity'] => (p < s.alpha ? 'warn' : 'ok');
    const metrics: ScienceMetric[] = [];

    if (tests && s.test === 'kruskal' && tests.kruskal) {
      const kw = tests.kruskal;
      metrics.push({
        key: 'kwH',
        label: 'H',
        value: fmtMetric(kw.h),
        severity: significant(kw.p),
        hint: bi(
          api,
          `Kruskal-Wallis H across ${kw.df + 1} groups (χ² approximation, df = ${kw.df}).`,
          `${kw.df + 1} 组间的 Kruskal-Wallis H（χ² 近似，df = ${kw.df}）。`,
        ),
      });
      metrics.push({
        key: 'kwP',
        label: 'p(H)',
        value: fmtP(kw.p),
        severity: significant(kw.p),
        hint: bi(api, 'Two-sided p: at least one group tends to differ.', '双侧 p 值：至少有一组分布趋于不同。'),
      });
    }
    if (tests && s.test === 'mannwhitney') {
      // R's wilcox.test() routes: enumeration while it is affordable, the
      // normal approximation from 50 observations, seeded permutations between.
      const route: Record<MannWhitneyResult['method'], [string, string]> = {
        exact: ['exact enumeration', '精确枚举'],
        normal: ['normal approximation', '正态近似'],
        montecarlo: ['10,000 seeded permutations', '1 万次固定种子置换'],
      };
      this.boxes.forEach((box, i) => {
        const p = tests.adjusted[i] ?? NaN;
        if (i === 0 || !Number.isFinite(p)) return;
        const [routeEn, routeZh] = route[tests.methods[i] ?? 'exact'];
        metrics.push({
          key: `p:${box.name}`,
          label: `p(${shortName(box.name)})`,
          value: fmtP(p),
          severity: significant(p),
          hint: bi(
            api,
            `Mann–Whitney against “${tests.reference}”, Holm-adjusted (${routeEn}).`,
            `与「${tests.reference}」比较的 Mann–Whitney 检验，经 Holm 校正（${routeZh}）。`,
          ),
        });
      });
    }

    let nTotal = 0;
    let outTotal = 0;
    let missingTotal = 0;
    for (const box of this.boxes) {
      nTotal += box.n;
      outTotal += box.outliers.length;
      missingTotal += box.missing;
    }
    const fence = s.outlierRule === 'farout' ? '3' : '1.5';
    for (const box of this.boxes.slice(0, DETAIL_GROUPS)) {
      const group = box.name;
      const tag = shortName(group);
      const push = (suffix: string, label: string, value: string, severity: ScienceMetric['severity'], hint?: string) =>
        metrics.push({ key: `${suffix}:${group}`, label: `${label}:${tag}`, value, severity, ...(hint ? { hint } : {}) });
      push('n', 'n', String(box.n), 'info');
      if (box.missing > 0) {
        metrics.push({
          key: `missing:${group}`,
          label: `NA:${tag}`,
          value: String(box.missing),
          severity: 'warn',
          hint: bi(api, 'Cells that were not numbers; excluded from every statistic.', '非数值单元格数；已从全部统计量中剔除。'),
        });
      }
      push('q1', 'q1', fmtMetric(box.q1), 'info');
      push('med', 'med', fmtMetric(box.median), 'info');
      push('q3', 'q3', fmtMetric(box.q3), 'info');
      push('iqr', 'IQR', fmtMetric(box.iqr), 'info');
      push('whiskLow', 'lo', fmtMetric(box.min), 'info');
      push('whiskHigh', 'hi', fmtMetric(box.max), 'info');
      const rule =
        s.whisker === 'percentile'
          ? bi(api, 'Outside the 10th / 90th percentile whiskers.', '在第 10 / 90 百分位须线之外。')
          : s.whisker === 'minmax'
            ? bi(api, 'Whiskers reach the extremes, so nothing is an outlier.', '须线延伸到极值，因此没有离群点。')
            : bi(api, `${fence}·IQR beyond the box.`, `超出箱体 ${fence}·IQR。`);
      metrics.push({
        key: `out:${group}`,
        label: `out:${tag}`,
        value: String(box.outliers.length),
        severity: box.outliers.length > 0 ? 'warn' : 'ok',
        hint: rule,
      });
    }
    metrics.push({
      key: 'outTotal',
      label: 'outΣ',
      value: String(outTotal),
      severity: outTotal > 0 ? 'warn' : 'ok',
    });
    if (missingTotal > 0) {
      metrics.push({ key: 'missingTotal', label: 'NAΣ', value: String(missingTotal), severity: 'warn' });
    }
    metrics.push({ key: 'n', label: 'n', value: String(nTotal), severity: 'info' });
    metrics.push({
      key: 'quartileMethod',
      label: 'quartiles',
      value: s.quartileMethod,
      severity: 'info',
      hint: bi(
        api,
        'type7: linear at (n−1)·p; tukey: median of each half; nearest: ⌈p·n⌉-th value.',
        'type7：在 (n−1)·p 处线性插值；tukey：各半的中位数；nearest：第 ⌈p·n⌉ 个值。',
      ),
    });
    metrics.push({
      key: 'whisker',
      label: 'whiskers',
      value: s.whisker,
      severity: 'info',
      hint: bi(
        api,
        'Whisker ends and the points counted as outliers; the raw values are unchanged.',
        '须线端点与记为离群点的范围；原始数值不变。',
      ),
    });
    metrics.push({ key: 'test', label: 'test', value: s.test, severity: 'info' });
    metrics.push({ key: 'alpha', label: 'α', value: fmtMetric(s.alpha), severity: 'info' });
    metrics.push({ key: 'seed', label: 'seed', value: String(s.seed), severity: 'info' });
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
    if (this.boxes.length === 0) {
      this.api.notify('warning', this.api.locale === 'zh-CN' ? '请先加载分组数据。' : 'Load grouped data first.');
      return;
    }
    const s = this.state;
    const tests = this.tests;
    const omnibus = tests && s.test === 'kruskal' && tests.kruskal ? tests.kruskal.p : NaN;
    const rows = this.boxes.map((box, i) => [
      box.name,
      box.min,
      box.q1,
      box.median,
      box.q3,
      box.max,
      box.iqr,
      box.n,
      box.outliers.length,
      box.missing,
      box.mean,
      s.quartileMethod,
      s.whisker,
      s.test,
      Number.isFinite(omnibus) ? omnibus : '',
      s.test === 'mannwhitney' && tests && i > 0 && Number.isFinite(tests.adjusted[i]) ? tests.adjusted[i] : '',
      s.alpha,
    ]);
    exportRowsCsv(
      this.api,
      'box-plot',
      [
        'name', 'whiskerLow', 'q1', 'median', 'q3', 'whiskerHigh', 'iqr', 'n', 'outlierCount', 'missing', 'mean',
        'quartileMethod', 'whisker', 'test', 'omnibusP', 'adjustedP', 'alpha',
      ],
      rows,
    );
  }

  private figureSpec(): PlotSpec | null {
    if (!this.state.hasData || this.boxes.length === 0) return null;
    // The panel is built from the plugin's own summaries, so a Tukey-hinge or
    // percentile box is exported exactly as drawn instead of being recomputed
    // with the SDK's fixed type-7 / 1.5·IQR rules.
    const summaries: BoxSummary[] = this.boxes.map((box) => ({
      name: box.name,
      q1: box.q1,
      median: box.median,
      q3: box.q3,
      whiskerLow: box.min,
      whiskerHigh: box.max,
      outliers: box.outliers,
    }));
    const spec = boxPlotSpecFromStats(summaries, { title: 'Box plot', yLabel: 'value' });
    spec.legend = this.boxes.length <= 6;
    if (!this.state.showOutliers) spec.series = spec.series.filter((s) => !s.name.includes('outlier'));
    if (this.state.showMean) {
      spec.series.push({
        name: 'mean', kind: 'scatter', color: '#fbbf24',
        points: this.boxes.map((box, i) => ({ x: i, y: box.mean })),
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
    const s = this.state;
    const tests = this.tests;
    const quartileZh = { tukey: 'Tukey 折点', type7: 'type-7', nearest: '最近秩' }[s.quartileMethod];
    const quartileEn = { tukey: 'Tukey hinges', type7: 'type-7 quartiles', nearest: 'nearest-rank quartiles' }[s.quartileMethod];
    const whiskerZh = { '1.5iqr': `${s.outlierRule === 'farout' ? '3' : '1.5'}·IQR 须线`, minmax: '最小–最大须线', percentile: '第 10 / 90 百分位须线' }[s.whisker];
    const whiskerEn = { '1.5iqr': `${s.outlierRule === 'farout' ? '3' : '1.5'}·IQR whiskers`, minmax: 'min–max whiskers', percentile: '10th / 90th percentile whiskers' }[s.whisker];
    const testZh = tests && s.test === 'kruskal' && tests.kruskal
      ? `Kruskal–Wallis H = ${fmtMetric(tests.kruskal.h)}，p ${fmtP(tests.kruskal.p)}。`
      : s.test === 'mannwhitney' && tests
        ? `与「${tests.reference}」比较的 Mann–Whitney 星号无法在矢量面板中还原，见科学输出条。`
        : '';
    const testEn = tests && s.test === 'kruskal' && tests.kruskal
      ? `Kruskal–Wallis H = ${fmtMetric(tests.kruskal.h)}, p ${fmtP(tests.kruskal.p)}. `
      : s.test === 'mannwhitney' && tests
        ? 'Mann–Whitney stars are not reproducible as vectors; see the science strip.'
        : '';
    await sendChartToFigure(
      this.api,
      spec,
      { zh: '箱线图', en: 'Box Plot' },
      {
        zh:
          `箱线图插件导出 ${this.boxes.length} 个分组：${quartileZh}、${whiskerZh}` +
          `${s.showOutliers ? '，含离群点' : '（离群点已隐藏）'}${s.showMean ? '，含均值标记' : ''}。${testZh}`,
        en:
          `Box-plot plugin export of ${this.boxes.length} groups with ${quartileEn} and ${whiskerEn}` +
          `${s.showOutliers ? ', outliers shown' : ' (outliers hidden)'}${s.showMean ? ', mean markers' : ''}. ${testEn}`,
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
      this.drawEmpty(g, canvas);
      return;
    }
    const zh = this.api.locale === 'zh-CN';
    const s = this.state;
    const tests = this.tests;
    const font = `10px ${zh ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
    const w = canvas.width;
    const h = canvas.height;
    // Room on top for the rules line, the test line and the significance stars.
    const margin = { left: 50, right: 14, top: 46, bottom: 50 };
    const plotW = w - margin.left - margin.right;
    const plotH = h - margin.top - margin.bottom;

    let minVal = Infinity;
    let maxVal = -Infinity;
    for (const box of this.boxes) {
      for (const v of [box.min, box.q1, box.median, box.q3, box.max]) {
        if (v < minVal) minVal = v;
        if (v > maxVal) maxVal = v;
      }
      if (s.showOutliers) {
        for (const v of box.outliers) {
          if (v < minVal) minVal = v;
          if (v > maxVal) maxVal = v;
        }
      }
    }
    const span = maxVal - minVal || 1;
    minVal -= span * 0.05;
    maxVal += span * 0.1;
    const range = maxVal - minVal;
    const py = (v: number) => margin.top + (1 - (v - minVal) / range) * plotH;

    // Grid + y labels
    g.strokeStyle = 'rgba(148, 163, 184, 0.15)';
    g.lineWidth = 1;
    g.font = font;
    for (let k = 0; k <= 4; k += 1) {
      const v = minVal + (range * k) / 4;
      const y = py(v);
      g.beginPath();
      g.moveTo(margin.left, y);
      g.lineTo(w - margin.right, y);
      g.stroke();
      g.fillStyle = 'rgba(148, 163, 184, 0.7)';
      g.textAlign = 'right';
      g.fillText(short(v), margin.left - 6, y + 3);
    }

    // Rules and test annotations
    g.fillStyle = 'rgba(148, 163, 184, 0.8)';
    g.textAlign = 'left';
    const whiskerNote = { '1.5iqr': `${s.outlierRule === 'farout' ? '3' : '1.5'}·IQR`, minmax: zh ? '最小–最大' : 'min–max', percentile: 'p10–p90' }[s.whisker];
    const quartileNote = { tukey: 'Tukey', type7: 'type-7', nearest: zh ? '最近秩' : 'nearest rank' }[s.quartileMethod];
    g.fillText(`${quartileNote} · ${whiskerNote}`, margin.left, 12);
    if (tests && s.test === 'kruskal' && tests.kruskal) {
      g.fillText(`Kruskal–Wallis H=${short(tests.kruskal.h)}, p=${fmtP(tests.kruskal.p)}`, margin.left, 24);
    } else if (tests && s.test === 'mannwhitney') {
      g.fillText(
        zh ? `Mann–Whitney 对比「${tests.reference}」（Holm）` : `Mann–Whitney vs ${tests.reference} (Holm)`,
        margin.left,
        24,
      );
    }

    const n = this.boxes.length;
    const slotW = plotW / n;
    for (let i = 0; i < n; i += 1) {
      const box = this.boxes[i]!;
      const color = COLORS[i % COLORS.length]!;
      const centerX = margin.left + i * slotW + slotW / 2;
      const boxW = Math.min(44, slotW * 0.6);

      // Whiskers (whiskerLow → q1, q3 → whiskerHigh)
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

      // Outliers, jittered by the recorded seed so a rerun redraws them alike
      let top = box.max;
      if (s.showOutliers) {
        const rng = cellRng(s.seed, i, 1);
        g.fillStyle = color;
        for (const o of box.outliers) {
          if (o > top) top = o;
          g.beginPath();
          g.arc(centerX + (rng() - 0.5) * boxW * 0.6, py(o), 2, 0, Math.PI * 2);
          g.fill();
        }
      }

      // Mean marker (diamond).
      if (s.showMean) {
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
        g.lineWidth = 1.5;
      }

      // Significance against the reference group
      if (tests && s.test === 'mannwhitney' && i > 0 && Number.isFinite(tests.adjusted[i])) {
        g.fillStyle = 'rgba(226, 232, 240, 0.95)';
        g.font = `bold 11px ${zh ? "'Microsoft YaHei'" : 'Consolas'}, monospace`;
        g.textAlign = 'center';
        g.fillText(tests.stars[i] || 'ns', centerX, py(top) - 5);
        g.font = font;
      }

      // Label: group name, then the sample size and the excluded cells
      g.fillStyle = 'rgba(200, 214, 228, 0.85)';
      g.font = font;
      g.textAlign = 'center';
      g.fillText(box.name.slice(0, 10), centerX, h - margin.bottom + 14);
      const sizeNote = box.missing > 0 ? `n=${box.n} ·${box.missing} NA` : `n=${box.n}`;
      g.fillStyle = box.missing > 0 ? 'rgba(251, 191, 36, 0.9)' : 'rgba(148, 163, 184, 0.75)';
      g.fillText(sizeNote, centerX, h - margin.bottom + 27);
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
}

function shortName(name: string): string {
  return name.length > 8 ? `${name.slice(0, 8)}…` : name;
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
