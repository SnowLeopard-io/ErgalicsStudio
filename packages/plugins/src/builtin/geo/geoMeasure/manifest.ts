// ==========================================================================
// Distance & Area Measurement — manifest
// ==========================================================================

import type { PluginManifest } from '@ergalics/plugin-sdk';

export const geoMeasureManifest: PluginManifest = {
  id: 'example.geo-measure',
  name: 'Distance & Area Measure',
  version: '1.0.0',
  author: 'Ergalics',
  description: 'Click-to-measure great-circle distances and spherical polygon areas on a canvas.',
  nameI18n: {
    'zh-CN': '距离与面积量算',
    'en-US': 'Distance & Area Measure',
  },
  descriptionI18n: {
    'zh-CN': '在画布上点击加点：测距模式逐段给出大圆距离与累计里程；测面模式用球面多边形公式计算围合面积与周长。支持撤销、清空、视图复位与 JSON/CSV 点位导入。',
    'en-US': 'Click to add points: distance mode reports per-segment great-circle lengths and a running total; area mode computes the enclosed spherical polygon area and perimeter. Undo, clear, re-fit view and JSON/CSV point import included.',
  },
  license: 'MIT',
  entry: 'example.geo-measure',
  // Dataset/parameter-driven figure: the chart is the result, with no routine
  // scienceOutput publish; keep the Figure Studio export live.
  computationOnly: true,
  category: 'scientific',
  research: {
    tier: 'research',
    units: { distance: 'km', area: 'km²', azimuth: 'deg', semiAxis: 'km' },
    benchmarks: ['vincenty-flinders-wilson', 'vincenty-symmetry', 'equatorial-degree', 'shoelace-rectangle'],
    reproducible: true,
    notes:
      'Canvas measurement uses great-circle (haversine) distance and Chamberlain–Duquette spherical polygon area from the shared geoCore. The research kernel adds Vincenty (1975) inverse geodesy on WGS84 (a=6378137 m, f=1/298.257223563, converged to 1e-12 ≈ sub-mm; returns null for non-convergent near-antipodal pairs) and a local equirectangular shoelace area cross-check. Validation: Vincenty original Flinders–Wilson reference 54.972271 km (<1e-6), forward/back symmetry, 1° equatorial degree ≈ 111.3195 km, shoelace vs analytic rectangle. Haversine assumes a sphere of radius 6371.0088 km and differs from the WGS84 geodesic by up to ~0.5%; the planar shoelace is only accurate for footprints under ~10 km.',
    notesI18n: {
      'zh-CN':
        '画布量算使用共享 geoCore 的大圆（haversine）距离与 Chamberlain–Duquette 球面多边形面积。科研 kernel 增补 WGS84 上的 Vincenty (1975) 大地主题反解（a=6378137 m、f=1/298.257223563，收敛至 1e-12≈亚毫米级；近对跖点不收敛时返回 null）与局部等距圆柱 shoelace 面积对拍。验证：Vincenty 原始 Flinders–Wilson 参考 54.972271 km（<1e-6）、正反对称性、赤道 1°≈111.3195 km、shoelace 对解析矩形。haversine 假定半径 6371.0088 km 的球，与 WGS84 测地线相差最多约 0.5%；平面 shoelace 仅对约 10 km 以下范围精确。',
      'en-US':
        'Canvas measurement uses great-circle haversine distance and Chamberlain–Duquette spherical area from geoCore. The kernel adds Vincenty (1975) inverse geodesy on WGS84 (converged to 1e-12; null near antipodes) and a planar shoelace cross-check. Validation: Vincenty Flinders–Wilson reference 54.972271 km (<1e-6), symmetry, 1° equator ≈ 111.3195 km, shoelace vs analytic rectangle. Haversine assumes a sphere and differs from WGS84 by up to ~0.5%; shoelace is accurate only below ~10 km.',
    },
  },
  formats: [
    {
      extension: '.json',
      mimeTypes: ['application/json'],
      description: 'Waypoints { points: [{ name, lat, lon }] } or a plain array',
    },
    {
      extension: '.csv',
      mimeTypes: ['text/csv'],
      description: 'CSV: lon, lat [, name] (header optional)',
    },
  ],
};
