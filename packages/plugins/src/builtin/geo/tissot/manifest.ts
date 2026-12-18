// ==========================================================================
// Map Projection & Tissot Indicatrices — manifest
// ==========================================================================

import type { PluginManifest } from '@ergalics/plugin-sdk';

export const tissotManifest: PluginManifest = {
  id: 'example.geo-tissot',
  name: 'Projection Distortion (Tissot)',
  version: '1.0.0',
  author: 'Ergalics',
  description: 'Seven world projections with Tissot indicatrices and Natural Earth coastlines.',
  nameI18n: {
    'zh-CN': '投影变形（Tissot 圆）',
    'en-US': 'Projection Distortion (Tissot)',
  },
  descriptionI18n: {
    'zh-CN': '在等距圆柱、墨卡托、正弦、摩尔威德、高尔-彼得斯、方位等积与正射七种投影下绘制世界海岸线与 Tissot 变形圆：圆的面积比表征面积变形，扁率表征角度（形状）变形。',
    'en-US': 'Draws world coastlines and Tissot indicatrices in seven projections (equirectangular, Mercator, sinusoidal, Mollweide, Gall–Peters, Lambert azimuthal equal-area, orthographic): circle area encodes areal distortion, eccentricity encodes angular distortion.',
  },
  license: 'MIT',
  entry: 'example.geo-tissot',
  // Parameter-driven computation: the figure is the result, with no
  // dataset and no routine scienceOutput publish; keep figure export live.
  computationOnly: true,
  category: 'scientific',
  research: {
    tier: 'research',
    units: { coordinate: 'radians (unit sphere)', areaScale: 'dimensionless', axisRatio: 'dimensionless' },
    benchmarks: [
      'equal-area-sinusoidal', 'equal-area-mollweide', 'equal-area-gall-peters',
      'equal-area-lambert-az-eq', 'conformal-mercator', 'equirect-scales', 'orthographic-centre',
    ],
    reproducible: true,
    notes:
      'Local distortion from a central-difference Jacobian of each projection on the unit sphere. Areal scale S = |∂(x,y)/∂(λ,φ)| / cos φ (the full determinant, not h·k — the latter overstates area where x depends on latitude, e.g. sinusoidal/Mollweide); angular distortion from the singular-value ratio of the scaled Jacobian. Validation: equal-area projections S=1 (<5e-9), Mercator conformal a/b=1 (<1e-7), equirectangular h=1 and k=1/cos φ (<1e-9), orthographic finite at the projection centre. Orthographic hides the far hemisphere; distortion is undefined there and near poles (cos φ→0).',
    notesI18n: {
      'zh-CN':
        '单位球上各投影的局部变形由中心差分雅可比得到。面积比 S=|∂(x,y)/∂(λ,φ)|/cos φ（完整行列式，而非 h·k——后者在 x 依赖纬度时如正弦/摩尔威德会高估面积）；角度变形取缩放雅可比的奇异值比。验证：等积投影 S=1（<5e-9）、墨卡托等角 a/b=1（<1e-7）、等距圆柱 h=1 与 k=1/cos φ（<1e-9）、正射投影中心有限。正射投影隐藏远半球，该处及近极点（cos φ→0）变形无定义。',
      'en-US':
        'Distortion from a central-difference Jacobian on the unit sphere. Areal scale uses the full determinant |∂(x,y)/∂(λ,φ)|/cos φ (not h·k, which overstates area where x depends on latitude); angular distortion from singular-value ratio. Validation: equal-area S=1 (<5e-9), Mercator a/b=1 (<1e-7), equirectangular analytic scales (<1e-9). Orthographic hides the far hemisphere; distortion undefined there and near poles.',
    },
  },
  formats: [
    {
      extension: '.json',
      mimeTypes: ['application/geo+json', 'application/json'],
      description: 'GeoJSON (Polygon/MultiPolygon) coastline replacement',
    },
  ],
};
