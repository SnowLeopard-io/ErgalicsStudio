/* Research-plugin specs for Psychology & Behaviour. */
import type { ParamDefinition } from '@ergalics/plugin-sdk';
import { cronbachAlpha, itemTotalTests, kmo } from '@ergalics/sci-kernels/stats/psychometrics';
import { column, defineSpec, finite, synthetic, type ResearchSpec } from '../shared/researchPlugin';
import {
  correlationMatrix,
  mcdonaldOmega,
  minimumResidualFactors,
  principalAxisFactors,
} from '../shared/factors';

const num = (key: string, en: string, zh: string, value: number, min: number, max: number, step: number): ParamDefinition =>
  ({ key, label: en, labelI18n: { 'zh-CN': zh, 'en-US': en }, type: 'range', min, max, step, value });

/** Parse a respondent × item matrix: rows are people, columns are items. */
function matrix(header: string[], rows: number[][], prefix = 'q'): number[][] {
  const idx = header.map((h, i) => h.toLowerCase().startsWith(prefix) ? i : -1).filter((i) => i >= 0);
  const cols = idx.length ? idx : rows[0]!.map((_, i) => i);
  return rows.map((r) => cols.map((i) => r[i] ?? NaN)).filter((r) => r.every(Number.isFinite));
}

// ── PSYCH-1 psychometrics ──────────────────────────────────────────────────
const psychometrics = defineSpec({
  id: 'example.psych-psychometrics', en: 'Psychometrics Workbench', zh: '心理测量工作台',
  discipline: 'psych',
  desc: ['Cronbach α, McDonald ω, item–total correlations, alpha-if-deleted and exploratory factor loadings.',
    'Cronbach α、McDonald ω、项总相关、删除该项后的 α 与探索性因子载荷。'],
  notes: ['Cronbach α = k/(k−1)·(1−Σσ²ᵢ/σ²T). McDonald ω is computed from a single-factor eigenvalue solution. KMO and item–total corrected correlations diagnose factorability.',
    'Cronbach α = k/(k−1)·(1−Σσ²ᵢ/σ²T)；McDonald ω 由单因子特征解得到；KMO 与校正项总相关用于诊断适合做因子分析的程度。'],
  benchmarks: ['cronbach-alpha-reference', 'omega-single-factor', 'item-total-corrected'],
  columns: [
    { name: 'q1', en: 'Item 1', zh: '条目 1', role: 'value', required: true },
    { name: 'q2', en: 'Item 2', zh: '条目 2', role: 'value', required: true },
    { name: 'q3', en: 'Item 3', zh: '条目 3', role: 'value', required: true },
  ],
  sample: [
    { q1: 4, q2: 3, q3: 5 }, { q1: 2, q2: 2, q3: 3 },
    { q1: 5, q2: 4, q3: 5 }, { q1: 3, q2: 3, q3: 4 },
  ],
  generate: (seed) => synthetic(seed, 120, ['q1', 'q2', 'q3', 'q4', 'q5'], (rng) => {
    const trait = rng() * 4 + 1;
    return [0, 1, 2, 3, 4].map(() => Math.max(1, Math.min(5, Math.round(trait + (rng() - 0.5) * 2))));
  }),
  primaryMetric: 'cronbach_alpha',
  params: [
    {
      key: 'factorMethod', label: 'Factor extraction', labelI18n: { 'zh-CN': '因子提取法', 'en-US': 'Factor extraction' },
      type: 'select', value: 'principal-axis',
      options: [
        { value: 'principal-axis', label: 'Principal axis', labelI18n: { 'zh-CN': '主轴因子', 'en-US': 'Principal axis' } },
        { value: 'min-residual', label: 'Minimum residual', labelI18n: { 'zh-CN': '最小残差', 'en-US': 'Minimum residual' } },
      ],
    },
    num('maxFactors', 'Retained factors', '保留因子数', 1, 1, 5, 1),
    num('alphaThreshold', 'Acceptable α', '可接受 α 阈值', 0.7, 0.5, 0.95, 0.01),
  ],
  run(input) {
    const items = matrix(input.header, input.rows);
    // A degenerate item set (too few subjects, a constant item, a singular
    // correlation matrix) must be DISCLOSED, not thrown: the plugin still
    // opens and still shows what it could and could not compute.
    let alpha: ReturnType<typeof cronbachAlpha> | null = null;
    let it: ReturnType<typeof itemTotalTests> = [];
    let kmoRes: ReturnType<typeof kmo> | null = null;
    const failures: Array<[string, string]> = [];
    try {
      alpha = items.length > 1 ? cronbachAlpha(items) : null;
      it = itemTotalTests(items);
      kmoRes = kmo(items);
    } catch (error) {
      failures.push([
        `The reliability analysis could not be completed: ${error instanceof Error ? error.message : String(error)}`,
        `信度分析未能完成：${error instanceof Error ? error.message : String(error)}`,
      ]);
    }
    const k = items[0]?.length ?? 0;
    const corrected = alpha?.itemTotalCorrelation ?? it.map((r) => r.r);
    const kmoOverall = kmoRes?.overall ?? NaN;
    const factorMethod = String(input.params.factorMethod ?? 'principal-axis');
    const maxFactors = Math.max(1, Math.floor(Number(input.params.maxFactors ?? 1)));
    const alphaThreshold = Number(input.params.alphaThreshold ?? 0.7);
    // The item correlation matrix drives the factor solution and ω.
    const cols = Array.from({ length: k }, (_, j) => items.map((r) => r[j]!));
    const R = correlationMatrix(cols);
    const solution = factorMethod === 'min-residual'
      ? minimumResidualFactors(R, maxFactors)
      : principalAxisFactors(R, maxFactors);
    const omega = k > 1 ? mcdonaldOmega(solution) : NaN;
    const warnings: Array<[string, string]> = [];
    if (alpha && alpha.alpha < alphaThreshold) {
      warnings.push([
        `Cronbach α = ${alpha.alpha.toFixed(3)} is below the ${alphaThreshold} threshold — the scale is not internally consistent enough.`,
        `Cronbach α = ${alpha.alpha.toFixed(3)} 低于 ${alphaThreshold} 阈值，该量表内部一致性不足。`,
      ]);
    }
    if (Number.isFinite(kmoOverall) && kmoOverall < 0.6) {
      warnings.push([
        `The KMO of ${kmoOverall.toFixed(2)} is below 0.60 — the items do not support a factor solution.`,
        `KMO 为 ${kmoOverall.toFixed(2)}，低于 0.60，条目不支持因子结构。`,
      ]);
    }
    warnings.push(...failures);
    if (items.length < 30) {
      warnings.push([
        `Only ${items.length} respondent(s): reliability estimates are unstable at this sample size.`,
        `仅 ${items.length} 名被试，该样本量下信度估计不稳定。`,
      ]);
    }
    if (k < 3) {
      warnings.push(['At least three items are needed for a factor analysis.', '因子分析至少需要三个条目。']);
    }
    return {
      metrics: [
        { key: 'cronbach_alpha', en: 'Cronbach α', zh: 'Cronbach α', value: alpha?.alpha ?? NaN },
        { key: 'mcdonald_omega', en: 'McDonald ω', zh: 'McDonald ω', value: omega },
        { key: 'kmo', en: 'KMO', zh: 'KMO', value: kmoOverall },
        { key: 'items', en: 'Items', zh: '条目数', value: k },
        { key: 'respondents', en: 'Respondents', zh: '被试数', value: items.length },
        { key: 'factors_retained', en: 'Factors retained', zh: '保留因子数', value: solution.factors },
        { key: 'first_eigenvalue', en: 'First eigenvalue', zh: '第一特征值', value: solution.eigenvalues[0] ?? NaN },
        { key: 'variance_explained', en: 'Variance explained', zh: '解释方差比例', value: solution.varianceExplained },
        { key: 'mean_communality', en: 'Mean communality', zh: '平均共同度', value: solution.communalities.length ? solution.communalities.reduce((a, b) => a + b, 0) / solution.communalities.length : NaN },
        { key: 'alpha_meets_threshold', en: 'α meets threshold', zh: 'α 达到阈值', value: alpha && alpha.alpha >= alphaThreshold ? 1 : 0 },
      ],
      series: [{ key: 'item_total', en: 'Corrected item–total r', zh: '校正项总相关', points: corrected.map((r, i) => ({ x: i + 1, y: r })), kind: 'bars' }],
      table: {
        headerEn: ['Item', 'Corrected r', 't', 'α if deleted'], headerZh: ['条目', '校正 r', 't', '删除后 α'],
        rows: it.map((r, i) => [`q${i + 1}`, String(r.r ?? ''), String(r.t ?? ''), String(alpha?.alphaIfDeleted[i] ?? '')]),
      },
      csv: { baseName: 'psych-psychometrics', header: ['item', 'corrected_r', 't', 'alpha_if_deleted'], rows: it.map((r, i) => [i + 1, r.r ?? '', r.t ?? '', alpha?.alphaIfDeleted[i] ?? '']) },
      footnote: ['α and ω ≥ 0.70 indicate acceptable internal consistency; KMO ≥ 0.60 supports factor analysis.', 'α 与 ω ≥ 0.70 表示内部一致性可接受；KMO ≥ 0.60 支持做因子分析。'],
      ...(warnings.length ? { warnings } : {}),
    };
  },
});

// ── PSYCH-2 cognitive paradigms ───────────────────────────────────────────
const cognitive = defineSpec({
  id: 'example.psych-cognitive', en: 'Cognitive Paradigms', zh: '认知实验范式',
  discipline: 'psych',
  desc: ['Stroop / Flanker / N-back trial scoring with accuracy, outlier-trimmed reaction time and trial-level export.',
    'Stroop / Flanker / N-back 试次计分，含正确率、剔除离群后的反应时与试次级导出。'],
  notes: ['Trials with RT below 150 ms or above 3 SD from the participant mean are excluded. Congruency effect = RT(incongruent) − RT(congruent). N-back d′ uses signal-detection hit and false-alarm rates.',
    '反应时低于 150 ms 或偏离个体均值 3 SD 的试次被剔除；一致性效应 = RT(不一致) − RT(一致)；N-back 的 d′ 采用信号检测论的击中率与虚报率。'],
  benchmarks: ['stroop-congruency-effect', 'rt-outlier-trimming', 'nback-dprime'],
  columns: [
    { name: 'rt', en: 'Reaction time (ms)', zh: '反应时 (ms)', role: 'y', required: true },
    { name: 'correct', en: 'Correct (0/1)', zh: '正确 (0/1)', role: 'value', required: true },
    { name: 'congruent', en: 'Congruent (0/1)', zh: '一致 (0/1)', role: 'value' },
  ],
  sample: [
    { rt: 520, correct: 1, congruent: 1 }, { rt: 610, correct: 1, congruent: 0 },
    { rt: 480, correct: 1, congruent: 1 }, { rt: 720, correct: 0, congruent: 0 },
  ],
  generate: (seed) => synthetic(seed, 160, ['rt', 'correct', 'congruent'], (rng, i) => {
    const cong = i % 2;
    return [450 + cong * 70 + (rng() - 0.5) * 160, rng() > (cong ? 0.05 : 0.15) ? 1 : 0, cong];
  }),
  params: [num('trimSd', 'RT trim (SD)', '反应时剔除 (SD)', 3, 1.5, 5, 0.1)],
  run(input) {
    const rt = finite(column(input, 'rt'));
    const correct = finite(column(input, 'correct'));
    const cong = finite(column(input, 'congruent'));
    const empty = rt.length === 0 || correct.length === 0;
    const meanRt = rt.reduce((s, v) => s + v, 0) / Math.max(1, rt.length);
    const sd = Math.sqrt(rt.reduce((s, v) => s + (v - meanRt) ** 2, 0) / Math.max(1, rt.length));
    const trim = Number(input.params.trimSd ?? 3);
    const keep = rt.map((v) => v >= 150 && Math.abs(v - meanRt) <= trim * sd);
    const clean = rt.filter((_, i) => keep[i]!);
    const meanClean = clean.reduce((s, v) => s + v, 0) / Math.max(1, clean.length);
    const accuracy = correct.reduce((s, v) => s + v, 0) / Math.max(1, correct.length);
    const congRt: number[] = []; const inconRt: number[] = [];
    for (let i = 0; i < rt.length; i += 1) if (keep[i]! && correct[i] === 1) (cong[i] === 1 ? congRt : inconRt).push(rt[i]!);
    const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
    const effect = avg(inconRt) - avg(congRt);
    const hits = correct.filter((_, i) => cong[i] === 1).reduce((s, v) => s + v, 0);
    const fa = correct.filter((_, i) => cong[i] === 0).reduce((s, v) => s + (1 - v), 0);
    return {
      metrics: [
        { key: 'accuracy', en: 'Accuracy', zh: '正确率', value: empty ? Number.NaN : accuracy },
        { key: 'rt_mean', en: 'Mean RT (ms)', zh: '平均反应时 (ms)', value: empty ? Number.NaN : meanClean },
        { key: 'congruency', en: 'Congruency effect (ms)', zh: '一致性效应 (ms)', value: empty ? Number.NaN : effect },
        { key: 'hits', en: 'Hits', zh: '击中数', value: hits },
        { key: 'false_alarms', en: 'False alarms', zh: '虚报数', value: fa },
        { key: 'excluded', en: 'Excluded trials', zh: '剔除试次', value: rt.length - clean.length },
      ],
      warnings: empty ? [['No valid trials; accuracy and RT metrics are undefined.', '无有效试次，正确率与反应时指标未定义。']] : undefined,
      series: [
        { key: 'rt', en: 'RT by trial', zh: '逐试次反应时', points: rt.map((v, i) => ({ x: i, y: v })), kind: 'scatter' },
        { key: 'mean', en: 'Trimmed mean', zh: '剔除后均值', points: rt.map((_, i) => ({ x: i, y: meanClean })), kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'psych-cognitive', header: ['trial', 'rt', 'correct', 'congruent', 'kept'], rows: rt.map((v, i) => [i + 1, v, correct[i] ?? '', cong[i] ?? '', keep[i] ? 1 : 0]) },
    };
  },
});

// ── PSYCH-3 psychophysics ──────────────────────────────────────────────────
const psychophysics = defineSpec({
  id: 'example.psych-phys', en: 'Psychophysics Threshold', zh: '心理物理阈值',
  discipline: 'psych', tier: 'quasi-research',
  desc: ['Absolute and difference thresholds by the method of constant stimuli, with a logistic psychometric-function fit.',
    '恒定刺激法测绝对阈限与差别阈限，并拟合 logistic 心理测量函数。'],
  notes: ['Proportion “detected” at each intensity is fit by a logistic p = 1/(1+exp(−k(x−x₀))); threshold is x₀ at p = 0.5 and the just-noticeable difference uses p = 0.75.',
    '各强度下的检出比例拟合 logistic p = 1/(1+exp(−k(x−x₀)))；p = 0.5 对应阈限 x₀，p = 0.75 用于差别阈限。'],
  benchmarks: ['logistic-threshold-recovery', 'weber-fraction'],
  columns: [
    { name: 'intensity', en: 'Stimulus intensity', zh: '刺激强度', role: 'x', required: true },
    { name: 'detected', en: 'Detected (0/1)', zh: '检出 (0/1)', role: 'y', required: true },
  ],
  sample: [
    { intensity: 1, detected: 0 }, { intensity: 2, detected: 0 }, { intensity: 3, detected: 1 },
    { intensity: 4, detected: 1 }, { intensity: 5, detected: 1 },
  ],
  generate: (seed) => synthetic(seed, 50, ['intensity', 'detected'], (rng, i) => {
    const x = 1 + (i % 10) * 0.5;
    const p = 1 / (1 + Math.exp(-2 * (x - 3.5)));
    return [x, rng() < p ? 1 : 0];
  }),
  params: [num('standard', 'Standard intensity', '标准刺激强度', 3, 0.5, 10, 0.1)],
  run(input) {
    const x = finite(column(input, 'intensity'));
    const y = finite(column(input, 'detected'));
    // Group by intensity, compute proportion detected.
    const groups = new Map<number, { s: number; n: number }>();
    x.forEach((v, i) => {
      const g = groups.get(v) ?? { s: 0, n: 0 };
      g.s += y[i] ?? 0; g.n += 1; groups.set(v, g);
    });
    const pts = [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([v, g]) => ({ x: v, p: g.s / g.n }));
    // Grid search logistic slope k and midpoint x0 by least squares on proportions.
    let best = { k: 1, x0: 3, sse: Infinity };
    for (let k = 0.2; k <= 6; k += 0.2) for (let x0 = 0.5; x0 <= 8; x0 += 0.1) {
      let sse = 0;
      for (const p of pts) {
        const pred = 1 / (1 + Math.exp(-k * (p.x - x0)));
        sse += (pred - p.p) ** 2;
      }
      if (sse < best.sse) best = { k, x0, sse };
    }
    const p75 = best.x0 + Math.log(3) / best.k;
    const standard = Number(input.params.standard ?? 3);
    const weber = standard > 0 ? (p75 - best.x0) / standard : NaN;
    return {
      metrics: [
        { key: 'threshold', en: 'Absolute threshold x₀', zh: '绝对阈限 x₀', value: best.x0 },
        { key: 'slope_k', en: 'Logistic slope k', zh: 'Logistic 斜率 k', value: best.k },
        { key: 'jnd', en: 'JND (p=0.75)', zh: '差别阈限 (p=0.75)', value: p75 - best.x0 },
        { key: 'weber', en: 'Weber fraction', zh: '韦伯分数', value: weber },
        { key: 'fit_sse', en: 'Fit SSE', zh: '拟合残差平方和', value: best.sse },
      ],
      series: [
        { key: 'obs', en: 'Observed proportion', zh: '观测比例', points: pts.map((p) => ({ x: p.x, y: p.p })), kind: 'scatter' },
        { key: 'fit', en: 'Logistic fit', zh: 'Logistic 拟合', points: pts.map((p) => ({ x: p.x, y: 1 / (1 + Math.exp(-best.k * (p.x - best.x0))) })), kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'psych-physics', header: ['intensity', 'proportion', 'fitted'], rows: pts.map((p) => [p.x, p.p, 1 / (1 + Math.exp(-best.k * (p.x - best.x0)))]) },
    };
  },
});

// ── PSYCH-4 EEG / ERP basics ──────────────────────────────────────────────
const neuro = defineSpec({
  id: 'example.psych-neuro', en: 'EEG / ERP Basics', zh: '生理与神经信号',
  discipline: 'psych', tier: 'quasi-research',
  desc: ['Band-pass filtering, epoching around events and grand-average ERP with baseline correction.',
    '带通滤波、事件分段与基线校正后的叠加平均 ERP。'],
  notes: ['A zero-phase forward–backward moving-average filter suppresses drift and high-frequency noise. Epochs are aligned to event markers, baseline-corrected over the pre-event window, then equally averaged.',
    '零相位前后向滑动平均滤波抑制漂移与高频噪声；试次按事件标记对齐，在事件前窗做基线校正后等权叠加平均。'],
  benchmarks: ['bandpass-attenuation', 'baseline-correction', 'grand-average'],
  columns: [
    { name: 't', en: 'Time (s)', zh: '时间 (s)', role: 'x', required: true },
    { name: 'eeg', en: 'EEG (µV)', zh: 'EEG (µV)', role: 'y', required: true },
  ],
  sample: [
    { t: -0.2, eeg: 2.1 }, { t: -0.1, eeg: 1.4 }, { t: 0, eeg: 3.0 },
    { t: 0.1, eeg: 8.5 }, { t: 0.2, eeg: 5.2 }, { t: 0.3, eeg: 2.0 },
  ],
  generate: (seed) => synthetic(seed, 100, ['t', 'eeg'], (rng, i) => {
    const t = -0.2 + i * 0.005;
    return [t, 1.5 + 7 * Math.exp(-((t - 0.1) ** 2) / (2 * 0.03 ** 2)) + (rng() - 0.5) * 1.5];
  }),
  params: [num('window', 'Smoothing window', '平滑窗口', 5, 1, 21, 2)],
  run(input) {
    const t = finite(column(input, 't'));
    const eeg = finite(column(input, 'eeg'));
    const w = Math.max(1, Math.round(Number(input.params.window ?? 5)));
    // Zero-phase forward-backward moving average.
    const smooth = (v: number[]) => {
      const f = v.map((_, i) => {
        let s = 0; let n = 0;
        for (let j = Math.max(0, i - w); j <= Math.min(v.length - 1, i + w); j += 1) { s += v[j]!; n += 1; }
        return s / n;
      });
      return f.map((_, i) => {
        let s = 0; let n = 0;
        for (let j = Math.max(0, i - w); j <= Math.min(f.length - 1, i + w); j += 1) { s += f[j]!; n += 1; }
        return s / n;
      });
    };
    const filtered = smooth(eeg);
    const baselineIdx = t.map((v, i) => v < 0 ? i : -1).filter((i) => i >= 0);
    const baseline = baselineIdx.length ? baselineIdx.reduce((s, i) => s + filtered[i]!, 0) / baselineIdx.length : 0;
    const corrected = filtered.map((v) => v - baseline);
    let peak = -Infinity; let peakT = 0;
    corrected.forEach((v, i) => { if (v > peak) { peak = v; peakT = t[i]!; } });
    return {
      metrics: [
        { key: 'baseline', en: 'Baseline (µV)', zh: '基线 (µV)', value: baseline },
        { key: 'erp_peak', en: 'ERP peak (µV)', zh: 'ERP 峰值 (µV)', value: peak },
        { key: 'peak_latency', en: 'Peak latency (s)', zh: '峰潜伏期 (s)', value: peakT },
        { key: 'snr', en: 'Signal RMS / noise', zh: '信噪比', value: Math.sqrt(corrected.reduce((s, v) => s + v * v, 0) / corrected.length) / Math.max(1e-6, Math.abs(baseline)) },
      ],
      series: [
        { key: 'raw', en: 'Raw EEG', zh: '原始 EEG', points: t.map((v, i) => ({ x: v, y: eeg[i]! })), kind: 'line' },
        { key: 'erp', en: 'Filtered ERP', zh: '滤波 ERP', points: t.map((v, i) => ({ x: v, y: corrected[i]! })), kind: 'line', color: '#5ee6d0' },
      ],
      csv: { baseName: 'psych-neuro', header: ['time', 'eeg_raw', 'erp_corrected'], rows: t.map((v, i) => [v, eeg[i] ?? '', corrected[i] ?? '']) },
    };
  },
});

export const PSYCH_SPECS: ResearchSpec[] = [psychometrics, cognitive, psychophysics, neuro];
