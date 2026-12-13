import type { PluginManifest } from '@ergalics/plugin-sdk';

export const soilWaterManifest: PluginManifest = {
  id: 'example.geo-soilwater',
  name: 'Soil Water Retention Fit',
  nameI18n: { 'zh-CN': '土壤水分特征曲线拟合', 'en-US': 'Soil Water Retention Fit' },
  version: '1.0.0',
  author: 'Ergalics',
  description:
    'van Genuchten (1980) soil water characteristic curve fitting: Levenberg-Marquardt nonlinear least squares with box bounds and covariance standard errors, plus derived specific moisture capacity C(h), effective saturation and Young-Laplace equivalent pore radius.',
  descriptionI18n: {
    'zh-CN':
      'van Genuchten (1980) 土壤水分特征曲线拟合：Levenberg-Marquardt 非线性最小二乘（箱式约束 + 协方差标准误），并输出比水容量 C(h)、有效饱和度与 Young-Laplace 等效孔隙半径。',
    'en-US':
      'van Genuchten (1980) soil water characteristic curve fitting: Levenberg-Marquardt nonlinear least squares (box bounds + covariance standard errors), with derived specific moisture capacity C(h), effective saturation and Young-Laplace equivalent pore radius.',
  },
  license: 'MIT',
  entry: 'example.geo-soilwater',
  category: 'scientific',
  sandbox: 'trusted',
  research: {
    tier: 'research',
    units: { pressureHead: 'cm', waterContent: 'cm³/cm³', alpha: '1/cm', capacity: '1/cm', poreRadius: 'cm', lambda: 'dimensionless' },
    benchmarks: ['vg-sand-recovery', 'vg-capacity-derivative', 'vg-rmse-convergence', 'bc-recovery'],
    reproducible: true,
    notes:
      'Validation: VG parameter recovery on seeded synthetic data (1% noise, 24 log-spaced suctions 1-15000 cm) against van Genuchten (1980) Table 1 sand (θr=0.045, θs=0.430, α=0.145 cm⁻¹, n=2.68), rel errors <3%; Brooks–Corey recovery (θr=0.06, θs=0.42, α=0.02 cm⁻¹, λ=0.55, 1% noise) all four params <5%, analytic C(h) vs dθ/dh <0.1%; LM SSE monotone non-increasing. Both models fit by Levenberg–Marquardt with numerical Jacobian over log-space α (and λ), box bounds θr∈[0,0.4], θs∈[θr,0.9]; BC uses Se=1 below the air-entry head h_b=1/α and (αh)^(−λ) above. Relative-error convention |computed-analytic|/|analytic|.',
    notesI18n: {
      'zh-CN':
        '验证基准：VG 参数回收以 van Genuchten (1980) 表 1 砂土参数（θr=0.045、θs=0.430、α=0.145 cm⁻¹、n=2.68）合成 1% 噪声数据（24 个对数分布吸力点 1–15000 cm），相对误差<3%；Brooks–Corey 回收（θr=0.06、θs=0.42、α=0.02 cm⁻¹、λ=0.55，1% 噪声）四参数均<5%，解析 C(h) 与 dθ/dh 一致性<0.1%；LM 的 SSE 单调不增。两模型均以 Levenberg–Marquardt + 数值雅可比、对 α（及 λ）取对数空间拟合，边界 θr∈[0,0.4]、θs∈[θr,0.9]；BC 在进气吸力 h_b=1/α 以下取 Se=1、以上取 (αh)^(−λ)。统一相对误差口径 |计算−解析|/|解析|。',
      'en-US':
        'Validation: VG parameter recovery on seeded synthetic data (1% noise, 24 log-spaced suctions 1-15000 cm) against van Genuchten (1980) Table 1 sand (θr=0.045, θs=0.430, α=0.145 cm⁻¹, n=2.68), rel errors <3%; Brooks–Corey recovery (θr=0.06, θs=0.42, α=0.02 cm⁻¹, λ=0.55, 1% noise) all four params <5%, analytic C(h) vs dθ/dh <0.1%; LM SSE monotone non-increasing. Both fit by Levenberg–Marquardt with a numerical Jacobian over log-space α (and λ), box bounds θr∈[0,0.4], θs∈[θr,0.9]; BC uses Se=1 below h_b=1/α and (αh)^(−λ) above.',
    },
  },
  formats: [
    { extension: '.csv', mimeTypes: ['text/csv'], description: 'h,theta retention data (suction cm, water content)' },
    { extension: '.tsv', mimeTypes: ['text/tab-separated-values'], description: 'tab-separated h / theta columns' },
    { extension: '.txt', mimeTypes: ['text/plain'], description: 'whitespace or comma h, theta rows, # comments allowed' },
  ],
};
