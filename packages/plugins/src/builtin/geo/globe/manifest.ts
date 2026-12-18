// ==========================================================================
// Interactive Globe (3D) — manifest
// ==========================================================================

import type { PluginManifest } from '@ergalics/plugin-sdk';

export const globeManifest: PluginManifest = {
  id: 'example.geo-globe',
  name: 'Interactive Globe (3D)',
  version: '1.0.0',
  author: 'Ergalics',
  description: 'A drag-to-spin 3D globe: coastlines, graticule, spherical Tissot circles and auto-rotation.',
  nameI18n: {
    'zh-CN': '交互地球仪（3D）',
    'en-US': 'Interactive Globe (3D)',
  },
  descriptionI18n: {
    'zh-CN':
      '可拖拽旋转、滚轮缩放的真三维地球仪：Natural Earth 110m 海岸线与经纬网贴在球面上，叠加球面 Tissot 变形圆，支持自动自转。每张平面地图的变形，都能在球面上找到它未经扭曲的原型。',
    'en-US':
      'A true 3D globe — drag to spin, scroll to zoom. Natural Earth 110m coastlines and a graticule are draped on the sphere with spherical Tissot indicatrices and optional auto-rotation: the undistorted source geometry behind every flat map.',
  },
  license: 'MIT',
  entry: 'example.geo-globe',
  // Parameter-driven computation: the figure is the result, with no
  // dataset and no routine scienceOutput publish; keep figure export live.
  computationOnly: true,
  category: 'scientific',
  research: {
    tier: 'research',
    units: { distance: 'km', bearing: 'deg', latitude: 'deg', longitude: 'deg' },
    benchmarks: ['great-circle-london-ny', 'great-circle-degree', 'direct-inverse-closure', 'equator-east'],
    reproducible: true,
    notes:
      'The globe renders Natural Earth coastlines and Tissot circles on a unit sphere; its measurement basis uses a mean sphere of radius 6371.0088 km (same as the shared geoCore). The kernel supplies great-circle distance, the spherical direct geodesic and initial bearing. Validation: London→New York ≈ 5579 km, 1° latitude = R·π/180, direct→inverse return-trip closure <1e-6 km, due-east from the equator stays at latitude 0. On a sphere a great-circle back azimuth is not simply forward+180 (meridian convergence), so closure is checked by the return trip, not by that identity. A sphere ignores WGS84 ellipticity (~0.5% distance error) — the ellipsoidal reference lives in the geo-measure plugin.',
    notesI18n: {
      'zh-CN':
        '地球仪在单位球上渲染 Natural Earth 海岸线与 Tissot 圆；量算基准采用半径 6371.0088 km 的平均球（与共享 geoCore 一致）。kernel 提供大圆距离、球面正算与起始方位。验证：伦敦→纽约≈5579 km、1° 纬度=R·π/180、正算→反算往返闭合<1e-6 km、赤道正东保持纬度 0。球面上大圆回方位并非简单的正方位+180（子午线收敛），故用往返闭合而非该恒等式检验。球面忽略 WGS84 椭率（约 0.5% 距离误差），椭球基准见 geo-measure 插件。',
      'en-US':
        'The globe drapes coastlines / Tissot circles on a unit sphere; measurements use a mean sphere R=6371.0088 km. Kernel supplies great-circle distance, direct geodesic and bearing. Validation: London→NY ≈ 5579 km, 1° lat = R·π/180, return-trip closure <1e-6 km, equator due-east. A spherical back azimuth is not forward+180, so closure uses the return trip. The sphere ignores WGS84 ellipticity (~0.5%) — see geo-measure for ellipsoidal geodesy.',
    },
  },
  formats: [
    {
      extension: '.json',
      mimeTypes: ['application/geo+json', 'application/json'],
      description: 'GeoJSON Polygon/MultiPolygon coastlines to drape on the sphere',
    },
  ],
};
