// ==========================================================================
// Spatial Interpolation — manifest
// ==========================================================================

import type { PluginManifest } from '@ergalics/plugin-sdk';

export const spatialInterpManifest: PluginManifest = {
  id: 'example.geo-interp',
  name: 'Spatial Interpolation',
  version: '1.0.0',
  author: 'Ergalics',
  description: 'IDW and ordinary-kriging gridding of scattered station values with contours.',
  nameI18n: {
    'zh-CN': '空间插值',
    'en-US': 'Spatial Interpolation',
  },
  descriptionI18n: {
    'zh-CN': '将离散站点观测值网格化：反距离加权（IDW，幂次可调）与普通克里金（经验变差函数自动拟合球状/指数模型 + 克里金方程组求解），输出热力面、等值线与站点标注。',
    'en-US': 'Grid scattered station observations with Inverse Distance Weighting (adjustable power) or Ordinary Kriging (auto-fitted spherical/exponential variogram + OK system solve); render a heat surface, contours and station dots.',
  },
  license: 'MIT',
  entry: 'example.geo-interp',
  category: 'scientific',
  research: {
    tier: 'research',
    benchmarks: ['synthetic-field-benchmark', 'spline-exact-fit', 'spline-loocv', 'spline-smoothing'],
    units: { length: 'km', value: 'input units' },
    reproducible: true,
    notes:
      'Three gridding methods: IDW (power p), ordinary kriging with a fitted spherical/exponential variogram, and thin-plate-spline RBF interpolation (U(r)=r²ln r, augmented with a linear polynomial and optional smoothing λ). Kriging is unbiased in expectation and costs O(N²) per node; LOOCV rebuilds the system per station. Validation: seeded Gaussian random field with a known spherical variogram refit within tolerance (synthetic-field-benchmark); spline reproduces its stations exactly (<1e-8); spline LOOCV on a smooth quadratic field has RMSE <5% of range and |mean error| <1e-3. Interpolated values inherit the input units.',
    notesI18n: {
      'zh-CN': '三种网格化方法：IDW（幂次 p）、带拟合球状/指数变差函数的普通克里金、薄板样条 RBF 插值（U(r)=r²ln r，增广线性多项式与可选平滑 λ）。克里金期望无偏、每节点 O(N²)，LOOCV 逐站重建方程组。验证：固定种子高斯随机场以已知球状变差函数回收参数在容差内（synthetic-field-benchmark）；样条精确复现站点（<1e-8）；光滑二次场样条 LOOCV 的 RMSE<量程 5%、|平均误差|<1e-3。插值数值继承输入单位。',
      'en-US': 'IDW, ordinary kriging (fitted variogram) and thin-plate-spline RBF. Kriging is unbiased, O(N²) per node. Validation: seeded random-field variogram recovery, exact spline station fit (<1e-8), spline LOOCV RMSE <5% of range on a smooth field. Values inherit input units.',
    },
  },
  formats: [
    {
      extension: '.csv',
      mimeTypes: ['text/csv'],
      description: 'CSV: lon, lat, value [, name] (header optional)',
    },
  ],
};
