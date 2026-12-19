// ==========================================================================
// GPX Track Analysis — manifest
// ==========================================================================

import type { PluginManifest } from '@ergalics/plugin-sdk';

export const gpxTrackManifest: PluginManifest = {
  id: 'example.geo-gpx',
  name: 'GPX Track Analysis',
  version: '1.0.0',
  author: 'Ergalics',
  description: 'Parse GPX tracks: distance, ascent/descent, duration and an elevation profile.',
  nameI18n: {
    'zh-CN': 'GPX 轨迹分析',
    'en-US': 'GPX Track Analysis',
  },
  descriptionI18n: {
    'zh-CN': '解析 GPX <trkpt> 轨迹点（含海拔/时间），统计总里程、累计爬升/下降（2 m 迟滞滤波）、用时与最高最低点；左图按海拔着色显示轨迹，右图绘制海拔-距离剖面。',
    'en-US': 'Parses GPX <trkpt> points (with ele/time) and reports total distance, accumulated ascent/descent (2 m hysteresis filter), duration and elevation extremes; draws the track colour-coded by elevation on the left and an elevation-distance profile on the right.',
  },
  license: 'MIT',
  entry: 'example.geo-gpx',
  // Dataset/parameter-driven figure: the chart is the result, with no routine
  // scienceOutput publish; keep the Figure Studio export live.
  computationOnly: true,
  category: 'scientific',
  research: {
    tier: 'research',
    units: { distance: 'km', elevation: 'm', speed: 'km/h', time: 's' },
    benchmarks: ['gpx-parse', 'track-distance', 'hysteresis-ascent', 'speed-outlier'],
    reproducible: true,
    notes:
      'Track distance uses great-circle haversine on a sphere (R=6371.0088 km); 1° latitude = R·π/180 ≈ 111.195 km. Ascent/descent use a 2 m hysteresis threshold so GPS elevation jitter below the threshold is discarded. Outlier diagnostics flag segment speeds above a configurable limit (default 60 km/h) and elevation jumps above a configurable limit (default 50 m); both are heuristics for GPS glitches, not ground-truth corrections. Validation: GPX parse round-trip, analytic 1° great-circle distance (<1e-9), hand-computed hysteresis ascent (10 m climb, 1 m jitter ignored), a GPS-jump speed spike flagged. Regex parsing is DOM-free for worker/test parity.',
    notesI18n: {
      'zh-CN':
        '里程使用半径 R=6371.0088 km 球面上的大圆 haversine；1° 纬度 = R·π/180 ≈ 111.195 km。爬升/下降采用 2 米迟滞阈值，低于阈值的 GPS 高程抖动被丢弃。异常点诊断标记超过可配速度阈值（默认 60 km/h）的段速度与超过高程跳变阈值（默认 50 m）的点，两者均为 GPS 毛刺的启发式判断而非真值校正。验证：GPX 解析回代、解析 1° 大圆距离（<1e-9）、手算迟滞爬升（10 m 爬升、1 m 抖动忽略）、GPS 跳点速度尖峰标记。正则解析无 DOM 依赖，兼容 worker 与测试。',
      'en-US':
        'Distance uses great-circle haversine (R=6371.0088 km); ascent/descent use a 2 m hysteresis threshold. Outlier diagnostics flag speed/elevation spikes as GPS-glitch heuristics, not ground-truth corrections. Validation: GPX parse round-trip, analytic 1° distance (<1e-9), hand-computed hysteresis ascent, a speed spike flagged. Regex parsing is DOM-free.',
    },
  },
  formats: [
    {
      extension: '.gpx',
      mimeTypes: ['application/gpx+xml', 'application/xml', 'text/xml'],
      description: 'GPX 1.0/1.1 track or route points (<trkpt>/<rtept>)',
    },
  ],
};
