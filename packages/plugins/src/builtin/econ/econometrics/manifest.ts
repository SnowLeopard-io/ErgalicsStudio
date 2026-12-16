import type { PluginManifest } from '@ergalics/plugin-sdk';

export const econEconometricsManifest: PluginManifest = {
  id: 'example.econ-econometrics',
  name: 'Econometrics Workbench',
  nameI18n: {
    'zh-CN': '计量经济学工作台',
    'en-US': 'Econometrics Workbench',
  },
  version: '1.0.0',
  author: 'Ergalics',
  description:
    'OLS / WLS with heteroskedasticity-robust covariance, two-stage least squares, and difference-in-differences. Imports a real observation table and publishes coefficients, confidence intervals and residual diagnostics.',
  descriptionI18n: {
    'zh-CN':
      '普通/加权最小二乘（含 HC0–HC3 异方差稳健协方差）、两阶段最小二乘与双重差分。导入真实观测表，输出系数、置信区间与残差诊断。',
    'en-US':
      'OLS / WLS with HC0–HC3 heteroskedasticity-robust covariance, two-stage least squares, and difference-in-differences. Imports real observations and publishes coefficients, confidence intervals and residual diagnostics.',
  },
  license: 'MIT',
  entry: 'example.econ-econometrics',
  category: 'scientific',
  research: {
    tier: 'research',
    reproducible: true,
    benchmarks: ['ols-analytic-recovery', 'wls-equal-weights', 'tsls-exogenous-recovery', 'did-interaction'],
    notes:
      'Coefficients follow the Gauss–Markov estimator; robust covariance uses the HC0–HC3 sandwich. 2SLS replaces endogenous regressors by their first-stage fitted values and keeps the instrumented design in the covariance. Inference is Student-t with n−k degrees of freedom.',
    notesI18n: {
      'zh-CN':
        '系数采用 Gauss–Markov 估计量，稳健协方差使用 HC0–HC3 三明治公式；2SLS 以第一阶段拟合值替换内生变量，并在协方差中保留工具化设计矩阵；推断采用自由度 n−k 的 t 分布。',
      'en-US':
        'Coefficients use the Gauss–Markov estimator; robust covariance uses the HC0–HC3 sandwich. 2SLS replaces endogenous regressors with first-stage fitted values and keeps the instrumented design in the covariance; inference uses Student-t with n−k degrees of freedom.',
    },
  },
  accepts: ['csv', 'result'],
  emits: ['csv', 'result', 'figure'],
  formats: [
    { extension: '.csv', mimeTypes: ['text/csv'], description: 'y, x columns, optional weight / treatment / period' },
    { extension: '.tsv', mimeTypes: ['text/tab-separated-values'], description: 'same table, tab separated' },
  ],
  dataSchema: {
    id: 'primary',
    kind: 'tabular',
    title: 'Econometric Observation Table',
    titleI18n: { 'zh-CN': '计量观测表', 'en-US': 'Econometric Observation Table' },
    description: 'One observation per row: outcome, regressors, optional weight and treatment indicators.',
    extensions: ['.csv', '.tsv'],
    allowExtraColumns: true,
    liveSync: false,
    minRows: 8,
    rowSchema: {
      type: 'object',
      properties: {
        wage: { type: 'number', title: 'Outcome', 'x-ergalics': { role: 'y', aliases: ['y', 'outcome', 'wage'], order: 1 } },
        education: { type: 'number', title: 'Regressor 1', 'x-ergalics': { aliases: ['x1', 'edu'], order: 2 } },
        experience: { type: 'number', title: 'Regressor 2', 'x-ergalics': { aliases: ['x2', 'exp'], order: 3 } },
      },
      required: ['wage', 'education'],
      additionalProperties: true,
    },
    sampleRows: [
      { wage: 8.2, education: 12, experience: 4 },
      { wage: 9.6, education: 14, experience: 7 },
      { wage: 11.4, education: 16, experience: 10 },
      { wage: 12.8, education: 18, experience: 12 },
      { wage: 10.1, education: 13, experience: 6 },
      { wage: 13.6, education: 17, experience: 14 },
      { wage: 9.1, education: 11, experience: 5 },
      { wage: 15.2, education: 20, experience: 16 },
    ],
  },
};
