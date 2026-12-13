// ==========================================================================
// GeoJSON Map manifest — pure data, split from the plugin file so
// builtin/index.ts can import it statically without dragging the plugin
// implementation (and its dependency graph) into the first-screen bundle.
// ==========================================================================

import type { PluginManifest } from '@ergalics/plugin-sdk';

export const geoMapManifest: PluginManifest = {
  id: 'example.geomap',
  name: 'GeoJSON Map',
  nameI18n: { 'zh-CN': 'GeoJSON 地图', 'en-US': 'GeoJSON Map' },
  version: '1.0.0',
  author: 'Ergalics',
  description: 'Local GeoJSON viewer with choropleth coloring.',
  descriptionI18n: {
    'zh-CN': '离线渲染 GeoJSON 矢量数据：多边形/线/点，支持按数值属性分级设色（choropleth）与墨卡托/等距圆柱投影。',
    'en-US': 'Offline GeoJSON rendering: polygons/lines/points with property-driven choropleth shading, Mercator or equirectangular projection.',
  },
  license: 'MIT',
  entry: 'example.geomap',
  category: 'scientific',
  icon: '⬡',
  research: {
    tier: 'research',
    units: { longitude: 'deg', latitude: 'deg', area: 'km²' },
    benchmarks: ['feature-count', 'bbox', 'topology-detection', 'topology-valid'],
    reproducible: true,
    notes:
      'GeoJSON parsing accepts FeatureCollection / Feature / bare geometry (Point, MultiPoint, LineString, MultiLineString, Polygon, MultiPolygon, GeometryCollection), capped at 20000 features. The research kernel adds geometry-type counting, axis-aligned bbox and topology validation (ring closure + non-adjacent segment self-intersection, O(n²) per ring). Validation: feature counting against a hand-written 3-feature collection, bbox [0,10]×[0,20], bow-tie self-intersection and unclosed-ring detection, a well-formed square ring passing with zero issues. Parsing is pure JSON — no CRS/projection transform is applied; coordinates are treated as WGS84 lon/lat degrees.',
    notesI18n: {
      'zh-CN':
        'GeoJSON 解析接受 FeatureCollection／Feature／裸几何（Point、MultiPoint、LineString、MultiLineString、Polygon、MultiPolygon、GeometryCollection），上限 20000 个要素。科研 kernel 增补几何类型计数、轴对齐 bbox 与拓扑校验（环闭合 + 非相邻线段自交，每环 O(n²)）。验证：手写 3 要素集合的要素计数、bbox [0,10]×[0,20]、蝴蝶结自交与未闭合环检测、合法方形环零问题通过。解析为纯 JSON，不做 CRS／投影变换，坐标按 WGS84 经纬度处理。',
      'en-US':
        'GeoJSON parsing accepts FeatureCollection / Feature / bare geometry (capped at 20000 features). The kernel adds geometry-type counting, bbox and topology validation (ring closure + self-intersection, O(n²)). Validation: 3-feature counting, bbox, bow-tie/unclosed detection, valid square ring. Pure JSON — no CRS transform; coordinates are WGS84 lon/lat degrees.',
    },
  },
  formats: [
    { extension: '.geojson', mimeTypes: ['application/geo+json'], description: 'GeoJSON vector data' },
    { extension: '.json', mimeTypes: ['application/json'], description: 'GeoJSON vector data' },
  ],
};
