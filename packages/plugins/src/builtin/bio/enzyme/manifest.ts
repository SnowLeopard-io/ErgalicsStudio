import type { PluginManifest } from '@ergalics/plugin-sdk';

export const bioEnzymeManifest: PluginManifest = {
  id: 'example.bio-enzyme',
  name: 'Enzyme Kinetics',
  nameI18n: { 'zh-CN': '酶动力学', 'en-US': 'Enzyme Kinetics' },
  version: '1.0.0',
  author: 'Ergalics',
  description:
    'Michaelis-Menten enzyme kinetics with competitive / non-competitive / uncompetitive inhibition, Lineweaver-Burk linearisation and a Levenberg-Marquardt fit that recovers Vmax & Km from noisy progress data.',
  descriptionI18n: {
    'zh-CN':
      'Michaelis-Menten 酶动力学：支持竞争性 / 非竞争性 / 反竞争性抑制、Lineweaver-Burk 线性化，并用 Levenberg-Marquardt 拟合从含噪初速度数据中反解 Vmax 与 Km，输出 kcat、催化效率与拟合优度。',
    'en-US':
      'Michaelis-Menten kinetics with competitive / non-competitive / uncompetitive inhibition, Lineweaver-Burk linearisation, and a Levenberg-Marquardt fit recovering Vmax & Km from noisy initial-rate data, plus kcat, catalytic efficiency and fit quality.',
  },
  license: 'MIT',
  entry: 'example.bio-enzyme',
  category: 'scientific',
  research: {
    tier: 'research',
    units: { concentration: 'mmol/L', rate: 'µmol/min' },
    benchmarks: ['michaelis-menten-benchmark', 'enzyme-research-diagnostics'],
    reproducible: true,
    notes:
      'Research-grade enzyme kinetics: LM fit with residual-bootstrap CIs, seeded MM recovery (<5% on Vmax/Km with 4 measurements per substrate level), Lineweaver–Burk/nonlinear agreement, 1/y weighting, Hill saturation and competitive-apparent-Km law. Literature Km comparison remains a coarse order-of-magnitude screen.',
    notesI18n: {
      'zh-CN':
        '科研级酶动力学：LM 拟合 + 残差 bootstrap 置信区间 + 固定种子 MM 参数恢复（每底物浓度 4 次测量，Vmax/Km 误差 <5%）+ Lineweaver-Burk 与非线性拟合一致性、1/y 加权、Hill 饱和与竞争性表观 Km 定律。文献 Km 对比仅为数量级合理性筛查。',
      'en-US':
        'Research-grade enzyme kinetics: LM fit with residual-bootstrap CIs, seeded MM recovery (<5% on Vmax/Km with 4 measurements per substrate level), Lineweaver–Burk/nonlinear agreement, 1/y weighting, Hill saturation and competitive-apparent-Km law. Literature Km comparison remains a coarse order-of-magnitude screen.',
    },
  },
  formats: [
    { extension: '.csv', mimeTypes: ['text/csv'], description: 'substrate,v_{0} initial-rate data' },
    { extension: '.tsv', mimeTypes: ['text/tab-separated-values'], description: 'tab-separated substrate / v₀ columns' },
    { extension: '.json', mimeTypes: ['application/json'], description: 'JSON array of {s,v} or {substrate,v0} points' },
    { extension: '.dat', mimeTypes: ['text/plain'], description: 'whitespace-separated substrate, v₀ columns' },
  ],
};