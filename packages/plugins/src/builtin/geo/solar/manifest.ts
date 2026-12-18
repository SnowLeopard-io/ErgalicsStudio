// ==========================================================================
// Solar Elevation & Day Length — manifest
// ==========================================================================

import type { PluginManifest } from '@ergalics/plugin-sdk';

export const solarManifest: PluginManifest = {
  id: 'example.geo-solar',
  name: 'Solar Elevation & Day Length',
  version: '1.0.0',
  author: 'Ergalics',
  description: 'Noon solar elevation, declination and day length across the year for any latitude.',
  nameI18n: {
    'zh-CN': '太阳高度与昼夜长短',
    'en-US': 'Solar Elevation & Day Length',
  },
  descriptionI18n: {
    'zh-CN': '给定纬度与日期，计算太阳赤纬、正午太阳高度、昼长与日出日落地方时；绘制全年昼长与正午太阳高度曲线，直观演示极昼极夜与季节变化。',
    'en-US': 'Given a latitude and date, compute solar declination, noon elevation, day length and sunrise/sunset local times; plot annual day-length and noon-elevation curves to show polar day/night and seasonality.',
  },
  license: 'MIT',
  entry: 'example.geo-solar',
  category: 'scientific',
  // Parameter-driven calculation (latitude/longitude/date → curves): the
  // figure is the result, no dataset required and no routine scienceOutput.
  computationOnly: true,
  research: {
    tier: 'research',
    units: { declination: 'deg', elevation: 'deg', dayLength: 'h', radiation: 'MJ/m²/d', equationOfTime: 'min' },
    benchmarks: ['equinox-declination', 'equator-12h', 'noaa-jan1', 'polar-day-night', 'noon-elevation', 'clear-sky-ratio'],
    reproducible: true,
    notes:
      'Cooper (1969) declination δ=23.44°·sin(2π(284+n)/365), Spencer (1971) equation of time (Fourier, ±0.5 min), FAO-56 eq. 21 extraterrestrial and eq. 37 clear-sky radiation. Validation: equinox declination <0.5°, equator day length = 12 h (<1e-9) for all 365 days, NOAA 2000-01-01 reference δ≈−23.0° / EoT≈−3.4 min (<0.5° / <1.2 min), polar day/night plateaus at 70°N solstices, equator equinox noon elevation = 90°, R_so/R_a = 0.75 at sea level. Atmospheric refraction and the finite solar disc are intentionally neglected (few-minute scale), so numbers match the classroom formula sheet, not an almanac; timezone is the whole-hour estimate from longitude (political zones vary).',
    notesI18n: {
      'zh-CN':
        'Cooper (1969) 赤纬 δ=23.44°·sin(2π(284+n)/365)、Spencer (1971) 时差方程（傅里叶近似，±0.5 分钟）、FAO-56 式 21 地外辐射与式 37 晴空辐射。验证：分点赤纬<0.5°、赤道全年昼长=12 小时（<1e-9）、NOAA 2000-01-01 参考 δ≈−23.0°／时差≈−3.4 分（<0.5°／<1.2 分）、70°N 二至极昼极夜平台、赤道分点正午高度=90°、海平面 R_so/R_a=0.75。刻意忽略大气折射与太阳视半径（分钟量级），数值贴合教科书公式表而非天文年历；时区为经度取整小时估计，实际政治时区有差异。',
      'en-US':
        'Cooper (1969) declination, Spencer (1971) equation of time (±0.5 min), FAO-56 eq. 21 extraterrestrial and eq. 37 clear-sky radiation. Validation: equinox declination <0.5°, equator day length = 12 h (<1e-9) year-round, NOAA 2000-01-01 δ≈−23.0° / EoT≈−3.4 min, polar day/night at 70°N solstices, equator equinox noon elevation = 90°, R_so/R_a = 0.75. Refraction and solar disc are neglected (minute-scale) so numbers match the classroom formula sheet; timezone is the longitude-based whole-hour estimate.',
    },
  },
  formats: [
    {
      extension: '.json',
      mimeTypes: ['application/json'],
      description: 'Location preset { name, lat }',
    },
  ],
};
