// ==========================================================================
// DEM Terrain Analysis — manifest
// ==========================================================================

import type { PluginManifest } from '@ergalics/plugin-sdk';

export const terrainManifest: PluginManifest = {
  id: 'example.geo-terrain',
  name: 'DEM Terrain Analysis',
  version: '1.0.0',
  author: 'Ergalics',
  description: 'ESRI ASCII Grid DEM viewer: hillshade, elevation, slope, aspect and contours.',
  nameI18n: {
    'zh-CN': 'DEM 地形分析',
    'en-US': 'DEM Terrain Analysis',
  },
  descriptionI18n: {
    'zh-CN': '解析 ESRI ASCII Grid（.asc）高程数据：高程设色、山体阴影（方位 315°、太阳高度 45°）、Horn 法坡度/坡向、等高线叠加，以及可拖拽旋转的三维建模视图（垂直夸张系数可调）。',
    'en-US': 'Reads ESRI ASCII Grid (.asc) elevation: colour-ramped elevation, hillshade (azimuth 315°, sun 45°), Horn slope/aspect, contour overlay — plus an orbitable 3D mesh view with adjustable vertical exaggeration.',
  },
  license: 'MIT',
  entry: 'example.geo-terrain',
  category: 'scientific',
  research: {
    tier: 'research',
    units: { elevation: 'm', cellsize: 'm', slope: 'deg', aspect: 'deg', area: 'cell²' },
    benchmarks: ['analytic-surface-benchmark'],
    reproducible: true,
    notes:
      'Slope/aspect by Horn (3×3 weighted finite differences) and Zevenbergen–Thorne (4-neighbour); depressions filled by priority flood (Pouring algorithm); flow directions D8 (steepest descent); flow accumulation via topological sorting. Validation on an analytic paraboloid z=0.05(u²+v²) with ∇z=(0.1u,0.1v): Horn slope matches atan(0.1r) to machine precision (median/max error <1e-13°). The D8 flow-agreement figure against the continuous steepest-descent direction is reported for transparency but is NOT a pass criterion — on a smooth paraboloid the eight-neighbour discretisation only aligns near the axes (~21% of cells), which is expected. CRS/units are declared by the input grid (cellsize in metres); no reprojection is performed.',
    notesI18n: {
      'zh-CN':
        '坡度/坡向采用 Horn（3×3 加权差分）与 Zevenbergen–Thorne（4 邻域）；洼地用优先洪水（Pouring）填充；流向为 D8 最陡下降；汇流累积按拓扑排序。在解析抛物面 z=0.05(u²+v²)（∇z=(0.1u,0.1v)）上验证：Horn 坡度与 atan(0.1r) 达机器精度一致（误差中位/最大<1e-13°）。D8 与连续最陡下降方向的一致率仅作透明披露、不作通过判据——光滑抛物面上八邻域离散化只在轴向附近对齐（约 21% 格点），属预期结果。坐标/单位由输入网格声明（cellsize 以米计），不做重投影。',
      'en-US':
        'Horn and Zevenbergen–Thorne slope, priority-flood depression filling, D8 flow directions and topologically-sorted flow accumulation. Validation on analytic paraboloid z=0.05(u²+v²): Horn slope matches atan(0.1r) to machine precision (<1e-13°). The D8 flow-agreement figure (~21%) is reported transparently but is NOT a pass criterion — eight-neighbour discretisation aligns with continuous steepest descent only near the axes. CRS/units come from the input grid; no reprojection.',
    },
  },
  formats: [
    {
      extension: '.asc',
      mimeTypes: ['text/plain'],
      description: 'ESRI ASCII Grid (ncols/nrows/xllcorner/yllcorner/cellsize/NODATA_value)',
    },
  ],
};
