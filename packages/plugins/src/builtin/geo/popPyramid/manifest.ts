// ==========================================================================
// Population Pyramid — manifest
// ==========================================================================

import type { PluginManifest } from '@ergalics/plugin-sdk';

export const popPyramidManifest: PluginManifest = {
  id: 'example.geo-pop-pyramid',
  name: 'Population Pyramid',
  version: '1.0.0',
  author: 'Ergalics',
  description: 'Back-to-back age-sex pyramid with dependency ratios and growth-shape reading.',
  nameI18n: {
    'zh-CN': '人口金字塔',
    'en-US': 'Population Pyramid',
  },
  descriptionI18n: {
    'zh-CN': '背靠背年龄性别金字塔（左男右女，年龄自下而上），计算 0-14 / 15-64 / 65+ 占比、总人口性别比，并自动判读增长型/稳定型/缩减型结构。',
    'en-US': 'Back-to-back age-sex pyramid (male left, female right, ages bottom-up) with 0-14 / 15-64 / 65+ shares, overall sex ratio and an expansive/stable/contractive reading.',
  },
  license: 'MIT',
  entry: 'example.geo-pop-pyramid',
  // Dataset/parameter-driven figure: the chart is the result, with no routine
  // scienceOutput publish; keep the Figure Studio export live.
  computationOnly: true,
  category: 'scientific',
  research: {
    tier: 'research',
    units: { population: 'persons (any consistent unit)', age: 'years', sexRatio: 'per 100 females' },
    benchmarks: ['group-sum-conservation', 'dependency-ratio', 'median-age', 'sex-ratio'],
    reproducible: true,
    notes:
      'Age-band shares (0-14 / 15-64 / 65+), sex ratio (males per 100 females), total dependency ratio (dependents/working × 100) and grouped-data median age (uniform interpolation within the containing band; open-ended top band assigned 5 years). Shape reading (expansive/stable/contractive) is a classroom heuristic from young-vs-old shares, not a UN projection. Validation: group sums conserve the total exactly, shares sum to 100%, dependency-ratio and sex-ratio identities <1e-9, median age reproduces a hand-computed grouped interpolation <1e-9. Values may be in persons or thousands — only ratios and shares are reported.',
    notesI18n: {
      'zh-CN':
        '年龄组占比（0-14／15-64／65+）、性别比（每 100 女性对应男性数）、总抚养比（被抚养人口／劳动人口×100）与分组数据中位年龄（在所在组内均匀插值；开口顶组按 5 年计）。形态判读（扩张／稳定／收缩）是基于少老占比的课堂启发式，并非联合国预测。验证：分组求和精确守恒总数、占比合计 100%、抚养比与性别比恒等式<1e-9、中位年龄复现手算分组插值<1e-9。数值可用人数或千人，仅报告比值与占比。',
      'en-US':
        'Age-band shares, sex ratio, total dependency ratio and grouped-data median age (uniform within-band interpolation; open top band = 5 yr). Shape reading is a classroom heuristic, not a UN projection. Validation: exact group-sum conservation, shares sum to 100%, dependency/sex-ratio identities <1e-9, median reproduces hand-computed interpolation <1e-9. Values may be persons or thousands — only ratios reported.',
    },
  },
  formats: [
    {
      extension: '.csv',
      mimeTypes: ['text/csv'],
      description: 'CSV: age group label, male, female (any consistent unit; header optional)',
    },
  ],
};
