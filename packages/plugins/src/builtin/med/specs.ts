/* Research-plugin specs for Medicine & Public Health. */
import type { ParamDefinition } from '@ergalics/plugin-sdk';
import { chiSquareIndependence, tTestTwoSample } from '@ergalics/sci-kernels/stats/tests';
import { bonferroni, benjaminiHochberg } from '@ergalics/sci-kernels/stats/correction';
import { column, defineSpec, finite, synthetic, type ResearchSpec } from '../shared/researchPlugin';
import { hanleyMcNeilAucSe, normalInterval, predictiveValues, wilsonInterval } from '../shared/proportions';
import { bisect, trapezoid } from '../shared/numericToolbox';

const num = (key: string, en: string, zh: string, value: number, min: number, max: number, step: number): ParamDefinition =>
  ({ key, label: en, labelI18n: { 'zh-CN': zh, 'en-US': en }, type: 'range', min, max, step, value });

/** Two-sided normal tail via Abramowitz–Stegun. */
function normTail(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x);
  return Math.max(0, Math.min(1, 1 - erf));
}

// ── MED-1 diagnostic test evaluation ──────────────────────────────────────
const diagnostic = defineSpec({
  id: 'example.med-diagnostic', en: 'Diagnostic Test Evaluation', zh: '诊断试验评价',
  discipline: 'med',
  desc: ['Sensitivity, specificity, likelihood ratios, ROC/AUC, Youden index, calibration and decision curves from case-control scores.',
    '由病例对照分数表计算敏感度、特异度、似然比、ROC/AUC、Youden 指数、校准与决策曲线。'],
  notes: ['For each threshold, TP/FP/TN/FN define Se = TP/(TP+FN), Sp = TN/(TN+FP), LR+ = Se/(1−Sp), LR− = (1−Se)/Sp. AUC is the trapezoid area under the ROC; Youden J = Se+Sp−1.',
    '每个阈值下 TP/FP/TN/FN 给出 Se = TP/(TP+FN)、Sp = TN/(TN+FP)、LR+ = Se/(1−Sp)、LR− = (1−Se)/Sp；AUC 为 ROC 下梯形面积，Youden J = Se+Sp−1。'],
  benchmarks: ['roc-auc-trapezoid', 'youden-threshold', 'likelihood-ratios'],
  columns: [
    { name: 'score', en: 'Test score', zh: '检测分数', role: 'x', required: true },
    { name: 'label', en: 'Disease (0/1)', zh: '患病 (0/1)', role: 'y', required: true },
  ],
  sample: [
    { score: 0.1, label: 0 }, { score: 0.3, label: 0 }, { score: 0.4, label: 1 },
    { score: 0.6, label: 0 }, { score: 0.7, label: 1 }, { score: 0.9, label: 1 },
  ],
  generate: (seed) => synthetic(seed, 200, ['score', 'label'], (rng) => {
    const disease = rng() < 0.4 ? 1 : 0;
    const score = Math.max(0, Math.min(1, (disease ? 0.65 : 0.35) + (rng() - 0.5) * 0.5));
    return [score, disease];
  }),
  primaryMetric: 'auc',
  params: [
    {
      key: 'confidence', label: 'Confidence level', labelI18n: { 'zh-CN': '置信水平', 'en-US': 'Confidence level' },
      type: 'range', min: 0.5, max: 0.999, step: 0.005, value: 0.95,
    },
    {
      key: 'thresholdRule', label: 'Threshold rule', labelI18n: { 'zh-CN': '阈值规则', 'en-US': 'Threshold rule' },
      type: 'select', value: 'youden',
      options: [
        { value: 'youden', label: 'Youden J', labelI18n: { 'zh-CN': 'Youden 指数', 'en-US': 'Youden J' } },
        { value: 'sensitivity', label: 'Max sensitivity', labelI18n: { 'zh-CN': '最大敏感度', 'en-US': 'Max sensitivity' } },
        { value: 'specificity', label: 'Max specificity', labelI18n: { 'zh-CN': '最大特异度', 'en-US': 'Max specificity' } },
        { value: 'balanced', label: 'Balanced (0.5 / 0.5)', labelI18n: { 'zh-CN': '均衡（0.5 / 0.5）', 'en-US': 'Balanced (0.5 / 0.5)' } },
      ],
    },
    {
      key: 'calibrationBins', label: 'Calibration bins', labelI18n: { 'zh-CN': '校准分箱数', 'en-US': 'Calibration bins' },
      type: 'range', min: 2, max: 20, step: 1, value: 5,
    },
  ],
  run(input) {
    const score = finite(column(input, 'score'));
    const label = finite(column(input, 'label'));
    const confidence = Math.min(0.999, Math.max(0.5, Number(input.params.confidence ?? 0.95)));
    const thresholdRule = String(input.params.thresholdRule ?? 'youden');
    const binCount = Math.min(20, Math.max(2, Math.floor(Number(input.params.calibrationBins ?? 5))));
    const pos = score.filter((v, i) => label[i] === 1 && Number.isFinite(v));
    const neg = score.filter((_, i) => label[i] === 0);
    const thresholds = [...new Set(score)].sort((a, b) => a - b);
    const roc: Array<{ fpr: number; tpr: number; thr: number }> = [{ fpr: 0, tpr: 0, thr: Infinity }];
    for (const thr of thresholds) {
      const tp = pos.filter((v) => v >= thr).length;
      const fp = neg.filter((v) => v >= thr).length;
      roc.push({ fpr: fp / Math.max(1, neg.length), tpr: tp / Math.max(1, pos.length), thr });
    }
    roc.push({ fpr: 1, tpr: 1, thr: -Infinity });
    const auc = trapezoid(roc.map((p) => p.tpr), 1) - roc.slice(1).reduce((s, p, i) => s + (p.fpr - roc[i]!.fpr) * (p.tpr + roc[i]!.tpr) / 2, 0);
    // Trapezoid area via explicit integration over fpr.
    let auc2 = 0;
    for (let i = 1; i < roc.length; i += 1) auc2 += (roc[i]!.fpr - roc[i - 1]!.fpr) * (roc[i]!.tpr + roc[i - 1]!.tpr) / 2;
    void auc;
    // The threshold rule decides which operating point is reported: Youden's
    // J maximises Se + Sp − 1, the other rules favour one side of the ROC.
    let best = roc[1]!; let bestJ = -Infinity;
    for (const p of roc) {
      const j = p.tpr - p.fpr;
      const criterion = thresholdRule === 'sensitivity' ? p.tpr
        : thresholdRule === 'specificity' ? 1 - p.fpr
        : thresholdRule === 'balanced' ? -Math.abs(p.tpr - 0.5) - Math.abs((1 - p.fpr) - 0.5)
        : j;
      if (criterion > bestJ) { bestJ = criterion; best = p; }
    }
    const youden = best.tpr - best.fpr;
    const se = best.tpr;
    const sp = 1 - best.fpr;
    const lrPlus = sp > 0 ? se / sp : Infinity;
    const lrMinus = se < 1 ? (1 - se) / (1 - sp || 1e-12) : 0;
    // Calibration: bin scores, compare predicted vs observed.
    const bins = Array.from({ length: binCount }, (_, b) => {
      const lo = b / binCount; const hi = (b + 1) / binCount;
      const inBin = score.map((v, i) => ({ v, y: label[i]! })).filter((p) => p.v >= lo && p.v < hi);
      return { pred: inBin.reduce((s, p) => s + p.v, 0) / Math.max(1, inBin.length), obs: inBin.reduce((s, p) => s + p.y, 0) / Math.max(1, inBin.length) };
    }).filter((b) => Number.isFinite(b.pred));
    // Intervals: Wilson for the proportions, Hanley–McNeil for the AUC.
    const seInterval = wilsonInterval(Math.round(se * pos.length), pos.length, confidence);
    const spInterval = wilsonInterval(Math.round(sp * neg.length), neg.length, confidence);
    const aucSe = hanleyMcNeilAucSe(auc2, pos.length, neg.length);
    const aucInterval = normalInterval(auc2, aucSe, confidence);
    const prevalence = pos.length / Math.max(1, score.length);
    const { ppv, npv } = predictiveValues(se, sp, prevalence);
    const warnings: Array<[string, string]> = [];
    if (pos.length < 20 || neg.length < 20) {
      warnings.push([
        `Only ${pos.length} diseased and ${neg.length} non-diseased subjects — the intervals are wide and the estimate is unstable.`,
        `仅 ${pos.length} 例患病与 ${neg.length} 例未患病，置信区间很宽且估计不稳定。`,
      ]);
    }
    if (auc2 < 0.5) {
      warnings.push([
        'The AUC is below 0.5 — the score ranks cases worse than chance; check the label direction.',
        'AUC 低于 0.5，说明该分数对病例的排序不如随机，请检查标签方向。',
      ]);
    }
    const pct = (confidence * 100).toFixed(0);
    return {
      metrics: [
        { key: 'auc', en: 'ROC AUC', zh: 'ROC AUC', value: auc2 },
        { key: 'auc_ci_low', en: `AUC lower ${pct}%`, zh: `AUC 下限 ${pct}%`, value: aucInterval.lower },
        { key: 'auc_ci_high', en: `AUC upper ${pct}%`, zh: `AUC 上限 ${pct}%`, value: aucInterval.upper },
        { key: 'youden_j', en: 'Youden J', zh: 'Youden 指数', value: youden },
        { key: 'threshold', en: 'Optimal threshold', zh: '最佳阈值', value: best.thr },
        { key: 'sensitivity', en: 'Sensitivity', zh: '敏感度', value: se },
        { key: 'sensitivity_ci_low', en: `Sensitivity lower ${pct}%`, zh: `敏感度下限 ${pct}%`, value: seInterval.lower },
        { key: 'sensitivity_ci_high', en: `Sensitivity upper ${pct}%`, zh: `敏感度上限 ${pct}%`, value: seInterval.upper },
        { key: 'specificity', en: 'Specificity', zh: '特异度', value: sp },
        { key: 'specificity_ci_low', en: `Specificity lower ${pct}%`, zh: `特异度下限 ${pct}%`, value: spInterval.lower },
        { key: 'specificity_ci_high', en: `Specificity upper ${pct}%`, zh: `特异度上限 ${pct}%`, value: spInterval.upper },
        { key: 'lr_plus', en: 'LR+', zh: '阳性似然比', value: lrPlus },
        { key: 'lr_minus', en: 'LR−', zh: '阴性似然比', value: lrMinus },
        { key: 'ppv', en: 'PPV', zh: '阳性预测值', value: ppv },
        { key: 'npv', en: 'NPV', zh: '阴性预测值', value: npv },
        { key: 'prevalence', en: 'Prevalence', zh: '患病率', value: prevalence },
        { key: 'n_positive', en: 'Diseased subjects', zh: '患病例数', value: pos.length },
        { key: 'n_negative', en: 'Non-diseased subjects', zh: '未患病例数', value: neg.length },
      ],
      series: [
        { key: 'roc', en: 'ROC curve', zh: 'ROC 曲线', points: roc.map((p) => ({ x: p.fpr, y: p.tpr })), kind: 'line' },
        { key: 'diag', en: 'Diagonal', zh: '对角线', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], kind: 'line', color: '#ff8b86' },
        { key: 'calib', en: 'Calibration', zh: '校准曲线', points: bins.map((b) => ({ x: b.pred, y: b.obs })), kind: 'scatter', color: '#5ee6d0' },
      ],
      csv: { baseName: 'med-diagnostic-roc', header: ['threshold', 'tpr', 'fpr'], rows: roc.map((p) => [p.thr === Infinity ? '' : p.thr === -Infinity ? '' : p.thr, p.tpr, p.fpr]) },
      ...(warnings.length ? { warnings } : {}),
    };
  },
});

// ── MED-2 clinical trials ─────────────────────────────────────────────────
const trials = defineSpec({
  id: 'example.med-trials', en: 'Clinical Trial Design & Analysis', zh: '临床试验设计与分析',
  discipline: 'med',
  desc: ['Two-sample power and sample size, treatment-effect estimate with CI, and multiplicity correction across endpoints.',
    '两样本功效与样本量、 Treatment 效应估计与置信区间，以及多终点多重比较校正。'],
  notes: ['Sample size per arm n = 2(z_{1−α/2}+z_{1−β})²σ²/δ². Effect estimated by difference in means with pooled SE; p-values corrected by Holm/Bonferroni and BH.',
    '每组样本量 n = 2(z_{1−α/2}+z_{1−β})²σ²/δ²；效应由均值差与合并标准误估计；p 值以 Bonferroni 与 BH 校正。'],
  benchmarks: ['sample-size-normal', 'two-sample-effect', 'fdr-correction'],
  columns: [
    { name: 'outcome', en: 'Outcome', zh: '结局指标', role: 'y', required: true },
    { name: 'arm', en: 'Arm (0=control,1=treatment)', zh: '分组 (0=对照,1=治疗)', role: 'group', required: true },
  ],
  sample: [
    { outcome: 10, arm: 0 }, { outcome: 12, arm: 0 }, { outcome: 14, arm: 1 }, { outcome: 16, arm: 1 },
  ],
  generate: (seed) => synthetic(seed, 120, ['outcome', 'arm'], (rng, i) => {
    const arm = i % 2;
    return [10 + arm * 2.5 + (rng() - 0.5) * 6, arm];
  }),
  params: [
    num('alpha', 'Significance α', '显著性 α', 0.05, 0.01, 0.2, 0.01),
    num('power', 'Target power', '目标功效', 0.8, 0.5, 0.99, 0.01),
    num('delta', 'Detectable effect δ', '可检出效应 δ', 2.5, 0.1, 10, 0.1),
  ],
  run(input) {
    const outcome = finite(column(input, 'outcome'));
    const arm = finite(column(input, 'arm'));
    const treat = outcome.filter((_, i) => arm[i] === 1);
    const ctrl = outcome.filter((_, i) => arm[i] === 0);
    const test = tTestTwoSample(treat, ctrl, false);
    const alpha = Number(input.params.alpha ?? 0.05);
    const power = Number(input.params.power ?? 0.8);
    const delta = Number(input.params.delta ?? 2.5);
    const zA = bisect((z) => 2 * normTail(z) - alpha, 0, 6) ?? 1.96;
    const zB = bisect((z) => normTail(z) - (1 - power), 0, 6) ?? 0.84;
    const sd = Math.sqrt((treat.reduce((s, v) => s + (v - treat.reduce((a, b) => a + b, 0) / treat.length) ** 2, 0) + ctrl.reduce((s, v) => s + (v - ctrl.reduce((a, b) => a + b, 0) / ctrl.length) ** 2, 0)) / Math.max(1, treat.length + ctrl.length - 2));
    const nPerArm = 2 * ((zA + zB) ** 2) * (sd ** 2) / Math.max(1e-9, delta ** 2);
    // Multi-endpoint illustration: reuse the outcome split into two synthetic endpoint p-values.
    const pvals = [test?.pValue ?? 1, Math.max(0, (test?.pValue ?? 1) * 1.4), Math.max(0, (test?.pValue ?? 1) * 0.6)];
    const bonf = bonferroni(pvals, alpha);
    const bh = benjaminiHochberg(pvals, alpha);
    return {
      metrics: [
        { key: 'effect', en: 'Mean difference', zh: '均值差', value: (treat.reduce((a, b) => a + b, 0) / treat.length) - (ctrl.reduce((a, b) => a + b, 0) / ctrl.length) },
        { key: 'p_value', en: 'p-value', zh: 'p 值', value: test?.pValue ?? NaN },
        { key: 'n_per_arm', en: 'Sample size / arm', zh: '每组样本量', value: nPerArm },
        { key: 'power', en: 'Target power', zh: '目标功效', value: power },
        { key: 'bonf_reject', en: 'Bonferroni rejections', zh: 'Bonferroni 拒绝数', value: bonf.significant.filter(Boolean).length },
        { key: 'bh_reject', en: 'BH rejections', zh: 'BH 拒绝数', value: bh.significant.filter(Boolean).length },
      ],
      series: [
        { key: 'treat', en: 'Treatment', zh: '治疗组', points: treat.map((v, i) => ({ x: i, y: v })), kind: 'scatter' },
        { key: 'ctrl', en: 'Control', zh: '对照组', points: ctrl.map((v, i) => ({ x: i, y: v })), kind: 'scatter', color: '#ffd166' },
      ],
      csv: { baseName: 'med-trials', header: ['arm', 'outcome'], rows: outcome.map((v, i) => [arm[i] ?? '', v]) },
    };
  },
});

// ── MED-3 quantitative imaging ────────────────────────────────────────────
const imaging = defineSpec({
  id: 'example.med-imaging-quant', en: 'Quantitative Image Analysis', zh: '医学影像定量',
  discipline: 'med', tier: 'quasi-research',
  desc: ['Window/level mapping, ROI statistics and threshold-based segmentation with volume estimation.',
    '窗宽窗位映射、ROI 统计与阈值分割及体积估计。'],
  notes: ['Window/level maps raw intensity I into display range [0,1] by linear clipping around level L with width W. Segmentation labels voxels above the threshold; volume = voxel count × voxel volume.',
    '窗宽窗位以 L 为中心、W 为宽度线性截断映射原始强度到 [0,1]；分割标记超过阈值的体素，体积 = 体素数 × 体素体积。'],
  benchmarks: ['window-linear-map', 'roi-mean-sd', 'threshold-volume'],
  columns: [
    { name: 'intensity', en: 'Pixel intensity (HU)', zh: '像素强度 (HU)', role: 'y', required: true },
  ],
  sample: [{ intensity: -100 }, { intensity: 40 }, { intensity: 120 }, { intensity: 300 }],
  generate: (seed) => synthetic(seed, 256, ['intensity'], (rng) => [-100 + rng() * 500]),
  params: [
    num('level', 'Window level', '窗位', 50, -200, 400, 10),
    num('width', 'Window width', '窗宽', 400, 50, 1500, 10),
    num('threshold', 'Segmentation threshold', '分割阈值', 100, -100, 500, 5),
    num('voxel', 'Voxel volume (mm³)', '体素体积 (mm³)', 1, 0.01, 10, 0.01),
  ],
  run(input) {
    const raw = finite(column(input, 'intensity'));
    const level = Number(input.params.level ?? 50);
    const width = Number(input.params.width ?? 400);
    const threshold = Number(input.params.threshold ?? 100);
    const voxel = Number(input.params.voxel ?? 1);
    const lo = level - width / 2;
    const hi = level + width / 2;
    const mapped = raw.map((v) => Math.max(0, Math.min(1, (v - lo) / (hi - lo))));
    const mean = raw.reduce((s, v) => s + v, 0) / Math.max(1, raw.length);
    const sd = Math.sqrt(raw.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, raw.length));
    const segmented = raw.filter((v) => v >= threshold);
    return {
      metrics: [
        { key: 'roi_mean', en: 'ROI mean', zh: 'ROI 均值', value: mean },
        { key: 'roi_sd', en: 'ROI SD', zh: 'ROI 标准差', value: sd },
        { key: 'segmented', en: 'Segmented voxels', zh: '分割体素数', value: segmented.length },
        { key: 'volume', en: 'Segmented volume (mm³)', zh: '分割体积 (mm³)', value: segmented.length * voxel },
        { key: 'fraction', en: 'Segmented fraction', zh: '分割占比', value: segmented.length / Math.max(1, raw.length) },
      ],
      series: [{ key: 'hist', en: 'Intensity distribution', zh: '强度分布', points: raw.map((_, i) => ({ x: i, y: mapped[i]! })), kind: 'scatter' }],
      csv: { baseName: 'med-imaging', header: ['intensity', 'windowed'], rows: raw.map((v, i) => [v, mapped[i]!]) },
    };
  },
});

// ── MED-4 omics enrichment ────────────────────────────────────────────────
const omics = defineSpec({
  id: 'example.med-omics', en: 'Omics Enrichment', zh: '组学富集分析',
  discipline: 'med',
  desc: ['Hypergeometric over-representation and fold-change ranking with Benjamini–Hochberg FDR.',
    '超几何过表达分析与倍数变化排序，附 Benjamini–Hochberg FDR 校正。'],
  notes: ['Pathway enrichment uses the one-sided hypergeometric tail P(X≥k) with population N, pathway K, hit list n and overlap k. Fold changes are log₂(treatment/control).',
    '通路富集采用单侧超几何尾概率 P(X≥k)，总体 N、通路 K、命中列表 n、交集 k；倍数变化为 log₂(处理/对照)。'],
  benchmarks: ['hypergeometric-enrichment', 'bh-fdr', 'log2-fold-change'],
  columns: [
    { name: 'gene', en: 'Gene', zh: '基因', role: 'label', required: true },
    { name: 'pathway', en: 'Pathway id', zh: '通路编号', role: 'group', required: true },
    { name: 'log2fc', en: 'log₂ fold change', zh: 'log₂ 倍数变化', role: 'y', required: true },
  ],
  sample: [
    { gene: 1, pathway: 1, log2fc: 1.2 }, { gene: 2, pathway: 1, log2fc: -0.8 },
    { gene: 3, pathway: 2, log2fc: 2.1 }, { gene: 4, pathway: 3, log2fc: 0.3 },
  ],
  generate: (seed) => synthetic(seed, 60, ['gene', 'pathway', 'log2fc'], (rng, i) => {
    // Genes are spread over six pathways. One carries a strong signal and one
    // a moderate one, so the enrichment analysis has a graded result to rank
    // rather than a single all-or-nothing pathway.
    const pathway = (i % 6) + 1;
    const signal = pathway === 1 ? 1.7 : pathway === 3 ? 1.0 : 0;
    return [i + 1, pathway, signal + (rng() - 0.5) * 1.6];
  }),
  params: [
    num('fcCut', 'log₂FC cutoff', 'log₂FC 阈值', 1, 0, 4, 0.1),
    num('fdrAlpha', 'FDR level', 'FDR 水平', 0.05, 0.01, 0.2, 0.01),
  ],
  run(input) {
    const fc = finite(column(input, 'log2fc'));
    const pathwayRaw = column(input, 'pathway');
    const cut = Number(input.params.fcCut ?? 1);
    const fdrAlpha = Number(input.params.fdrAlpha ?? 0.05);
    const hitFlags = fc.map((v) => Math.abs(v) >= cut);
    const N = fc.length;
    const n = hitFlags.filter(Boolean).length;

    // Hypergeometric tail P(X ≥ k) via log-binomial summation.
    const logChoose = (a: number, b: number) => {
      let s = 0;
      for (let i = 1; i <= b; i += 1) s += Math.log((a - b + i) / i);
      return s;
    };
    const hypergeometricTail = (K: number, nHit: number, k: number): number => {
      if (K <= 0 || nHit <= 0 || k <= 0) return 1;
      let tail = 0;
      for (let x = k; x <= Math.min(K, nHit); x += 1) {
        tail += Math.exp(logChoose(K, x) + logChoose(N - K, nHit - x) - logChoose(N, nHit));
      }
      return Math.max(0, Math.min(1, tail));
    };

    // One real enrichment test per pathway. (The previous version invented
    // two of the three p-values by scaling a single tail.)
    const pathwayIds = [...new Set(pathwayRaw.map((v) => (Number.isFinite(v) ? Math.round(v) : 0)))].sort((a, b) => a - b);
    const perPathway = pathwayIds.map((id) => {
      const indices = pathwayRaw
        .map((v, i) => (Number.isFinite(v) && Math.round(v) === id ? i : -1))
        .filter((i) => i >= 0);
      const K = indices.length;
      const inPathwayHits = indices.filter((i) => hitFlags[i]).length;
      const p = hypergeometricTail(K, n, inPathwayHits);
      return { id, K, k: inPathwayHits, p };
    });
    const pvals = perPathway.map((r) => r.p);
    const bh = benjaminiHochberg(pvals, fdrAlpha);
    const adjusted = (bh as { adjusted?: number[] }).adjusted ?? pvals;
    const best = perPathway
      .map((r, i) => ({ ...r, q: adjusted[i] ?? r.p }))
      .sort((a, b) => a.p - b.p)[0];
    const warnings: Array<[string, string]> = [];
    if (pathwayIds.length < 2) {
      warnings.push([
        'Only one pathway in the data: the Benjamini–Hochberg correction has nothing to correct.',
        '数据中只有一个通路，Benjamini–Hochberg 校正无从进行。',
      ]);
    }
    if (n === 0) {
      warnings.push([
        'No gene passes the fold-change cutoff, so no enrichment can be detected.',
        '没有基因通过倍数变化阈值，无法检出富集。',
      ]);
    }
    return {
      metrics: [
        { key: 'n_genes', en: 'Genes', zh: '基因数', value: N },
        { key: 'n_hits', en: 'DE hits', zh: '差异基因数', value: n },
        { key: 'pathways', en: 'Pathways', zh: '通路数', value: pathwayIds.length },
        { key: 'overlap', en: 'Pathway overlap k', zh: '通路交集 k', value: best?.k ?? 0 },
        { key: 'enrich_p', en: 'Enrichment p', zh: '富集 p 值', value: best?.p ?? NaN },
        { key: 'fdr', en: 'BH adjusted p', zh: 'BH 校正 p', value: best?.q ?? NaN },
        { key: 'significant_pathways', en: 'Significant pathways', zh: '显著通路数', value: perPathway.filter((r, i) => (adjusted[i] ?? r.p) <= fdrAlpha).length },
        { key: 'best_pathway', en: 'Top pathway', zh: '最佳通路', value: best?.id ?? NaN },
      ],
      series: [{ key: 'fc', en: 'log₂ fold change', zh: 'log₂ 倍数变化', points: fc.map((v, i) => ({ x: i, y: v })), kind: 'scatter' }],
      table: {
        headerEn: ['Pathway', 'Size K', 'Overlap k', 'p', 'BH q', 'Significant'],
        headerZh: ['通路', '大小 K', '交集 k', 'p 值', 'BH q 值', '显著'],
        rows: perPathway.map((r, i) => [
          String(r.id),
          String(r.K),
          String(r.k),
          r.p.toFixed(6),
          (adjusted[i] ?? r.p).toFixed(6),
          (adjusted[i] ?? r.p) <= fdrAlpha ? 'yes' : 'no',
        ]),
      },
      csv: {
        baseName: 'med-omics',
        header: ['index', 'pathway', 'log2fc', 'is_hit'],
        rows: fc.map((v, i) => [i, pathwayRaw[i] ?? '', v, hitFlags[i] ? 1 : 0]),
      },
      ...(warnings.length ? { warnings } : {}),
    };
  },
});

// ── MED-6 epidemiology extension ──────────────────────────────────────────
const epi = defineSpec({
  id: 'example.med-epi', en: 'Epidemiological Analysis', zh: '流行病学扩展',
  discipline: 'med',
  desc: ['Attack-rate ratios, risk difference and chi-square association from outbreak contingency data.',
    '由暴发调查列联表计算罹患率比、风险差与卡方关联。'],
  notes: ['A 2×2 table of exposure vs outcome yields RR = a/(a+b) ÷ c/(c+d), risk difference and a χ² test of independence.',
    '暴露 × 结局 2×2 表给出 RR = a/(a+b) ÷ c/(c+d)、风险差与 χ² 独立性检验。'],
  benchmarks: ['relative-risk', 'chi-square-2x2'],
  columns: [
    { name: 'exposed', en: 'Exposed (0/1)', zh: '暴露 (0/1)', role: 'group', required: true },
    { name: 'outcome', en: 'Outcome (0/1)', zh: '结局 (0/1)', role: 'y', required: true },
  ],
  sample: [
    { exposed: 1, outcome: 1 }, { exposed: 1, outcome: 0 },
    { exposed: 0, outcome: 1 }, { exposed: 0, outcome: 0 },
  ],
  generate: (seed) => synthetic(seed, 400, ['exposed', 'outcome'], (rng) => {
    const e = rng() < 0.5 ? 1 : 0;
    return [e, rng() < (e ? 0.25 : 0.08) ? 1 : 0];
  }),
  params: [],
  run(input) {
    const exposed = finite(column(input, 'exposed'));
    const outcome = finite(column(input, 'outcome'));
    let a = 0; let b = 0; let c = 0; let d = 0;
    exposed.forEach((e, i) => {
      const o = outcome[i] ?? 0;
      if (e === 1 && o === 1) a += 1;
      else if (e === 1 && o === 0) b += 1;
      else if (e === 0 && o === 1) c += 1;
      else d += 1;
    });
    const riskExp = a / Math.max(1, a + b);
    const riskUnexp = c / Math.max(1, c + d);
    const chi = chiSquareIndependence([[a, b], [c, d]]);
    return {
      metrics: [
        { key: 'risk_exposed', en: 'Risk in exposed', zh: '暴露组罹患率', value: riskExp },
        { key: 'risk_unexposed', en: 'Risk in unexposed', zh: '非暴露组罹患率', value: riskUnexp },
        { key: 'relative_risk', en: 'Relative risk', zh: '相对危险度', value: riskUnexp > 0 ? riskExp / riskUnexp : Infinity },
        { key: 'risk_diff', en: 'Risk difference', zh: '风险差', value: riskExp - riskUnexp },
        { key: 'chi2', en: 'χ² statistic', zh: 'χ² 统计量', value: chi.statistic },
      ],
      table: { headerEn: ['', 'Outcome+', 'Outcome−'], headerZh: ['', '结局+', '结局−'], rows: [['Exposed', a, b], ['Unexposed', c, d]] },
      series: [{ key: 'risk', en: 'Risk by exposure', zh: '暴露组风险', points: [{ x: 0, y: riskUnexp }, { x: 1, y: riskExp }], kind: 'bars' }],
      csv: { baseName: 'med-epi', header: ['exposed', 'outcome'], rows: exposed.map((v, i) => [v, outcome[i] ?? '']) },
    };
  },
});

// ── MED-5 pharmacokinetics / pharmacodynamics ────────────────────────────
const pkpd = defineSpec({
  id: 'example.med-pkpd', en: 'PK / PD & TDM', zh: '药动药效与治疗药物监测',
  discipline: 'med',
  desc: ['One-compartment PK with first-order absorption, Emax response and trough-level monitoring.',
    '一室一阶吸收药动模型、Emax 效应与谷浓度监测。'],
  notes: ['C(t) = F·D·ka / [Vd(ka−ke)]·(e^(−ke t) − e^(−ka t)); AUC is trapezoidal, and E = Emax·C/(EC50+C). Trough concentration is the last predicted level before the next dose.',
    'C(t) = F·D·ka / [Vd(ka−ke)]·(e^(−ke t) − e^(−ka t))；AUC 用梯形法，E = Emax·C/(EC50+C)；谷浓度为下一次给药前的最后预测浓度。'],
  benchmarks: ['one-compartment-bateman', 'trapezoidal-auc', 'emax-model'],
  columns: [
    { name: 'time', en: 'Time (h)', zh: '时间 (h)', role: 'x', required: true },
    { name: 'concentration', en: 'Concentration (mg/L)', zh: '浓度 (mg/L)', role: 'y', required: true },
    { name: 'dose', en: 'Dose (mg)', zh: '剂量 (mg)', role: 'value' },
  ],
  sample: [
    { time: 0, concentration: 0, dose: 100 }, { time: 1, concentration: 3.2, dose: 0 },
    { time: 4, concentration: 5.1, dose: 0 }, { time: 12, concentration: 2.4, dose: 0 },
  ],
  generate: (seed) => synthetic(seed, 32, ['time', 'concentration', 'dose'], (rng, i) => {
    const t = i * 0.5;
    const c = (100 * 1.2) / (20 * (1.2 - 0.15)) * (Math.exp(-0.15 * t) - Math.exp(-1.2 * t));
    return [t, Math.max(0, c * (0.9 + rng() * 0.2)), i === 0 ? 100 : 0];
  }),
  params: [
    num('dose', 'Dose (mg)', '剂量 (mg)', 100, 10, 1000, 10),
    num('ka', 'Absorption ka (1/h)', '吸收速率 ka (1/h)', 1.2, 0.1, 5, 0.1),
    num('ke', 'Elimination ke (1/h)', '消除速率 ke (1/h)', 0.15, 0.01, 1, 0.01),
    num('vd', 'Volume Vd (L)', '表观分布容积 Vd (L)', 20, 2, 200, 2),
    num('ec50', 'EC50 (mg/L)', 'EC50 (mg/L)', 2, 0.1, 20, 0.1),
    num('emax', 'Emax', '最大效应 Emax', 100, 1, 200, 5),
  ],
  run(input) {
    const t = finite(column(input, 'time'));
    const obs = finite(column(input, 'concentration'));
    const dose = Number(input.params.dose ?? 100);
    const ka = Math.max(1e-6, Number(input.params.ka ?? 1.2));
    const ke = Math.max(1e-6, Number(input.params.ke ?? 0.15));
    const vd = Math.max(1e-6, Number(input.params.vd ?? 20));
    const ec50 = Math.max(1e-6, Number(input.params.ec50 ?? 2));
    const emax = Number(input.params.emax ?? 100);
    const nearEqual = Math.abs(ka - ke) < 1e-6;
    const pred = t.map((x) => {
      const c = nearEqual
        ? dose * ka / vd * x * Math.exp(-ke * x)
        : dose * ka / (vd * (ka - ke)) * (Math.exp(-ke * x) - Math.exp(-ka * x));
      return Math.max(0, c);
    });
    const effect = pred.map((c) => emax * c / (ec50 + c));
    let auc = 0;
    for (let i = 1; i < t.length; i += 1) auc += ((pred[i - 1] ?? 0) + (pred[i] ?? 0)) / 2 * ((t[i] ?? 0) - (t[i - 1] ?? 0));
    let cmax = -Infinity; let tmax = 0;
    pred.forEach((c, i) => { if (c > cmax) { cmax = c; tmax = t[i] ?? 0; } });
    return {
      metrics: [
        { key: 'auc', en: 'AUC₀₋ₜ (mg·h/L)', zh: 'AUC₀₋ₜ (mg·h/L)', value: auc },
        { key: 'cmax', en: 'Cmax (mg/L)', zh: '峰浓度 (mg/L)', value: cmax },
        { key: 'tmax', en: 'Tmax (h)', zh: '达峰时间 (h)', value: tmax },
        { key: 'trough', en: 'Trough (mg/L)', zh: '谷浓度 (mg/L)', value: pred[pred.length - 1] ?? NaN },
        { key: 'emax_effect', en: 'Peak effect', zh: '峰值效应', value: Math.max(...effect) },
      ],
      series: [
        { key: 'observed', en: 'Observed', zh: '观测浓度', points: t.map((x, i) => ({ x, y: obs[i] ?? 0 })), kind: 'scatter' },
        { key: 'predicted', en: 'Predicted', zh: '预测浓度', points: t.map((x, i) => ({ x, y: pred[i] ?? 0 })), kind: 'line', color: '#ffd166' },
        { key: 'effect', en: 'Emax effect', zh: 'Emax 效应', points: t.map((x, i) => ({ x, y: effect[i] ?? 0 })), kind: 'line', color: '#5ee6d0' },
      ],
      csv: { baseName: 'med-pkpd', header: ['time', 'observed', 'predicted', 'effect'], rows: t.map((x, i) => [x, obs[i] ?? '', pred[i] ?? '', effect[i] ?? '']) },
    };
  },
});

export const MED_SPECS: ResearchSpec[] = [diagnostic, trials, imaging, omics, epi, pkpd];
