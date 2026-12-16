// ==========================================================================
// researchParams — the shared parameter catalogue of the research suite.
//
// Two families of controls live here:
//
//   PREP_PARAMS   — applied to the INPUT table before the kernel runs
//                   (missing-value policy, outlier policy, normalisation).
//                   They change what the scientist actually measures.
//
//   ANALYSIS_PARAMS — applied to the OUTPUT after the kernel ran
//                   (smoothing, plot sampling, axis transform, precision).
//                   They change how the result is presented.
//
// Every parameter in this file must have an observable effect; a parameter
// that cannot move any number is a lie in the panel.
// ==========================================================================

import type { ParamDefinition } from '@ergalics/plugin-sdk';

/**
 * Input-side preparation. These are executed by the plugin shell on the
 * imported table *before* `spec.run()` receives it.
 */
export const PREP_PARAMS: ParamDefinition[] = [
  {
    key: 'missingPolicy',
    label: 'Missing values',
    labelI18n: { 'zh-CN': '缺失值处理', 'en-US': 'Missing values' },
    type: 'select',
    value: 'keep',
    options: [
      { value: 'keep', label: 'Keep as is', labelI18n: { 'zh-CN': '原样保留', 'en-US': 'Keep as is' } },
      { value: 'drop-row', label: 'Drop rows', labelI18n: { 'zh-CN': '删除所在行', 'en-US': 'Drop rows' } },
      { value: 'zero', label: 'Fill zero', labelI18n: { 'zh-CN': '填充零', 'en-US': 'Fill zero' } },
      { value: 'mean', label: 'Fill mean', labelI18n: { 'zh-CN': '填充均值', 'en-US': 'Fill mean' } },
      { value: 'median', label: 'Fill median', labelI18n: { 'zh-CN': '填充中位数', 'en-US': 'Fill median' } },
      { value: 'interpolate', label: 'Interpolate', labelI18n: { 'zh-CN': '线性插值', 'en-US': 'Interpolate' } },
    ],
  },
  {
    key: 'outlierPolicy',
    label: 'Outliers',
    labelI18n: { 'zh-CN': '离群值处理', 'en-US': 'Outliers' },
    type: 'select',
    value: 'none',
    options: [
      { value: 'none', label: 'None', labelI18n: { 'zh-CN': '不处理', 'en-US': 'None' } },
      { value: 'winsorize', label: 'Winsorize (MAD)', labelI18n: { 'zh-CN': '缩尾（MAD）', 'en-US': 'Winsorize (MAD)' } },
      { value: 'clip-sigma', label: 'Clip (σ band)', labelI18n: { 'zh-CN': '截断（σ 区间）', 'en-US': 'Clip (σ band)' } },
    ],
  },
  {
    key: 'outlierK',
    label: 'Outlier band (k·σ)',
    labelI18n: { 'zh-CN': '离群区间（k·σ）', 'en-US': 'Outlier band (k·σ)' },
    type: 'range', min: 0.5, max: 6, step: 0.5, value: 3,
    visibleWhen: { key: 'outlierPolicy', notIn: ['none'] },
  },
  {
    key: 'normalization',
    label: 'Normalisation',
    labelI18n: { 'zh-CN': '标准化方式', 'en-US': 'Normalisation' },
    type: 'select',
    value: 'none',
    options: [
      { value: 'none', label: 'None', labelI18n: { 'zh-CN': '不处理', 'en-US': 'None' } },
      { value: 'zscore', label: 'Z-score', labelI18n: { 'zh-CN': 'Z 分数', 'en-US': 'Z-score' } },
      { value: 'minmax', label: 'Min–max', labelI18n: { 'zh-CN': 'Min–Max', 'en-US': 'Min–max' } },
      { value: 'robust', label: 'Robust z (MAD)', labelI18n: { 'zh-CN': '稳健 Z（MAD）', 'en-US': 'Robust z (MAD)' } },
    ],
  },
];

/**
 * Uncertainty controls.
 *
 * The research shell re-runs the kernel on resampled rows (a "paramboot") to
 * put a percentile interval on the plugin's headline statistic. This is the
 * same idea as R's `paramboot`: the kernel is treated as a black box, so any
 * plugin gains an interval without writing interval code.
 *
 * The names carry a `boot` prefix so they never collide with a
 * domain-specific `confidence` parameter declared by a spec.
 */
export const BOOTSTRAP_PARAMS: ParamDefinition[] = [
  {
    key: 'bootReplicates',
    label: 'Bootstrap replicates',
    labelI18n: { 'zh-CN': 'Bootstrap 重抽样次数', 'en-US': 'Bootstrap replicates' },
    type: 'range', min: 0, max: 1000, step: 50, value: 0,
  },
  {
    key: 'bootConfidence',
    label: 'Bootstrap confidence',
    labelI18n: { 'zh-CN': 'Bootstrap 置信水平', 'en-US': 'Bootstrap confidence' },
    type: 'range', min: 0.5, max: 0.999, step: 0.005, value: 0.95,
  },
];

/**
 * Output-side analysis controls. Applied to the kernel result by
 * `postprocessResult` so every plugin exposes the same reproducible knobs.
 */
export const ANALYSIS_PARAMS: ParamDefinition[] = [
  {
    key: 'smoothing',
    label: 'Smoothing window',
    labelI18n: { 'zh-CN': '平滑窗口', 'en-US': 'Smoothing window' },
    type: 'range', min: 0, max: 12, step: 1, value: 0,
  },
  {
    key: 'sampleStep',
    label: 'Plot sampling step',
    labelI18n: { 'zh-CN': '绘图采样步长', 'en-US': 'Plot sampling step' },
    type: 'range', min: 1, max: 8, step: 1, value: 1,
  },
  {
    key: 'yTransform',
    label: 'Y-axis transform',
    labelI18n: { 'zh-CN': 'Y 轴变换', 'en-US': 'Y-axis transform' },
    type: 'select', value: 'linear',
    options: [
      { value: 'linear', label: 'Linear', labelI18n: { 'zh-CN': '线性', 'en-US': 'Linear' } },
      { value: 'symlog', label: 'SymLog', labelI18n: { 'zh-CN': '对称对数', 'en-US': 'SymLog' } },
      { value: 'zscore', label: 'Z-score', labelI18n: { 'zh-CN': '标准化', 'en-US': 'Z-score' } },
    ],
  },
  {
    key: 'precision',
    label: 'Metric precision',
    labelI18n: { 'zh-CN': '指标精度', 'en-US': 'Metric precision' },
    type: 'range', min: 2, max: 8, step: 1, value: 4,
  },
];
