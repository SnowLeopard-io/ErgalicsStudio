// ==========================================================================
// Climatograph — manifest
// ==========================================================================

import type { PluginManifest } from '@ergalics/plugin-sdk';

export const climographManifest: PluginManifest = {
  id: 'example.geo-climograph',
  name: 'Climatograph',
  version: '1.0.0',
  author: 'Ergalics',
  description: 'Temperature-line / precipitation-bar climate diagram with a Köppen-style summary.',
  nameI18n: {
    'zh-CN': '气候直方图',
    'en-US': 'Climatograph',
  },
  descriptionI18n: {
    'zh-CN': '以「气温折线 + 降水柱状」双轴绘制月度气候图，自动汇总年均温、年降水、气温年较差与降水季节分配，给出简明气候类型判读（以最冷月/最热月气温与雨季位置为据）。',
    'en-US': 'Draws a monthly climate diagram (temperature line + precipitation bars, twin axes) and summarises mean annual temperature/rainfall, annual range and rainfall seasonality with a compact Köppen-style reading.',
  },
  license: 'MIT',
  entry: 'example.geo-climograph',
  // Dataset/parameter-driven figure: the chart is the result, with no routine
  // scienceOutput publish; keep the Figure Studio export live.
  computationOnly: true,
  category: 'scientific',
  research: {
    tier: 'research',
    units: { temperature: '°C', precipitation: 'mm', annualRain: 'mm' },
    benchmarks: ['annual-rain-sum', 'koppen-groups', 'wet-season-regime', 'negative-precip-clamp'],
    reproducible: true,
    notes:
      'Köppen-style first-pass classification from monthly normals (A coldest ≥18°C; E warmest <10°C; B arid <250 mm/yr; D coldest <−3°C; else C), with a wet-season regime from the DJF/JJA share (>40%) and an arid flag. This is a classroom simplification, not a full Köppen–Geiger scheme (no dry-month threshold, no continental vs. oceanic sub-variants). Validation: annual rainfall = exact sum of monthly normals (<1e-9), canonical station normals (Singapore A, Cairo B, London C, Moscow D, polar E), monsoon summer / Mediterranean winter regimes, negative precipitation clamped to 0 at parse time.',
    notesI18n: {
      'zh-CN':
        '基于月值常量的柯本式初判（A 最冷月≥18°C；E 最热月<10°C；B 干旱<250 mm/年；D 最冷月<−3°C；否则 C），雨季型按 DJF/JJA 占比（>40%）与干旱标记判定。这是课堂简化版，并非完整柯本-盖格分类（无干月阈值、无大陆性/海洋性细分）。验证：年降水=月值精确求和（<1e-9）、典型站点（新加坡 A、开罗 B、伦敦 C、莫斯科 D、极地 E）、季风夏雨型/地中海冬雨型、解析时负降水钳制为 0。',
      'en-US':
        'Köppen-style first-pass classification from monthly normals (A coldest ≥18°C; E warmest <10°C; B arid <250 mm/yr; D coldest <−3°C; else C) with a DJF/JJA wet-season share; a classroom simplification, not full Köppen–Geiger. Validation: annual rainfall = exact monthly sum (<1e-9), canonical stations (Singapore A, Cairo B, London C, Moscow D, polar E), monsoon/Mediterranean regimes, negative precipitation clamped to 0.',
    },
  },
  formats: [
    { extension: '.csv', mimeTypes: ['text/csv'], description: 'month,temp,precip monthly normals' },
    { extension: '.txt', mimeTypes: ['text/plain'], description: 'month,temp,precip monthly normals' },
  ],
};
