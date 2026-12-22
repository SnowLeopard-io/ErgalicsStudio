// ==========================================================================
// Research upgrade of the visualisation plugins — shared helpers, bar chart
// (插件科研化需求清单 001 example.bar_chart) and box plot (002 example.boxplot)
//
// Reference values: the spec asks for a comparison against R / SciPy. Those
// runtimes are not available here, so intervals are checked against tabulated
// critical values and closed-form expressions, aggregations against an
// independent reduce() implementation, resampling against its own
// reproducibility contract, box statistics against the published output of R's
// boxplot.stats(), and the rank tests against the classical exact U tables and
// a brute-force enumeration written independently in this file.
// ==========================================================================

import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { ContainerCapabilities, ParamDefinition, Plugin, PluginApi } from '@ergalics/plugin-sdk';
import {
  clearScienceOutputs,
  getScienceOutputs,
  setFigureSheetHost,
} from '@ergalics/plugin-sdk/bridges';
import { hashString, mulberry32 } from '@ergalics/plugin-sdk';
import { mannWhitney } from '@ergalics/sci-kernels/stats/tests';
import {
  EXACT_SPLIT_LIMIT,
  bootstrapInterval,
  cellRng,
  choose,
  clampNumber,
  dataFingerprint,
  holmAdjust,
  isMissingToken,
  mannWhitneyP,
  mannWhitneyU,
  rankSumDistribution,
  readNumericToken,
  readSeed,
  seedParam,
  starsFor,
  studentInterval,
} from '../packages/plugins/src/builtin/shared/chartResearch';
import { normCdf, ols as chartOls, pearson as chartPearson, mannKendall, normQuantile, silvermanBw } from '../packages/plugins/src/builtin/shared/chartStats';
import {
  BarChartPlugin,
  aggregate,
  barSignificance,
  barStats,
  labelOrder,
  parseBarTable,
  parseBars,
  type BarModel,
} from '../packages/plugins/src/builtin/charts/barChart/plugin';
import {
  BoxPlotPlugin,
  boxStats,
  boxTests,
  parseBoxData,
  parseBoxGroups,
  quantileBy,
  type BoxGroup,
  type BoxOptions,
  type QuartileMethod,
} from '../packages/plugins/src/builtin/charts/boxPlot/plugin';
import {
  boxPlotSpec,
  boxPlotSpecFromStats,
  type BoxSummary,
} from '../packages/plugin-sdk/src/plot/statistics';
import type { PlotSpec } from '../packages/plugin-sdk/src/plot/types';
import { plotGeometry } from '../packages/plugin-sdk/src/plot/geometry';
import {
  BubbleChartPlugin,
  bubbleRadius,
  layoutBubbles,
  overlapDiagnostics,
  parseBubbles,
  resolveColors,
  transformSize,
  type Bubble,
  type BubbleMark,
  type BubbleModel,
} from '../packages/plugins/src/builtin/charts/bubbleChart/plugin';
import {
  ContourPlugin,
  analyseGrid,
  axisValue,
  crossingParameter,
  normalizeContourGrid,
  normalizeGrid,
  parseLevels,
  traceContours,
} from '../packages/plugins/src/builtin/charts/contour/plugin';
import {
  ErrorBandPlugin,
  analyticHalfWidth,
  bandEndpoints,
  computeBands,
  parseBandData,
  parseBandSamples,
  type BandModel,
} from '../packages/plugins/src/builtin/charts/errorband/plugin';
import {
  HeatmapPlugin,
  analyzeMatrix,
  clusterOrder,
  normalizeMatrix,
  rampColor,
} from '../packages/plugins/src/builtin/charts/heatmap/plugin';
import {
  HistogramPlugin,
  applyOutlierPolicy,
  binSeries,
  normalScoreCorrelation,
  normalityP,
  scottWidth,
} from '../packages/plugins/src/builtin/charts/histogram/plugin';
import {
  ImageViewerPlugin,
  bytesFingerprint,
  channelStats,
  niceScaleBar,
  parseImageHeader,
  physicalSize,
} from '../packages/plugins/src/builtin/charts/imageViewer/plugin';
import {
  ModelViewerPlugin,
} from '../packages/plugins/src/builtin/charts/modelViewer/plugin';
import {
  analyseGeometry,
  formatMetres,
  measureAngle,
  measureDistance,
  mergeAnalyses,
  toMetres,
} from '../packages/plugins/src/builtin/charts/modelViewer/meshAnalysis';
import { NetworkGraphPlugin } from '../packages/plugins/src/builtin/charts/networkGraph/plugin';
import {
  analyseGraph,
  layoutFingerprint,
  layoutGraph,
} from '../packages/plugins/src/builtin/charts/networkGraph/graph';
import { ParallelCoordinatesPlugin } from '../packages/plugins/src/builtin/charts/parallelCoordinates/plugin';
import {
  axisOrderFingerprint,
  columnStats,
  correlationMatrix,
  normalizeMatrix as normalizeParallel,
  resolveAxisOrder,
} from '../packages/plugins/src/builtin/charts/parallelCoordinates/stats';
import { PointCloudPlugin, parsePoints } from '../packages/plugins/src/builtin/charts/pointCloud/plugin';
import {
  bbox3,
  cloudFingerprint,
  densityOf,
  outlierCount,
  sampleCloud,
  voxelize,
} from '../packages/plugins/src/builtin/charts/pointCloud/cloud';
import { PointCloud3DPlugin } from '../packages/plugins/src/builtin/charts/pointCloud3D/plugin';
import {
  cameraFingerprint,
  cameraPosition,
  parseSliceRange,
  positionsFingerprint,
  sliceCloud,
} from '../packages/plugins/src/builtin/charts/pointCloud3D/camera';
import { PolarPlotPlugin } from '../packages/plugins/src/builtin/charts/polarPlot/plugin';
import {
  prepareRadar,
  radarArea,
  radarFingerprint,
  shapeDistortion,
} from '../packages/plugins/src/builtin/charts/polarPlot/radar';
import { QQPlotPlugin } from '../packages/plugins/src/builtin/charts/qqplot/plugin';
import {
  adTest,
  distributionCdf,
  distributionQuantile,
  fitDistribution,
  ksTest,
  qqBand,
  shapiroFranciaTest,
} from '../packages/plugins/src/builtin/charts/qqplot/distributions';
import { SankeyPlugin } from '../packages/plugins/src/builtin/charts/sankey/plugin';
import {
  analyseSankey,
  countCrossings,
  layoutFingerprint as sankeyLayoutFingerprint,
  layoutSankey,
  parseSankeyData,
  resolveSankeyColumns,
  ribbonBoundary,
  roundingUnit,
  roundValue,
  SANKEY_FRAME,
  type SankeyAnalysis,
} from '../packages/plugins/src/builtin/charts/sankey/flow';
import { ScatterPlugin } from '../packages/plugins/src/builtin/charts/scatter/plugin';
import {
  bandCurve,
  bootstrapCorrelation,
  correlation,
  correlationP,
  fisherInterval,
  kendallS,
  kendallSVariance,
  kendallTauB,
  olsFit,
  pairwiseSlopes,
  parseScatterTable,
  permutationP,
  regressionFit,
  residualTable,
  theilSenFit,
  tieGroups,
} from '../packages/plugins/src/builtin/charts/scatter/regression';
import {
  Surface3DPlugin,
  parseHeightGrid,
} from '../packages/plugins/src/builtin/charts/surface3D/plugin';
import {
  analyseGrid as analyseSurfaceGrid,
  buildAnalyticGrid,
  computeNormals,
  gridFingerprint,
  measureSurface,
  normalNormStats,
  normalsFingerprint,
  parseGridNode,
  physicalX,
  physicalY,
  resampleGrid,
  sampleGridAt,
  sliceSurface,
  surfaceGradient,
  surfaceHeight,
} from '../packages/plugins/src/builtin/charts/surface3D/surface';
import {
  TimeSeriesPlugin,
  parseSeriesTable,
} from '../packages/plugins/src/builtin/charts/timeSeries/plugin';
import {
  applyMissingPolicy as applySeriesMissingPolicy,
  applyOutlierPolicy as applySeriesOutlierPolicy,
  centredMovingAverage,
  classicalDecompose,
  loessSmooth,
  movingAverage,
  outlierFences,
  parseTimeColumn,
  parseTimeToken,
  residualStatsOf,
  savitzkyGolay,
  senSlope,
  seriesFingerprint,
  sortByTime,
  stlDecompose,
  timeLabel,
  timeRangeOf,
} from '../packages/plugins/src/builtin/charts/timeSeries/series';
import {
  TreemapPlugin,
  parseTreemapRows,
} from '../packages/plugins/src/builtin/charts/treemap/plugin';
import {
  buildTree,
  layoutTreemap,
  resolveParentChains,
  type TreemapLayout,
} from '../packages/plugins/src/builtin/charts/treemap/tree';
import { ViolinPlotPlugin } from '../packages/plugins/src/builtin/charts/violinPlot/plugin';
import {
  bootstrapBandwidth,
  compareGroups,
  densityFingerprint,
  gaussianKernel,
  integrate,
  kde,
  kdeAt,
  resolveBandwidth,
  scottBandwidth,
  silvermanBandwidth,
  summarizeGroup,
} from '../packages/plugins/src/builtin/charts/violinPlot/density';
import { voxelIsosurface } from '@ergalics/sci-kernels/gpu/mesh3d';
import {
  Voxel3DPlugin,
  parseVoxelField,
} from '../packages/plugins/src/builtin/charts/voxel3D/plugin';
import {
  cellCentre,
  isCubic,
  meshFingerprint,
  meshMetrics,
  opacityOf,
  parseVoxelSize,
  scalePositions,
  solidFraction,
  triangleArea,
  voxelFingerprint,
  voxelVolume,
} from '../packages/plugins/src/builtin/charts/voxel3D/volume';

beforeAll(() => {
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = () => 1;
  (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = () => undefined;
  (globalThis as { getComputedStyle?: unknown }).getComputedStyle = () => ({ backgroundColor: '' });
});

function fakeApi() {
  const exportFile = vi.fn();
  const notify = vi.fn();
  const api: PluginApi = {
    locale: 'en-US',
    t: (k: string) => k,
    onLocaleChange: () => () => {},
    setStatus: () => {},
    reportGpuTime: () => {},
    reportDataScale: () => {},
    notify,
    log: () => {},
    exportFile,
    cache: {
      get: async () => undefined,
      set: async () => {},
      delete: async () => false,
      clear: async () => {},
      keys: async () => [],
    },
    openFile: async () => null,
    readText: async () => '',
    readBinary: async () => new ArrayBuffer(0),
    getParam: () => undefined,
    setParam: () => {},
  };
  return { api, exportFile, notify };
}

/** Canvas whose 2-D context accepts every call and records arc() / fillText() draws. */
function recordingCanvas() {
  const arcs: unknown[][] = [];
  const texts: unknown[][] = [];
  const store: Record<string, unknown> = {
    arc: (...args: unknown[]) => arcs.push(args),
    fillText: (...args: unknown[]) => texts.push(args),
  };
  const ctx = new Proxy(store, {
    get: (t, prop) => (prop in t ? t[prop as string] : () => {}),
    set: (t, prop, value) => {
      t[prop as string] = value;
      return true;
    },
  });
  const canvas = {
    clientWidth: 400,
    clientHeight: 300,
    width: 0,
    height: 0,
    getContext: () => ctx,
  } as unknown as HTMLCanvasElement;
  return { canvas, arcs, texts };
}

async function startWith(text: string, canvas?: HTMLCanvasElement) {
  const out = fakeApi();
  const plugin = new BarChartPlugin();
  await plugin.init(out.api);
  if (canvas) {
    await plugin.activate?.({
      container: { canvas2d: canvas } as unknown as ContainerCapabilities,
    } as Parameters<NonNullable<Plugin['activate']>>[0]);
  }
  await plugin.loadData?.(new File([text], 'bars.csv'));
  return { plugin, ...out };
}

const model = (patch: Partial<BarModel> = {}): BarModel => ({
  aggregation: 'mean',
  errorType: 'ci',
  alpha: 0.05,
  seed: 42,
  ...patch,
});

// ---- shared helpers ---------------------------------------------------------

describe('chartResearch · seed parameter', () => {
  it('declares a bilingual number param with a hint in the active locale', () => {
    const en = seedParam(42, false);
    expect(en.key).toBe('seed');
    expect(en.type).toBe('number');
    expect(en.value).toBe(42);
    expect(en.labelI18n).toEqual({ 'zh-CN': '随机种子', 'en-US': 'Seed' });
    expect(seedParam(1, true).hint).toContain('种子');
    expect(en.hint).toContain('seed');
  });

  it('normalises seeds from updateParams payloads', () => {
    expect(readSeed(7.9, 1)).toBe(7);
    expect(readSeed(-5, 1)).toBe(0);
    expect(readSeed(1e12, 1)).toBe(4294967295);
    expect(readSeed('x', 9)).toBe(9);
    expect(readSeed(Number.NaN, 9)).toBe(9);
    expect(clampNumber(2, 0, 1, 0.5)).toBe(1);
    expect(clampNumber('x', 0, 1, 0.5)).toBe(0.5);
  });
});

describe('chartResearch · data fingerprint', () => {
  it('is deterministic, 16 hex digits, and sensitive to the rows and their order', () => {
    const a = dataFingerprint('A,1\nB,2\n');
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(dataFingerprint('A,1\nB,2\n')).toBe(a);
    expect(a).not.toBe(dataFingerprint('A,1\nB,3\n'));
    expect(a).not.toBe(dataFingerprint('B,2\nA,1\n'));
    // The second half is an independent pass, not the SDK hash repeated.
    expect(a.slice(8)).not.toBe(hashString('A,1\nB,2\n'));
  });
});

describe('chartResearch · intervals', () => {
  it('Student-t interval matches the tabulated t critical value (df = 4)', () => {
    const values = [1, 2, 3, 4, 5];
    const se = Math.sqrt(2.5) / Math.sqrt(5);
    const ci = studentInterval(values, 0.05);
    expect(ci.method).toBe('analytic');
    expect(ci.low).toBeCloseTo(3 - 2.7764451051977987 * se, 9);
    expect(ci.high).toBeCloseTo(3 + 2.7764451051977987 * se, 9);
    // `scale` carries the interval onto a sum of the same rows.
    const sum = studentInterval(values, 0.05, 5);
    expect(sum.low).toBeCloseTo(15 - 5 * 2.7764451051977987 * se, 9);
    // A single observation has no dispersion estimate.
    const one = studentInterval([4], 0.05);
    expect(one).toEqual({ low: 4, high: 4, method: 'none' });
  });

  it('bootstrap interval is seeded, brackets the estimate and needs two rows', () => {
    const values = Array.from({ length: 200 }, (_, i) => Math.sin(i) + i * 0.001);
    const mean = (s: readonly number[]) => s.reduce((a, b) => a + b, 0) / s.length;
    const first = bootstrapInterval(values, mean, 0.05, 2000, mulberry32(7));
    const again = bootstrapInterval(values, mean, 0.05, 2000, mulberry32(7));
    expect(first).toEqual(again);
    expect(first.method).toBe('bootstrap');
    expect(first.low).toBeLessThan(mean(values));
    expect(first.high).toBeGreaterThan(mean(values));
    expect(bootstrapInterval(values, mean, 0.05, 2000, mulberry32(8))).not.toEqual(first);
    expect(bootstrapInterval([1], mean, 0.05, 2000, mulberry32(7)).method).toBe('none');
    // One generator per (seed, cell): the same cell replays, another cell differs.
    expect(cellRng(42, 0, 0)()).toBe(cellRng(42, 0, 0)());
    expect(cellRng(42, 0, 0)()).not.toBe(cellRng(42, 0, 1)());
    expect(cellRng(42, 0, 0)()).not.toBe(cellRng(43, 0, 0)());
  });

  it('Holm adjustment matches the step-down definition', () => {
    expect(holmAdjust([0.01, 0.04, 0.03]).map((p) => Number(p.toFixed(4)))).toEqual([0.03, 0.06, 0.06]);
    const withNaN = holmAdjust([0.02, Number.NaN, 0.5]);
    expect(withNaN[0]).toBeCloseTo(0.04, 12);
    expect(withNaN[1]).toBeNaN();
    expect(withNaN[2]).toBe(0.5);
    expect(holmAdjust([1e-9, 1e-9, 1e-9])[2]).toBeCloseTo(3e-9, 15);
    expect(starsFor(0.0005, 0.05)).toBe('***');
    expect(starsFor(0.004, 0.05)).toBe('**');
    expect(starsFor(0.03, 0.05)).toBe('*');
    expect(starsFor(0.03, 0.01)).toBe('');
    expect(starsFor(Number.NaN, 0.05)).toBe('');
  });
});

// ---- bar chart: parsing ------------------------------------------------------

describe('bar chart · source table', () => {
  it('reads the legacy label,value and bare-value formats as one series "value"', () => {
    const table = parseBarTable('A,3\nB,1\n');
    expect(table.labels).toEqual(['A', 'B']);
    expect(table.series).toEqual(['value']);
    expect(table.cells).toEqual([[[3]], [[1]]]);
    expect(table.rows).toBe(2);
    expect(parseBarTable('1\n2\n3\n').labels).toEqual(['#1', '#2', '#3']);
    expect(parseBarTable('A 3\nB 1\n').cells).toEqual([[[3]], [[1]]]);
  });

  it('keeps repeated labels as replicates and names unheaded columns col2…', () => {
    const table = parseBarTable('A,3\nA,5\nB,1\n');
    expect(table.labels).toEqual(['A', 'B']);
    expect(table.series).toEqual(['value']);
    expect(table.cells).toEqual([[[3, 5]], [[1]]]);
    const wide = parseBarTable('Jan,142.5,98.3,44.2\nFeb,168,102.1,65.9\n');
    expect(wide.series).toEqual(['col2', 'col3', 'col4']);
    expect(wide.cells[0]).toEqual([[142.5], [98.3], [44.2]]);
  });

  it('uses a header for the series names and skips # comment lines', () => {
    const csv = '# demo\nmonth,revenue,cost\nJanuary,142.5,98.3\nJanuary,140.1,99.0\n';
    const table = parseBarTable(csv);
    expect(table.series).toEqual(['revenue', 'cost']);
    expect(table.labels).toEqual(['January']);
    expect(table.cells[0]).toEqual([[142.5, 140.1], [98.3, 99]]);
  });

  it('returns no labels for empty, comment-only or non-numeric input', () => {
    for (const text of ['', '# only a comment', 'a,b\n', '\n\n']) {
      expect(parseBarTable(text).labels).toEqual([]);
    }
  });

  it('parseBars keeps the legacy one-row-per-source-row view', () => {
    expect(parseBars('A,3\nA,5\nB,1\n')).toEqual([
      { label: 'A', value: 3 },
      { label: 'A', value: 5 },
      { label: 'B', value: 1 },
    ]);
  });

  it('agrees with an independent reduce() implementation', () => {
    const values = [3, 1, 4, 1, 5, 9, 2, 6];
    const median = (s: number[]) => {
      const sorted = [...s].sort((a, b) => a - b);
      const mid = sorted.length >> 1;
      return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
    };
    expect(aggregate(values, 'sum')).toBeCloseTo(values.reduce((a, b) => a + b, 0), 12);
    expect(aggregate(values, 'mean')).toBeCloseTo(values.reduce((a, b) => a + b, 0) / values.length, 12);
    expect(aggregate(values, 'median')).toBe(median(values));
    expect(aggregate([1, 2, 3, 4], 'median')).toBe(2.5);
  });
});

// ---- bar chart: statistics (PDF 001 验证 / 测试 rows) -------------------------

describe('bar chart · bars and error bars', () => {
  const table = parseBarTable('A,1\nA,2\nA,3\nA,4\nA,5\n');
  const cell = (patch: Partial<BarModel>) => barStats(table, model(patch))[0]![0]!;

  it('matches the known mean and standard error to 1e-9', () => {
    const mean = cell({ errorType: 'se' });
    expect(mean.n).toBe(5);
    expect(mean.value).toBeCloseTo(3, 12);
    // SE = sd / √n with sd = √2.5 — an independently written expression.
    const se = Math.sqrt(((1 - 3) ** 2 + (2 - 3) ** 2 + (3 - 3) ** 2 + (4 - 3) ** 2 + (5 - 3) ** 2) / 4) / Math.sqrt(5);
    expect(mean.low).toBeCloseTo(3 - se, 9);
    expect(mean.high).toBeCloseTo(3 + se, 9);
  });

  it('keeps the SD / SE / CI semantics apart', () => {
    const sd = cell({ errorType: 'sd' });
    const se = cell({ errorType: 'se' });
    const ci = cell({ errorType: 'ci' });
    expect(sd.high - sd.value).toBeCloseTo(Math.sqrt(2.5), 12);
    expect(se.high - se.value).toBeCloseTo(Math.sqrt(2.5 / 5), 12);
    expect(ci.high - ci.value).toBeGreaterThan(se.high - se.value);
    expect(ci.high - ci.value).toBeCloseTo((2.7764451051977987 / 1) * (se.high - se.value), 6);
    expect([sd.method, se.method, ci.method]).toEqual(['analytic', 'analytic', 'analytic']);
    expect(cell({ errorType: 'none' }).method).toBe('none');
  });

  it('a single sample has no whisker and negative values stay finite', () => {
    const single = barStats(parseBarTable('A,7\n'), model())[0]![0]!;
    expect(single).toMatchObject({ value: 7, low: 7, high: 7, method: 'none', n: 1 });
    expect(single.sd).toBeNaN();
    const negative = barStats(parseBarTable('A,-1\nA,-2\nA,-3\n'), model())[0]![0]!;
    expect(negative.value).toBeCloseTo(-2, 12);
    expect(negative.low).toBeLessThan(negative.value);
    expect(negative.high).toBeGreaterThan(negative.value);
  });

  it('scales the standard error onto sums and bootstraps the median interval', () => {
    const sum = cell({ aggregation: 'sum', errorType: 'se' });
    expect(sum.value).toBeCloseTo(15, 12);
    expect(sum.high - sum.value).toBeCloseTo(5 * (Math.sqrt(2.5) / Math.sqrt(5)), 12);
    const median = cell({ aggregation: 'median', errorType: 'ci' });
    expect(median.value).toBe(3);
    expect(median.method).toBe('bootstrap');
    expect(median.low).toBeLessThan(3);
    expect(median.high).toBeGreaterThan(3);
    // Deterministic rerun: same seed → identical interval.
    expect(cell({ aggregation: 'median', errorType: 'ci' })).toEqual(median);
    // On continuous data another seed gives another draw (five integers would
    // collapse onto the same two order statistics for most seeds).
    const continuous = parseBarTable(
      Array.from({ length: 40 }, (_, i) => `A,${(i * 0.37 + 0.11).toFixed(2)}`).join('\n'),
    );
    const intervals = [42, 7, 9].map((seed) => {
      const s = barStats(continuous, model({ aggregation: 'median', errorType: 'ci', seed }))[0]![0]!;
      return [s.low, s.high];
    });
    // At least one other seed yields another draw (percentiles of a discrete
    // order statistic can coincide for individual seeds).
    expect(new Set(intervals.map((pair) => pair.join('|'))).size).toBeGreaterThanOrEqual(2);
    // The interval always brackets the point estimate.
    for (let seed = 0; seed < 20; seed += 1) {
      const s = barStats(table, model({ aggregation: 'median', errorType: 'ci', seed }))[0]![0]!;
      expect(s.low).toBeLessThanOrEqual(s.value);
      expect(s.high).toBeGreaterThanOrEqual(s.value);
    }
  });

  it('orders labels by their stacked total without mutating the table', () => {
    const wide = parseBarTable('A,1\nB,3\nC,2\n');
    const stats = barStats(wide, model());
    expect(labelOrder(stats, 'none')).toEqual([0, 1, 2]);
    expect(labelOrder(stats, 'asc')).toEqual([0, 2, 1]);
    expect(labelOrder(stats, 'desc')).toEqual([1, 2, 0]);
    expect(stats[0]![0]!.label).toBe('A');
  });
});

describe('bar chart · significance', () => {
  const csv = [
    'A,10\nA,10.2\nA,9.8\nA,10.1\nA,9.9',
    'B,20\nB,20.3\nB,19.7\nB,20.1\nB,19.9',
    'C,10.05\nC,9.95\nC,10.1\nC,9.9\nC,10.0',
  ].join('\n');

  it('compares every label with the first one (Welch, Holm-adjusted)', () => {
    const sig = barSignificance(parseBarTable(csv), 0.05)!;
    expect(sig.reference).toBe('A');
    expect(sig.anovaP).toBeLessThan(0.001);
    expect(sig.adjusted[1]).toBeLessThan(0.001);
    expect(sig.stars).toEqual(['', '***', '']);
    expect(sig.adjusted[2]).toBeGreaterThan(0.5);
    // Two adjusted p-values: the Holm factor for the smallest one is 2.
    expect(sig.adjusted[1]).toBeLessThan(1e-6);
  });

  it('is undefined without replicated labels and exact for constant samples', () => {
    expect(barSignificance(parseBarTable('A,1\nB,2\n'), 0.05)).toBeNull();
    expect(barSignificance(parseBarTable('A,1\nA,2\nB,2\n'), 0.05)).toBeNull();
    const constant = barSignificance(parseBarTable('A,2\nA,2\nB,5\nB,5\n'), 0.05)!;
    expect(constant.adjusted[1]).toBe(0);
    expect(constant.stars[1]).toBe('***');
  });
});

// ---- bar chart: plugin behaviour ---------------------------------------------

describe('bar chart · research parameters', () => {
  it('declares the spec parameters with bilingual labels and the documented defaults', async () => {
    const { plugin } = await startWith('A,1\n');
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('aggregation')).toMatchObject({ type: 'select', value: 'mean' });
    const aggregation = pick('aggregation');
    expect(aggregation.type === 'select' && aggregation.options.map((o) => o.value)).toEqual([
      'sum',
      'mean',
      'median',
    ]);
    expect(pick('errorType')).toMatchObject({ type: 'select', value: 'ci' });
    expect(pick('alpha')).toMatchObject({ type: 'number', value: 0.05 });
    expect(pick('stackMode')).toMatchObject({ type: 'select', value: 'grouped' });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    for (const def of defs) {
      expect(def.labelI18n?.['zh-CN'], `${def.key} zh`).toBeTruthy();
      expect(def.labelI18n?.['en-US'], `${def.key} en`).toBeTruthy();
      if (def.type === 'select') {
        for (const o of def.options) {
          expect(o.labelI18n?.['zh-CN'], `${def.key}.${o.value} zh`).toBeTruthy();
          expect(o.labelI18n?.['en-US'], `${def.key}.${o.value} en`).toBeTruthy();
        }
      }
    }
  });

  it('applies updates, clamps α, and ignores unknown values', async () => {
    const { plugin } = await startWith('A,1\n');
    plugin.updateParams({ aggregation: 'sum', errorType: 'sd', stackMode: 'stacked', seed: 3.9, alpha: 9 });
    const state = (plugin as unknown as { state: Record<string, unknown> }).state;
    expect(state.aggregation).toBe('sum');
    expect(state.errorType).toBe('sd');
    expect(state.stackMode).toBe('stacked');
    expect(state.seed).toBe(3);
    expect(state.alpha).toBe(0.5);
    plugin.updateParams({ alpha: -1, aggregation: 'mode', errorType: 'iqr' });
    expect(state.alpha).toBe(0.001);
    expect(state.aggregation).toBe('sum');
    expect(state.errorType).toBe('sd');
  });

  it('warns on empty data and publishes nothing', async () => {
    // The science-output bus is module-level state shared by every plugin id.
    clearScienceOutputs('example.bar_chart');
    const { plugin, exportFile, notify } = await startWith('');
    expect(notify).toHaveBeenCalledWith('warning', expect.stringContaining('No valid categorical data'));
    expect(getScienceOutputs()['example.bar_chart']).toBeUndefined();
    plugin.updateParams({ exportCsv: true });
    expect(exportFile).not.toHaveBeenCalled();
  });
});

describe('bar chart · published conclusions', () => {
  it('publishes value / interval / n per bar plus the model and the fingerprint', async () => {
    const { plugin } = await startWith('A,1\nA,2\nA,3\nA,4\nA,5\n');
    const metrics = getScienceOutputs()['example.bar_chart']!.metrics;
    const byKey = Object.fromEntries(metrics.map((m) => [m.key, m.value]));
    expect(Number(byKey['value:value:A'])).toBeCloseTo(3, 6);
    expect(Number(byKey['n:value:A'])).toBe(5);
    expect(Number(byKey['low:value:A'])).toBeLessThan(3);
    expect(Number(byKey['high:value:A'])).toBeGreaterThan(3);
    expect(byKey.aggregation).toBe('mean');
    expect(byKey.errorType).toBe('ci');
    expect(Number(byKey.alpha)).toBeCloseTo(0.05, 12);
    expect(byKey.seed).toBe('42');
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
    expect(metrics.find((m) => m.key === 'pAnova')).toBeUndefined();
    // Clearing: destroy drops the plugin's conclusions.
    await plugin.destroy?.();
    expect(getScienceOutputs()['example.bar_chart']).toBeUndefined();
  });

  it('publishes the ANOVA and Holm-adjusted p-values of a replicated table', async () => {
    await startWith(
      ['A,10\nA,10.2\nA,9.8\nA,10.1\nA,9.9', 'B,20\nB,20.3\nB,19.7\nB,20.1\nB,19.9'].join('\n'),
    );
    const byKey = Object.fromEntries(
      getScienceOutputs()['example.bar_chart']!.metrics.map((m) => [m.key, m.value]),
    );
    expect(byKey.pAnova).toMatch(/e-\d+|0\.0{3,}/);
    expect(byKey['p:B']).toMatch(/e-\d+|0\.0{3,}/);
    expect(getScienceOutputs()['example.bar_chart']!.metrics.find((m) => m.key === 'p:B')!.severity).toBe('warn');
  });

  it('keeps the conclusions stable across a redraw (no record churn)', async () => {
    const { plugin } = await startWith('A,1\nA,2\nB,3\nB,4\n');
    const before = getScienceOutputs()['example.bar_chart']!;
    plugin.updateParams({ showLabels: false });
    plugin.render({ canvas2d: recordingCanvas().canvas } as unknown as ContainerCapabilities);
    const after = getScienceOutputs()['example.bar_chart']!;
    expect(after.seq).toBe(before.seq);
    expect(after.metrics).toEqual(before.metrics);
  });
});

describe('bar chart · export reconciliation and Figure Studio', () => {
  async function exportedCsv(text: string, params: Record<string, unknown> = {}) {
    const { plugin, exportFile } = await startWith(text);
    plugin.updateParams({ exportCsv: true, ...params });
    const textOut = await (exportFile.mock.calls[0]![1] as Blob).text();
    const [header, ...rows] = textOut.replace(/^\uFEFF/, '').split('\r\n').map((line) => line.split(','));
    return { header, rows };
  }

  it('exports exactly the plotted bars, in display order', async () => {
    const { header, rows } = await exportedCsv('A,1\nA,3\nB,10\nB,12\nC,2\n', { order: 'desc', errorType: 'se' });
    expect(header).toEqual(['label', 'series', 'value', 'errorLow', 'errorHigh', 'n', 'aggregation', 'errorType', 'alpha']);
    expect(rows.map((r) => r[0])).toEqual(['B', 'A', 'C']);
    const table = parseBarTable('A,1\nA,3\nB,10\nB,12\nC,2\n');
    const stats = barStats(table, model({ errorType: 'se' }));
    labelOrder(stats, 'desc').forEach((li, k) => {
      const bar = stats[li]![0]!;
      const interval = bar.method === 'none' ? ['', ''] : [String(bar.low), String(bar.high)];
      expect(rows[k]!.slice(0, 6)).toEqual([bar.label, 'value', String(bar.value), ...interval, String(bar.n)]);
    });
    expect(rows[2]!.slice(3, 5)).toEqual(['', '']); // single row → no interval
  });

  it('refuses to export before data is loaded', async () => {
    const { exportFile } = await startWith('A,1\n');
    clearScienceOutputs('example.bar_chart');
    const fresh = new BarChartPlugin();
    const api = fakeApi();
    await fresh.init(api.api);
    fresh.updateParams({ exportCsv: true });
    expect(api.exportFile).not.toHaveBeenCalled();
    expect(api.notify).toHaveBeenCalledWith('warning', expect.any(String));
    expect(exportFile).not.toHaveBeenCalled();
  });

  it('pushes a vector panel whose stacked segments carry their baseline', async () => {
    const host = {
      getActiveSheetId: () => null,
      createSheet: vi.fn(() => 'sheet-1'),
      addPanel: vi.fn(() => 'panel-1'),
      updateSheet: vi.fn(),
    };
    setFigureSheetHost(host);
    try {
      const { plugin, notify } = await startWith('Jan,3,1\nFeb,4,2\n');
      plugin.updateParams({ stackMode: 'stacked', sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(1));
      const spec = panelCalls(host)[0]![1];
      const bars = spec.series.filter((s) => s.kind === 'bar').map((s) => s.bars?.[0]);
      // February: the second series starts where the first one ends.
      const feb = bars.filter((b) => (b?.x0 ?? 0) > 0);
      expect(feb.map((b) => [b?.y0, b?.y])).toEqual([
        [0, 4],
        [4, 6],
      ]);
      // February stacks to 4 + 2 = 6; the domain covers every segment and zero.
      expect(spec.yDomain![0]).toBeLessThanOrEqual(0);
      expect(spec.yDomain![1]).toBeGreaterThanOrEqual(6);
      expect(notify).toHaveBeenCalledWith('info', expect.stringContaining('Figure Studio'));
      const caption = String(sheetCalls(host)[0]![1].caption);
      expect(caption).toContain('series stacked');
    } finally {
      setFigureSheetHost(null);
    }
  });

  it('draws whiskers, source rows and markers in both orientations without throwing', async () => {
    for (const orientation of ['vertical', 'horizontal']) {
      const rec = recordingCanvas();
      const { plugin } = await startWith(
        ['A,10\nA,10.2\nA,9.8\nA,10.1\nA,9.9', 'B,20\nB,20.3\nB,19.7\nB,20.1\nB,19.9'].join('\n'),
        rec.canvas,
      );
      plugin.updateParams({ orientation });
      plugin.updateParams({ stackMode: 'stacked' });
      plugin.updateParams({ stackMode: 'grouped', errorType: 'none' });
      plugin.updateParams({ showPoints: false, showLabels: false, order: 'desc' });
      expect(() => plugin.render({ canvas2d: rec.canvas } as unknown as ContainerCapabilities)).not.toThrow();
    }
  });
});

// ---- box plot (PDF 002) -------------------------------------------------------

const BOX_DEFAULTS: BoxOptions = { quartileMethod: 'type7', whisker: '1.5iqr', outlierRule: 'tukey' };
const range = (lo: number, hi: number): number[] => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
const group = (name: string, values: number[], missing = 0): BoxGroup => ({ name, values, missing });
const quartiles = (sorted: number[], method: QuartileMethod): number[] =>
  [0.25, 0.5, 0.75].map((p) => quantileBy(sorted, p, method));

/** Standard-normal sample by Box–Muller from a seeded generator. */
function normalSample(n: number, seed: number): number[] {
  const rng = mulberry32(seed);
  const out: number[] = [];
  while (out.length < n) {
    const radius = Math.sqrt(-2 * Math.log(Math.max(rng(), 1e-12)));
    const angle = 2 * Math.PI * rng();
    out.push(radius * Math.cos(angle), radius * Math.sin(angle));
  }
  return out;
}

/** Independent reference: split every subset by hand and count the pair scores. */
function bruteForceUDistribution(values: number[], n1: number): Map<number, number> {
  const out = new Map<number, number>();
  const walk = (i: number, a: number[], b: number[]): void => {
    if (i === values.length) {
      if (a.length !== n1) return;
      let u = 0;
      for (const x of a) for (const y of b) u += x > y ? 1 : x === y ? 0.5 : 0;
      const key = Math.round(2 * u);
      out.set(key, (out.get(key) ?? 0) + 1);
      return;
    }
    a.push(values[i]!);
    walk(i + 1, a, b);
    a.pop();
    b.push(values[i]!);
    walk(i + 1, a, b);
    b.pop();
  };
  walk(0, [], []);
  return out;
}

const sortedEntries = (map: Map<number, number>): Array<[number, number]> =>
  [...map].sort((x, y) => x[0] - y[0]);

describe('box plot · parsing with missing values', () => {
  it('keeps the legacy grouped and multi-column readings', () => {
    expect(parseBoxGroups('group,value\nA,1\nA,3\nB,10\n')).toEqual([
      { name: 'A', values: [1, 3], missing: 0 },
      { name: 'B', values: [10], missing: 0 },
    ]);
    const legacy = parseBoxData('A,1\nA,3\nB,10\n');
    expect(legacy.find((s) => s.name === 'A')).toMatchObject({ median: 2, min: 1, max: 3, n: 2, missing: 0 });
    expect(legacy.find((s) => s.name === 'B')).toMatchObject({ median: 10 });
    expect(parseBoxGroups('')).toEqual([]);
    expect(parseBoxGroups('A,1\n')).toEqual([]);
  });

  it('counts non-numeric cells instead of dropping them, without mistaking them for a header', () => {
    expect(parseBoxGroups('A,1\nA,NA\nA,\nA,2\nB,1\nB,nan\nB,3\nB,-\nB,4\n')).toEqual([
      { name: 'A', values: [1, 2], missing: 2 },
      { name: 'B', values: [1, 3, 4], missing: 2 },
    ]);
    // The first line is data although it carries a missing marker.
    expect(parseBoxGroups('A,NA\nA,2\n')[0]).toEqual({ name: 'A', values: [2], missing: 1 });
  });

  it('reads one box per column, skips an index column and keeps a blank cell as missing', () => {
    expect(parseBoxGroups(',a,b\n1,2,NA\n2,4,6\n')).toEqual([
      { name: 'a', values: [2, 4], missing: 0 },
      { name: 'b', values: [6], missing: 1 },
    ]);
    expect(parseBoxGroups('1 2\n3 4\n5 6\n').map((g) => g.name)).toEqual(['col1', 'col2']);
  });

  it('parses numbers strictly and knows the common missing markers', () => {
    expect(readNumericToken(' 1.5e3 ')).toBe(1500);
    expect(readNumericToken('.5')).toBe(0.5);
    for (const token of ['0x10', '', '   ', 'Infinity', '1,5', 'abc']) {
      expect(readNumericToken(token), token).toBeNull();
    }
    for (const token of ['NA', ' n/a ', 'NaN', 'null', '-', '?', '#N/A']) {
      expect(isMissingToken(token), token).toBe(true);
    }
    expect(isMissingToken('nose')).toBe(false);
    expect(isMissingToken('1')).toBe(false);
  });
});

describe('box plot · quartile algorithms', () => {
  it('Tukey hinges are the medians of the halves that contain the overall median', () => {
    // R: fivenum(1:7) → 1, 2.5, 4, 5.5, 7; fivenum(1:10) → 1, 3, 5.5, 8, 10.
    expect(quartiles(range(1, 7), 'tukey')).toEqual([2.5, 4, 5.5]);
    expect(quartiles(range(1, 10), 'tukey')).toEqual([3, 5.5, 8]);
    expect(quartiles(range(1, 4), 'tukey')).toEqual([1.5, 2.5, 3.5]);
    expect(quartiles(range(1, 5), 'tukey')).toEqual([2, 3, 4]);
    expect(quantileBy([9], 0.25, 'tukey')).toBe(9);
  });

  it('type-7 interpolates where nearest rank rounds up to an observation', () => {
    expect(quartiles(range(1, 10), 'type7')).toEqual([3.25, 5.5, 7.75]);
    expect(quartiles(range(1, 10), 'nearest')).toEqual([3, 5, 8]);
    // 0.1 · 30 is 3.0000000000000004 in floating point: the rank must not skip.
    expect(quantileBy(range(1, 30), 0.1, 'nearest')).toBe(3);
  });

  it('matches the theoretical quartiles of a standard-normal sample within 0.01', () => {
    const sample = normalSample(400_000, 20241213).sort((a, b) => a - b);
    const actual = quartiles(sample, 'type7');
    [0.25, 0.5, 0.75].forEach((p, i) => {
      expect(Math.abs(actual[i]! - normQuantile(p))).toBeLessThan(0.01);
    });
  });
});

describe('box plot · whisker rules and outliers', () => {
  it('reproduces R boxplot.stats(1:10): 1, 3.25, 5.5, 7.75, 10 and no outliers', () => {
    const box = boxStats(group('x', range(1, 10)), BOX_DEFAULTS);
    expect([box.min, box.q1, box.median, box.q3, box.max, box.iqr, box.n]).toEqual([1, 3.25, 5.5, 7.75, 10, 4.5, 10]);
    expect(box.outliers).toEqual([]);
    expect(box.mean).toBeCloseTo(5.5, 12);
  });

  it('flags an extreme outlier beyond the whiskers', () => {
    const box = boxStats(group('x', [...range(1, 11), 100]), BOX_DEFAULTS);
    expect([box.min, box.q1, box.median, box.q3, box.max]).toEqual([1, 3.75, 6.5, 9.25, 11]);
    expect(box.outliers).toEqual([100]);
  });

  it('switches the whiskers to min–max or to the 10th / 90th percentile', () => {
    const values = [...range(1, 10), 100];
    const minmax = boxStats(group('x', values), { ...BOX_DEFAULTS, whisker: 'minmax' });
    expect([minmax.min, minmax.max, minmax.outliers]).toEqual([1, 100, []]);
    const percentile = boxStats(group('x', values), { ...BOX_DEFAULTS, whisker: 'percentile' });
    // type-7 at (n − 1)·p with n = 11: the 2nd and the 10th observation. Both
    // extremes lie outside them, so each is flagged.
    expect([percentile.min, percentile.max, percentile.outliers]).toEqual([2, 10, [1, 100]]);
  });

  it('far-out keeps a 1.5·IQR outlier inside and lengthens the whisker', () => {
    const values = [...range(1, 10), 20];
    const tukey = boxStats(group('x', values), BOX_DEFAULTS);
    const farout = boxStats(group('x', values), { ...BOX_DEFAULTS, outlierRule: 'farout' });
    expect([tukey.max, tukey.outliers]).toEqual([10, [20]]);
    expect([farout.max, farout.outliers]).toEqual([20, []]);
  });

  it('keeps an observation that lies exactly on the fence', () => {
    const integers = boxStats(group('x', [0, 1, 2, 3, 6]), BOX_DEFAULTS);
    expect([integers.max, integers.outliers]).toEqual([6, []]);
    const decimals = boxStats(group('x', [0.1, 0.3, 0.3, 0.5, 0.8]), BOX_DEFAULTS);
    expect([decimals.max, decimals.outliers]).toEqual([0.8, []]);
  });

  it('n = 5 of one identical value: zero IQR, no outliers, finite whiskers', () => {
    expect(boxStats(group('x', [7, 7, 7, 7, 7]), BOX_DEFAULTS)).toMatchObject({
      min: 7, q1: 7, median: 7, q3: 7, max: 7, iqr: 0, n: 5, outliers: [],
    });
    // A constant box still flags a value above it.
    expect(boxStats(group('x', [7, 7, 7, 7, 7, 7, 7, 7, 9]), BOX_DEFAULTS)).toMatchObject({
      q1: 7, q3: 7, max: 7, outliers: [9],
    });
    expect(boxStats(group('x', [1, 2, 3], 4), BOX_DEFAULTS)).toMatchObject({ n: 3, missing: 4 });
  });
});

describe('Mann–Whitney · exact, normal and seeded routes', () => {
  it('enumerates the classical exact U distribution', () => {
    const dist = rankSumDistribution([1, 2, 3, 4, 5, 6, 7, 8], 4);
    // Published table for n1 = n2 = 4: U = 0…4 occurs 1, 1, 2, 3, 5 times; U = 8 eight times.
    expect([0, 2, 4, 6, 8, 16].map((u2) => dist.get(u2))).toEqual([1, 1, 2, 3, 5, 8]);
    let total = 0;
    for (const count of dist.values()) total += count;
    expect(total).toBe(70);
    expect(choose(18, 9)).toBe(48620);
    expect(choose(19, 9, EXACT_SPLIT_LIMIT)).toBe(Infinity);
  });

  it('agrees with a brute-force enumeration on tied samples', () => {
    // Seven values with a three-way tie: every one of the 35 splits scored pair by pair.
    for (const [values, n1] of [
      [[1, 2, 2], 1],
      [[1, 2, 2, 2, 3, 4, 5], 3],
      [[3, 3, 3, 7, 7], 2],
    ] as Array<[number[], number]>) {
      const ours = rankSumDistribution([...values].sort((a, b) => a - b), n1);
      const reference = bruteForceUDistribution(values, n1);
      expect(sortedEntries(ours)).toEqual(sortedEntries(reference));
      let total = 0;
      for (const count of ours.values()) total += count;
      expect(total).toBe(choose(values.length, n1));
    }
    // Mid-ranks 1, 3, 3, 3, 5, 6: U(A) = (1 + 3 + 3) − 3·4/2 = 1, and U(A) + U(B) = n₁·n₂.
    expect(mannWhitneyU([1, 2, 2], [2, 3, 4])).toBe(1);
    expect(mannWhitneyU([2, 3, 4], [1, 2, 2])).toBe(8);
    expect(mannWhitneyU([4, 5, 6], [1, 2, 3])).toBe(9);
  });

  it('returns the textbook exact p-values for completely separated samples', () => {
    expect(mannWhitneyP([1, 2, 3], [4, 5, 6])).toEqual({ u: 0, p: 0.1, method: 'exact', draws: 0 });
    expect(mannWhitneyP(range(1, 5), range(6, 10))!.p).toBeCloseTo(2 / 252, 12);
    expect(mannWhitneyP([], [1])).toBeNull();
  });

  it('uses the normal approximation from 50 pooled observations and matches the kernel', () => {
    const a = range(1, 25);
    const b = range(26, 50);
    const result = mannWhitneyP(a, b)!;
    expect(result.method).toBe('normal');
    expect(result.p).toBeCloseTo(mannWhitney([...a], [...b]).pValue, 12);
  });

  it('falls back to seeded permutations when enumeration is unaffordable, reproducibly', () => {
    const a = range(1, 12);
    const b = range(13, 24);
    const first = mannWhitneyP(a, b, { seed: 7 })!;
    expect(first).toEqual({ u: 0, p: 1 / 10_001, method: 'montecarlo', draws: 10_000 });
    expect(mannWhitneyP(a, b, { seed: 7 })).toEqual(first);
    // The exact value for n1 = n2 = 12 is 2 / C(24, 12): 2.7 million splits, out of the enumeration budget.
    expect(first.method).toBe('montecarlo');
    const forced = mannWhitneyP(a, b, { exactLimit: 3e6 })!;
    expect(forced.method).toBe('exact');
    expect(forced.p).toBeCloseTo(2 / 2_704_156, 12);
    // No permutation of separated samples can be as extreme, so the estimate
    // bottoms out at 1 / (draws + 1) — a conservative floor, not a zero.
    expect(first.p).toBeGreaterThan(forced.p);
    // On overlapping samples the permutation p sits within Monte Carlo error of the exact one, and the seed is live.
    const mild = range(1, 12);
    const shifted = range(4, 15);
    const permutation = mannWhitneyP(mild, shifted, { seed: 11 })!;
    const exact = mannWhitneyP(mild, shifted, { exactLimit: 3e6 })!;
    expect(Math.abs(permutation.p - exact.p)).toBeLessThan(0.02);
    expect(mannWhitneyP(mild, shifted, { seed: 12 })).not.toEqual(permutation);
    expect(permutation.p).not.toBe(1 / 10_001);
  });
});

describe('box plot · group tests', () => {
  it('runs Kruskal–Wallis across the groups and Mann–Whitney against the first one', () => {
    const tests = boxTests(
      [group('A', range(1, 10)), group('B', range(21, 30)), group('C', range(2, 11))],
      0.05,
      42,
    )!;
    expect(tests.reference).toBe('A');
    expect(tests.kruskal!.p).toBeLessThan(1e-3);
    expect(tests.methods).toEqual([null, 'montecarlo', 'montecarlo']);
    // One Holm step doubles the smallest (and only significant) p; the
    // permutation floor 1 / 10001 doubled is still below 0.001.
    expect(tests.adjusted[1]).toBeCloseTo(2 / 10_001, 12);
    expect(tests.adjusted[2]).toBeGreaterThan(0.2);
    expect(tests.stars).toEqual(['', '***', '']);
  });

  it('is exact for small groups and skips groups without observations', () => {
    const tests = boxTests([group('A', [1, 2, 3]), group('B', [4, 5, 6])], 0.05, 42)!;
    expect(tests.methods).toEqual([null, 'exact']);
    expect(tests.adjusted[1]).toBe(0.1);
    expect(tests.stars).toEqual(['', '']);
    expect(boxTests([group('A', [1, 2, 3])], 0.05, 42)).toBeNull();
    const withEmpty = boxTests([group('A', [1, 2]), group('B', []), group('C', [3])], 0.05, 42)!;
    expect(withEmpty.methods).toEqual([null, null, 'exact']);
  });
});

describe('SDK · boxPlotSpecFromStats', () => {
  it('reproduces boxPlotSpec for Tukey summaries and keeps caller-chosen whiskers', () => {
    const groups = [group('a', [1, 2, 3, 4, 5, 100]), group('b', [2, 4, 6, 8])];
    const summaries: BoxSummary[] = groups.map((g) => {
      const box = boxStats(g, BOX_DEFAULTS);
      return {
        name: g.name, q1: box.q1, median: box.median, q3: box.q3,
        whiskerLow: box.min, whiskerHigh: box.max, outliers: box.outliers,
      };
    });
    expect(boxPlotSpecFromStats(summaries, { title: 't' })).toEqual(boxPlotSpec(groups, { title: 't' }));
    const wide = boxPlotSpecFromStats(
      [{ name: 'a', q1: 2, median: 3, q3: 4, whiskerLow: 1, whiskerHigh: 100 }],
      {},
    );
    expect(wide.yDomain![1]).toBeGreaterThan(100);
    expect(wide.xTicksOverride).toEqual([{ pos: 0, label: 'a' }]);
  });
});

// ---- box plot: plugin behaviour ----------------------------------------------

/** Figure Studio host double: the panel specs pushed through addPanel(). */
function figureHost() {
  return {
    getActiveSheetId: () => null,
    createSheet: vi.fn(() => 'sheet-1'),
    addPanel: vi.fn(() => 'panel-1'),
    updateSheet: vi.fn(),
  };
}

type FigureHost = ReturnType<typeof figureHost>;

/** vi.fn() without parameters types its calls as empty tuples; widen them. */
function panelCalls(host: FigureHost): Array<[string, PlotSpec]> {
  return host.addPanel.mock.calls as unknown as Array<[string, PlotSpec]>;
}

function sheetCalls(host: FigureHost): Array<[string, { caption: unknown }]> {
  return host.updateSheet.mock.calls as unknown as Array<[string, { caption: unknown }]>;
}

async function startBox(text: string, canvas?: HTMLCanvasElement) {
  const out = fakeApi();
  const plugin = new BoxPlotPlugin();
  await plugin.init(out.api);
  if (canvas) {
    await plugin.activate?.({
      container: { canvas2d: canvas } as unknown as ContainerCapabilities,
    } as Parameters<NonNullable<Plugin['activate']>>[0]);
  }
  await plugin.loadData?.(new File([text], 'groups.csv'));
  return { plugin, ...out };
}

const published = (id: string): Record<string, string> =>
  Object.fromEntries(getScienceOutputs()[id]!.metrics.map((m) => [m.key, m.value]));

describe('box plot · plugin', () => {
  it('declares the spec parameters with the documented defaults and bilingual labels', async () => {
    const { plugin } = await startBox('A,1\nA,2\nA,3\n');
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('quartileMethod')).toMatchObject({ type: 'select', value: 'type7' });
    expect(pick('whisker')).toMatchObject({ type: 'select', value: '1.5iqr' });
    expect(pick('outlierRule')).toMatchObject({
      type: 'select', value: 'tukey', visibleWhen: { key: 'whisker', in: ['1.5iqr'] },
    });
    expect(pick('test')).toMatchObject({ type: 'select', value: 'kruskal' });
    expect(pick('alpha')).toMatchObject({ type: 'number', value: 0.05 });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    const options = (key: string) => {
      const def = pick(key);
      return def.type === 'select' ? def.options.map((o) => o.value) : [];
    };
    expect(options('quartileMethod')).toEqual(['type7', 'tukey', 'nearest']);
    expect(options('whisker')).toEqual(['1.5iqr', 'minmax', 'percentile']);
    expect(options('test')).toEqual(['none', 'kruskal', 'mannwhitney']);
    for (const def of defs) {
      expect(def.labelI18n?.['zh-CN'], `${def.key} zh`).toBeTruthy();
      expect(def.labelI18n?.['en-US'], `${def.key} en`).toBeTruthy();
      if (def.type === 'select') {
        for (const o of def.options) {
          expect(o.labelI18n?.['zh-CN'], `${def.key}.${o.value} zh`).toBeTruthy();
          expect(o.labelI18n?.['en-US'], `${def.key}.${o.value} en`).toBeTruthy();
        }
      }
    }
  });

  it('applies updates, clamps α and ignores unknown values', async () => {
    const { plugin } = await startBox('A,1\nA,2\nA,3\nB,1\nB,2\nB,3\n');
    plugin.updateParams({
      quartileMethod: 'tukey', whisker: 'percentile', outlierRule: 'farout', test: 'mannwhitney', seed: 2.7, alpha: 99,
    });
    const state = (plugin as unknown as { state: Record<string, unknown> }).state;
    expect(state).toMatchObject({
      quartileMethod: 'tukey', whisker: 'percentile', outlierRule: 'farout', test: 'mannwhitney', seed: 2, alpha: 0.5,
    });
    plugin.updateParams({ quartileMethod: 'mode', whisker: 'iqr', test: 't-test', alpha: -3 });
    expect(state).toMatchObject({
      quartileMethod: 'tukey', whisker: 'percentile', test: 'mannwhitney', alpha: 0.001,
    });
  });

  it('warns on empty data and publishes nothing', async () => {
    const { plugin, exportFile, notify } = await startBox('');
    const id = plugin.manifest.id;
    clearScienceOutputs(id);
    await plugin.loadData?.(new File([''], 'empty.csv'));
    expect(notify).toHaveBeenCalledWith('warning', expect.stringContaining('No valid numeric data'));
    expect(getScienceOutputs()[id]).toBeUndefined();
    plugin.updateParams({ exportCsv: true });
    expect(exportFile).not.toHaveBeenCalled();
  });

  it('publishes each group’s summary, the selected test and the rules behind them', async () => {
    const { plugin } = await startBox(
      'A,1\nA,NA\nA,2\nA,3\nA,4\nA,10\nB,20\nB,21\nB,22\nB,23\nB,24\n',
    );
    const id = plugin.manifest.id;
    let byKey = published(id);
    // A = [1, 2, 3, 4, 10] with one excluded cell: Q3 + 1.5·IQR = 7, so 10 is an outlier.
    expect(Number(byKey['med:A'])).toBeCloseTo(3, 12);
    expect(Number(byKey['q1:A'])).toBeCloseTo(2, 12);
    expect(Number(byKey['q3:A'])).toBeCloseTo(4, 12);
    expect(Number(byKey['iqr:A'])).toBeCloseTo(2, 12);
    expect(Number(byKey['whiskLow:A'])).toBeCloseTo(1, 12);
    expect(Number(byKey['whiskHigh:A'])).toBeCloseTo(4, 12);
    expect(byKey['n:A']).toBe('5');
    expect(byKey['missing:A']).toBe('1');
    expect(byKey.missingTotal).toBe('1');
    expect(byKey['out:A']).toBe('1');
    expect(byKey.outTotal).toBe('1');
    expect(byKey.quartileMethod).toBe('type7');
    expect(byKey.whisker).toBe('1.5iqr');
    expect(byKey.test).toBe('kruskal');
    expect(byKey.seed).toBe('42');
    expect(Number(byKey.alpha)).toBeCloseTo(0.05, 12);
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.kwP).toBeTruthy();
    expect(byKey['p:B']).toBeUndefined();

    plugin.updateParams({ test: 'mannwhitney' });
    const metrics = getScienceOutputs()[id]!.metrics;
    byKey = published(id);
    expect(byKey.kwP).toBeUndefined();
    expect(byKey.test).toBe('mannwhitney');
    // B = [20…24] against A = [1, 2, 3, 4, 10]: U = 0, exact p = 2 / C(10, 5).
    const pB = metrics.find((m) => m.key === 'p:B')!;
    expect(pB.severity).toBe('warn');
    expect(pB.hint).toContain('exact enumeration');
    expect(Number(byKey['p:B'])).toBeCloseTo(2 / 252, 6);

    plugin.updateParams({ test: 'none', whisker: 'minmax' });
    byKey = published(id);
    expect(Object.keys(byKey).some((key) => key.startsWith('kw') || key.startsWith('p:'))).toBe(false);
    expect(Number(byKey['whiskHigh:A'])).toBe(10);
    expect(byKey['out:A']).toBe('0');
    expect(byKey.outTotal).toBe('0');
    await plugin.destroy?.();
    expect(getScienceOutputs()[id]).toBeUndefined();
  });

  it('keeps the conclusions stable across a redraw (no record churn)', async () => {
    const { plugin } = await startBox('A,1\nA,2\nA,3\nB,10\nB,11\nB,12\n');
    const id = plugin.manifest.id;
    const before = getScienceOutputs()[id]!;
    plugin.updateParams({ showOutliers: false });
    plugin.render({ canvas2d: recordingCanvas().canvas } as unknown as ContainerCapabilities);
    const after = getScienceOutputs()[id]!;
    expect(after.seq).toBe(before.seq);
    expect(after.metrics).toEqual(before.metrics);
  });

  it('exports the plotted summaries under the rules of the same payload', async () => {
    const text = [
      ...range(1, 10).map((v) => `A,${v}`),
      'A,20',
      'B,3', 'B,4', 'B,5', 'B,NA',
    ].join('\n');
    const { plugin, exportFile } = await startBox(text);
    plugin.updateParams({ test: 'mannwhitney', exportCsv: true });
    const textOut = await (exportFile.mock.calls[0]![1] as Blob).text();
    const [header, ...rows] = textOut.replace(/^\uFEFF/, '').split('\r\n').map((line) => line.split(','));
    expect(header).toEqual([
      'name', 'whiskerLow', 'q1', 'median', 'q3', 'whiskerHigh', 'iqr', 'n', 'outlierCount', 'missing', 'mean',
      'quartileMethod', 'whisker', 'test', 'omnibusP', 'adjustedP', 'alpha',
    ]);
    expect(rows.map((r) => r[0])).toEqual(['A', 'B']);
    const a = rows[0]!;
    const b = rows[1]!;
    expect(a.slice(1, 10).map(Number)).toEqual([1, 3.5, 6, 8.5, 10, 5, 11, 1, 0]);
    expect(Number(a[10])).toBeCloseTo(75 / 11, 6);
    expect(a.slice(11)).toEqual(['type7', '1.5iqr', 'mannwhitney', '', '', '0.05']);
    expect(b.slice(1, 11).map(Number)).toEqual([3, 3.5, 4, 4.5, 5, 1, 3, 0, 1, 4]);
    expect(Number(b[15])).toBeCloseTo(boxTests(parseBoxGroups(text), 0.05, 42)!.adjusted[1]!, 6);
    // The export follows a rule change submitted in the same payload.
    plugin.updateParams({ whisker: 'minmax', test: 'kruskal', exportCsv: true });
    const rows2 = (await (exportFile.mock.calls[1]![1] as Blob).text())
      .replace(/^\uFEFF/, '')
      .split('\r\n')
      .map((line) => line.split(','));
    expect(rows2[0]).toEqual(header);
    expect(rows2[1]!.slice(1, 11).map(Number)).toEqual([1, 3.5, 6, 8.5, 20, 5, 11, 0, 0, 75 / 11]);
    expect(rows2[1]!.slice(11, 16)).toEqual(['type7', 'minmax', 'kruskal', expect.any(String), '']);
  });

  it('pushes a vector panel built from the plugin’s own summaries', async () => {
    const host = figureHost();
    setFigureSheetHost(host);
    try {
      const { plugin } = await startBox(
        [...range(1, 10).map((v) => `A,${v}`), ...range(2, 11).map((v) => `B,${v}`)].join('\n'),
      );
      plugin.updateParams({ quartileMethod: 'tukey', sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(1));
      const spec = panelCalls(host)[0]![1];
      const outline = spec.series.find((s) => s.name === 'A · box')!;
      // Tukey hinges of 1…10; the SDK default (type 7) would give 3.25 / 7.75.
      expect([...new Set(outline.points?.map((p) => p.y))].sort((x, y) => x - y)).toEqual([3, 8]);
      expect(spec.xTicksOverride).toEqual([
        { pos: 0, label: 'A' }, { pos: 1, label: 'B' },
      ]);
      expect(String(sheetCalls(host)[0]![1].caption)).toContain('Tukey hinges');
    } finally {
      setFigureSheetHost(null);
    }
  });

  it('draws every rule combination and annotates n and the excluded cells', async () => {
    const rec = recordingCanvas();
    const text = [
      ...range(1, 4).map(() => 'A,7'), 'A,7', 'A,NA',
      ...range(1, 10).map((v) => `B,${v}`), 'B,20', 'B,NA',
      'C,100', 'C,2',
    ].join('\n');
    const { plugin } = await startBox(text, rec.canvas);
    for (const quartileMethod of ['type7', 'tukey', 'nearest']) {
      for (const whisker of ['1.5iqr', 'minmax', 'percentile']) {
        for (const outlierRule of ['tukey', 'farout']) {
          for (const test of ['none', 'kruskal', 'mannwhitney']) {
            plugin.updateParams({ quartileMethod, whisker, outlierRule, test, showMean: true, showOutliers: true });
            plugin.updateParams({ showMean: false, showOutliers: false, test: 'none' });
          }
        }
      }
    }
    // The recording canvas accumulates every draw: read the final frame only.
    const before = rec.texts.length;
    plugin.updateParams({ showOutliers: true, test: 'mannwhitney' });
    const labels = rec.texts.slice(before).map((call) => String(call[0]));
    expect(labels.filter((label) => /^n=\d/.test(label))).toEqual(['n=5 ·1 NA', 'n=11 ·1 NA', 'n=2']);
    expect(labels.some((label) => label.includes('Mann–Whitney'))).toBe(true);
  });
});

// ---- bubble chart (PDF 003) ---------------------------------------------------

const BUBBLE_MODEL: BubbleModel = {
  sizeEncoding: 'area',
  sizeScale: 'linear',
  maxRadius: 30,
  colorScale: 'auto',
  opacity: 0.6,
  jitter: 0,
  seed: 42,
};

const row = (index: number, x: number, y: number, size: number, extra: { c?: number; group?: string } = {}): Bubble => ({
  index, x, y, size, ...extra,
});

const mark = (index: number, x: number, y: number, radius: number): BubbleMark => ({
  index, x, y, size: radius, radius, level: 1, drawn: true, note: '', fourth: '', color: '#2dd4bf', dx: 0, dy: 0,
});

describe('bubble chart · parsing and size encoding', () => {
  it('reads x y size rows, skips headers and comments, and keeps the 4th column semantics', () => {
    const bubbles = parseBubbles('x y size\n1 2 3\n4 5 6 cat\n7,8,9,4\n# note\n');
    expect(bubbles.map((b) => [b.index, b.x, b.y, b.size])).toEqual([
      [0, 1, 2, 3],
      [1, 4, 5, 6],
      [2, 7, 8, 9],
    ]);
    expect(bubbles[1]!.group).toBe('cat');
    expect(bubbles[2]!.c).toBe(4);
    expect(bubbles[0]!.c).toBeUndefined();
  });

  it('maps area — not radius — proportionally to the value by default', () => {
    const [big, small] = layoutBubbles([row(0, 0, 0, 100), row(1, 1, 1, 25)], BUBBLE_MODEL);
    expect(big!.radius).toBeCloseTo(30, 12);
    expect(small!.radius).toBeCloseTo(15, 12);
    // π r² keeps the ratio of the values: relative error < 1 %.
    const areaRatio = big!.radius ** 2 / small!.radius ** 2;
    expect(Math.abs(areaRatio - 4) / 4).toBeLessThan(0.01);
    // The radius encoding makes areas grow with the square: 16×, the distortion the model exposes.
    const [biasedBig, biasedSmall] = layoutBubbles(
      [row(0, 0, 0, 100), row(1, 1, 1, 25)],
      { ...BUBBLE_MODEL, sizeEncoding: 'radius' },
    );
    expect(biasedBig!.radius ** 2 / biasedSmall!.radius ** 2).toBeCloseTo(16, 6);
    expect(bubbleRadius(0, 10, BUBBLE_MODEL)).toBe(0);
  });

  it('square-root and log scales are not linear in the value', () => {
    const sqrt = layoutBubbles(
      [row(0, 0, 0, 16), row(1, 1, 1, 4)],
      { ...BUBBLE_MODEL, sizeScale: 'sqrt' },
    );
    expect(sqrt[0]!.radius / sqrt[1]!.radius).toBeCloseTo(Math.SQRT2, 12);
    const logRadius = layoutBubbles(
      [10, 100, 1000].map((v, i) => row(i, i, 0, v)),
      { ...BUBBLE_MODEL, sizeScale: 'log', sizeEncoding: 'radius' },
    );
    // Logarithmic spacing: the steps are even in log-space.
    expect(logRadius[2]!.radius - logRadius[1]!.radius).toBeCloseTo(
      logRadius[1]!.radius - logRadius[0]!.radius,
      9,
    );
    // The scale itself is not the identity: transformSize('sqrt') squares back.
    expect(transformSize(36, 'sqrt')).toBe(6);
    expect(transformSize(Math.E, 'log')).toBeCloseTo(1, 12);
    expect(transformSize(-1, 'sqrt')).toBeNaN();
    expect(transformSize(0, 'log')).toBeNaN();
  });

  it('reports zero and negative sizes instead of clamping them', () => {
    const marks = layoutBubbles(
      [row(0, 0, 0, 0), row(1, 0, 0, -5), row(2, 0, 0, 4)],
      BUBBLE_MODEL,
    );
    expect(marks.map((m) => [m.drawn, m.radius, m.note])).toEqual([
      [false, 0, 'zero size'],
      [false, 0, 'negative size'],
      [true, 30, ''],
    ]);
    const logMarks = layoutBubbles([row(0, 0, 0, 0), row(1, 0, 0, 5)], { ...BUBBLE_MODEL, sizeScale: 'log' });
    // A zero cell is reported as such whatever the scale; the log scale then has no magnitude for it.
    expect(logMarks[0]!.drawn).toBe(false);
    expect(logMarks[1]!.drawn).toBe(true);
  });

  it('jitter is seeded and reproducible bubble by bubble', () => {
    const rows = [row(0, 0, 0, 1), row(1, 5, 5, 4), row(2, 9, 2, 9)];
    const first = layoutBubbles(rows, { ...BUBBLE_MODEL, jitter: 0.5, seed: 42 });
    const again = layoutBubbles(rows, { ...BUBBLE_MODEL, jitter: 0.5, seed: 42 });
    expect(first.map((m) => [m.dx, m.dy])).toEqual(again.map((m) => [m.dx, m.dy]));
    expect(first.some((m) => m.dx !== 0 || m.dy !== 0)).toBe(true);
    expect(Math.max(...first.map((m) => Math.abs(m.dx)))).toBeLessThanOrEqual(15 + 1e-12);
    expect(layoutBubbles(rows, { ...BUBBLE_MODEL, jitter: 0.5, seed: 7 }).map((m) => m.dx)).not.toEqual(
      first.map((m) => m.dx),
    );
    expect(layoutBubbles(rows, BUBBLE_MODEL).every((m) => m.dx === 0 && m.dy === 0)).toBe(true);
  });
});

describe('bubble chart · colour semantics and overlap diagnostics', () => {
  it('switches between a continuous ramp, categories and one solid colour', () => {
    const numeric = [row(0, 0, 0, 1, { c: 1 }), row(1, 0, 0, 1, { c: 3 }), row(2, 0, 0, 1, { c: 2 })];
    const ramp = resolveColors(numeric, 'auto');
    expect(ramp.kind).toBe('continuous');
    expect([ramp.min, ramp.max]).toEqual([1, 3]);
    expect(ramp.colorOf(numeric[0]!)).not.toBe(ramp.colorOf(numeric[1]!));
    const text = [row(0, 0, 0, 1, { group: 'a' }), row(1, 0, 0, 1, { group: 'b' }), row(2, 0, 0, 1, { group: 'a' })];
    const categories = resolveColors(text, 'auto');
    expect(categories.kind).toBe('categorical');
    expect(categories.categories.map((c) => [c.name, c.count])).toEqual([['a', 2], ['b', 1]]);
    expect(categories.colorOf(text[2]!)).toBe(categories.categories[0]!.color);
    expect(resolveColors([row(0, 0, 0, 1, { c: 5 })], 'categorical').kind).toBe('categorical');
    expect(resolveColors([row(0, 0, 0, 1)], 'solid').kind).toBe('solid');
  });

  it('counts intersecting pairs and fully hidden bubbles deterministically', () => {
    expect(overlapDiagnostics([mark(0, 5, 5, 10), mark(1, 5, 5, 10)])).toEqual({ pairs: 1, touching: 2, hidden: 0 });
    expect(overlapDiagnostics([mark(0, 5, 5, 10), mark(1, 5, 5, 20)])).toEqual({ pairs: 1, touching: 2, hidden: 1 });
    expect(overlapDiagnostics([mark(0, 0, 5, 10), mark(1, 100, 5, 10)])).toEqual({ pairs: 0, touching: 0, hidden: 0 });
    expect(overlapDiagnostics([mark(0, 5, 5, 10)])).toEqual({ pairs: 0, touching: 0, hidden: 0 });
    // The same layout gives the same report on a rerun. The reference frame
    // spreads the extremes over its full side, so overlap depends on the
    // spacing relative to the frame, not on the absolute data units.
    const rows = [row(0, 0, 0, 100), row(1, 0.0005, 0, 100), row(2, 0.01, 0, 100)];
    const once = overlapDiagnostics(layoutBubbles(rows, BUBBLE_MODEL));
    expect(overlapDiagnostics(layoutBubbles(rows, BUBBLE_MODEL))).toEqual(once);
    expect(once.pairs).toBe(1);
    expect(once.touching).toBe(2);
  });
});

async function startBubble(text: string, canvas?: HTMLCanvasElement) {
  const out = fakeApi();
  const plugin = new BubbleChartPlugin();
  await plugin.init(out.api);
  if (canvas) {
    await plugin.activate?.({
      container: { canvas2d: canvas } as unknown as ContainerCapabilities,
    } as Parameters<NonNullable<Plugin['activate']>>[0]);
  }
  await plugin.loadData?.(new File([text], 'bubbles.csv'));
  return { plugin, ...out };
}

describe('bubble chart · plugin', () => {
  it('declares the spec parameters with the documented defaults and bilingual labels', async () => {
    const { plugin } = await startBubble('1 2 3\n');
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('sizeEncoding')).toMatchObject({ type: 'select', value: 'area' });
    expect(pick('sizeScale')).toMatchObject({ type: 'select', value: 'linear' });
    expect(pick('colorScale')).toMatchObject({ type: 'select', value: 'auto' });
    expect(pick('jitter')).toMatchObject({ type: 'range', value: 0 });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    expect(pick('maxSize')).toMatchObject({ type: 'range', value: 30 });
    const options = (key: string) => {
      const def = pick(key);
      return def.type === 'select' ? def.options.map((o) => o.value) : [];
    };
    expect(options('sizeEncoding')).toEqual(['area', 'radius']);
    expect(options('sizeScale')).toEqual(['linear', 'sqrt', 'log']);
    expect(options('colorScale')).toEqual(['auto', 'continuous', 'categorical', 'solid']);
    for (const def of defs) {
      expect(def.labelI18n?.['zh-CN'], `${def.key} zh`).toBeTruthy();
      expect(def.labelI18n?.['en-US'], `${def.key} en`).toBeTruthy();
      if (def.type === 'select') {
        for (const o of def.options) {
          expect(o.labelI18n?.['zh-CN'], `${def.key}.${o.value} zh`).toBeTruthy();
          expect(o.labelI18n?.['en-US'], `${def.key}.${o.value} en`).toBeTruthy();
        }
      }
    }
  });

  it('applies updates, clamps the numeric ranges and accepts the legacy colorBy key', async () => {
    const { plugin } = await startBubble('1 2 3\n');
    plugin.updateParams({
      sizeEncoding: 'radius', sizeScale: 'log', maxSize: 99, opacity: 0, jitter: 9, seed: 4.9, labels: 'index',
    });
    const state = (plugin as unknown as { state: Record<string, unknown> }).state;
    expect(state).toMatchObject({
      sizeEncoding: 'radius', sizeScale: 'log', maxRadius: 60, opacity: 0.1, jitter: 1, seed: 4, labels: 'index',
    });
    plugin.updateParams({ colorBy: 'solid' });
    expect(state.colorScale).toBe('solid');
    // An out-of-range value clamps to the control's bounds; an unknown option is ignored.
    plugin.updateParams({ colorScale: 'rainbow', maxSize: 2 });
    expect(state).toMatchObject({ colorScale: 'solid', maxRadius: 5 });
  });

  it('warns on empty data, publishes nothing and refuses the export', async () => {
    const { plugin, exportFile, notify } = await startBubble('x y size\n');
    const id = plugin.manifest.id;
    clearScienceOutputs(id);
    await plugin.loadData?.(new File([''], 'empty.csv'));
    expect(notify).toHaveBeenCalledWith('warning', expect.stringContaining('No valid bubble data'));
    expect(getScienceOutputs()[id]).toBeUndefined();
    plugin.updateParams({ exportCsv: true });
    expect(exportFile).not.toHaveBeenCalled();
  });

  it('publishes the size model, the diagnostics, the colour legend and the fingerprint', async () => {
    const { plugin } = await startBubble('1 2 4 a\n2 3 0 a\n3 4 9 b\n');
    const id = plugin.manifest.id;
    const byKey = published(id);
    expect(byKey.pointCount).toBe('3');
    expect(byKey.drawn).toBe('2');
    expect(byKey.rejected).toBe('1');
    expect(Number(byKey.sizeMin)).toBe(0);
    expect(Number(byKey.sizeMax)).toBe(9);
    expect(byKey.sizeEncoding).toBe('area');
    expect(byKey.sizeScale).toBe('linear');
    expect(byKey.overlapPairs).toBe('0');
    expect(byKey.hidden).toBe('0');
    expect(byKey.colorKind).toBe('categorical');
    expect(byKey['cat:a']).toBe('2');
    expect(byKey['cat:b']).toBe('1');
    expect(byKey.seed).toBe('42');
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
    const metrics = getScienceOutputs()[id]!.metrics;
    expect(metrics.find((m) => m.key === 'rejected')!.severity).toBe('warn');
    expect(metrics.find((m) => m.key === 'sizeEncoding')!.severity).toBe('info');
    plugin.updateParams({ sizeEncoding: 'radius' });
    expect(getScienceOutputs()[id]!.metrics.find((m) => m.key === 'sizeEncoding')!.severity).toBe('warn');
  });

  it('exports exactly the laid-out bubbles, radii and areas included', async () => {
    const text = '1 2 4\n2 3 9\n3 4 0\n';
    const { plugin, exportFile } = await startBubble(text);
    plugin.updateParams({ exportCsv: true });
    const textOut = await (exportFile.mock.calls[0]![1] as Blob).text();
    const [header, ...rows] = textOut.replace(/^\uFEFF/, '').split('\r\n').map((line) => line.split(','));
    expect(header).toEqual([
      'row', 'x', 'y', 'size', 'fourth', 'drawn', 'note', 'level', 'radiusPx', 'areaPx2', 'jitterX', 'jitterY', 'color',
    ]);
    const marks = layoutBubbles(parseBubbles(text), BUBBLE_MODEL);
    rows.forEach((cells, i) => {
      const m = marks[i]!;
      expect(Number(cells[8])).toBeCloseTo(m.radius, 9);
      expect(Number(cells[9])).toBeCloseTo(Math.PI * m.radius * m.radius, 9);
      expect(cells[5]).toBe(m.drawn ? 'yes' : 'no');
      expect(cells[6]).toBe(m.note);
    });
    expect(rows[2]!.slice(5, 7)).toEqual(['no', 'zero size']);
  });

  it('exports true-size circles in the Figure Studio panel', async () => {
    const host = figureHost();
    setFigureSheetHost(host);
    try {
      const { plugin } = await startBubble('0 0 1\n1 1 4\n2 2 9\n');
      plugin.updateParams({ sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(1));
      const spec = panelCalls(host)[0]![1];
      expect(spec.series).toHaveLength(3);
      const geometry = plotGeometry(spec);
      const sx = geometry.plotW / (geometry.xDom[1] - geometry.xDom[0]);
      const sy = geometry.plotH / (geometry.yDom[1] - geometry.yDom[0]);
      const extents = spec.series.map((series) => {
        const xs = series.points!.map((p) => p.x);
        const ys = series.points!.map((p) => p.y);
        return [(Math.max(...xs) - Math.min(...xs)) * sx, (Math.max(...ys) - Math.min(...ys)) * sy];
      });
      const largest = extents.reduce((best, e) => (e[0]! > best[0]! ? e : best), extents[0]!);
      // The largest bubble has radius 30: its outline spans 60 px in both axes.
      expect(largest[0]!).toBeCloseTo(60, 0);
      expect(Math.abs(largest[0]! - largest[1]!)).toBeLessThan(0.5);
      expect(extents.every((e) => e[0]! <= 60 + 1e-6 && e[1]! <= 60 + 1e-6)).toBe(true);
      expect(String(sheetCalls(host)[0]![1].caption)).toContain('area');
    } finally {
      setFigureSheetHost(null);
    }
  });

  it('draws the bubbles, jitter, legends and tooltip frame without throwing', async () => {
    const rec = recordingCanvas();
    const { plugin } = await startBubble(
      ['0 0 1\n1 1 4 b\n2 2 9 b\n3 1 16 c\n', '4 2 -2 c\n'].join(''),
      rec.canvas,
    );
    for (const labels of ['none', 'index', 'size']) {
      for (const sizeScale of ['linear', 'sqrt', 'log']) {
        for (const colorScale of ['auto', 'continuous', 'categorical', 'solid']) {
          plugin.updateParams({ labels, sizeScale, colorScale, jitter: 0.4, sizeEncoding: 'radius' });
          plugin.render({ canvas2d: rec.canvas } as unknown as ContainerCapabilities);
        }
      }
    }
    const texts = rec.texts.map((call) => String(call[0]));
    expect(texts.some((text) => text.startsWith('radius ∝ size'))).toBe(true);
    expect(texts.some((text) => /overlap \d+ pairs/.test(text))).toBe(true);
  });
});

// ---- contour plot (PDF 004) ---------------------------------------------------

const gridOf = (rows: number, cols: number, f: (i: number, j: number) => number): number[][] =>
  Array.from({ length: rows }, (_, j) => Array.from({ length: cols }, (_, i) => f(i, j)));

describe('contour · grid validation and levels', () => {
  it('accepts rectilinear coordinates and missing markers, rejects garbage', () => {
    const grid = normalizeContourGrid({ values: [[0, 1], [2, null]], x: [0, 1], y: [0, 2] });
    expect(grid.x).toEqual([0, 1]);
    expect(grid.y).toEqual([0, 2]);
    expect(Number.isNaN(grid.values[1]![1]!)).toBe(true);
    // Missing markers become NaN; a non-numeric token invalidates the grid.
    expect(Number.isNaN(normalizeGrid([[1, 'NA'], ['', 3]])[1]![0]!)).toBe(true);
    expect(normalizeGrid([[1, 'x']])).toEqual([]);
    expect(normalizeGrid([[1, Infinity]])).toEqual([]);
    // Coordinates whose length does not match are dropped.
    expect(normalizeContourGrid({ values: [[1, 2]], x: [0] }).x).toBeUndefined();
    expect(parseLevels('0.5, 2, abc, 0.5; -1')).toEqual([-1, 0.5, 2]);
  });

  it('reports regular spacing, extremes and missing cells', () => {
    const report = analyseGrid({ values: gridOf(3, 4, (i, j) => i + 10 * j) });
    expect([report.cols, report.rows, report.cells]).toEqual([4, 3, 6]);
    expect([report.low.x, report.low.y, report.low.value]).toEqual([0, 0, 0]);
    expect([report.high.x, report.high.y, report.high.value]).toEqual([3, 2, 23]);
    expect([report.xRegular, report.yRegular, report.missingCells, report.maskedCells]).toEqual([true, true, 0, 0]);
    const irregular = analyseGrid({ values: [[0, 1, 2], [3, 4, 5]], x: [0, 1, 3], y: [0, 2] });
    expect(irregular.xRegular).toBe(false);
    expect(irregular.yRegular).toBe(true);
    const holed = analyseGrid({ values: [[0, 1], [2, Number.NaN]] });
    expect([holed.missingCells, holed.maskedCells]).toEqual([1, 1]);
    expect(axisValue([0, 1, 3], 0.5)).toBeCloseTo(0.5, 12);
    expect(axisValue([0, 1, 3], 1.5)).toBeCloseTo(2, 12);
  });
});

describe('contour · interpolation and tracing', () => {
  it('places crossings by value, by nearest node or with a cubic Hermite', () => {
    expect(crossingParameter(1, 9, 5, 'linear')).toBeCloseTo(0.5, 12);
    expect(crossingParameter(1, 9, 4, 'nearest')).toBe(0);
    expect(crossingParameter(1, 9, 7, 'nearest')).toBe(1);
    // An affine edge has equal end slopes, so Hermite reduces to the linear root.
    expect(crossingParameter(1, 9, 5, 'cubic', 8, 8)).toBeCloseTo(0.5, 9);
    expect(crossingParameter(1, 9, 5, 'cubic', 0, 0)).toBeCloseTo(0.5, 9);
    // Zero slopes make an S-curve: it starts flat, so a low level is crossed
    // later than the straight line would cross it.
    expect(crossingParameter(1, 9, 2, 'cubic', 0, 0)).toBeGreaterThan(crossingParameter(1, 9, 2, 'linear'));
  });

  it('reproduces an affine field exactly with every linear crossing', () => {
    const values = gridOf(21, 21, (i, j) => 2 * i + 3 * j);
    const level = traceContours({ values }, { levels: [20.5] }).levels[0]!;
    expect(level.skipped).toBe(false);
    expect(level.segments).toBeGreaterThan(0);
    for (const path of level.paths) {
      for (const p of path.points) {
        expect(Math.abs(2 * p.x + 3 * p.y - 20.5)).toBeLessThan(1e-9);
      }
    }
    // A straight line across the grid: open, ending on the border.
    expect(level.paths.every((path) => !path.closed)).toBe(true);
  });

  it('keeps analytic contours within one grid step of z = sin x cos y', () => {
    const n = 51;
    const h = (2 * Math.PI) / (n - 1);
    const values = gridOf(n, n, (i, j) => Math.sin(i * h) * Math.cos(j * h));
    for (const level of [-0.3, 0.3]) {
      const traced = traceContours({ values }, { levels: [level] });
      expect(traced.levels[0]!.paths.length).toBeGreaterThan(0);
      for (const path of traced.levels[0]!.paths) {
        for (const p of path.points) {
          // |∇f| ≤ 1, so a residual below h places the point within one cell.
          const residual = Math.abs(Math.sin(p.x * h) * Math.cos(p.y * h) - level);
          expect(residual).toBeLessThan(h * 1.01);
        }
      }
    }
  });

  it('separates closed contours from open ones', () => {
    // A Gaussian bump fully inside the grid: one closed ring.
    const bump = gridOf(41, 41, (i, j) => Math.exp(-((i - 20) ** 2 + (j - 20) ** 2) / 50));
    const ring = traceContours({ values: bump }, { levels: [0.5] }).levels[0]!;
    expect([ring.paths.length, ring.paths[0]!.closed]).toEqual([1, true]);
    // A monotone ramp: one open line from border to border.
    const ramp = gridOf(41, 41, (i) => i);
    const line = traceContours({ values: ramp }, { levels: [20.5] }).levels[0]!;
    expect([line.paths.length, line.paths[0]!.closed]).toEqual([1, false]);
  });

  it('cuts the contour at missing cells unless they are filled in', () => {
    const holed = gridOf(5, 5, (i, j) => i + j);
    holed[2]![2] = Number.NaN;
    const cut = traceContours({ values: holed }, { levels: [4.5], clipToDomain: true });
    const filled = traceContours({ values: holed }, { levels: [4.5], clipToDomain: false });
    expect(cut.filledCells).toBe(0);
    expect(filled.filledCells).toBe(4);
    expect(cut.levels[0]!.segments).toBeGreaterThan(0);
    expect(filled.levels[0]!.segments).toBeGreaterThan(cut.levels[0]!.segments);
  });

  it('skips levels outside the data range and is deterministic', () => {
    const values = gridOf(11, 11, (i, j) => i - j);
    const traced = traceContours({ values }, { levels: [-50, 0.5, 50] });
    expect(traced.levels.map((level) => level.skipped)).toEqual([true, false, true]);
    expect(traced.levels[1]!.paths.length).toBeGreaterThan(0);
    expect(traceContours({ values }, { levels: [0.5] })).toEqual(traceContours({ values }, { levels: [0.5] }));
    // A count without an explicit list places levels strictly inside [−10, 10].
    const counted = traceContours({ values }, { count: 3 });
    expect(counted.levels.map((level) => level.level)).toEqual([-5, 0, 5]);
  });
});

async function startContour(parsed: unknown) {
  const out = fakeApi();
  const plugin = new ContourPlugin();
  await plugin.init(out.api);
  await plugin.loadData?.(new File([JSON.stringify(parsed)], 'grid.json'));
  return { plugin, ...out };
}

describe('contour · plugin', () => {
  it('declares the spec parameters with the documented defaults and bilingual labels', async () => {
    const { plugin } = await startContour([[0, 1], [2, 3]]);
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('levels')).toMatchObject({ type: 'range', value: 10 });
    expect(pick('interpolation')).toMatchObject({ type: 'select', value: 'linear' });
    expect(pick('clipToDomain')).toMatchObject({ type: 'checkbox', value: true });
    expect(pick('gridRegular')).toMatchObject({ type: 'checkbox', value: true });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    const options = (key: string) => {
      const def = pick(key);
      return def.type === 'select' ? def.options.map((o) => o.value) : [];
    };
    expect(options('interpolation')).toEqual(['linear', 'cubic', 'nearest']);
    for (const def of defs) {
      expect(def.labelI18n?.['zh-CN'], `${def.key} zh`).toBeTruthy();
      expect(def.labelI18n?.['en-US'], `${def.key} en`).toBeTruthy();
    }
  });

  it('publishes the mesh, extremes, topology and levels', async () => {
    const bump = gridOf(21, 21, (i, j) => Math.exp(-((i - 10) ** 2 + (j - 10) ** 2) / 20));
    const { plugin } = await startContour(bump);
    const byKey = published(plugin.manifest.id);
    expect(byKey.gridSize).toBe('21×21');
    expect(Number(byKey.zMin)).toBeCloseTo(Math.exp(-10), 6);
    expect(Number(byKey.zMax)).toBeCloseTo(1, 12);
    expect(Number(byKey.closedContours)).toBeGreaterThan(0);
    expect(byKey.interpolation).toBe('linear');
    expect(byKey.gridRegular).toBe('regular');
    expect(byKey.seed).toBe('42');
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
    plugin.updateParams({ levelList: '0.5, 99' });
    const after = published(plugin.manifest.id);
    expect(after.levelsUsed).toBe('0.5');
    expect(after.skippedLevels).toBe('1');
    expect(getScienceOutputs()[plugin.manifest.id]!.metrics.find((m) => m.key === 'skippedLevels')!.severity).toBe('warn');
    await plugin.destroy?.();
    expect(getScienceOutputs()[plugin.manifest.id]).toBeUndefined();
  });

  it('exports the node table and refuses it before data', async () => {
    const { plugin, exportFile } = await startContour([[0, 1], [2, null]]);
    plugin.updateParams({ exportCsv: true });
    const lines = (await (exportFile.mock.calls[0]![1] as Blob).text())
      .replace(/^\uFEFF/, '')
      .split('\r\n');
    expect(lines[0]).toBe('i,j,x,y,value');
    expect(lines.slice(1)).toEqual(['0,0,0,0,0', '1,0,1,0,1', '0,1,0,1,2', '1,1,1,1,']);
    const fresh = new ContourPlugin();
    const api = fakeApi();
    await fresh.init(api.api);
    fresh.updateParams({ exportCsv: true });
    expect(api.exportFile).not.toHaveBeenCalled();
    expect(api.notify).toHaveBeenCalledWith('warning', expect.any(String));
  });

  it('pushes the field and the traced contours into the Figure Studio panel', async () => {
    const host = figureHost();
    setFigureSheetHost(host);
    try {
      const bump = gridOf(21, 21, (i, j) => Math.exp(-((i - 10) ** 2 + (j - 10) ** 2) / 20));
      const { plugin } = await startContour(bump);
      plugin.updateParams({ levelList: '0.5', sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(1));
      const spec = panelCalls(host)[0]![1];
      expect(spec.series[0]!.kind).toBe('field');
      const lines = spec.series.filter((s) => s.kind === 'line');
      expect(lines).toHaveLength(1);
      const points = lines[0]!.points!;
      // Row 0 sits at the top: the panel flips the row index into y.
      expect(Math.min(...points.map((p) => p.y))).toBeGreaterThanOrEqual(0);
      expect(Math.max(...points.map((p) => p.y))).toBeLessThanOrEqual(20);
      // The ring closes.
      expect(points[0]).toEqual(points[points.length - 1]);
      expect(String(sheetCalls(host)[0]![1].caption)).toContain('linear interpolation');
    } finally {
      setFigureSheetHost(null);
    }
  });
});

// ---- error band (PDF 005) -----------------------------------------------------

const BAND_MODEL: BandModel = { errorKind: 'ci', method: 'analytic', bootstrapN: 1000, alpha: 0.05, seed: 42 };

/** Standard-normal draw from a seeded generator (Box–Muller). */
function normalDraw(rng: () => number): number {
  const radius = Math.sqrt(-2 * Math.log(Math.max(rng(), 1e-12)));
  return radius * Math.cos(2 * Math.PI * rng());
}

describe('error band · analytic widths and coverage', () => {
  it('matches the closed forms for SD, SE, CI and prediction widths', () => {
    const values = [1, 2, 3, 4, 5];
    const sd = Math.sqrt(2.5);
    const t = 2.7764451051977987;
    expect(analyticHalfWidth(values, 'sd', 0.05)).toBeCloseTo(sd, 12);
    expect(analyticHalfWidth(values, 'se', 0.05)).toBeCloseTo(sd / Math.sqrt(5), 12);
    expect(analyticHalfWidth(values, 'ci', 0.05)).toBeCloseTo((t * sd) / Math.sqrt(5), 9);
    expect(analyticHalfWidth(values, 'prediction', 0.05)).toBeCloseTo(t * sd * Math.sqrt(1 + 1 / 5), 9);
    expect(analyticHalfWidth([4], 'ci', 0.05)).toBeNaN();
  });

  it('the analytic CI covers the true mean about 95% of the time', () => {
    // Spec 005 验证: the nominal 95% interval, checked on simulated normal samples.
    const rng = mulberry32(20241213);
    let covered = 0;
    const reps = 500;
    for (let r = 0; r < reps; r += 1) {
      const values = Array.from({ length: 10 }, () => normalDraw(rng));
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      if (Math.abs(mean) <= analyticHalfWidth(values, 'ci', 0.05)) covered += 1;
    }
    expect(Math.abs(covered / reps - 0.95)).toBeLessThan(0.03);
  });

  it('the prediction interval covers a new observation about 95% of the time', () => {
    const rng = mulberry32(7);
    let covered = 0;
    const reps = 500;
    for (let r = 0; r < reps; r += 1) {
      const values = Array.from({ length: 10 }, () => normalDraw(rng));
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      const next = normalDraw(rng);
      if (Math.abs(next - mean) <= analyticHalfWidth(values, 'prediction', 0.05)) covered += 1;
    }
    expect(Math.abs(covered / reps - 0.95)).toBeLessThan(0.03);
  });

  it('the bootstrap stays within 5% of the analytic interval and is seeded', () => {
    const values = Array.from({ length: 20 }, (_, i) => Math.sin(i) + i * 0.05);
    const analytic = analyticHalfWidth(values, 'ci', 0.05);
    const model = { ...BAND_MODEL, method: 'bootstrap' as const, bootstrapN: 2000 };
    const first = bandEndpoints(values, model, mulberry32(11));
    expect(first.fallback).toBe(false);
    expect(Math.abs((first.hi - first.lo) / 2 - analytic) / analytic).toBeLessThan(0.05);
    expect(bandEndpoints(values, model, mulberry32(11))).toEqual(first);
    expect(bandEndpoints(values, model, mulberry32(12))).not.toEqual(first);
  });

  it('falls back to the analytic band when the bootstrap cannot run', () => {
    const values = [1, 2, 3, 4, 5];
    const boot = bandEndpoints(values, { ...BAND_MODEL, method: 'bootstrap', bootstrapN: 0 }, mulberry32(1));
    expect(boot.fallback).toBe(true);
    expect(boot.lo).toBeCloseTo(3 - analyticHalfWidth(values, 'ci', 0.05), 12);
  });
});

describe('error band · parsing and band computation', () => {
  it('keeps the legacy given-band formats', () => {
    expect(parseBandData('x,y,err\n0,1,0.2\n1,2,0.3\n')[0]).toEqual({ x: 0, y: 1, lo: 0.8, hi: 1.2 });
    const given = parseBandSamples('x,y,lo,hi\n5,10,8,12\n');
    expect(given.source).toBe('given');
    expect(given.samples[0]).toEqual({ x: 5, values: [10], given: { lo: 8, hi: 12 } });
  });

  it('treats repeated x values as replicates and derives the band from them', () => {
    const parsed = parseBandSamples('0,1\n0,3\n1,2\n1,4\n2,5\n2,7\n');
    expect(parsed.source).toBe('replicates');
    expect(parsed.samples).toEqual([
      { x: 0, values: [1, 3] },
      { x: 1, values: [2, 4] },
      { x: 2, values: [5, 7] },
    ]);
    const band = computeBands(parsed.samples, BAND_MODEL);
    expect(band.points.map((p) => p.n)).toEqual([2, 2, 2]);
    expect(band.points[0]!.y).toBe(2);
    expect(band.points[0]!.lo).toBeLessThan(2);
    expect(band.points[0]!.hi).toBeGreaterThan(2);
    expect(band.coverage).toBe(1);
    // A rerun with the same seed reproduces the bands bit for bit.
    expect(computeBands(parsed.samples, { ...BAND_MODEL, method: 'bootstrap', bootstrapN: 500 })).toEqual(
      computeBands(parsed.samples, { ...BAND_MODEL, method: 'bootstrap', bootstrapN: 500 }),
    );
  });

  it('counts points without a band and skips malformed rows', () => {
    const parsed = parseBandSamples('0,1\n0,3\n1,7\n');
    const band = computeBands(parsed.samples, BAND_MODEL);
    expect(band.uncovered).toBe(1);
    expect(band.points[1]).toMatchObject({ x: 1, lo: 7, hi: 7, n: 1 });
    expect(band.coverage).toBe(1); // the two observations at x = 0 are inside their band
    expect(parseBandSamples('x,y\nbad\n0,1\n0,2\n').samples).toEqual([{ x: 0, values: [1, 2] }]);
    expect(parseBandSamples('').samples).toEqual([]);
  });
});

async function startBand(text: string) {
  const out = fakeApi();
  const plugin = new ErrorBandPlugin();
  await plugin.init(out.api);
  await plugin.loadData?.(new File([text], 'band.csv'));
  return { plugin, ...out };
}

describe('error band · plugin', () => {
  it('declares the spec parameters with the documented defaults and bilingual labels', async () => {
    const { plugin } = await startBand('0,1,0.1\n1,2,0.2\n');
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('errorKind')).toMatchObject({ type: 'select', value: 'ci' });
    expect(pick('method')).toMatchObject({ type: 'select', value: 'analytic' });
    expect(pick('bootstrapN')).toMatchObject({ type: 'range', value: 1000 });
    expect(pick('alpha')).toMatchObject({ type: 'number', value: 0.05 });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    const options = (key: string) => {
      const def = pick(key);
      return def.type === 'select' ? def.options.map((o) => o.value) : [];
    };
    expect(options('errorKind')).toEqual(['sd', 'se', 'ci', 'prediction']);
    expect(options('method')).toEqual(['analytic', 'bootstrap']);
    for (const def of defs) {
      expect(def.labelI18n?.['zh-CN'], `${def.key} zh`).toBeTruthy();
      expect(def.labelI18n?.['en-US'], `${def.key} en`).toBeTruthy();
    }
  });

  it('applies updates, clamps the ranges and counts bootstrap fallbacks', async () => {
    const { plugin } = await startBand('0,1\n0,3\n1,2\n1,4\n');
    plugin.updateParams({ errorKind: 'prediction', method: 'bootstrap', bootstrapN: 9999, alpha: 9, seed: 3.9 });
    const state = (plugin as unknown as { state: Record<string, unknown> }).state;
    expect(state).toMatchObject({ errorKind: 'prediction', bootstrapN: 5000, alpha: 0.5, seed: 3 });
    plugin.updateParams({ method: 'bootstrap', bootstrapN: 0 });
    const byKey = published(plugin.manifest.id);
    expect(byKey.fallbacks).toBe('2');
    expect(getScienceOutputs()[plugin.manifest.id]!.metrics.find((m) => m.key === 'fallbacks')!.severity).toBe('warn');
  });

  it('publishes the band range, coverage, sample sizes and the model', async () => {
    const { plugin } = await startBand('0,1\n0,2\n0,3\n1,2\n1,3\n1,4\n');
    const byKey = published(plugin.manifest.id);
    expect(byKey.points).toBe('2');
    expect(byKey.n).toBe('6');
    expect(byKey.repRange).toBeUndefined(); // equal replicate counts need no range
    expect(Number(byKey.bandLow)).toBeLessThan(1);
    expect(Number(byKey.bandHigh)).toBeGreaterThan(4);
    expect(byKey.coverage).toBe('1');
    expect(byKey.nominal).toBe('0.95');
    expect(byKey.errorKind).toBe('ci');
    expect(byKey.method).toBe('analytic');
    expect(byKey.bootstrapN).toBe('1000');
    expect(byKey.seed).toBe('42');
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey['lo:0']).toBeTruthy();
    expect(byKey['hi:1']).toBeTruthy();
    await plugin.destroy?.();
    expect(getScienceOutputs()[plugin.manifest.id]).toBeUndefined();
  });

  it('exports the band table and refuses it before data', async () => {
    const text = '0,1,0.1\n1,2,0.2\n';
    const { plugin, exportFile } = await startBand(text);
    plugin.updateParams({ exportCsv: true });
    const lines = (await (exportFile.mock.calls[0]![1] as Blob).text())
      .replace(/^\uFEFF/, '')
      .split('\r\n');
    expect(lines[0]).toBe('x,y,lo,hi,n,source,errorKind,method,alpha,bootstrapN');
    expect(lines[1]).toBe('0,1,0.9,1.1,1,given,ci,analytic,0.05,1000');
    expect(lines[2]).toBe('1,2,1.8,2.2,1,given,ci,analytic,0.05,1000');
    const fresh = new ErrorBandPlugin();
    const api = fakeApi();
    await fresh.init(api.api);
    fresh.updateParams({ exportCsv: true });
    expect(api.exportFile).not.toHaveBeenCalled();
    expect(api.notify).toHaveBeenCalledWith('warning', expect.any(String));
  });

  it('pushes the centre and both bounds into the Figure Studio panel', async () => {
    const host = figureHost();
    setFigureSheetHost(host);
    try {
      const { plugin } = await startBand('0,1,0.1\n1,2,0.2\n2,3,0.1\n');
      plugin.updateParams({ sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(1));
      const spec = panelCalls(host)[0]![1];
      expect(spec.series.map((s) => s.name)).toEqual(['central value', 'upper bound', 'lower bound']);
      expect(spec.series[1]!.dash).toEqual([4, 3]);
      expect(spec.series[1]!.points).toHaveLength(3);
      expect(String(sheetCalls(host)[0]![1].caption)).toContain('confidence interval');
    } finally {
      setFigureSheetHost(null);
    }
  });
});

// ---- heatmap (PDF 006) --------------------------------------------------------

describe('heatmap · matrix parser and statistics', () => {
  it('keeps missing cells and pads ragged rows', () => {
    expect(normalizeMatrix([[1, null, 'NA'], [4, 5, '']])).toEqual([
      [1, Number.NaN, Number.NaN],
      [4, 5, Number.NaN],
    ]);
    // A non-numeric token invalidates its row; fewer than 2x2 is not a matrix.
    expect(normalizeMatrix([[1, 'x'], [2, 3]])).toEqual([]);
    expect(normalizeMatrix([[1, 2]])).toEqual([]);
  });

  it('reports extrema, missing cells and a uniform matrix', () => {
    const stats = analyzeMatrix([[1, 2, 3], [4, Number.NaN, 6]]);
    expect([stats.min, stats.max, stats.mean, stats.missingCells]).toEqual([1, 6, 3.2, 1]);
    expect(stats.uniform).toBe(false);
    const flat = analyzeMatrix([[5, 5], [5, 5]]);
    expect(flat.uniform).toBe(true);
    expect(flat.gradientMax).toBe(0);
  });

  it('derives the gradient magnitude from central differences', () => {
    const ramp = analyzeMatrix([[0, 1, 2], [0, 1, 2], [0, 1, 2]]);
    expect(ramp.gradientMean).toBeCloseTo(1, 12);
    expect(ramp.gradientMax).toBeCloseTo(1, 12);
    const oblique = analyzeMatrix([[0, 1, 2], [1, 2, 3], [2, 3, 4]]);
    expect(oblique.gradientMean).toBeCloseTo(Math.SQRT2, 12);
  });

  it('clips to explicit bounds and counts the clipped cells', () => {
    const grid = [[0, 1], [2, 3]];
    const auto = analyzeMatrix(grid);
    expect([auto.low, auto.high, auto.clippedLow, auto.clippedHigh]).toEqual([0, 3, 0, 0]);
    const clipped = analyzeMatrix(grid, 1, 2);
    expect([clipped.low, clipped.high, clipped.clippedLow, clipped.clippedHigh]).toEqual([1, 2, 1, 1]);
    // A degenerate pair of bounds keeps the automatic domain.
    expect(analyzeMatrix(grid, 2, 2).low).toBe(0);
  });

  it('maps the ramps monotonically and clamps out-of-range inputs', () => {
    const low = rampColor('viridis', -1);
    const high = rampColor('viridis', 2);
    expect(low).toEqual(rampColor('viridis', 0));
    expect(high).toEqual(rampColor('viridis', 1));
    expect(rampColor('gas', 0.5)).toEqual(rampColor('viridis', 0.5)); // unknown → viridis
    const mid = rampColor('viridis', 0.5);
    expect(mid).toEqual([33, 145, 140]);
  });
});

describe('heatmap · clustering', () => {
  it('groups similar rows and is deterministic', () => {
    const grid = [[1, 1, 1], [1, 1, 2], [9, 9, 9], [9, 9, 8]];
    const order = clusterOrder(grid, 'rows');
    expect([...order].sort((a, b) => a - b)).toEqual([0, 1, 2, 3]);
    expect(Math.abs(order.indexOf(0) - order.indexOf(1))).toBe(1);
    expect(Math.abs(order.indexOf(2) - order.indexOf(3))).toBe(1);
    expect(clusterOrder(grid, 'rows')).toEqual(order);
    expect(clusterOrder(grid, 'cols')).toHaveLength(3);
    // Fewer than three vectors keep the source order.
    expect(clusterOrder([[1, 2], [3, 4]], 'rows')).toEqual([0, 1]);
  });
});

async function startHeatmap(parsed: unknown) {
  const out = fakeApi();
  const plugin = new HeatmapPlugin();
  await plugin.init(out.api);
  await plugin.loadData?.(new File([JSON.stringify(parsed)], 'matrix.json'));
  return { plugin, ...out };
}

describe('heatmap · plugin', () => {
  it('declares the spec parameters with the documented defaults and bilingual labels', async () => {
    const { plugin } = await startHeatmap([[0, 1], [2, 3]]);
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('interpolation')).toMatchObject({ type: 'select', value: 'nearest' });
    expect(pick('colorScale')).toMatchObject({ type: 'select', value: 'viridis' });
    expect(pick('clipLow')).toMatchObject({ type: 'number', value: 0 });
    expect(pick('clipHigh')).toMatchObject({ type: 'number', value: 0 });
    expect(pick('clusterRows')).toMatchObject({ type: 'checkbox', value: false });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    const options = (key: string) => {
      const def = pick(key);
      return def.type === 'select' ? def.options.map((o) => o.value) : [];
    };
    expect(options('interpolation')).toEqual(['nearest', 'bilinear', 'cubic']);
    expect(options('colorScale')).toEqual(['viridis', 'plasma', 'inferno', 'magma', 'gray']);
    for (const def of defs) {
      expect(def.labelI18n?.['zh-CN'], `${def.key} zh`).toBeTruthy();
      expect(def.labelI18n?.['en-US'], `${def.key} en`).toBeTruthy();
    }
  });

  it('applies updates, accepts the legacy palette key and clamps the bounds', async () => {
    const { plugin } = await startHeatmap([[0, 1], [2, 3]]);
    plugin.updateParams({ interpolation: 'cubic', clipLow: 1, clipHigh: 2, clusterRows: true, seed: 7.9 });
    const state = (plugin as unknown as { state: Record<string, unknown> }).state;
    expect(state).toMatchObject({ interpolation: 'cubic', clipLow: 1, clipHigh: 2, clusterRows: true, seed: 7 });
    plugin.updateParams({ palette: 'plasma', interpolation: 'smooth', colorScale: 'rainbow' });
    expect(state).toMatchObject({ colorScale: 'plasma', interpolation: 'cubic' });
  });

  it('publishes the extrema, gradients, missing cells and clipping', async () => {
    const { plugin } = await startHeatmap([[1, null, 3], [4, 5, 6]]);
    const byKey = published(plugin.manifest.id);
    expect(byKey.gridSize).toBe('3×2');
    expect(Number(byKey.min)).toBe(1);
    expect(Number(byKey.max)).toBe(6);
    expect(byKey.missingCells).toBe('1');
    expect(Number(byKey.gradientMean)).toBeGreaterThan(0);
    expect(byKey.uniform).toBe('no');
    expect(byKey.colorScale).toBe('viridis');
    expect(byKey.seed).toBe('42');
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
    plugin.updateParams({ clipLow: 2, clipHigh: 4 });
    const clipped = published(plugin.manifest.id);
    // One cell below the low bound (1) and two above the high bound (5, 6).
    expect(clipped.clipped).toBe('1/2');
    expect(clipped.clusterRows).toBeUndefined();
    plugin.updateParams({ clusterRows: true });
    expect(published(plugin.manifest.id).clusterRows).toBeTruthy();
  });

  it('exports every cell exactly and refuses before data', async () => {
    const grid = [[0, 1], [2, null]];
    const { plugin, exportFile } = await startHeatmap(grid);
    plugin.updateParams({ exportCsv: true, ...({}) });
    const lines = (await (exportFile.mock.calls[0]![1] as Blob).text())
      .replace(/^\uFEFF/, '')
      .split('\r\n');
    expect(lines[0]).toBe('row,col,rowLabel,colLabel,value');
    expect(lines.slice(1)).toEqual(['0,0,,,0', '0,1,,,1', '1,0,,,2', '1,1,,,']);
    // Element-wise reconciliation: every finite CSV value equals the source.
    const source = [[0, 1], [2, Number.NaN]];
    lines.slice(1).forEach((line) => {
      const [j, i, , , value] = line.split(',');
      const expected = source[Number(j)]![Number(i)]!;
      if (Number.isNaN(expected)) expect(value).toBe('');
      else expect(Number(value)).toBeCloseTo(expected, 12);
    });
    const fresh = new HeatmapPlugin();
    const api = fakeApi();
    await fresh.init(api.api);
    fresh.updateParams({ exportCsv: true });
    expect(api.exportFile).not.toHaveBeenCalled();
    expect(api.notify).toHaveBeenCalledWith('warning', expect.any(String));
  });

  it('pushes the clipped field into the Figure Studio panel', async () => {
    const host = figureHost();
    setFigureSheetHost(host);
    try {
      const { plugin } = await startHeatmap([[0, 1, 2], [3, 4, 5], [6, 7, 8]]);
      plugin.updateParams({ clipLow: 2, clipHigh: 6, colorScale: 'plasma', sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(1));
      const spec = panelCalls(host)[0]![1];
      expect(spec.series).toHaveLength(1);
      expect(spec.series[0]!.kind).toBe('field');
      expect(spec.series[0]!.field!.domain).toEqual([2, 6]);
      expect(spec.title).toContain('plasma');
      expect(String(sheetCalls(host)[0]![1].caption)).toContain('plasma');
    } finally {
      setFigureSheetHost(null);
    }
  });
});

// ---- histogram (PDF 007) ------------------------------------------------------

describe('histogram · bin rules and normalisation', () => {
  it('derives the bin count from each rule', () => {
    const values = Array.from({ length: 100 }, (_, i) => i);
    const manual = binSeries(values, 'manual', 12)!;
    expect(manual.counts).toHaveLength(12);
    expect(manual.rule).toBe('manual');
    const sturges = binSeries(values, 'sturges', 12)!;
    expect(sturges.counts).toHaveLength(Math.ceil(1 + Math.log2(100)));
    expect(sturges.rule).toBe('sturges');
    const fd = binSeries(values, 'fd', 12)!;
    expect(fd.rule).toBe('fd');
    expect(fd.counts.length).toBeGreaterThan(2);
    const scott = binSeries(values, 'scott', 12)!;
    expect(scott.rule).toBe('scott');
    // Zero-IQR data cannot give an FD width: Sturges takes over and says so.
    expect(binSeries([5, 5, 5, 5], 'fd', 12)!.rule).toBe('sturges');
    expect(scottWidth([5, 5, 5, 5])).toBeNull();
    // Every rule keeps the counts.
    for (const rule of ['manual', 'sturges', 'fd', 'scott'] as const) {
      const built = binSeries(values, rule, 10)!;
      expect(built.counts.reduce((a, b) => a + b, 0)).toBe(100);
    }
  });

  it('probability sums to 1 and the density area equals 1', async () => {
    const text = Array.from({ length: 50 }, (_, i) => String(i / 3)).join('\n');
    const probability = await histogramCsv(text, { densityMode: 'probability' });
    expect(probability.header).toEqual(['binStart', 'binEnd', 'count', 'probability']);
    expect(probability.rows.reduce((sum, row) => sum + Number(row[3]), 0)).toBeCloseTo(1, 12);
    const density = await histogramCsv(text, { densityMode: 'density' });
    expect(density.header).toEqual(['binStart', 'binEnd', 'count', 'density']);
    const area = density.rows.reduce(
      (sum, row) => sum + Number(row[3]) * (Number(row[1]) - Number(row[0])),
      0,
    );
    expect(area).toBeCloseTo(1, 12);
  });

  it('uses the manual KDE bandwidth when set and Silverman otherwise', async () => {
    const values = Array.from({ length: 40 }, (_, i) => Math.sin(i) + i * 0.05);
    const { plugin } = await startHistogram(values.join('\n'));
    plugin.updateParams({ showKde: true });
    expect(Number(published(plugin.manifest.id).hKde)).toBeCloseTo(silvermanBw(values), 3);
    plugin.updateParams({ kdeBandwidth: 0.7 });
    expect(Number(published(plugin.manifest.id).hKde)).toBe(0.7);
  });
});

describe('histogram · normality and outliers', () => {
  it('separates normal from exponential samples with a seeded p-value', () => {
    const normal = normalSample(100, 3);
    const w = normalScoreCorrelation([...normal].sort((a, b) => a - b));
    expect(w).toBeGreaterThan(0.98);
    const normalResult = normalityP(normal, 42);
    expect(normalResult.p).toBeGreaterThan(0.05);
    expect(normalityP(normal, 42)).toEqual(normalResult);
    const exponential = Array.from({ length: 100 }, (_, i) => -Math.log(1 - (i + 0.5) / 100));
    const expResult = normalityP(exponential, 42);
    expect(expResult.w).toBeLessThan(0.95);
    expect(expResult.p).toBeLessThan(0.01);
    // Too few observations leave the test undefined.
    expect(normalityP([1, 2], 42).p).toBeNaN();
  });

  it('applies the far-out outlier policy before binning', () => {
    const values = [...Array.from({ length: 40 }, (_, i) => i), 1000];
    const keep = applyOutlierPolicy(values, 'keep');
    expect([keep.values.length, keep.outliers]).toEqual([41, 1]);
    const exclude = applyOutlierPolicy(values, 'exclude');
    expect([exclude.values.length, exclude.outliers]).toEqual([40, 1]);
    const clip = applyOutlierPolicy(values, 'clip');
    expect(clip.values.length).toBe(41);
    expect(Math.max(...clip.values)).toBeLessThan(1000);
    expect(clip.values.reduce((m, v) => Math.max(m, v), -Infinity)).toBeCloseTo(clip.fences[1], 9);
    // Small samples have no meaningful fences.
    expect(applyOutlierPolicy([1, 2], 'clip').outliers).toBe(0);
  });
});

async function startHistogram(text: string) {
  const out = fakeApi();
  const plugin = new HistogramPlugin();
  await plugin.init(out.api);
  await plugin.loadData?.(new File([text], 'hist.csv'));
  return { plugin, ...out };
}

async function histogramCsv(text: string, params: Record<string, unknown>) {
  const { plugin, exportFile } = await startHistogram(text);
  plugin.updateParams({ exportCsv: true, ...params });
  const lines = (await (exportFile.mock.calls[0]![1] as Blob).text())
    .replace(/^\uFEFF/, '')
    .split('\r\n');
  return { header: lines[0]!.split(','), rows: lines.slice(1).map((line) => line.split(',')) };
}

describe('histogram · plugin', () => {
  it('declares the spec parameters, keeps the legacy density flag and publishes the model', async () => {
    const { plugin } = await startHistogram('0\n1\n2\n3\n4\n5\n6\n7\n');
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('binRule')).toMatchObject({ type: 'select', value: 'manual' });
    expect(pick('densityMode')).toMatchObject({ type: 'select', value: 'count' });
    expect(pick('kdeBandwidth')).toMatchObject({ type: 'number', value: 0 });
    expect(pick('outlierPolicy')).toMatchObject({ type: 'select', value: 'keep' });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    const options = (key: string) => {
      const def = pick(key);
      return def.type === 'select' ? def.options.map((o) => o.value) : [];
    };
    expect(options('binRule')).toEqual(['manual', 'sturges', 'fd', 'scott']);
    expect(options('densityMode')).toEqual(['count', 'probability', 'density']);
    expect(options('outlierPolicy')).toEqual(['keep', 'clip', 'exclude']);
    // The legacy boolean still means density mode.
    plugin.updateParams({ density: true });
    expect((plugin as unknown as { state: Record<string, unknown> }).state.densityMode).toBe('density');
    const byKey = published(plugin.manifest.id);
    expect(byKey.n).toBe('8');
    expect(byKey.bins).toContain('manual');
    expect(Number(byKey.binWidth)).toBeGreaterThan(0);
    expect(byKey.densityMode).toBe('density');
    expect(Number(byKey.normalityP)).toBeGreaterThan(0);
    expect(byKey.seed).toBe('42');
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('handles a constant sample and warns on empty input', async () => {
    const flat = binSeries([5, 5, 5, 5], 'manual', 30)!;
    expect(flat.counts.reduce((a, b) => a + b, 0)).toBe(4);
    expect(flat.binW).toBeCloseTo(1 / 30, 12); // the span falls back to 1
    const { notify } = await startHistogram('');
    expect(notify).toHaveBeenCalledWith('warning', expect.any(String));
  });

  it('pushes bars plus the KDE curve into the Figure Studio panel', async () => {
    const host = figureHost();
    setFigureSheetHost(host);
    try {
      const text = Array.from({ length: 30 }, (_, i) => String(Math.sin(i))).join('\n');
      const { plugin } = await startHistogram(text);
      plugin.updateParams({ showKde: true, densityMode: 'density', sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(1));
      const spec = panelCalls(host)[0]![1];
      expect(spec.series.map((s) => s.kind)).toEqual(['histogram', 'line']);
      expect(spec.yLabel).toBe('density');
      expect(String(sheetCalls(host)[0]![1].caption)).toContain('density');
    } finally {
      setFigureSheetHost(null);
    }
  });
});

// ---- image viewer (PDF 008) ---------------------------------------------------

const u32beBytes = (v: number): number[] => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const u32leBytes = (v: number): number[] => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const u16beBytes = (v: number): number[] => [(v >>> 8) & 255, v & 255];
const u16leBytes = (v: number): number[] => [v & 255, (v >>> 8) & 255];

function pngFile(width: number, height: number, bitDepth: number, colorType: number, ppm?: number): Uint8Array {
  const chunk = (type: string, payload: number[]): number[] => [
    ...u32beBytes(payload.length),
    ...[...type].map((c) => c.charCodeAt(0)),
    ...payload,
    0, 0, 0, 0, // the parser does not verify the CRC
  ];
  return new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10,
    ...chunk('IHDR', [...u32beBytes(width), ...u32beBytes(height), bitDepth, colorType, 0, 0, 0]),
    ...(ppm ? chunk('pHYs', [...u32beBytes(ppm), ...u32beBytes(ppm), 1]) : []),
    ...chunk('IEND', []),
  ]);
}

function jpegFile(width: number, height: number, precision: number, components: number, app1?: number[]): Uint8Array {
  const segment = (marker: number, payload: number[]): number[] => [0xff, marker, ...u16beBytes(payload.length + 2), ...payload];
  const sof = segment(0xc0, [
    precision, ...u16beBytes(height), ...u16beBytes(width), components,
    ...Array.from({ length: components * 3 }, () => 1),
  ]);
  return new Uint8Array([0xff, 0xd8, ...(app1 ? segment(0xe1, app1) : []), ...sof, 0xff, 0xd9]);
}

/** EXIF APP1 with XResolution and ResolutionUnit (little-endian TIFF). */
function exifApp1(resolution: number, unit: number): number[] {
  const entries = 2;
  const ifdOffset = 8;
  const dataOffset = ifdOffset + 2 + entries * 12 + 4;
  const tiff = [
    0x49, 0x49, 0x2a, 0x00, ...u32leBytes(ifdOffset),
    ...u16leBytes(entries),
    0x1a, 0x01, 5, 0x00, ...u32leBytes(1), ...u32leBytes(dataOffset),
    0x28, 0x01, 3, 0x00, ...u32leBytes(1), ...u16leBytes(unit), 0, 0,
    ...u32leBytes(0),
    ...u32leBytes(resolution), ...u32leBytes(1),
  ];
  return [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
}

const gifFile = (width: number, height: number): Uint8Array =>
  new Uint8Array([
    ...[...'GIF89a'].map((c) => c.charCodeAt(0)),
    ...u16leBytes(width),
    ...u16leBytes(height),
    0, 0, 0,
  ]);

function bmpFile(width: number, height: number, bitCount: number): Uint8Array {
  const bytes = new Array(54).fill(0);
  bytes[0] = 0x42;
  bytes[1] = 0x4d;
  u32leBytes(40).forEach((b, i) => (bytes[14 + i] = b));
  u32leBytes(width).forEach((b, i) => (bytes[18 + i] = b));
  u32leBytes(height).forEach((b, i) => (bytes[22 + i] = b));
  u16leBytes(1).forEach((b, i) => (bytes[26 + i] = b));
  u16leBytes(bitCount).forEach((b, i) => (bytes[28 + i] = b));
  return new Uint8Array(bytes);
}

describe('image viewer · header parsing', () => {
  it('reads PNG dimensions, precision, colour type and the pHYs calibration', () => {
    const header = parseImageHeader(pngFile(640, 480, 16, 2, 2000))!;
    expect(header).toMatchObject({ format: 'png', width: 640, height: 480, bitDepth: 16, channels: 3, colorSpace: 'rgb' });
    expect(header.micronsPerPixel).toBeCloseTo(500, 9);
    expect(header.calibration).toBe('pHYs');
    expect(parseImageHeader(pngFile(8, 8, 8, 6))).toMatchObject({ channels: 4, colorSpace: 'rgba', hasAlpha: true });
    expect(parseImageHeader(pngFile(8, 8, 8, 0))).toMatchObject({ colorSpace: 'gray', channels: 1 });
  });

  it('reads JPEG SOFn dimensions and the EXIF resolution', () => {
    const plain = parseImageHeader(jpegFile(400, 300, 8, 3))!;
    expect(plain).toMatchObject({ format: 'jpeg', width: 400, height: 300, bitDepth: 8, channels: 3, colorSpace: 'rgb', calibration: 'none' });
    const measured = parseImageHeader(jpegFile(400, 300, 8, 3, exifApp1(300, 2)))!;
    expect(measured.calibration).toBe('EXIF');
    expect(measured.micronsPerPixel).toBeCloseTo(25400 / 300, 9);
    expect(parseImageHeader(jpegFile(64, 32, 12, 1))!.colorSpace).toBe('gray');
  });

  it('reads GIF and BMP headers and rejects damaged files', () => {
    expect(parseImageHeader(gifFile(100, 50))).toMatchObject({ format: 'gif', width: 100, height: 50, colorSpace: 'palette' });
    expect(parseImageHeader(bmpFile(128, 64, 32))).toMatchObject({ format: 'bmp', width: 128, height: 64, channels: 4, hasAlpha: true });
    expect(parseImageHeader(bmpFile(128, 64, 24))!.channels).toBe(3);
    expect(parseImageHeader(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(parseImageHeader(new Uint8Array(0))).toBeNull();
    expect(parseImageHeader(pngFile(640, 480, 8, 2).slice(0, 20))).toBeNull();
  });
});

describe('image viewer · calibration and channels', () => {
  it('converts pixels to physical sizes and picks 1-2-5 scale bars', () => {
    const size = physicalSize(640, 480, 0.5)!;
    expect([size.widthUm, size.heightUm]).toEqual([320, 240]);
    expect(size.widthMm).toBeCloseTo(0.32, 12);
    expect(niceScaleBar(0.5, 100)).toEqual({ microns: 50, pixels: 100 });
    expect(niceScaleBar(0.3, 100)!.microns).toBe(20);
    expect(niceScaleBar(0.3, 100)!.pixels).toBeCloseTo(20 / 0.3, 12);
    expect(physicalSize(640, 480, 0)).toBeNull();
    expect(niceScaleBar(-1, 100)).toBeNull();
  });

  it('summarises a channel with a 256-bin histogram', () => {
    const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
    const red = channelStats(rgba, 'r');
    expect([red.min, red.max, red.mean]).toEqual([0, 255, 127.5]);
    expect(red.histogram.reduce((a, b) => a + b, 0)).toBe(4);
    expect(red.histogram[255]).toBe(2);
    const gray = channelStats(rgba, 'gray');
    expect(gray.histogram[76]).toBe(1); // 0.299·255
    expect(gray.histogram[150]).toBe(1); // 0.587·255
    expect(gray.histogram[29]).toBe(1); // 0.114·255
    expect(gray.histogram[255]).toBe(1);
    expect(channelStats(rgba, 'rgb').histogram.reduce((a, b) => a + b, 0)).toBe(12);
    // Two passes over the bytes give 16 hex digits and react to the order.
    expect(bytesFingerprint(rgba)).toMatch(/^[0-9a-f]{16}$/);
    expect(bytesFingerprint(rgba)).not.toBe(bytesFingerprint(rgba.slice().reverse()));
  });
});

async function startImage(bytes: Uint8Array, name = 'image.png', type = 'image/png') {
  const out = fakeApi();
  const plugin = new ImageViewerPlugin();
  await plugin.init(out.api);
  await plugin.loadData?.(new File([bytes], name, { type }));
  return { plugin, ...out };
}

describe('image viewer · plugin', () => {
  it('declares a channel CSV export button', async () => {
    const out = fakeApi();
    const plugin = new ImageViewerPlugin();
    await plugin.init(out.api);
    const buttons = plugin.getParams().filter((d) => d.type === 'button');
    const csv = buttons.find((d) => d.key === 'exportCsv');
    expect(csv).toBeDefined();
    expect(csv!.labelI18n?.['zh-CN']).toBeTruthy();
    expect(csv!.labelI18n?.['en-US']).toBeTruthy();
    // PNG export is owned by the canvas-level menu, not the plugin.
    expect(buttons.some((d) => d.key === 'exportPng')).toBe(false);
  });

  it('warns instead of throwing when CSV export is requested before decode', async () => {
    const out = fakeApi();
    const plugin = new ImageViewerPlugin();
    await plugin.init(out.api);
    expect(() => plugin.updateParams({ exportCsv: true })).not.toThrow();
    expect(out.notify).toHaveBeenCalledWith('warning', expect.any(String));
    expect(out.exportFile).not.toHaveBeenCalled();
  });

  it('reads the header without a decoder and publishes the metadata', async () => {
    const { plugin } = await startImage(pngFile(640, 480, 16, 2, 2000));
    const byKey = published(plugin.manifest.id);
    expect(byKey.width).toBe('640');
    expect(byKey.height).toBe('480');
    expect(byKey.bitDepth).toBe('16 bit');
    expect(byKey.format).toBe('PNG');
    expect(Number(byKey.micronsPerPixel)).toBeCloseTo(500, 6);
    expect(parseFloat(byKey.physicalWidth!)).toBeCloseTo(320000, 3);
    expect(byKey.scaleBar).toContain('µm');
    expect(byKey.imageFingerprint).toMatch(/^[0-9a-f]{16}$/);
  });

  it('applies a manual calibration and falls back from an invalid one', async () => {
    const { plugin } = await startImage(pngFile(100, 50, 8, 0, 100));
    expect(Number(published(plugin.manifest.id).micronsPerPixel)).toBeCloseTo(10000, 6); // 1e6 / 100 ppm
    plugin.updateParams({ micronsPerPixel: 2 });
    expect(Number(published(plugin.manifest.id).micronsPerPixel)).toBe(2);
    plugin.updateParams({ micronsPerPixel: -5 }); // clamps to 0 → the file value
    expect(Number(published(plugin.manifest.id).micronsPerPixel)).toBeCloseTo(10000, 6);
    plugin.updateParams({ channel: 'g', colorSpace: 'srgb', scaleBarLength: 25 });
    expect(published(plugin.manifest.id).colorSpace).toBe('srgb');
    expect(published(plugin.manifest.id).scaleBar).toContain('25');
  });

  it('warns when a file carries no calibration and rejects non-images', async () => {
    const { plugin } = await startImage(gifFile(10, 10), 'image.gif');
    expect(published(plugin.manifest.id).micronsPerPixel).toBe('—');
    const { notify } = await startImage(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), 'broken.png');
    expect(notify).not.toHaveBeenCalledWith('warning', expect.stringContaining('Not an image file'));
    const text = await startImage(new Uint8Array([0x68, 0x65, 0x6c, 0x6c, 0x6f]), 'notes.txt', 'text/plain');
    expect(text.notify).toHaveBeenCalledWith('warning', expect.stringContaining('Not an image file'));
  });
});

// ---- 3-D model viewer (PDF 009) -----------------------------------------------

describe('model viewer · mesh diagnostics', () => {
  const unitCube = (): { positions: number[]; indices: number[] } => ({
    positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1],
    indices: [
      0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4,
      1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7,
    ],
  });

  it('measures a unit-cube STL to 1e-6 and finds no defects', () => {
    const { positions, indices } = unitCube();
    const analysis = analyseGeometry(positions, indices);
    expect(analysis.min).toEqual([0, 0, 0]);
    expect(analysis.max).toEqual([1, 1, 1]);
    expect(analysis.diagonal).toBeCloseTo(Math.sqrt(3), 9);
    expect([analysis.vertices, analysis.triangles]).toEqual([8, 12]);
    expect(analysis.issues).toMatchObject({
      boundaryEdges: 0,
      nonManifoldEdges: 0,
      degenerateTriangles: 0,
      selfIntersections: 0,
      selfIntersectionSkipped: false,
    });
    // Merging per-mesh analyses keeps the union bbox and the totals.
    const merged = mergeAnalyses([analysis, analysis]);
    expect(merged.vertices).toBe(16);
    expect(merged.triangles).toBe(24);
    expect(merged.diagonal).toBeCloseTo(Math.sqrt(3), 9);
  });

  it('flags open surfaces, non-manifold edges and degenerate triangles', () => {
    const open = analyseGeometry([0, 0, 0, 1, 0, 0, 0, 1, 0], null);
    expect(open.issues.boundaryEdges).toBe(3);
    expect(open.triangles).toBe(1);
    const nonManifold = analyseGeometry(
      [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -1, 0],
      [0, 1, 2, 0, 1, 3, 0, 1, 4],
    );
    expect(nonManifold.issues.nonManifoldEdges).toBe(1);
    const degenerate = analyseGeometry([0, 0, 0, 1, 0, 0, 2, 0, 0], null);
    expect(degenerate.issues.degenerateTriangles).toBe(1);
    // Duplicate positions are counted within the tolerance.
    const duplicates = analyseGeometry([0, 0, 0, 0, 0, 0, 0, 1, 0], null, 1e-9);
    expect(duplicates.issues.duplicateVertices).toBe(1);
  });

  it('detects crossing triangles and skips the scan for large meshes', () => {
    const crossing = analyseGeometry(
      [-1, 0, 0, 1, 0, 0, 0, 1, 0, 0, -1, -1, 0, 1, -1, 0, 0, 1],
      null,
    );
    expect(crossing.issues.selfIntersections).toBeGreaterThanOrEqual(1);
    const big = Array.from({ length: 501 }, () => [0, 0, 0, 1, 0, 0, 0, 1, 0]).flat();
    const skipped = analyseGeometry(big, null);
    expect(skipped.issues.selfIntersectionSkipped).toBe(true);
    expect(Number.isNaN(skipped.issues.selfIntersections)).toBe(true);
  });

  it('converts units and measures distances and angles', () => {
    expect(toMetres(1, 'mm')).toBeCloseTo(0.001, 12);
    expect(toMetres(2, 'cm', 0.5)).toBeCloseTo(0.01, 12);
    const distance = measureDistance([0, 0, 0], [3, 4, 0], 'mm');
    expect(distance.model).toBe(5);
    expect(distance.metres).toBeCloseTo(0.005, 12);
    expect(distance.display).toBe('5.0000 mm');
    expect(measureAngle([1, 0, 0], [0, 0, 0], [0, 1, 0])).toBeCloseTo(90, 12);
    expect(measureAngle([1, 0, 0], [0, 0, 0], [2, 0, 0])).toBeCloseTo(0, 12);
    expect(formatMetres(320)).toBe('320.0000 m');
  });
});

describe('model viewer · plugin', () => {
  it('publishes the mesh diagnostics for a loaded model', async () => {
    const stl = `solid t
facet normal 0 0 1
  outer loop
    vertex 0 0 0
    vertex 1 0 0
    vertex 0 1 0
  endloop
endfacet
endsolid t
`;
    const out = fakeApi();
    const plugin = new ModelViewerPlugin();
    await plugin.init(out.api);
    await plugin.loadData?.(new File([new TextEncoder().encode(stl)], 'tri.stl', { type: 'model/stl' }));
    const byKey = published(plugin.manifest.id);
    expect(byKey.triangles).toBe('1');
    expect(byKey.vertices).toBe('3');
    expect(byKey.boundaryEdges).toBe('3');
    expect(byKey.bbox).toContain('m');
    expect(byKey.modelFingerprint).toMatch(/^[0-9a-f]{16}$/);
    plugin.updateParams({ unit: 'mm', scaleFactor: 2 });
    const scaled = published(plugin.manifest.id);
    expect(scaled.bbox).toContain('mm');
    expect(scaled.unit).toContain('mm');
  });

  it('reports a damaged model instead of crashing', async () => {
    clearScienceOutputs('example.model3d');
    const out = fakeApi();
    const plugin = new ModelViewerPlugin();
    await plugin.init(out.api);
    await plugin.loadData?.(new File([new Uint8Array([1, 2, 3, 4])], 'bad.stl', { type: 'model/stl' }));
    expect(out.notify).toHaveBeenCalledWith('error', expect.stringContaining('Model parse failed'));
    expect(getScienceOutputs()[plugin.manifest.id]).toBeUndefined();
  });
});

// ---- network graph (PDF 010) --------------------------------------------------

describe('network graph · metrics and layout', () => {
  const triangle = [
    { source: 'a', target: 'b', weight: 1 },
    { source: 'b', target: 'c', weight: 1 },
    { source: 'c', target: 'a', weight: 1 },
  ];

  it('computes degrees, clustering and components', () => {
    const analysis = analyseGraph(['a', 'b', 'c', 'd'], triangle, false, false);
    expect([analysis.nodeCount, analysis.edgeCount]).toEqual([4, 3]);
    expect(analysis.avgDegree).toBeCloseTo(1.5, 12);
    expect(analysis.maxDegree).toBe(2);
    expect(analysis.avgClustering).toBeCloseTo(0.75, 12);
    expect([analysis.components, analysis.largestComponent]).toEqual([2, 3]);
    expect(analysis.isolated).toBe(1);
    expect(analysis.strongComponents).toBeNull();
    const pruned = analyseGraph(['a', 'b', 'c', 'd'], triangle, false, true);
    expect([pruned.nodeCount, pruned.edgeCount, pruned.components]).toEqual([3, 3, 1]);
    expect(pruned.isolated).toBe(1);
  });

  it('counts strongly connected components and negative weights', () => {
    const edges = [
      { source: 'a', target: 'b', weight: 1 },
      { source: 'b', target: 'a', weight: -2 },
      { source: 'b', target: 'c', weight: 1 },
    ];
    const analysis = analyseGraph(['a', 'b', 'c'], edges, true, false);
    expect(analysis.strongComponents).toBe(2);
    expect(analysis.negativeWeights).toBe(1);
    // Undirected degrees 1, 2, 1 → mean 4/3 (the direction does not double-count).
    expect(analysis.avgDegree).toBeCloseTo(4 / 3, 12);
  });

  it('lays out deterministically and fingerprints the coordinates', () => {
    const nodes = ['a', 'b', 'c', 'd'];
    const options = {
      layout: 'circular' as const,
      seed: 42,
      iterations: 100,
      width: 800,
      height: 600,
      idealLength: 240,
      repulsion: 4000,
      edgeWeighted: true,
    };
    const circle = layoutGraph(nodes, triangle, options);
    expect(circle.map((p) => p.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(circle[0]!.x).toBeCloseTo(400 + 240, 9); // radius = min(800, 600) · 0.4
    expect(circle[0]!.y).toBeCloseTo(300, 9);
    const force = (seed: number) => layoutGraph(nodes, triangle, { ...options, layout: 'force', seed });
    expect(force(42)).toEqual(force(42));
    expect(layoutFingerprint(force(42))).toBe(layoutFingerprint(force(42)));
    expect(layoutFingerprint(force(42))).not.toBe(layoutFingerprint(force(7)));
    expect(layoutFingerprint(circle)).toMatch(/^[0-9a-f]{16}$/);
    for (const p of force(42)) {
      expect(p.x).toBeGreaterThanOrEqual(8);
      expect(p.x).toBeLessThanOrEqual(792);
      expect(p.y).toBeGreaterThanOrEqual(8);
      expect(p.y).toBeLessThanOrEqual(592);
    }
  });
});

async function startNetwork(text: string) {
  const out = fakeApi();
  const plugin = new NetworkGraphPlugin();
  await plugin.init(out.api);
  await plugin.loadData?.(new File([text], 'net.csv'));
  return { plugin, ...out };
}

describe('network graph · plugin', () => {
  it('declares the spec parameters with the documented defaults and bilingual labels', async () => {
    const { plugin } = await startNetwork('A,B,1\nB,C,1\nC,A,1\n');
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('layout')).toMatchObject({ type: 'select', value: 'force' });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    expect(pick('iterations')).toMatchObject({ type: 'range', value: 200 });
    expect(pick('edgeWeighted')).toMatchObject({ type: 'checkbox', value: true });
    expect(pick('directed')).toMatchObject({ type: 'checkbox', value: false });
    expect(pick('pruneIsolated')).toMatchObject({ type: 'checkbox', value: false });
    const options = (key: string) => {
      const def = pick(key);
      return def.type === 'select' ? def.options.map((o) => o.value) : [];
    };
    expect(options('layout')).toEqual(['force', 'fr', 'circular']);
    for (const def of defs) {
      expect(def.labelI18n?.['zh-CN'], `${def.key} zh`).toBeTruthy();
      expect(def.labelI18n?.['en-US'], `${def.key} en`).toBeTruthy();
    }
  });

  it('publishes the metrics and a stable layout fingerprint', async () => {
    const { plugin } = await startNetwork('A,B,1\nB,C,1\nC,A,1\n');
    const byKey = published(plugin.manifest.id);
    expect(byKey.nodeCount).toBe('3');
    expect(byKey.edgeCount).toBe('3');
    expect(Number(byKey.avgDegree)).toBeCloseTo(2, 6);
    expect(Number(byKey.avgClustering)).toBeCloseTo(1, 6);
    expect(byKey.components).toBe('1');
    expect(byKey.layout).toBe('force · 200 it');
    expect(byKey.seed).toBe('42');
    expect(byKey.layoutFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
    const before = byKey.layoutFingerprint;
    plugin.updateParams({ seed: 7 });
    expect(published(plugin.manifest.id).layoutFingerprint).not.toBe(before);
    plugin.updateParams({ seed: 42 });
    expect(published(plugin.manifest.id).layoutFingerprint).toBe(before);
    plugin.updateParams({ directed: true });
    expect(published(plugin.manifest.id).strongComponents).toBe('1');
  });

  it('warns on empty data and pushes the layout into Figure Studio', async () => {
    const { notify } = await startNetwork('A\n');
    expect(notify).toHaveBeenCalledWith('warning', expect.stringContaining('No valid network data'));
    const host = figureHost();
    setFigureSheetHost(host);
    try {
      const { plugin } = await startNetwork('A,B,1\nB,C,1\nC,A,1\n');
      plugin.updateParams({ sendToFigure: true, layout: 'circular' });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(1));
      const spec = panelCalls(host)[0]![1];
      expect(spec.series.filter((s) => s.kind === 'line')).toHaveLength(3);
      expect(spec.series.some((s) => s.kind === 'scatter')).toBe(true);
      expect(String(sheetCalls(host)[0]![1].caption)).toContain('layout fingerprint');
    } finally {
      setFigureSheetHost(null);
    }
  });
});

// ---- parallel coordinates (PDF 011) -------------------------------------------

describe('parallel coordinates · standardisation and statistics', () => {
  it('summarises each column and flags constants', () => {
    const rows = [[1, 5], [3, 5], [5, Number.NaN]];
    const first = columnStats(rows, 0);
    const second = columnStats(rows, 1);
    expect(first).toMatchObject({ mean: 3, sd: 2, min: 1, max: 5, median: 3, iqr: 2, constant: false, missing: 0 });
    expect(second.mean).toBe(5);
    expect(second.constant).toBe(true);
    expect(second.missing).toBe(1);
  });

  it('standardises with z-score, min-max, robust or not at all', () => {
    const rows = [[1, 10], [2, 20], [3, 30]];
    const z = normalizeParallel(rows, 2, 'zscore', 'drop').rows;
    for (let c = 0; c < 2; c += 1) {
      const values = z.map((row) => row[c]!);
      expect(values.reduce((a, b) => a + b, 0) / 3).toBeCloseTo(0, 12);
      expect(Math.sqrt(values.reduce((a, b) => a + b ** 2, 0) / 2)).toBeCloseTo(1, 12);
    }
    const minmax = normalizeParallel(rows, 2, 'minmax', 'drop').rows;
    expect(minmax[0]).toEqual([0, 0]);
    expect(minmax[2]).toEqual([1, 1]);
    const robust = normalizeParallel(rows, 2, 'robust', 'drop').rows;
    expect(robust[1]).toEqual([0, 0]); // the median maps to 0
    expect(normalizeParallel(rows, 2, 'none', 'drop').rows).toEqual(rows);
    // A constant column collapses to 0 instead of NaN; the other column keeps
    // the sample SD (n − 1) as its scale.
    const constantColumn = normalizeParallel([[4, 1], [4, 2]], 2, 'zscore', 'drop').rows;
    expect([constantColumn[0]![0], constantColumn[1]![0]]).toEqual([0, 0]);
    expect(constantColumn[0]![1]).toBeCloseTo(-Math.SQRT1_2, 12);
    expect(constantColumn[1]![1]).toBeCloseTo(Math.SQRT1_2, 12);
  });

  it('applies the missing-value policies', () => {
    const drop = normalizeParallel([[1, 2], [3, Number.NaN]], 2, 'none', 'drop');
    expect([drop.rows.length, drop.dropped, drop.missing]).toEqual([1, 1, 1]);
    const flag = normalizeParallel([[1, Number.NaN, 3]], 3, 'none', 'flag');
    expect(Number.isNaN(flag.rows[0]![1]!)).toBe(true);
    expect(flag.interpolated).toBe(0);
    const interpolate = normalizeParallel([[1, Number.NaN, 3]], 3, 'none', 'interpolate');
    expect(interpolate.rows[0]).toEqual([1, 2, 3]);
    expect(interpolate.interpolated).toBe(1);
  });

  it('builds a pairwise Pearson matrix and resolves the axis order', () => {
    const rows = [[1, 2, 4], [2, 4, 3], [3, 6, 2], [4, 8, 1]];
    const matrix = correlationMatrix(rows, 3);
    expect(matrix[0]![1]).toBeCloseTo(1, 12);
    expect(matrix[0]![2]).toBeCloseTo(-1, 12);
    expect(matrix[0]![0]).toBe(1);
    expect(Number.isNaN(correlationMatrix([[1, 5], [2, 5]], 2)[0]![1]!)).toBe(true);
    const columns = ['a', 'b', 'c'];
    expect(resolveAxisOrder('c,a', columns)).toEqual([2, 0, 1]);
    expect(resolveAxisOrder('2', columns)).toEqual([1, 0, 2]);
    expect(resolveAxisOrder('', columns)).toEqual([0, 1, 2]);
    expect(resolveAxisOrder('x,1', columns)).toEqual([0, 1, 2]);
    expect(axisOrderFingerprint([0, 1, 2], columns)).not.toBe(axisOrderFingerprint([2, 1, 0], columns));
  });
});

async function startParallel(text: string) {
  const out = fakeApi();
  const plugin = new ParallelCoordinatesPlugin();
  await plugin.init(out.api);
  await plugin.loadData?.(new File([text], 'p.csv'));
  return { plugin, ...out };
}

describe('parallel coordinates · plugin', () => {
  it('declares the spec parameters and publishes the summaries', async () => {
    const { plugin } = await startParallel('a,b,c\n1,2,3\n2,4,6\n3,6,9\n4,8,12\n');
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('normalize')).toMatchObject({ type: 'select', value: 'minmax' });
    expect(pick('missingPolicy')).toMatchObject({ type: 'select', value: 'drop' });
    expect(pick('axisOrder')).toMatchObject({ type: 'text', value: '' });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    const options = (key: string) => {
      const def = pick(key);
      return def.type === 'select' ? def.options.map((o) => o.value) : [];
    };
    expect(options('normalize')).toEqual(['minmax', 'zscore', 'robust', 'none']);
    expect(options('missingPolicy')).toEqual(['drop', 'interpolate', 'flag']);
    for (const def of defs) {
      expect(def.labelI18n?.['zh-CN'], `${def.key} zh`).toBeTruthy();
      expect(def.labelI18n?.['en-US'], `${def.key} en`).toBeTruthy();
    }
    const byKey = published(plugin.manifest.id);
    expect(byKey.n).toBe('4');
    expect(byKey.columns).toBe('3');
    expect(Number(byKey['mean:a'])).toBeCloseTo(0.5, 6); // min-max: [0, 1] → mean 0.5
    expect(byKey.strongestCorrelation).toContain('1');
    expect(byKey.axisOrderFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
    plugin.updateParams({ axisOrder: 'c,a', normalize: 'zscore' });
    const after = published(plugin.manifest.id);
    expect(after.axisOrder).toBe('c → a → b');
    expect(after.axisOrderFingerprint).not.toBe(byKey.axisOrderFingerprint);
    expect(Number(after['mean:a'])).toBeCloseTo(0, 6);
  });

  it('handles missing values and constant columns', async () => {
    const { plugin } = await startParallel('a,b\n1,5\n2,5\nNA,5\n');
    const byKey = published(plugin.manifest.id);
    expect(byKey.n).toBe('2'); // the NA row is dropped
    expect(byKey.missingCount).toBe('1');
    expect(byKey.constantColumns).toBe('1');
    plugin.updateParams({ missingPolicy: 'flag' });
    expect(published(plugin.manifest.id).n).toBe('3');
  });

  it('pushes the polylines with the ordered axis ticks', async () => {
    const host = figureHost();
    setFigureSheetHost(host);
    try {
      const { plugin } = await startParallel('a,b,c\n1,2,3\n4,5,6\n');
      plugin.updateParams({ axisOrder: 'c,b,a', sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(1));
      const spec = panelCalls(host)[0]![1];
      expect(spec.series).toHaveLength(2);
      expect(spec.xTicksOverride).toEqual([
        { pos: 0, label: 'c' },
        { pos: 1, label: 'b' },
        { pos: 2, label: 'a' },
      ]);
      expect(spec.yLabel).toContain('standardised');
    } finally {
      setFigureSheetHost(null);
    }
  });
});

// ---- point cloud (PDF 012) ----------------------------------------------------

describe('point cloud · geometry and sampling', () => {
  it('parses coordinate rows and molecular XYZ rows', () => {
    const points = parsePoints('1 2\n3 4 5\n# comment\nC 0 0 0\nO 1 0 0\n');
    expect(points).toEqual([
      { x: 1, y: 2, z: 0 },
      { x: 3, y: 4, z: 5 },
      { x: 0, y: 0, z: 0 },
      { x: 1, y: 0, z: 0 },
    ]);
    expect(parsePoints('')).toEqual([]);
    expect(parsePoints('NA 1 2\n1 x 3\n')).toEqual([]);
  });

  it('measures the exact 3-D bbox and the density', () => {
    const points = [
      { x: 0, y: 0, z: 0 },
      { x: 2, y: 4, z: 6 },
    ];
    const bbox = bbox3(points);
    expect(bbox.min).toEqual([0, 0, 0]);
    expect(bbox.max).toEqual([2, 4, 6]);
    expect(bbox.size).toEqual([2, 4, 6]);
    expect(bbox.diagonal).toBeCloseTo(Math.sqrt(56), 12);
    expect(densityOf(points, bbox)).toBeCloseTo(2 / 48, 12);
    expect(densityOf([], bbox3([]))).toBeNaN();
  });

  it('downsamples to one centroid per occupied voxel, order-independent', () => {
    // A 2x2x2 grid of voxels with two points in the (0,0,0) cell.
    const points = [
      { x: 0.2, y: 0.2, z: 0.2 },
      { x: 0.4, y: 0.4, z: 0.4 },
      { x: 1.5, y: 0.5, z: 0.5 },
      { x: 0.5, y: 1.5, z: 0.5 },
      { x: 0.5, y: 0.5, z: 1.5 },
      { x: 1.5, y: 1.5, z: 1.5 },
    ];
    const result = voxelize(points, 1);
    expect(result.voxels).toBe(5);
    expect(result.points[0]!.x).toBeCloseTo(0.3, 12);
    expect(result.points[0]!.y).toBeCloseTo(0.3, 12);
    expect(result.points[0]!.z).toBeCloseTo(0.3, 12);
    const shuffled = voxelize([...points].reverse(), 1);
    expect(shuffled).toEqual(result);
    // The theoretical voxel count equals the drawn count.
    const sampled = sampleCloud(points, { sampling: 'voxel', sampleN: 10, voxelSize: 1, seed: 42 });
    expect([sampled.points.length, sampled.voxels]).toEqual([5, 5]);
    expect(sampled.mode).toBe('voxel');
  });

  it('random sampling is seeded and falls back for an illegal voxel size', () => {
    const points = Array.from({ length: 100 }, (_, i) => ({ x: i, y: i % 7, z: 0 }));
    const model = { sampling: 'random' as const, sampleN: 10, voxelSize: 1, seed: 42 };
    const first = sampleCloud(points, model);
    expect(first.points).toHaveLength(10);
    expect(sampleCloud(points, model)).toEqual(first);
    expect(sampleCloud(points, { ...model, seed: 7 }).points).not.toEqual(first.points);
    const fallback = sampleCloud(points, { sampling: 'voxel', sampleN: 10, voxelSize: 0, seed: 42 });
    expect(fallback).toMatchObject({ mode: 'none', fallback: true });
    expect(fallback.points).toHaveLength(100);
  });

  it('counts robust outliers and fingerprints the cloud', () => {
    const cluster = Array.from({ length: 20 }, (_, i) => ({ x: Math.cos(i) * 0.01, y: Math.sin(i) * 0.01, z: 0 }));
    expect(outlierCount(cluster)).toBe(0);
    expect(outlierCount([...cluster, { x: 10, y: 10, z: 10 }])).toBe(1);
    expect(cloudFingerprint(cluster)).toMatch(/^[0-9a-f]{16}$/);
    expect(cloudFingerprint(cluster)).toBe(cloudFingerprint([...cluster]));
    expect(cloudFingerprint(cluster)).not.toBe(cloudFingerprint([...cluster, { x: 1, y: 1, z: 1 }]));
  });
});

async function startCloud(text: string) {
  const out = fakeApi();
  const plugin = new PointCloudPlugin();
  await plugin.init(out.api);
  await plugin.loadData?.(new File([text], 'cloud.xyz'));
  return { plugin, ...out };
}

describe('point cloud · plugin', () => {
  it('declares the spec parameters and publishes the metrics', async () => {
    const { plugin } = await startCloud('0 0 0\n2 4 6\n1 1 1\n');
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('sampling')).toMatchObject({ type: 'select', value: 'none' });
    expect(pick('unit')).toMatchObject({ type: 'select', value: 'mm' });
    expect(pick('coordinateSystem')).toMatchObject({ type: 'select', value: 'cartesian' });
    expect(pick('voxelSize')).toMatchObject({ type: 'number', value: 1 });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    const options = (key: string) => {
      const def = pick(key);
      return def.type === 'select' ? def.options.map((o) => o.value) : [];
    };
    expect(options('sampling')).toEqual(['none', 'random', 'voxel']);
    expect(options('unit')).toEqual(['mm', 'cm', 'm', 'um', 'nm']);
    for (const def of defs) {
      expect(def.labelI18n?.['zh-CN'], `${def.key} zh`).toBeTruthy();
      expect(def.labelI18n?.['en-US'], `${def.key} en`).toBeTruthy();
    }
    const byKey = published(plugin.manifest.id);
    expect(byKey.pointCount).toBe('3');
    expect(byKey.drawn).toBe('3');
    expect(byKey.bbox).toBe('2 × 4 × 6');
    expect(parseFloat(byKey.density!)).toBeGreaterThan(0);
    expect(byKey.unit).toBe('mm');
    expect(byKey.sampling).toBe('none');
    expect(byKey.cloudFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('reports the voxel count and exports exactly the drawn cloud', async () => {
    const text = '0.2 0.2 0.2\n0.4 0.4 0.4\n1.5 1.5 1.5\n';
    const { plugin, exportFile } = await startCloud(text);
    plugin.updateParams({ sampling: 'voxel', voxelSize: 1, exportCsv: true });
    const byKey = published(plugin.manifest.id);
    expect(byKey.drawn).toBe('2');
    expect(byKey.voxels).toBe('2');
    const lines = (await (exportFile.mock.calls[0]![1] as Blob).text())
      .replace(/^\uFEFF/, '')
      .split('\r\n');
    expect(lines[0]).toBe('x,y,z');
    expect(lines.slice(1)).toEqual(['0.30000000000000004,0.30000000000000004,0.30000000000000004', '1.5,1.5,1.5']);
    // A rerun reproduces the sampled fingerprint.
    expect(published(plugin.manifest.id).cloudFingerprint).toBe(byKey.cloudFingerprint);
  });

  it('warns on empty input and on an illegal voxel size', async () => {
    const { notify } = await startCloud('');
    expect(notify).toHaveBeenCalledWith('warning', expect.stringContaining('Parsed 0 points'));
    const { plugin } = await startCloud('0 0 0\n1 1 1\n');
    plugin.updateParams({ sampling: 'voxel', voxelSize: 0 });
    expect(published(plugin.manifest.id).fallback).toBe('none');
  });

  it('pushes the projected points into the Figure Studio panel', async () => {
    const host = figureHost();
    setFigureSheetHost(host);
    try {
      const { plugin } = await startCloud('0 0 0\n1 2 3\n2 4 6\n');
      plugin.updateParams({ sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(1));
      const spec = panelCalls(host)[0]![1];
      expect(spec.series).toHaveLength(1);
      expect(spec.series[0]!.kind).toBe('scatter');
      expect(spec.series[0]!.points).toHaveLength(3);
      expect(spec.xLabel).toContain('mm');
    } finally {
      setFigureSheetHost(null);
    }
  });
});

// ---- 3-D point cloud (PDF 013) ------------------------------------------------

describe('3-D point cloud · camera and slices', () => {
  it('places the camera on the declared sphere and fingerprints it', () => {
    expect(cameraPosition(0, 0, 10, [0, 0, 0])).toEqual([0, 0, 10]);
    const east = cameraPosition(90, 0, 10, [1, 2, 3]);
    expect(east[0]).toBeCloseTo(11, 12);
    expect(east[1]).toBeCloseTo(2, 12);
    expect(east[2]).toBeCloseTo(3, 12);
    expect(cameraPosition(0, 90, 5, [0, 0, 0])[1]).toBeCloseTo(5, 12);
    expect(cameraFingerprint(30, 20, 50)).toMatch(/^[0-9a-f]{16}$/);
    expect(cameraFingerprint(30, 20, 50)).toBe(cameraFingerprint(30, 20, 50));
    expect(cameraFingerprint(30, 20, 50)).not.toBe(cameraFingerprint(31, 20, 50));
  });

  it('slices along an axis and reports the slab statistics', () => {
    const positions = [0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 2];
    const slab = sliceCloud(positions, 'z', 0, 1);
    expect(slab.count).toBe(3);
    expect(slab.indices).toEqual([0, 1, 2]);
    expect([slab.min, slab.max]).toEqual([0, 1]);
    expect(slab.mean).toBeCloseTo(1 / 3, 12);
    const empty = sliceCloud(positions, 'x', 5, 6);
    expect(empty.count).toBe(0);
    expect(Number.isNaN(empty.mean)).toBe(true);
    expect(parseSliceRange('1,2')).toEqual([1, 2]);
    expect(parseSliceRange('2,1')).toEqual([1, 2]);
    expect(parseSliceRange('')).toBeNull();
    expect(parseSliceRange('1')).toBeNull();
  });

  it('fingerprints the loaded coordinates', () => {
    expect(positionsFingerprint([0, 0, 0, 1, 1, 1])).toMatch(/^[0-9a-f]{16}$/);
    expect(positionsFingerprint([0, 0, 0, 1, 1, 1])).toBe(positionsFingerprint([0, 0, 0, 1, 1, 1]));
    expect(positionsFingerprint([0, 0, 0, 1, 1, 1])).not.toBe(positionsFingerprint([0, 0, 0, 1, 1, 2]));
  });
});

async function startCloud3D(text: string) {
  const out = fakeApi();
  const plugin = new PointCloud3DPlugin();
  await plugin.init(out.api);
  await plugin.loadData?.(new File([text], 'cloud.xyz'));
  return { plugin, ...out };
}

describe('3-D point cloud · plugin', () => {
  it('publishes the camera, the slice and the fingerprints', async () => {
    const { plugin } = await startCloud3D('0 0 0\n1 0 0\n0 0 1\n0 0 2\n');
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('cameraAzimuth')).toMatchObject({ type: 'range', value: 37 });
    expect(pick('cameraElevation')).toMatchObject({ type: 'range', value: 29 });
    expect(pick('fov')).toMatchObject({ type: 'range', value: 50 });
    expect(pick('sliceAxis')).toMatchObject({ type: 'select', value: 'z' });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    const byKey = published(plugin.manifest.id);
    expect(byKey.pointCount).toBe('4/4');
    expect(byKey.cameraFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.sliceAxis).toBe('z');
    expect(byKey.sliceCount).toBe('4');
    expect(byKey.positionsHash).toMatch(/^[0-9a-f]{16}$/);
    plugin.updateParams({ sliceRange: '0,1' });
    expect(published(plugin.manifest.id).sliceCount).toBe('3');
    plugin.updateParams({ cameraAzimuth: 200, fov: 200 });
    const clamped = published(plugin.manifest.id);
    expect(clamped.cameraAzimuth).toContain('180');
    expect(clamped.fov).toContain('100');
  });

  it('warns on empty input without a 3-D scene', async () => {
    const { notify } = await startCloud3D('');
    expect(notify).toHaveBeenCalledWith('warning', expect.stringContaining('Parsed 0 points'));
  });
});

// ---- radar chart (PDF 014) ----------------------------------------------------

describe('radar chart · normalisation and missing angles', () => {
  const input = () => ({
    labels: ['a', 'b', 'c'],
    series: [
      { name: 's1', values: [1, 2, 3] },
      { name: 's2', values: [3, 6, 9] },
    ],
  });
  const options = (patch: Record<string, unknown> = {}) => ({
    normalize: 'perAxis' as const,
    missingAngle: 'zero' as const,
    rMin: 0,
    rMax: 1,
    seed: 42,
    ...patch,
  });

  it('normalises per axis, globally or not at all', () => {
    const perAxis = prepareRadar(input(), options());
    expect(perAxis.series[0]!.values).toEqual([0, 0, 0]);
    expect(perAxis.series[1]!.values).toEqual([1, 1, 1]);
    const global = prepareRadar(input(), options({ normalize: 'global' }));
    expect(global.series[0]!.values[1]).toBeCloseTo(0.125, 12);
    expect(global.series[1]!.values[2]).toBeCloseTo(1, 12);
    expect(prepareRadar(input(), options({ normalize: 'none' })).series[0]!.values).toEqual([1, 2, 3]);
  });

  it('handles missing angles with zero, circular interpolation or a dropped axis', () => {
    const holed = { labels: ['a', 'b', 'c', 'd'], series: [{ name: 's', values: [1, Number.NaN, 3, 5] }] };
    const zero = prepareRadar(holed, options({ normalize: 'none', missingAngle: 'zero' }));
    expect(zero.series[0]!.values).toEqual([1, 0, 3, 5]);
    expect([zero.missingCount, zero.filled]).toEqual([1, 1]);
    const interpolated = prepareRadar(holed, options({ normalize: 'none', missingAngle: 'interpolate' }));
    expect(interpolated.series[0]!.values).toEqual([1, 2, 3, 5]);
    // A gap at the seam interpolates between the last and the first value.
    const wrapped = prepareRadar(
      { labels: ['a', 'b', 'c', 'd'], series: [{ name: 's', values: [Number.NaN, 2, 4, 6] }] },
      options({ normalize: 'none', missingAngle: 'interpolate' }),
    );
    expect(wrapped.series[0]!.values[0]).toBeCloseTo(4, 12);
    const dropped = prepareRadar(
      { labels: ['a', 'b', 'c'], series: [{ name: 's1', values: [1, Number.NaN, 3] }, { name: 's2', values: [2, 4, 6] }] },
      options({ missingAngle: 'drop', normalize: 'none' }),
    );
    expect(dropped.labels).toEqual(['a', 'c']);
    expect(dropped.droppedAxes).toBe(1);
    expect(dropped.series[1]!.values).toEqual([2, 6]);
  });

  it('computes the distortion index and the radial-domain fallback', () => {
    expect(shapeDistortion([1, 1, 1, 1])).toBeCloseTo(0, 12);
    expect(shapeDistortion([0, 0, 0, 0])).toBeCloseTo(1, 12);
    expect(radarArea([1, 1, 1, 1])).toBeCloseTo(2, 12);
    const single = prepareRadar(
      { labels: ['a', 'b', 'c'], series: [{ name: 's', values: [1, 1, 1] }] },
      options({ normalize: 'none' }),
    );
    expect(single.distortionIndex).toBeCloseTo(0, 12);
    const invalid = prepareRadar(input(), options({ rMin: 1, rMax: 1 }));
    expect([invalid.invalidDomain, invalid.rMin, invalid.rMax]).toEqual([true, 0, 1]);
    expect(radarFingerprint(invalid)).toMatch(/^[0-9a-f]{16}$/);
  });
});

async function startRadar(text: string) {
  const out = fakeApi();
  const plugin = new PolarPlotPlugin();
  await plugin.init(out.api);
  await plugin.loadData?.(new File([text], 'radar.csv'));
  return { plugin, ...out };
}

describe('radar chart · plugin', () => {
  it('declares the spec parameters and publishes the distortion and axis values', async () => {
    const { plugin } = await startRadar('axis,a,b,c\ns1,1,2,3\ns2,3,6,9\n');
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('normalize')).toMatchObject({ type: 'select', value: 'perAxis' });
    expect(pick('missingAngle')).toMatchObject({ type: 'select', value: 'zero' });
    expect(pick('thetaScale')).toMatchObject({ type: 'range', value: 1 });
    expect(pick('rMin')).toMatchObject({ type: 'number', value: 0 });
    expect(pick('rMax')).toMatchObject({ type: 'number', value: 1 });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    const options = (key: string) => {
      const def = pick(key);
      return def.type === 'select' ? def.options.map((o) => o.value) : [];
    };
    expect(options('normalize')).toEqual(['perAxis', 'global', 'none']);
    expect(options('missingAngle')).toEqual(['zero', 'interpolate', 'drop']);
    for (const def of defs) {
      expect(def.labelI18n?.['zh-CN'], def.key + ' zh').toBeTruthy();
      expect(def.labelI18n?.['en-US'], def.key + ' en').toBeTruthy();
    }
    const byKey = published(plugin.manifest.id);
    expect(byKey.axes).toBe('3');
    expect(byKey.series).toBe('2');
    expect(Number(byKey['axis:a'])).toBe(0);
    expect(Number(byKey.distortionIndex)).toBeCloseTo(0.5, 6);
    expect(byKey.radarFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
    plugin.updateParams({ rMin: 2, rMax: 2 });
    expect(published(plugin.manifest.id).invalidDomain).toBe('fallback [0, 1]');
  });

  it('pushes closed polylines into the Figure Studio panel', async () => {
    const host = figureHost();
    setFigureSheetHost(host);
    try {
      const { plugin } = await startRadar('axis,a,b,c\ns1,1,2,3\ns2,3,6,9\n');
      plugin.updateParams({ sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(1));
      const spec = panelCalls(host)[0]![1];
      expect(spec.series).toHaveLength(2);
      expect(spec.series[0]!.points![0]).toEqual(spec.series[0]!.points!.at(-1));
    } finally {
      setFigureSheetHost(null);
    }
  });
});


// ---- Q–Q plot (PDF 015) -------------------------------------------------------

describe('Q–Q plot · distribution fitting', () => {
  it('fits the normal, exponential, gamma and Weibull families', () => {
    const normal = normalSample(200, 11);
    const normalFit = fitDistribution(normal, 'normal', 'mle');
    expect(normalFit.params[0]).toBeCloseTo(0, 0);
    expect(normalFit.params[1]).toBeCloseTo(1, 0);
    const exponential = Array.from({ length: 200 }, (_, i) => -Math.log(1 - (i + 0.5) / 200) * 2);
    expect(fitDistribution(exponential, 'exponential', 'mle').params[0]).toBeCloseTo(0.5, 0);
    // Gamma(2, 3) as a sum of two exponentials(3).
    const rng = mulberry32(9);
    const gammaSample = Array.from({ length: 400 }, () =>
      -3 * Math.log(Math.max(rng(), 1e-12)) - 3 * Math.log(Math.max(rng(), 1e-12)),
    );
    const gammaFit = fitDistribution(gammaSample, 'gamma', 'mom');
    expect(gammaFit.params[0]).toBeCloseTo(2, 0);
    expect(gammaFit.params[1]).toBeCloseTo(3, 0);
    const weibullSample = Array.from(
      { length: 400 },
      (_, i) => 3 * Math.pow(-Math.log(1 - (i + 0.5) / 400), 0.5),
    );
    const weibullFit = fitDistribution(weibullSample, 'weibull', 'mom');
    expect(Math.abs(weibullFit.params[0]! - 2) / 2).toBeLessThan(0.15);
  });

  it('round-trips the quantiles through the CDF', () => {
    const fits = [
      fitDistribution(normalSample(50, 5), 'normal', 'mle'),
      fitDistribution([1, 2, 3, 4, 5], 'exponential', 'mle'),
      fitDistribution([1, 2, 3, 4, 5], 'gamma', 'mom'),
      fitDistribution([1, 2, 3, 4, 5], 'weibull', 'mom'),
    ];
    for (const fit of fits) {
      for (const p of [0.1, 0.5, 0.9]) {
        expect(distributionCdf(fit, distributionQuantile(fit, p))).toBeCloseTo(p, 6);
      }
    }
    expect(Number.isNaN(fitDistribution([-1, 1, 2], 'gamma', 'mle').params[0]!)).toBe(true);
    expect(Number.isNaN(fitDistribution([2, 2, 2], 'normal', 'mle').params[0]!)).toBe(true);
  });
});

describe('Q–Q plot · tests and band', () => {
  it('KS and AD separate normal samples from exponential ones', () => {
    const normal = normalSample(300, 21);
    const normalFit = fitDistribution(normal, 'normal', 'mle');
    expect(ksTest(normal, normalFit).pValue).toBeGreaterThan(0.05);
    expect(adTest(normal, normalFit).pValue).toBeGreaterThan(0.05);
    const exponential = Array.from({ length: 300 }, (_, i) => -Math.log(1 - (i + 0.5) / 300));
    const asNormal = fitDistribution(exponential, 'normal', 'mle');
    expect(ksTest(exponential, asNormal).pValue).toBeLessThan(0.01);
    expect(adTest(exponential, asNormal).pValue).toBeLessThan(0.01);
    expect(adTest([1, 2, 3], normalFit).pValue).toBeNaN(); // n < 8
  });

  it('Shapiro–Francia separates the same samples and is seeded', () => {
    const normal = normalSample(100, 3);
    const result = shapiroFranciaTest(normal, 42);
    expect(result.pValue).toBeGreaterThan(0.05);
    expect(shapiroFranciaTest(normal, 42)).toEqual(result);
    const exponential = Array.from({ length: 100 }, (_, i) => -Math.log(1 - (i + 0.5) / 100));
    expect(shapiroFranciaTest(exponential, 42).pValue).toBeLessThan(0.01);
    expect(Number.isNaN(shapiroFranciaTest([2, 2, 2, 2], 42).pValue)).toBe(true);
  });

  it('builds a monotone delta-method band containing the quantiles', () => {
    const fit = fitDistribution(normalSample(100, 4), 'normal', 'mle');
    const band = qqBand(fit, 100, 0.05);
    expect(band).toHaveLength(100);
    for (const entry of band) {
      expect(entry.low).toBeLessThanOrEqual(entry.theoretical);
      expect(entry.theoretical).toBeLessThanOrEqual(entry.high);
    }
    const middle = band[50]!;
    const tail = band[2]!;
    expect(tail.high - tail.low).toBeGreaterThan(middle.high - middle.low);
  });
});

async function startQQ(text: string) {
  const out = fakeApi();
  const plugin = new QQPlotPlugin();
  await plugin.init(out.api);
  await plugin.loadData?.(new File([text], 'sample.csv'));
  return { plugin, ...out };
}

describe('Q–Q plot · plugin', () => {
  it('declares the spec parameters and publishes the fit and the test', async () => {
    const text = normalSample(100, 8).map(String).join('\n');
    const { plugin } = await startQQ(text);
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('distribution')).toMatchObject({ type: 'select', value: 'normal' });
    expect(pick('fitMethod')).toMatchObject({ type: 'select', value: 'mle' });
    expect(pick('test')).toMatchObject({ type: 'select', value: 'shapiro' });
    expect(pick('alpha')).toMatchObject({ type: 'number', value: 0.05 });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    const options = (key: string) => {
      const def = pick(key);
      return def.type === 'select' ? def.options.map((o) => o.value) : [];
    };
    expect(options('distribution')).toEqual(['normal', 'exponential', 'gamma', 'weibull']);
    expect(options('fitMethod')).toEqual(['mle', 'mom']);
    expect(options('test')).toEqual(['shapiro', 'ad', 'ks']);
    for (const def of defs) {
      expect(def.labelI18n?.['zh-CN'], def.key + ' zh').toBeTruthy();
      expect(def.labelI18n?.['en-US'], def.key + ' en').toBeTruthy();
    }
    const byKey = published(plugin.manifest.id);
    expect(byKey.n).toBe('100');
    expect(byKey.distribution).toBe('normal · mle');
    expect(byKey.test).toBe('shapiro');
    expect(Number(byKey['param:0'])).toBeCloseTo(0, 0);
    expect(byKey.pValue).toBeTruthy();
    expect(Number(byKey.effectSize)).toBeGreaterThan(0.9);
    expect(byKey.fitFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
    // A normal sample with negatives cannot be fitted as exponential.
    plugin.updateParams({ distribution: 'exponential', fitMethod: 'mom', test: 'ks' });
    expect(published(plugin.manifest.id).fit).toBe('undefined');
  });

  it('exports the plotted quantiles with the band and refuses before data', async () => {
    const { plugin, exportFile } = await startQQ([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].join('\n'));
    plugin.updateParams({ distribution: 'normal', exportCsv: true });
    const lines = (await (exportFile.mock.calls[0]![1] as Blob).text()).replace(/^\uFEFF/, '').split('\r\n');
    expect(lines[0]).toBe('theoretical,sample,bandLow,bandHigh');
    expect(lines).toHaveLength(11);
    for (const line of lines.slice(1)) expect(line.split(',')).toHaveLength(4);
    const fresh = new QQPlotPlugin();
    const api = fakeApi();
    await fresh.init(api.api);
    fresh.updateParams({ exportCsv: true });
    expect(api.exportFile).not.toHaveBeenCalled();
    expect(api.notify).toHaveBeenCalledWith('warning', expect.any(String));
  });

  it('pushes the points, the reference and the band into Figure Studio', async () => {
    const host = figureHost();
    setFigureSheetHost(host);
    try {
      const { plugin } = await startQQ([1, 2, 3, 4, 5, 6, 7, 8].join('\n'));
      plugin.updateParams({ sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(1));
      const spec = panelCalls(host)[0]![1];
      expect(spec.series.map((s) => s.kind)).toEqual(['scatter', 'line', 'line', 'line']);
      expect(spec.series[1]!.name).toBe('reference');
      expect(spec.title).toContain('normal');
    } finally {
      setFigureSheetHost(null);
    }
  });
});


// ---- Sankey diagram (PDF 016) -------------------------------------------------

/** Balanced: A → B → {C, D}; every transshipment node balances exactly. */
const BALANCED_FLOW = 'A,B,10\nB,C,6\nB,D,4\n';

function sankey(text: string, patch: Partial<{ tolerance: number; rounding: number }> = {}): SankeyAnalysis {
  return analyseSankey(parseSankeyData(text), { tolerance: 1e-6, rounding: 6, ...patch });
}

describe('sankey · node and edge contract', () => {
  it('resolves a named header and falls back to the positional columns', () => {
    const named = resolveSankeyColumns([['target', 'source', 'weight'], ['B', 'A', '3']]);
    expect(named).toEqual({ source: 1, target: 0, value: 2, hasHeader: true });
    const chinese = resolveSankeyColumns([['源', '目标', '流量'], ['A', 'B', '3']]);
    expect(chinese).toEqual({ source: 0, target: 1, value: 2, hasHeader: true });
    expect(resolveSankeyColumns([['A', 'B', '3']])).toEqual({ source: 0, target: 1, value: 2, hasHeader: false });
    const parsed = parseSankeyData('source,target,value\nA,B,10\nB,C,10');
    expect(parsed.links).toEqual([
      { source: 'A', target: 'B', value: 10 },
      { source: 'B', target: 'C', value: 10 },
    ]);
  });

  it('keeps the magnitude of a negative flow and records the sign as an issue', () => {
    const parsed = parseSankeyData('A,B,-5\nB,C,5\n');
    expect(parsed.links[0]).toEqual({ source: 'A', target: 'B', value: 5, negative: true });
    const negative = parsed.issues.find((issue) => issue.kind === 'negative')!;
    expect(negative.count).toBe(1);
    expect(negative.detail).toContain('B');
    const analysis = analyseSankey(parsed, { tolerance: 1e-6, rounding: 6 });
    expect(analysis.links[0]!.raw).toBe(5);
    expect(analysis.links[0]!.note).toBe('negative');
    expect(analysis.conservation.status).toBe('PASS');
  });

  it('drops self loops before the layout instead of bending them into a ribbon', () => {
    const parsed = parseSankeyData('A,A,3\nA,B,4\nB,C,4\n');
    expect(parsed.issues.find((issue) => issue.kind === 'self-loop')!.count).toBe(1);
    expect(parsed.links).toEqual([
      { source: 'A', target: 'B', value: 4 },
      { source: 'B', target: 'C', value: 4 },
    ]);
    expect(parsed.nodes).toEqual(['A', 'B', 'C']);
  });

  it('reports duplicated edges, unreadable cells and missing endpoints', () => {
    const parsed = parseSankeyData('A,B,1\nA,B,2\nC,D,abc\n, E,3\n');
    expect(parsed.issues.find((issue) => issue.kind === 'duplicate')!.count).toBe(1);
    const invalid = parsed.issues.find((issue) => issue.kind === 'invalid')!;
    expect(invalid.count).toBe(1);
    expect(invalid.detail).toContain('line 3');
    expect(parsed.issues.find((issue) => issue.kind === 'missing')!.count).toBe(1);
    // The two good rows survive: both A→B edges stack, C→D is dropped.
    expect(parsed.links.map((link) => `${link.source}-${link.target}:${link.value}`)).toEqual(['A-B:1', 'A-B:2']);
  });

  it('counts a value-less edge as one unit and reports declared isolated nodes', () => {
    const units = parseSankeyData('A,B\nB,C\n');
    expect(units.links.map((link) => link.value)).toEqual([1, 1]);
    expect(units.issues.find((issue) => issue.kind === 'unit')!.count).toBe(2);
    expect(units.hasValues).toBe(false);

    const json = parseSankeyData(JSON.stringify({ nodes: [{ id: 'A' }, { id: 'B' }, { id: 'Z' }], links: [{ source: 'A', target: 'B', value: 2 }] }));
    expect(json.nodes).toEqual(['A', 'B']);
    expect(json.isolated).toEqual(['Z']);
    expect(json.issues.find((issue) => issue.kind === 'isolated')!.detail).toBe('Z');
  });
});

describe('sankey · mass conservation', () => {
  it('passes a balanced graph with an imbalance below 1e-9', () => {
    const analysis = sankey(BALANCED_FLOW);
    expect(analysis.conservation.status).toBe('PASS');
    expect(analysis.conservation.maxImbalance).toBeLessThan(1e-9);
    expect(analysis.conservation.totalFlow).toBe(20);
    expect(analysis.conservation.sourceTotal).toBe(10);
    expect(analysis.conservation.sinkTotal).toBe(10);
    expect(analysis.conservation.sinkGap).toBe(0);
    expect(analysis.sources).toEqual(['A']);
    expect(analysis.sinks.sort()).toEqual(['C', 'D']);
  });

  it('fails an unbalanced transshipment node and names it', () => {
    const analysis = sankey('A,B,10\nB,C,8\n');
    expect(analysis.conservation.status).toBe('FAIL');
    expect(analysis.conservation.maxImbalance).toBe(2);
    expect(analysis.conservation.worstNode).toBe('B');
    // The aggregate leak between the two sides of the graph is reported too.
    expect(analysis.conservation.sourceTotal).toBe(10);
    expect(analysis.conservation.sinkTotal).toBe(8);
    expect(analysis.conservation.sinkGap).toBe(2);
    // Pure sources and sinks are exempt: only nodes that receive and send are checked.
    const leaves = sankey('A,B,10\nC,D,7\n');
    expect(leaves.conservation.status).toBe('PASS');
    expect(leaves.conservation.maxImbalance).toBe(0);
    expect(leaves.conservation.sinkGap).toBe(0);
  });

  it('respects the tolerance boundary', () => {
    expect(sankey('A,B,1\nB,C,1.0000005').conservation.status).toBe('PASS');
    expect(sankey('A,B,1\nB,C,1.000005').conservation.status).toBe('FAIL');
    // ε = 0 leaves only the rounding slack: with 6 decimals a 2-edge node has 1e-6.
    const tight = sankey('A,B,1\nB,C,1.0000005', { tolerance: 0 });
    expect(tight.conservation.status).toBe('PASS');
    expect(tight.conservation.roundingBudget).toBeCloseTo(1e-6, 12);
    const strict = sankey('A,B,1\nB,C,1.0000005', { tolerance: 0, rounding: 0 });
    expect(strict.conservation.status).toBe('FAIL');
    expect(strict.conservation.roundingBudget).toBe(0);
  });

  it('rounds the drawn values and reports the worst-case rounding slack', () => {
    expect(roundValue(3.14159, 6)).toBeCloseTo(3.14159, 12);
    expect(roundValue(3.14159, 2)).toBe(3.14);
    expect(roundValue(3.14159, 0)).toBe(3.14159); // 0 = do not round
    expect(roundingUnit(2)).toBeCloseTo(0.005, 12);
    expect(roundingUnit(6)).toBeCloseTo(5e-7, 12);
    expect(roundingUnit(0)).toBe(0);

    const analysis = sankey('A,B,10.004\nB,C,10.004\n', { rounding: 2 });
    expect(analysis.links.map((link) => link.value)).toEqual([10, 10]);
    expect(analysis.conservation.status).toBe('PASS');
    const coarse = sankey('A,B,10.4\nB,C,10.0\n', { rounding: 2 });
    expect(coarse.conservation.status).toBe('FAIL');
    expect(coarse.conservation.maxImbalance).toBeCloseTo(0.4, 12);
  });

  it('breaks a cycle so the graph stays drawable and conserves', () => {
    const analysis = sankey('A,B,5\nB,A,3\nB,C,5\n');
    expect(analysis.cycleEdges).toBe(1);
    expect(analysis.links.filter((link) => link.drawn)).toHaveLength(2);
    const cycled = analysis.links.find((link) => !link.drawn)!;
    expect(cycled.note).toBe('cycle');
    expect(cycled.value).toBe(0);
    expect(analysis.conservation.status).toBe('PASS');
    expect(analysis.conservation.totalFlow).toBe(10);
  });
});

describe('sankey · layout', () => {
  const layoutOf = (analysis: SankeyAnalysis, patch: Partial<{ layout: 'default' | 'mincross'; seed: number }> = {}) =>
    layoutSankey(analysis, {
      layout: 'default',
      seed: 42,
      width: SANKEY_FRAME.width,
      height: SANKEY_FRAME.height,
      nodeWidth: 12,
      gap: 8,
      padding: 24,
      rng: cellRng(patch.seed ?? 42, 1, 1, 23),
      ...patch,
    });

  it('assigns longest-path levels and keeps every box inside the frame', () => {
    const analysis = sankey(BALANCED_FLOW);
    const placed = layoutOf(analysis);
    const levelOf = (id: string) => analysis.nodes.find((node) => node.id === id)!.level;
    expect(levelOf('A')).toBe(0);
    expect(levelOf('B')).toBe(1);
    expect(levelOf('C')).toBe(2);
    expect(placed.levelCount).toBe(3);
    for (const box of placed.boxes) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + 12).toBeLessThanOrEqual(SANKEY_FRAME.width);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(SANKEY_FRAME.height);
    }
    // One square scale for the diagram: a ribbon is `value × ky` thick at both
    // ends and the node boxes stay inside the frame.
    const ribbon = placed.ribbons.find((entry) => entry.source === 'B' && entry.target === 'C')!;
    expect(ribbon.thickness0).toBeCloseTo(ribbon.thickness1, 9);
    expect(ribbon.thickness0).toBeCloseTo(0.6 * boxHeight(placed, 'B'), 9);
    expect(ribbon.thickness1).toBeCloseTo(boxHeight(placed, 'C'), 9);
    expect(ribbon.y0).toBeGreaterThanOrEqual(boxY(placed, 'B'));
    expect(ribbon.x0).toBeCloseTo(boxX(placed, 'B') + 12, 12);
    expect(ribbon.x1).toBeCloseTo(boxX(placed, 'C'), 12);
    // B sends its two ribbons without overlap: their thicknesses fill the box.
    const outgoing = placed.ribbons.filter((entry) => entry.source === 'B');
    expect(outgoing.reduce((sum, entry) => sum + entry.thickness0, 0)).toBeCloseTo(boxHeight(placed, 'B'), 9);
  });

  it('is reproducible: the fingerprint only depends on the parameters', () => {
    const analysis = sankey(BALANCED_FLOW);
    const first = layoutOf(analysis);
    const second = layoutOf(sankey(BALANCED_FLOW));
    expect(second.fingerprint).toBe(first.fingerprint);
    expect(first.fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(layoutOf(analysis, { layout: 'mincross' }).fingerprint).not.toBe(first.fingerprint);
    expect(sankeyLayoutFingerprint(first.boxes, 42, 'default')).toBe(first.fingerprint);
  });

  it('never increases the crossing count when asked to minimise them', () => {
    // A cyclic shift of the targets: the magnitude order crosses twice, the
    // barycentre order (mincross) straightens it out.
    const text = ['S1,T2,1', 'S2,T3,1', 'S3,T1,1'].join('\n');
    const analysis = sankey(text);
    const byDefault = layoutOf(analysis);
    const mincross = layoutOf(analysis, { layout: 'mincross' });
    expect(byDefault.crossings).toBe(2);
    expect(mincross.crossings).toBe(0);
    const order = new Map(mincross.boxes.map((box) => [box.id, box.order]));
    expect(order.get('T2')).toBe(0);
    expect(order.get('T1')).toBe(2);
    // Crossings are counted from the layer ordering, independently of the layout.
    expect(countCrossings([[0, 1], [1, 0]])).toBe(1);
    expect(countCrossings([[0, 0], [1, 1]])).toBe(0);
    // Two ribbons leaving the same node never cross each other.
    expect(countCrossings([[0, 1], [0, 0]])).toBe(0);
  });

  it('samples the ribbon boundary between its two thicknesses', () => {
    const analysis = sankey(BALANCED_FLOW);
    const placed = layoutOf(analysis);
    const ribbon = placed.ribbons[0]!;
    const { top, bottom } = ribbonBoundary(ribbon, 8);
    expect(top).toHaveLength(9);
    expect(bottom).toHaveLength(9);
    expect(top[0]!.x).toBeCloseTo(ribbon.x0, 12);
    expect(top.at(-1)!.x).toBeCloseTo(ribbon.x1, 12);
    expect(top[0]!.y).toBeCloseTo(ribbon.y0, 12);
    expect(bottom[0]!.y).toBeCloseTo(ribbon.y0 + ribbon.thickness0, 12);
    expect(top.at(-1)!.y).toBeCloseTo(ribbon.y1, 12);
    expect(bottom.at(-1)!.y).toBeCloseTo(ribbon.y1 + ribbon.thickness1, 12);
    for (let i = 1; i < top.length; i += 1) expect(top[i]!.x).toBeGreaterThan(top[i - 1]!.x);
  });
});

function boxX(placed: { boxes: Array<{ id: string; x: number }> }, id: string): number {
  return placed.boxes.find((box) => box.id === id)!.x;
}

function boxY(placed: { boxes: Array<{ id: string; y: number }> }, id: string): number {
  return placed.boxes.find((box) => box.id === id)!.y;
}

function boxHeight(placed: { boxes: Array<{ id: string; height: number }> }, id: string): number {
  return placed.boxes.find((box) => box.id === id)!.height;
}

async function startSankey(text: string) {
  const out = fakeApi();
  const plugin = new SankeyPlugin();
  await plugin.init(out.api);
  await plugin.loadData?.(new File([text], 'flow.csv'));
  return { plugin, ...out };
}

describe('sankey · plugin', () => {
  it('declares the spec parameters and publishes the conservation report', async () => {
    const { plugin } = await startSankey(BALANCED_FLOW);
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('tolerance')).toMatchObject({ type: 'number', value: 1e-6 });
    expect(pick('rounding')).toMatchObject({ type: 'number', value: 6 });
    expect(pick('layout')).toMatchObject({ type: 'select', value: 'default' });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    const layout = pick('layout');
    expect(layout.type === 'select' ? layout.options.map((o) => o.value) : []).toEqual(['default', 'mincross']);
    for (const def of defs) {
      expect(def.labelI18n?.['zh-CN'], def.key + ' zh').toBeTruthy();
      expect(def.labelI18n?.['en-US'], def.key + ' en').toBeTruthy();
    }

    const byKey = published(plugin.manifest.id);
    expect(byKey.conservation).toBe('PASS');
    expect(byKey.totalFlow).toBe('20');
    expect(Number(byKey.maxImbalance)).toBeLessThan(1e-9);
    expect(byKey.nodeCount).toBe('4');
    expect(byKey.edgeCount).toBe('3');
    expect(byKey.sources).toBe('1');
    expect(byKey.sinks).toBe('2');
    expect(byKey.crossings).toBe('0');
    expect(byKey.levels).toBe('3');
    expect(byKey.layoutFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('warns on a non-conserving file and republishes FAIL with the offending node', async () => {
    const out = await startSankey('A,B,1\nB,C,0.95\n');
    expect(out.notify).toHaveBeenCalledWith('warning', expect.stringContaining('B'));
    const byKey = published(out.plugin.manifest.id);
    expect(byKey.conservation).toBe('FAIL');
    expect(byKey.worstNode).toBe('B');
    expect(out.plugin.getParams().find((d: ParamDefinition) => d.key === 'tolerance')).toBeTruthy();

    // A second refresh with the same failure does not repeat the notification.
    const before = out.notify.mock.calls.length;
    out.plugin.updateParams({ gap: 10 });
    expect(out.notify.mock.calls.length).toBe(before);
    // Loosening ε past the imbalance flips the verdict back.
    out.plugin.updateParams({ tolerance: 0.1 });
    expect(published(out.plugin.manifest.id).conservation).toBe('PASS');
  });

  it('clamps the parameters and re-fingerprints the layout on a seed change', async () => {
    const { plugin } = await startSankey(BALANCED_FLOW);
    const state = (plugin as unknown as { state: { seed: number; rounding: number; tolerance: number; nodeWidth: number } }).state;
    const fingerprint = () => published(plugin.manifest.id).layoutFingerprint;
    const first = fingerprint();
    plugin.updateParams({ seed: 7 });
    expect(state.seed).toBe(7);
    expect(published(plugin.manifest.id).seed).toBe('7');
    expect(fingerprint()).not.toBe(first);
    plugin.updateParams({ seed: -3 });
    expect(state.seed).toBe(0);
    plugin.updateParams({ rounding: 99 });
    expect(state.rounding).toBe(8);
    plugin.updateParams({ tolerance: -1 });
    expect(state.tolerance).toBe(0);
    plugin.updateParams({ nodeWidth: 999 });
    expect(state.nodeWidth).toBe(30);
    plugin.updateParams({ layout: 'sideways' });
    expect(published(plugin.manifest.id).layout).toBe('default');
  });

  it('reports parse issues on load without blocking the drawing', async () => {
    const out = await startSankey('A,B,-5\nB,A,3\nB,C,5\n');
    expect(out.notify).toHaveBeenCalledWith('warning', expect.stringContaining('negative'));
    const byKey = published(out.plugin.manifest.id);
    expect(byKey.cycleEdges).toBe('1');
    expect(byKey.negativeFlows).toBe('1');
    expect(byKey.conservation).toBe('PASS');
  });

  it('pushes the node boxes and the ribbon boundaries into Figure Studio', async () => {
    const host = figureHost();
    setFigureSheetHost(host);
    try {
      const { plugin } = await startSankey(BALANCED_FLOW);
      plugin.updateParams({ sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(1));
      const spec = panelCalls(host)[0]![1];
      expect(spec.title).toBe('Sankey diagram');
      expect(spec.series[0]!.kind).toBe('bar');
      expect(spec.series[0]!.bars).toHaveLength(4);
      expect(spec.series.slice(1).every((s) => s.kind === 'line')).toBe(true);
      expect(spec.series[1]!.points!.length).toBe(26); // two sampled boundaries of 13 points
      const caption = String(sheetCalls(host).at(-1)![1].caption);
      expect(caption).toContain('conservation PASS');
      expect(caption).toContain('layout default');
    } finally {
      setFigureSheetHost(null);
    }
  });
});


// ---- Scatter plot (PDF 017) ---------------------------------------------------

const SCATTER_X = [1, 2, 3, 4, 5];
const SCATTER_Y = [2, 4, 5, 4, 5];
const scatterText = (): string => SCATTER_X.map((x, i) => `${x} ${SCATTER_Y[i]}`).join('\n');

/** Every permutation of `values`, for the brute-force cross-checks. */
function permutations(values: readonly number[]): number[][] {
  const out: number[][] = [];
  const work = [...values];
  const walk = (start: number): void => {
    if (start === work.length) {
      out.push([...work]);
      return;
    }
    for (let i = start; i < work.length; i += 1) {
      [work[start], work[i]] = [work[i]!, work[start]!];
      walk(start + 1);
      [work[start], work[i]] = [work[i]!, work[start]!];
    }
  };
  walk(0);
  return out;
}

describe('scatter · parsing and missing cells', () => {
  it('reads x y rows with an optional colour column and captures the header', () => {
    const table = parseScatterTable('x,y,value\n1,2,3\n4 5\n5,6,7\n');
    expect(table.headers).toEqual(['x', 'y', 'value']);
    expect(table.points).toEqual([
      { row: 2, x: 1, y: 2, c: 3 },
      { row: 3, x: 4, y: 5 },
      { row: 4, x: 5, y: 6, c: 7 },
    ]);
    // A non-numeric third column becomes the point's name.
    expect(parseScatterTable('1,2,alpha\n').points[0]).toMatchObject({ label: 'alpha' });
  });

  it('counts blank, NA and unreadable cells and applies the policy', () => {
    const text = '1,2\n3,\nNA,4\n5,6\n';
    const dropped = parseScatterTable(text, 'drop');
    expect(dropped.points.map((point) => point.row)).toEqual([1, 4]);
    expect(dropped.dropped).toEqual([
      { row: 2, reason: 'y' },
      { row: 3, reason: 'x' },
    ]);
    expect([dropped.xMissing, dropped.yMissing]).toEqual([1, 1]);

    const zero = parseScatterTable(text, 'zero');
    expect(zero.points.map((point) => `${point.x},${point.y}`)).toEqual(['1,2', '3,0', '0,4', '5,6']);
    expect([zero.xImputed, zero.yImputed]).toEqual([1, 1]);
    expect(zero.points[1]!.imputed).toEqual(['y']);

    const mean = parseScatterTable(text, 'mean');
    // Readable x: 1, 3, 5 → 3; readable y: 2, 4, 6 → 4.
    expect(mean.points.map((point) => `${point.x},${point.y}`)).toEqual(['1,2', '3,4', '3,4', '5,6']);
  });

  it('ignores a line that carries no readable cell at all', () => {
    const table = parseScatterTable('1,2\n,\n# note\n\n3,4\n');
    expect(table.points).toHaveLength(2);
    expect(table.dropped).toHaveLength(0);
  });
});

describe('scatter · correlation', () => {
  const [x, y] = [SCATTER_X, SCATTER_Y];

  it('matches the textbook Pearson r, its t p-value and the Fisher interval', () => {
    const result = correlation(x, y, 'pearson', 0.05)!;
    const r = 6 / Math.sqrt(60);
    expect(result.value).toBeCloseTo(r, 12);
    expect(result.p).toBeCloseTo(0.124027, 6);
    // The same sums through the shared helper.
    expect(chartPearson(x, y)!.r).toBeCloseTo(result.value, 12);
    // Fisher z with the tabulated normal quantile.
    expect(normQuantile(0.975)).toBeCloseTo(1.959964, 6);
    const z = Math.atanh(r);
    const half = normQuantile(0.975) / Math.sqrt(x.length - 3);
    expect(result.low).toBeCloseTo(Math.tanh(z - half), 12);
    expect(result.high).toBeCloseTo(Math.tanh(z + half), 12);
    expect(fisherInterval(r, x.length, 0.05).low).toBeCloseTo(result.low, 12);
    expect(correlationP(r, x.length)).toBeCloseTo(result.p, 12);
  });

  it('makes Spearman the Pearson coefficient of the ranks', () => {
    const result = correlation(x, y, 'spearman', 0.05)!;
    expect(result.value).toBeCloseTo(0.7378647873, 9);
    // A monotone but non-linear sample: ρ = 1, r < 1.
    const curved = correlation([1, 2, 3, 4, 5], [1, 4, 9, 16, 25], 'spearman', 0.05)!;
    const linear = correlation([1, 2, 3, 4, 5], [1, 4, 9, 16, 25], 'pearson', 0.05)!;
    expect(curved.value).toBeCloseTo(1, 12);
    expect(linear.value).toBeLessThan(0.99);
    expect(curved.p).toBeLessThan(0.05);
  });

  it('computes Kendall τ_b as the tie-corrected concordance share', () => {
    const { tau, s } = kendallTauB(x, y);
    expect(s).toBe(6);
    expect(tau).toBeCloseTo(6 / Math.sqrt(80), 12);
    // Concordant / discordant / tied pair counts, counted directly.
    let concordant = 0;
    let discordant = 0;
    let tiedY = 0;
    let tiedX = 0;
    for (let i = 0; i < x.length; i += 1) {
      for (let j = i + 1; j < x.length; j += 1) {
        const dx = x[j]! - x[i]!;
        const dy = y[j]! - y[i]!;
        if (dx === 0 && dy === 0) continue;
        if (dx === 0) tiedX += 1;
        else if (dy === 0) tiedY += 1;
        else if (dx * dy > 0) concordant += 1;
        else discordant += 1;
      }
    }
    const denominator = Math.sqrt(
      (concordant + discordant + tiedX) * (concordant + discordant + tiedY),
    );
    expect(tau).toBeCloseTo((concordant - discordant) / denominator, 12);
    expect(tieGroups(y)).toEqual([2, 2]);
    expect(tieGroups(x)).toEqual([]);
    // Perfect monotone agreement and its reverse.
    const n = 8;
    const asc = Array.from({ length: n }, (_, i) => i + 1);
    expect(kendallTauB(asc, asc).tau).toBeCloseTo(1, 12);
    expect(kendallTauB(asc, [...asc].reverse()).tau).toBeCloseTo(-1, 12);
  });

  it('matches the exact permutation p to a brute-force enumeration', () => {
    const route = correlation(x, y, 'kendall', 0.05)!;
    const observed = Math.abs(kendallS(x, y));
    const draws = permutations(y).map((permutation) => kendallS(x, permutation));
    const brute = draws.filter((value) => Math.abs(value) >= observed).length / draws.length;
    expect(brute).toBeCloseTo(0.2, 12);
    expect(route.p).toBeCloseTo(brute, 12);
    expect(route.pMethod).toBe('exact');
    // The normal approximation with the tie-corrected variance sits beside it.
    const variance = kendallSVariance(x, y);
    const normal = 2 * (1 - normCdf((observed - 1) / Math.sqrt(variance)));
    expect(Math.abs(normal - brute)).toBeLessThan(0.02);
    // The seed plays no part while the enumeration is affordable.
    expect(permutationP(x, y, kendallS, 7).p).toBeCloseTo(brute, 12);
  });

  it('keeps the tie-corrected variance equal to the permutation variance', () => {
    const noTies = kendallSVariance(x, y);
    const tied = kendallSVariance([1, 1, 2, 2, 3, 3], [1, 2, 2, 3, 3, 1]);
    const empirical = (xs: readonly number[], ys: readonly number[]): number => {
      const draws = permutations(ys).map((permutation) => kendallS(xs, permutation));
      const mean = draws.reduce((sum, value) => sum + value, 0) / draws.length;
      return draws.reduce((sum, value) => sum + (value - mean) ** 2, 0) / draws.length;
    };
    expect(noTies).toBeCloseTo(14.6666666667, 9);
    expect(noTies).toBeCloseTo(empirical(x, y), 9);
    expect(tied).toBeCloseTo(empirical([1, 1, 2, 2, 3, 3], [1, 2, 2, 3, 3, 1]), 9);
    expect(kendallSVariance([1], [2])).toBeNaN();
  });

  it('falls back to seeded Monte Carlo where enumeration is unaffordable', () => {
    const xs = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    const ys = [2, 1, 4, 3, 6, 5, 8, 7, 10];
    const first = permutationP(xs, ys, kendallS, 11);
    const second = permutationP(xs, ys, kendallS, 11);
    expect(first.method).toBe('montecarlo');
    expect(first.draws).toBe(10_000);
    expect(second.p).toBe(first.p);
    expect(permutationP(xs, ys, kendallS, 12).p).not.toBe(first.p);
    // Both routes answer the same question, so they must sit close together.
    const normal = correlation(xs, ys, 'kendall', 0.05)!;
    expect(normal.pMethod).toBe('normal');
    expect(Math.abs(normal.p - first.p)).toBeLessThan(0.05);
  });

  it('bootstraps the correlation from whole rows and is undefined below n = 3', () => {
    const first = bootstrapCorrelation(x, y, 'pearson', 0.05, 42);
    const again = bootstrapCorrelation(x, y, 'pearson', 0.05, 42);
    expect(first.method).toBe('bootstrap');
    expect(again.low).toBe(first.low);
    expect(again.high).toBe(first.high);
    expect(first.low).toBeLessThanOrEqual(first.high);
    // A perfect line gives the same coefficient in every resample.
    const perfect = bootstrapCorrelation([1, 2, 3, 4, 5, 6], [2, 4, 6, 8, 10, 12], 'pearson', 0.05, 42);
    expect(perfect.low).toBeCloseTo(1, 12);
    expect(perfect.high).toBeCloseTo(1, 12);
    expect(bootstrapCorrelation([1, 2], [2, 4], 'pearson', 0.05, 42).method).toBe('none');
    expect(correlation([1, 2], [2, 4], 'pearson', 0.05)).toBeNull();
    expect(correlation([1, 2, 3], [5, 5, 5], 'pearson', 0.05)).toBeNull();
  });
});

describe('scatter · regression and residuals', () => {
  const [x, y] = [SCATTER_X, SCATTER_Y];
  const points = () => parseScatterTable(scatterText(), 'drop').points;

  it('reproduces the least-squares closed form to 1e-9', () => {
    const fit = olsFit(x, y, 0.05)!;
    expect(fit.slope).toBeCloseTo(0.6, 12);
    expect(fit.intercept).toBeCloseTo(2.2, 12);
    expect(fit.rmse).toBeCloseTo(Math.sqrt(0.8), 12);
    expect(fit.r2).toBeCloseTo(0.6, 12);
    expect(fit.n).toBe(5);
    // Same sums as the shared helper.
    const reference = chartOls(x, y)!;
    expect(fit.slope).toBeCloseTo(reference.slope, 12);
    expect(fit.intercept).toBeCloseTo(reference.intercept, 12);
    expect(fit.slopeLow).toBeCloseTo(reference.ci95[0]!, 12);
    expect(fit.slopeHigh).toBeCloseTo(reference.ci95[1]!, 12);
  });

  it('leaves residuals that sum to zero and a leverage that adds up to 2', () => {
    const fit = olsFit(x, y, 0.05)!;
    const rows = residualTable(points(), fit, 0.05);
    expect(rows).toHaveLength(5);
    const sum = rows.reduce((acc, row) => acc + row.residual, 0);
    expect(Math.abs(sum)).toBeLessThan(1e-12);
    expect(rows.reduce((acc, row) => acc + row.leverage, 0)).toBeCloseTo(2, 12);
    for (const row of rows) {
      expect(row.residual).toBeCloseTo(row.y - row.fitted, 12);
      expect(row.low).toBeLessThanOrEqual(row.fitted);
      expect(row.high).toBeGreaterThanOrEqual(row.fitted);
    }
    // Only the point at the edge of x carries a Cook distance above 4/n.
    expect(rows.filter((row) => row.influential).map((row) => row.row)).toEqual([1]);
    expect(rows[0]!.cooks).toBeCloseTo(1.5, 9);
    expect(rows[4]!.cooks).toBeCloseTo(0.09375, 9);
    // The fitted values follow the requested line.
    expect(rows[0]!.fitted).toBeCloseTo(2.2 + 0.6, 12);
  });

  it('flags a wild point with Cook\'s distance while Theil–Sen ignores it', () => {
    const xs = Array.from({ length: 10 }, (_, i) => i);
    const ys = xs.map((value) => 1 + 2 * value);
    ys[9] = 100;
    const ols = olsFit(xs, ys, 0.05)!;
    const robust = theilSenFit(xs, ys, 0.05)!;
    expect(ols.slope).toBeGreaterThan(6);
    expect(robust.slope).toBeCloseTo(2, 12);
    expect(robust.intercept).toBeCloseTo(1, 12);
    // Sen's order-statistic interval still brackets the clean slope.
    expect(robust.slopeLow).toBeLessThanOrEqual(2);
    expect(robust.slopeHigh).toBeGreaterThanOrEqual(2);
    expect(pairwiseSlopes(xs, ys)).toHaveLength(45);

    const rows = residualTable(
      xs.map((value, index) => ({ row: index + 1, x: value, y: ys[index]! })),
      ols,
      0.05,
    );
    const flagged = rows.filter((row) => row.influential);
    expect(flagged).toHaveLength(1);
    expect(flagged[0]!.row).toBe(10);
    expect(flagged[0]!.cooks).toBeGreaterThan(0.4);
    // The point sits far above the dragged line, so its residual is positive.
    expect(flagged[0]!.standardized).toBeGreaterThan(0.5);
    // The robust fit leaves that point with a huge residual but a small Cook.
    const robustRows = residualTable(
      xs.map((value, index) => ({ row: index + 1, x: value, y: ys[index]! })),
      robust,
      0.05,
    );
    expect(robustRows[9]!.residual).toBeCloseTo(81, 9);
    // The robust line rides on the 1 + 2x majority, so it keeps that intercept.
    expect(robust.intercept).toBeCloseTo(1, 12);
  });

  it('refuses a fit when a column is degenerate', () => {
    expect(regressionFit([1, 1, 1, 1], [1, 2, 3, 4], 'ols', 0.05)).toBeNull();
    expect(regressionFit([1, 1, 1, 1], [1, 2, 3, 4], 'robust', 0.05)).toBeNull();
    expect(regressionFit([1, 2, 3], [1, 2, 3], 'robust', 0.05)).toBeNull(); // n < 4
    expect(regressionFit([1, 2, 3], [1, 2, 3], 'none', 0.05)).toBeNull();
    expect(theilSenFit([1, 2, 3, 4], [2, 4, 6, 8], 0.05)!.slope).toBeCloseTo(2, 12);
  });

  it('draws the band narrowest at the mean of x and always around the line', () => {
    const fit = olsFit(x, y, 0.05)!;
    const curve = bandCurve(points(), fit, 0.05, 8);
    expect(curve).toHaveLength(9);
    const width = (entry: { low: number; high: number }): number => entry.high - entry.low;
    const widest = Math.max(...curve.map(width));
    expect(width(curve[4]!)).toBeLessThan(width(curve[0]!) + 1e-12);
    expect(width(curve[4]!)).toBeLessThan(width(curve[8]!) + 1e-12);
    expect(widest).toBeLessThan(6);
    for (const entry of curve) {
      expect(entry.low).toBeLessThanOrEqual(entry.y);
      expect(entry.high).toBeGreaterThanOrEqual(entry.y);
    }
    // The band belongs to the least-squares fit only.
    const robust = theilSenFit(x, y, 0.05)!;
    expect(bandCurve(points(), { ...robust }, 0.05, 8)).toHaveLength(9);
    expect(bandCurve([], fit, 0.05, 8)).toEqual([]);
  });
});

function scatterCanvas() {
  const context = new Proxy(
    { arc: () => {}, fillText: () => {}, getImageData: () => ({ data: [] }) },
    {
      get: (target, prop) => (prop in target ? target[prop as string] : () => {}),
      set: () => true,
    },
  );
  return {
    clientWidth: 400,
    clientHeight: 300,
    width: 0,
    height: 0,
    toDataURL: () => 'data:image/png;base64,',
    getContext: () => context,
  } as unknown as HTMLCanvasElement;
}

async function startScatter(text: string, canvas?: HTMLCanvasElement) {
  const out = fakeApi();
  const plugin = new ScatterPlugin();
  await plugin.init(out.api);
  if (canvas) {
    await plugin.activate?.({
      container: { canvas2d: canvas } as unknown as ContainerCapabilities,
    } as Parameters<NonNullable<Plugin['activate']>>[0]);
  }
  await plugin.loadData?.(new File([text], 'points.dat'));
  return { plugin, ...out };
}

describe('scatter · plugin', () => {
  it('declares the spec parameters and publishes the correlation and the fit', async () => {
    const { plugin } = await startScatter(scatterText());
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('regression')).toMatchObject({ type: 'select', value: 'ols' });
    expect(pick('corrMethod')).toMatchObject({ type: 'select', value: 'pearson' });
    expect(pick('alpha')).toMatchObject({ type: 'number', value: 0.05 });
    expect(pick('missingPolicy')).toMatchObject({ type: 'select', value: 'drop' });
    expect(pick('pointLabel')).toMatchObject({ type: 'checkbox', value: false });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    const options = (key: string) => {
      const def = pick(key);
      return def.type === 'select' ? def.options.map((o) => o.value) : [];
    };
    expect(options('regression')).toEqual(['ols', 'robust', 'none']);
    expect(options('corrMethod')).toEqual(['pearson', 'spearman', 'kendall']);
    expect(options('missingPolicy')).toEqual(['drop', 'zero', 'mean']);
    for (const def of defs) {
      expect(def.labelI18n?.['zh-CN'], def.key + ' zh').toBeTruthy();
      expect(def.labelI18n?.['en-US'], def.key + ' en').toBeTruthy();
    }

    const byKey = published(plugin.manifest.id);
    expect(byKey.n).toBe('5');
    expect(Number(byKey.r)).toBeCloseTo(0.7746, 4);
    expect(Number(byKey.pValue)).toBeCloseTo(0.124, 3);
    expect(Number(byKey.ciLow)).toBeLessThan(0);
    expect(Number(byKey.ciHigh)).toBeGreaterThan(0.5);
    expect(Number(byKey.slope.split(' ')[0])).toBeCloseTo(0.6, 6);
    expect(Number(byKey.intercept)).toBeCloseTo(2.2, 6);
    expect(Number(byKey.rmse)).toBeCloseTo(Math.sqrt(0.8), 3);
    expect(Number(byKey.r2)).toBeCloseTo(0.6, 6);
    expect(byKey.influential).toBe('1');
    expect(byKey.corrMethod).toBe('pearson');
    expect(byKey.seed).toBe('42');
    expect(byKey.scatterFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('follows the correlation method and the regression method', async () => {
    const { plugin } = await startScatter(scatterText());
    plugin.updateParams({ corrMethod: 'kendall' });
    expect(Number(published(plugin.manifest.id).r)).toBeCloseTo(0.6708, 4);
    plugin.updateParams({ corrMethod: 'spearman' });
    expect(Number(published(plugin.manifest.id).r)).toBeCloseTo(0.7379, 4);
    plugin.updateParams({ regression: 'robust' });
    expect(Number(published(plugin.manifest.id).slope.split(' ')[0])).toBeCloseTo(0.7083, 4);
    plugin.updateParams({ regression: 'none' });
    expect(published(plugin.manifest.id).regression).toBe('none');
    // Cosmetic changes keep the model fingerprint stable.
    const fingerprint = published(plugin.manifest.id).scatterFingerprint;
    plugin.updateParams({ size: 5, xUnit: 's' });
    expect(published(plugin.manifest.id).scatterFingerprint).toBe(fingerprint);
    expect(published(plugin.manifest.id).units).toBe('x: s · y: —');
  });

  it('re-reads the source when the missing-cell policy changes', async () => {
    const out = await startScatter('1,2\n3,\n5,6\n');
    expect(out.notify).toHaveBeenCalledWith('warning', expect.stringContaining('dropped'));
    expect(published(out.plugin.manifest.id).n).toBe('2');
    expect(published(out.plugin.manifest.id).missing).toBe('0x / 1y');
    out.plugin.updateParams({ missingPolicy: 'mean' });
    expect(published(out.plugin.manifest.id).n).toBe('3');
    // Imputed row: x = 3 (mean of 1, 5), y = 4 (mean of 2, 6) → slope 1.
    expect(Number(published(out.plugin.manifest.id).slope.split(' ')[0])).toBeCloseTo(1, 6);
  });

  it('pushes the scatter panel and the residual panel into Figure Studio', async () => {
    const host = figureHost();
    setFigureSheetHost(host);
    try {
      const { plugin } = await startScatter(scatterText(), scatterCanvas());
      plugin.updateParams({ sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(2));
      const [scatterPanel, residualPanel] = panelCalls(host);
      expect(scatterPanel![1].title).toBe('Scatter plot');
      expect(scatterPanel![1].series.map((series) => series.kind)).toEqual([
        'scatter', 'line', 'line', 'line',
      ]);
      expect(residualPanel![1].title).toBe('Residuals vs fitted');
      expect(residualPanel![1].series.at(-1)!.name).toBe('zero');
      expect(residualPanel![1].series[0]!.points).toHaveLength(5);
      const caption = String(sheetCalls(host).at(-1)![1].caption);
      expect(caption).toContain('pearson 0.7746');
      expect(caption).toContain('residual panel');
    } finally {
      setFigureSheetHost(null);
    }
  });

  it('draws the band, the fit and the influential ring without throwing', async () => {
    const { plugin } = await startScatter('0,1\n1,3\n2,5\n3,7\n4,9\n5,11\n6,13\n7,15\n8,17\n9,100\n', scatterCanvas());
    expect(() => plugin.updateParams({ pointLabel: true })).not.toThrow();
    expect(() => plugin.updateParams({ regression: 'robust', showTrendline: false })).not.toThrow();
    expect(() =>
      plugin.render?.({
        canvas2d: scatterCanvas(),
      } as unknown as ContainerCapabilities),
    ).not.toThrow();
  });
});


// ---- 3-D surface plot (PDF 018) ------------------------------------------------

/** z = row + col on a 5×5 physical grid (spacing 0.5 in x and y). */
const RAMP_GRID = (): number[][] => Array.from({ length: 5 }, (_, row) =>
  Array.from({ length: 5 }, (_, col) => row + col));

describe('surface · grid sources and interpolation', () => {
  it('samples the analytic surface at the declared nodes', () => {
    const grid = buildAnalyticGrid('gaussian', 9, 1.5);
    expect(grid).toHaveLength(9);
    const value = (row: number, col: number): number =>
      1.5 * Math.exp(-(physicalX(col, 9) ** 2 + physicalY(row, 9) ** 2) * 3);
    for (const [row, col] of [[0, 0], [4, 4], [8, 8], [2, 7]] as const) {
      expect(grid[row]![col]!).toBeCloseTo(value(row, col), 6);
    }
    // The centre is the peak of the Gaussian.
    expect(grid[4]![4]!).toBeCloseTo(1.5, 12);
    // The analytic derivatives match a numeric difference of the same function.
    const h = 1e-6;
    for (const fn of ['sine', 'gaussian', 'saddle', 'ripple', 'paraboloid'] as const) {
      const [gx, gy] = surfaceGradient(fn, 0.3, -0.7, 1.5);
      const dx = (surfaceHeight(fn, 0.3 + h, -0.7, 1.5) - surfaceHeight(fn, 0.3 - h, -0.7, 1.5)) / (2 * h);
      const dy = (surfaceHeight(fn, 0.3, -0.7 + h, 1.5) - surfaceHeight(fn, 0.3, -0.7 - h, 1.5)) / (2 * h);
      expect(gx).toBeCloseTo(dx, 5);
      expect(gy).toBeCloseTo(dy, 5);
    }
  });

  it('interpolates a linear ramp exactly with bilinear and bicubic', () => {
    const ramp = RAMP_GRID();
    for (const interpolation of ['bilinear', 'bicubic'] as const) {
      // z = row + col is linear in the index space, so both schemes are exact.
      expect(sampleGridAt(ramp, 1.5, 2.25, interpolation)).toBeCloseTo(3.75, 12);
      expect(sampleGridAt(ramp, 0, 0, interpolation)).toBeCloseTo(0, 12);
      expect(sampleGridAt(ramp, 4, 4, interpolation)).toBeCloseTo(8, 12);
    }
    expect(sampleGridAt(ramp, 1.4, 2.4, 'nearest')).toBe(1 + 2);
    expect(sampleGridAt(ramp, 1.6, 2.6, 'nearest')).toBe(2 + 3);
    // Positions outside the grid clamp onto its border (row 0, col 4).
    expect(sampleGridAt(ramp, -5, 99, 'bilinear')).toBeCloseTo(4, 12);
  });

  it('resamples to the requested resolution and reproduces the source nodes', () => {
    const source = buildAnalyticGrid('saddle', 5, 1.5);
    const same = resampleGrid(source, 5, 'bilinear');
    for (let row = 0; row < 5; row += 1) {
      for (let col = 0; col < 5; col += 1) {
        expect(same[row]![col]!).toBeCloseTo(source[row]![col]!, 9);
      }
    }
    const finer = resampleGrid(source, 13, 'bilinear');
    expect(finer).toHaveLength(13);
    expect(finer[0]).toHaveLength(13);
    // The quadric is reproduced to the bilinear error of the finer grid.
    for (const [row, col] of [[0, 0], [6, 6], [12, 3]] as const) {
      const expected = surfaceHeight('saddle', physicalX(col, 13), physicalY(row, 13), 1.5);
      expect(finer[row]![col]!).toBeCloseTo(expected, 2);
    }
  });

  it('pads a ragged grid and counts the cells that are not finite', () => {
    const ragged = parseHeightGrid('[[0,1,2],[3,4],[5,6,7]]');
    expect(ragged).toHaveLength(3);
    expect(ragged[1]).toHaveLength(3);
    const stats = analyseSurfaceGrid(ragged);
    expect([stats.rows, stats.cols, stats.vertices, stats.badCells]).toEqual([3, 3, 9, 1]);
    expect(stats.zMin).toBe(0);
    expect(stats.zMax).toBe(7);
    expect(stats.spacingX).toBeCloseTo(1, 12);
    expect(stats.zMean).toBeCloseTo((0 + 1 + 2 + 3 + 4 + 5 + 6 + 7) / 8, 12);

    const holed = parseHeightGrid('[[1,"x",3],[4,5,6],[7,8,9]]');
    expect(analyseSurfaceGrid(holed).badCells).toBe(1);
    const empty: number[][] = [[Number.NaN, Number.NaN]];
    const emptyStats = analyseSurfaceGrid(empty);
    expect(Number.isNaN(emptyStats.zMin)).toBe(true);
    expect(emptyStats.badCells).toBe(2);
    // A lone finite cell has no usable stencil.
    const lone = [[Number.NaN, Number.NaN, Number.NaN], [Number.NaN, 5, Number.NaN], [Number.NaN, Number.NaN, Number.NaN]];
    // The centre plus the four corners are surrounded by missing cells.
    expect(analyseSurfaceGrid(lone).isolatedCells).toBe(5);
  });
});

describe('surface · normals', () => {
  const grid = (): number[][] => buildAnalyticGrid('saddle', 9, 1.5);
  const spacing = { x: 2 / 8, y: 2 / 8 };

  it('normalises every normal to unit length within 1e-9', () => {
    for (const method of ['analytic', 'finite-diff'] as const) {
      const field = computeNormals(grid(), { method, fn: 'saddle', extent: 1.5, spacing });
      const stats = normalNormStats(field);
      expect(stats.count).toBe(81);
      expect(stats.maxDeviation).toBeLessThan(1e-9);
      expect(stats.min).toBeCloseTo(1, 9);
      expect(stats.max).toBeCloseTo(1, 9);
      expect(stats.mean).toBeCloseTo(1, 9);
      expect(field.degenerate).toBe(0);
    }
    // A flat surface still has unit normals, all pointing straight up.
    const flat = computeNormals([[1, 1], [1, 1]], { method: 'finite-diff', spacing: { x: 1, y: 1 } });
    for (const [k, expected] of [0, 0, 1].entries()) expect(flat.normals[k]!).toBeCloseTo(expected, 12);
    expect(normalNormStats(flat).maxDeviation).toBeLessThan(1e-9);
  });

  it('reproduces the analytic derivatives with central differences on a quadric', () => {
    const analytic = computeNormals(grid(), { method: 'analytic', fn: 'saddle', extent: 1.5, spacing });
    const finite = computeNormals(grid(), { method: 'finite-diff', spacing });
    expect(analytic.method).toBe('analytic');
    expect(finite.method).toBe('finite-diff');
    // Central differences are exact for a quadratic; the border uses a
    // one-sided difference, so only the interior is compared.
    for (let row = 1; row < 8; row += 1) {
      for (let col = 1; col < 8; col += 1) {
        const i = (row * 9 + col) * 3;
        for (let k = 0; k < 3; k += 1) {
          expect(finite.normals[i + k]!).toBeCloseTo(analytic.normals[i + k]!, 9);
        }
      }
    }
    // The normal leans away from the slope: at (row 3, col 6) the quadric
    // rises in x and falls in y, so n points to -x and -y.
    const slope = analytic.normals.slice((3 * 9 + 6) * 3, (3 * 9 + 6) * 3 + 3);
    expect(slope[0]!).toBeLessThan(0);
    expect(slope[1]!).toBeLessThan(0);
    expect(slope[2]!).toBeGreaterThan(0);
  });

  it('falls back to finite differences without an analytic source and reports it', () => {
    const field = computeNormals(RAMP_GRID(), { method: 'analytic', spacing: { x: 0.5, y: 0.5 } });
    expect(field.method).toBe('finite-diff');
    expect(field.fellBack).toBe(true);
    const explicit = computeNormals(RAMP_GRID(), { method: 'finite-diff', spacing: { x: 0.5, y: 0.5 } });
    expect(explicit.normals).toEqual(field.normals);
  });

  it('marks the cells whose stencil carries no finite height', () => {
    const holed: number[][] = [
      [1, 2, 3],
      [4, Number.NaN, 6],
      [7, 8, 9],
    ];
    const field = computeNormals(holed, { method: 'finite-diff', spacing: { x: 1, y: 1 } });
    // The hole itself still gets a normal from the heights around it, but the
    // four cells orthogonally next to it lose one difference direction.
    expect(field.degenerate).toBe(4);
    expect(normalNormStats(field).maxDeviation).toBeLessThan(1e-9);

    const lone = [[Number.NaN, Number.NaN, Number.NaN], [Number.NaN, 5, Number.NaN], [Number.NaN, Number.NaN, Number.NaN]];
    const isolated = computeNormals(lone, { method: 'finite-diff', spacing: { x: 1, y: 1 } });
    expect(isolated.degenerate).toBe(9);
    expect(isolated.normals.slice(4 * 3, 4 * 3 + 3)).toEqual([0, 0, 1]);
  });
});

describe('surface · slicing, measurement and fingerprints', () => {
  it('slices along x, y and z with statistics that reconcile', () => {
    const ramp = RAMP_GRID();
    const columns = sliceSurface(ramp, 'x', -0.5, 0.5);
    expect(columns.cells).toBe(15);
    expect(columns.outside).toBe(10);
    expect(columns.profile.map((entry) => entry.p)).toEqual([-0.5, 0, 0.5]);
    // The column mean of row + col is 2 + col.
    expect(columns.profile[0]!.z).toBeCloseTo(3, 12);
    expect(columns.zMean).toBeCloseTo(4, 12);
    expect(columns.zMin).toBe(1);
    expect(columns.zMax).toBe(7);

    const rows = sliceSurface(ramp, 'y', 0, 0.5);
    expect(rows.cells).toBe(10); // rows 2 and 3
    expect(rows.profile.map((entry) => entry.p)).toEqual([0, 0.5]);

    const heights = sliceSurface(ramp, 'z', 2, 3);
    expect(heights.cells).toBe(7);
    expect(heights.zMin).toBe(2);
    expect(heights.zMax).toBe(3);
    expect(heights.profile).toHaveLength(4); // rows 1..4 carry a value in range

    const empty = sliceSurface(ramp, 'z', 100, 200);
    expect(empty.cells).toBe(0);
    expect(Number.isNaN(empty.zMin)).toBe(true);
    expect(empty.outside).toBe(25);
  });

  it('measures the distance and the rise between two grid nodes', () => {
    const ramp = RAMP_GRID();
    const diagonal = measureSurface(ramp, [0, 0], [4, 4])!;
    expect(diagonal.dx).toBeCloseTo(2, 12);
    expect(diagonal.dy).toBeCloseTo(2, 12);
    expect(diagonal.dz).toBeCloseTo(8, 12);
    expect(diagonal.length).toBeCloseTo(Math.sqrt(72), 12);
    expect(diagonal.slope).toBeCloseTo(8 / Math.sqrt(8), 12);
    const straight = measureSurface(ramp, [2, 2], [2, 4])!;
    expect(straight.dy).toBe(0);
    expect(straight.slope).toBeCloseTo(2, 12);
    expect(measureSurface(ramp, [0, 0], [9, 9])).toBeNull();
    expect(measureSurface([[1, Number.NaN], [3, 4]], [0, 0], [0, 1])).toBeNull();
    expect(parseGridNode('2,3')).toEqual([2, 3]);
    expect(parseGridNode('2 3')).toEqual([2, 3]);
    expect(parseGridNode('2;x')).toBeNull();
  });

  it('fingerprints the grid and the normal field deterministically', () => {
    const ramp = RAMP_GRID();
    expect(gridFingerprint(ramp)).toBe(gridFingerprint(RAMP_GRID()));
    expect(gridFingerprint(ramp)).toMatch(/^[0-9a-f]{16}$/);
    const other = RAMP_GRID();
    other[0]![0] = 0.5;
    expect(gridFingerprint(other)).not.toBe(gridFingerprint(ramp));
    const field = computeNormals(ramp, { method: 'finite-diff', spacing: { x: 0.5, y: 0.5 } });
    expect(normalsFingerprint(field)).toBe(normalsFingerprint(computeNormals(RAMP_GRID(), { method: 'finite-diff', spacing: { x: 0.5, y: 0.5 } })));
    expect(normalsFingerprint(field)).toMatch(/^[0-9a-f]{16}$/);
  });
});

function surfaceScene() {
  const added: unknown[] = [];
  const removed: unknown[] = [];
  const handle = {
    scene: {
      add: (object: unknown) => added.push(object),
      remove: (object: unknown) => removed.push(object),
    },
    camera: {
      position: { set: (...args: number[]) => position.push(args) },
      near: 0.1,
      far: 2000,
      fov: 45,
      updateProjectionMatrix: () => {},
    },
    controls: { target: { set: () => {}, copy: () => {} }, update: () => {} },
    render: () => {},
  };
  const position: number[][] = [];
  return { handle, added, removed, position };
}

async function startSurface(text?: string) {
  const out = fakeApi();
  const plugin = new Surface3DPlugin();
  await plugin.init(out.api);
  const scene = surfaceScene();
  (plugin as unknown as { three: unknown }).three = scene.handle;
  if (text !== undefined) await plugin.loadData?.(new File([text], 'grid.json'));
  return { plugin, scene, ...out };
}

describe('surface · plugin', () => {
  it('stays blank until a grid arrives, then publishes the analysis', async () => {
    const { plugin, scene } = await startSurface();
    plugin.updateParams({});
    expect(scene.added).toHaveLength(0);
    expect(() => published(plugin.manifest.id)).toThrow();

    await plugin.loadData?.(new File(['[[0,1,2],[3,4,5],[6,7,8]]'], 'grid.json'));
    expect(scene.added).toHaveLength(1);
    const mesh = scene.added[0] as {
      geometry: { attributes: Record<string, { count: number }>; index: { count: number } | null };
    };
    expect(mesh.geometry.attributes.position!.count).toBe(9);
    expect(mesh.geometry.attributes.normal!.count).toBe(9);
    expect(mesh.geometry.attributes.color!.count).toBe(9);
    expect(mesh.geometry.index!.count).toBe(24);

    const byKey = published(plugin.manifest.id);
    expect(byKey.source).toBe('file');
    expect(byKey.gridSize).toBe('3 × 3');
    expect(byKey.vertices).toBe('9');
    expect(byKey.zMin).toBe('0');
    expect(byKey.zMax).toBe('8');
    expect(byKey.zMean).toBe('4');
    expect(byKey.badCells).toBe('0');
    expect(byKey.normalMethod).toBe('finite-diff');
    expect(Number(byKey.normalDeviation)).toBeLessThan(1e-9);
    expect(byKey.normalNormStats).toContain('min 1');
    expect(byKey.camera).toContain('az 35');
    expect(byKey.cameraFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.gridFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.normalsFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.seed).toBe('42');
    expect(byKey.slice).toContain('9 cells');
  });

  it('drives the camera from its declared parameters and clamps them', async () => {
    const { plugin, scene } = await startSurface('[[0,1,2],[3,4,5],[6,7,8]]');
    const before = published(plugin.manifest.id).cameraFingerprint;
    plugin.updateParams({ cameraAzimuth: 90 });
    expect(scene.position.at(-1)).toBeTruthy();
    expect(published(plugin.manifest.id).cameraFingerprint).not.toBe(before);
    expect(published(plugin.manifest.id).camera).toContain('az 90');

    const state = (plugin as unknown as { state: { cameraAzimuth: number; cameraElevation: number; cameraFov: number; cameraDistance: number } }).state;
    plugin.updateParams({ cameraAzimuth: 999, cameraElevation: -100, cameraFov: 5, cameraDistance: 99 });
    expect(state.cameraAzimuth).toBe(360);
    expect(state.cameraElevation).toBe(-89);
    expect(state.cameraFov).toBe(15);
    expect(state.cameraDistance).toBe(6);
    const eye = scene.position.at(-1)!;
    expect(eye).toHaveLength(3);
    expect(eye.every((value) => Number.isFinite(value))).toBe(true);
  });

  it('resamples the file grid to the declared resolution and interpolation', async () => {
    const { plugin } = await startSurface('[[0,1,2],[3,4,5],[6,7,8]]');
    expect(published(plugin.manifest.id).gridSize).toBe('3 × 3');
    plugin.updateParams({ gridResolution: 8 });
    expect(published(plugin.manifest.id).gridSize).toBe('8 × 8');
    expect(published(plugin.manifest.id).vertices).toBe('64');
    plugin.updateParams({ gridResolution: 0 });
    expect(published(plugin.manifest.id).gridSize).toBe('3 × 3');
    plugin.updateParams({ interpolation: 'nearest' });
    expect(published(plugin.manifest.id).interpolation).toBe('nearest');
  });

  it('switches to the analytic source and reports the normal route honestly', async () => {
    const { plugin } = await startSurface('[[0,1,2],[3,4,5],[6,7,8]]');
    plugin.updateParams({ source: 'analytic', fn: 'gaussian' });
    const byKey = published(plugin.manifest.id);
    expect(byKey.source).toBe('analytic · gaussian');
    expect(byKey.gridSize).toBe('96 × 96');
    // 96 samples miss the exact centre, so the sampled peak sits just below 1.5.
    expect(Number(byKey.zMax)).toBeCloseTo(1.5, 2);
    // The default route is finite differences; the analytic one needs the source.
    expect(byKey.normalMethod).toBe('finite-diff');
    plugin.updateParams({ normalMethod: 'analytic' });
    expect(published(plugin.manifest.id).normalMethod).toBe('analytic');
    // A file grid has no derivatives, so the field falls back and says so.
    plugin.updateParams({ source: 'file', fn: 'saddle', normalMethod: 'analytic' });
    const fallback = published(plugin.manifest.id);
    expect(fallback.normalMethod).toBe('analytic → finite-diff');
    plugin.updateParams({ normalMethod: 'finite-diff' });
    expect(published(plugin.manifest.id).normalMethod).toBe('finite-diff');
  });

  it('slices, measures and exports the analysed grid', async () => {
    const { plugin, exportFile } = await startSurface('[[0,1,2],[3,4,5],[6,7,8]]');
    plugin.updateParams({ sliceAxis: 'z', sliceRange: '4,5' });
    const byKey = published(plugin.manifest.id);
    expect(byKey.slice).toContain('2 cells'); // the heights 4 and 5
    expect(byKey.sliceZ).toContain('4 … 5');

    plugin.updateParams({ measureFrom: '0,0', measureTo: '2,2' });
    expect(published(plugin.manifest.id).measurement).toContain('Δz 8');
    plugin.updateParams({ measureTo: '' });
    expect(published(plugin.manifest.id).measurement).toBeUndefined();

    plugin.updateParams({ sliceRange: '', exportCsv: true });
    expect(exportFile).toHaveBeenCalledTimes(1);
    expect(exportFile.mock.calls[0]![0]).toBe('surface3d.csv');
    const text = await (exportFile.mock.calls[0]![1] as Blob).text();
    const lines = text.replace(/^\uFEFF/, '').split('\r\n').filter((line) => line !== '');
    expect(lines[0]).toBe('x,y,z,nx,ny,nz,slice');
    expect(lines).toHaveLength(10);
    expect(lines[1]!.split(',').slice(0, 3).map(Number)).toEqual([-1, -1, 0]);
    expect(Number(lines[1]!.split(',')[6] ? 1 : 0)).toBe(1);
  });

  it('publishes the degenerate normals of an isolated cell', async () => {
    const { plugin } = await startSurface('[[1,2,3],[4,"x",6],[7,8,9]]');
    const byKey = published(plugin.manifest.id);
    expect(byKey.badCells).toBe('1');
    expect(Number(byKey.degenerateNormals)).toBeGreaterThan(0);
    // The padded cell has finite neighbours, so it is a hole, not an island.
    expect(byKey.isolatedCells).toBeUndefined();
  });

  it('pushes the shaded surface and the slice profile into Figure Studio', async () => {
    const host = figureHost();
    setFigureSheetHost(host);
    try {
      const { plugin } = await startSurface('[[0,1,2,3],[1,2,3,4],[2,3,4,5],[3,4,5,6]]');
      plugin.updateParams({ sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(2));
      const [surfacePanel, slicePanel] = panelCalls(host);
      expect(surfacePanel![1].series[0]!.kind).toBe('field');
      expect(surfacePanel![1].series[0]!.field!.surface).toBe(true);
      expect(surfacePanel![1].series[0]!.field!.rows).toBe(4);
      expect(slicePanel![1].title).toBe('Slice along x');
      expect(slicePanel![1].series[0]!.points!.length).toBe(4);
      const caption = String(sheetCalls(host).at(-1)![1].caption);
      expect(caption).toContain('grid 4 × 4');
      expect(caption).toContain('camera fingerprint');
    } finally {
      setFigureSheetHost(null);
    }
  });

  it('keeps the fingerprints stable across a cosmetic redraw', async () => {
    const { plugin } = await startSurface('[[0,1,2],[3,4,5],[6,7,8]]');
    const before = { ...published(plugin.manifest.id) };
    plugin.updateParams({ wireframe: true, cameraAzimuth: 120 });
    const after = published(plugin.manifest.id);
    expect(after.gridFingerprint).toBe(before.gridFingerprint);
    expect(after.normalsFingerprint).toBe(before.normalsFingerprint);
    // The camera is part of the repro lock, so its fingerprint does move.
    expect(after.cameraFingerprint).not.toBe(before.cameraFingerprint);
  });
});


// ---- Time series (PDF 019) -----------------------------------------------------

const TS_PERIOD = 12;
const tsSeason = (t: number): number => 3 * Math.sin((2 * Math.PI * t) / TS_PERIOD);
const tsTrend = (t: number): number => 5 + 0.5 * t + 0.01 * t * t;

/** A seasonal series without noise, so a correct decomposition is exact. */
function seasonalCsv(rows = 120, value: (t: number) => number = (t) => tsTrend(t) + tsSeason(t)): string {
  const lines = ['time,value'];
  for (let t = 0; t < rows; t += 1) lines.push(`${t},${value(t).toFixed(9)}`);
  return lines.join('\n');
}

/** Largest interior error of a component against the truth it should recover. */
function worstInterior(component: readonly number[], truth: (t: number) => number, period = TS_PERIOD): number {
  let worst = 0;
  for (let i = period; i < component.length - period; i += 1) {
    const value = component[i];
    if (value === undefined || !Number.isFinite(value)) continue;
    worst = Math.max(worst, Math.abs(value - truth(i)));
  }
  return worst;
}

describe('time series · time semantics', () => {
  it('reads a numeric cell in the declared unit and an ISO timestamp as one', () => {
    expect(parseTimeToken('12', 's', 'relative')).toBe(12);
    expect(parseTimeToken('2024-01-01T01:00:00Z', 'h', 'timestamp')).toBe(473353);
    expect(parseTimeToken('2024-01-01', 'd', 'timestamp')).toBe(19723);
    expect(parseTimeToken('not a time', 's', 'relative')).toBeNull();
    expect(parseTimeToken('not a time', 's', 'timestamp')).toBeNull();
    expect(parseTimeToken('', 's', 'timestamp')).toBeNull();
    expect(timeLabel(473353, 'h', 'timestamp')).toBe('2024-01-01T01:00:00.000Z');
    expect(timeLabel(90, 's', 'relative')).toBe('90s');
  });

  it('reports unreadable, missing, duplicate and out-of-order rows', () => {
    const parsed = parseTimeColumn(['0', '1', 'x', '', '1', '5', '4'], 's', 'relative');
    expect(parsed.values).toEqual([0, 1, 1, 5, 4]);
    expect([parsed.unparsable, parsed.missing, parsed.duplicates, parsed.outOfOrder]).toEqual([1, 1, 1, 1]);
    const range = timeRangeOf([...parsed.values].sort((a, b) => a - b), 's', 'relative');
    expect(range).toMatchObject({ start: 0, end: 5, span: 5 });
    expect(range.cadence).toBeCloseTo(1, 12);
    expect(range.label).toBe('0s → 5s');
  });

  it('sorts the time axis and its series together', () => {
    const sorted = sortByTime([2, 0, 1], [
      [20, 0, 10],
      [0, 1, 2],
    ]);
    expect(sorted.time).toEqual([0, 1, 2]);
    expect(sorted.series).toEqual([
      [0, 10, 20],
      [1, 2, 0],
    ]);
  });

  it('splits the file into the time column and the series, keeping a bare file usable', () => {
    const table = parseSeriesTable('# comment\ntime,a,b\n0,1,3\n1,2,4\n');
    expect(table.timeTokens).toEqual(['0', '1']);
    expect(table.columns.map((column) => column.name)).toEqual(['a', 'b']);
    expect(table.columns[0]!.tokens).toEqual(['1', '2']);
    // A single-column file keeps the legacy reading: the row index is the axis.
    const single = parseSeriesTable('value\n5\n7\n');
    expect(single.timeTokens).toEqual(['0', '1']);
    expect(single.columns.map((column) => column.name)).toEqual(['value']);
    expect(single.columns[0]!.tokens).toEqual(['5', '7']);
    // A column with no numeric cell at all is not a series.
    expect(parseSeriesTable('time,a\n0,NA\n1,\n').columns).toEqual([]);
  });
});

describe('time series · cleaning, smoothing and decomposition', () => {
  it('applies the missing-value policy and counts what it filled', () => {
    const values = [1, Number.NaN, Number.NaN, 4];
    const skip = applySeriesMissingPolicy(values, 'skip');
    expect(skip.missing).toBe(2);
    expect(skip.imputed).toBe(0);
    expect(skip.values[1]).toBeNaN();
    const interpolate = applySeriesMissingPolicy([1, Number.NaN, 3], 'interpolate');
    expect(interpolate.values).toEqual([1, 2, 3]);
    expect(interpolate.imputed).toBe(1);
    const hold = applySeriesMissingPolicy(values, 'hold');
    expect(hold.values).toEqual([1, 1, 1, 4]);
    expect(hold.imputed).toBe(2);
    // A leading gap has nothing to interpolate from and stays a gap.
    expect(applySeriesMissingPolicy([Number.NaN, 2, 3], 'interpolate').values[0]).toBeNaN();
    expect(applySeriesMissingPolicy([Number.NaN, 2], 'hold').values[0]).toBeNaN();
  });

  it('flags outliers with the 3×IQR fences and clips or drops them', () => {
    const values = [1, 2, 3, 4, 5, 1000];
    const [low, high] = outlierFences(values);
    expect(low).toBeCloseTo(-5.25, 12);
    expect(high).toBeCloseTo(12.25, 12);
    const keep = applySeriesOutlierPolicy(values, 'keep');
    expect(keep.outliers).toBe(1);
    expect(keep.outlierIndices).toEqual([5]);
    expect(keep.values[5]).toBe(1000);
    expect(applySeriesOutlierPolicy(values, 'clip').values[5]).toBeCloseTo(12.25, 12);
    expect(applySeriesOutlierPolicy(values, 'drop').values[5]).toBeNaN();
    // Fewer than four points cannot define fenced outliers.
    expect(outlierFences([1, 2, 3])).toEqual([Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]);
  });

  it('smooths with a moving average or a Savitzky–Golay filter', () => {
    const line = Array.from({ length: 21 }, (_, i) => 2 + 0.75 * i);
    expect(loessSmooth(line, 7).every((value, i) => Math.abs(value - line[i]!) < 1e-9)).toBe(true);
    // Moving average: (2 + 2.75 + 3.5) / 3 at the shrunken left edge.
    expect(movingAverage(line, 5)[0]).toBeCloseTo(2.75, 12);
    expect(movingAverage(line, 5)[10]).toBeCloseTo(line[10]!, 12);

    const quadratic = Array.from({ length: 21 }, (_, i) => 3 - 2 * i + 0.5 * i * i);
    const sg = savitzkyGolay(quadratic, 7);
    // A quadratic filter reproduces a quadratic exactly — a moving average does not.
    expect(Math.max(...sg.map((value, i) => Math.abs(value - quadratic[i]!)))).toBeLessThan(1e-9);
    expect(Math.max(...movingAverage(quadratic, 7).map((value, i) => Math.abs(value - quadratic[i]!)))).toBeGreaterThan(1);
    expect(savitzkyGolay(quadratic, 7)).toHaveLength(21);
  });

  it('cancels an integer-period season with a centred moving average', () => {
    const values = Array.from({ length: 24 }, (_, t) => 2 * Math.cos((2 * Math.PI * t) / 6));
    const trend = centredMovingAverage(values, 6);
    expect(Number.isNaN(trend[0]!)).toBe(true);
    for (let i = 3; i < 21; i += 1) expect(Math.abs(trend[i]!)).toBeLessThan(1e-9);
    const odd = centredMovingAverage(Array.from({ length: 15 }, (_, t) => 2 * Math.cos((2 * Math.PI * t) / 5)), 5);
    for (let i = 2; i < 13; i += 1) expect(Math.abs(odd[i]!)).toBeLessThan(1e-9);
  });

  it('decomposes exactly: y = trend + seasonal + residual', () => {
    const values = Array.from({ length: 240 }, (_, t) => tsTrend(t) + tsSeason(t));
    const classical = classicalDecompose(values, TS_PERIOD)!;
    expect(classical.reconstructionError).toBeLessThan(1e-9);
    // With no noise the classical components are the truth itself.
    expect(worstInterior(classical.seasonal, tsSeason)).toBeLessThan(0.01);
    // The centred mean of a quadratic carries its own smoothing bias (~0.12).
    expect(worstInterior(classical.trend, tsTrend)).toBeLessThan(0.2);
    expect(residualStatsOf(classical.residual).sd).toBeLessThan(1e-6);

    const stl = stlDecompose(values, TS_PERIOD)!;
    expect(stl.reconstructionError).toBeLessThan(1e-9);
    expect(worstInterior(stl.seasonal, tsSeason)).toBeLessThan(0.25);
    expect(worstInterior(stl.trend, tsTrend)).toBeLessThan(0.25);
    expect(stl.period).toBe(TS_PERIOD);

    const noisy = Array.from({ length: 240 }, (_, t) => tsTrend(t) + tsSeason(t) + 0.2 * Math.cos(t * 2.3));
    const noisyStl = stlDecompose(noisy, TS_PERIOD)!;
    expect(noisyStl.reconstructionError).toBeLessThan(1e-9);
    expect(worstInterior(noisyStl.seasonal, tsSeason)).toBeLessThan(0.25);
    // More inner loops keep improving the seasonal component.
    const twoPasses = stlDecompose(noisy, TS_PERIOD, { iterations: 2 })!;
    expect(worstInterior(twoPasses.seasonal, tsSeason)).toBeGreaterThan(worstInterior(noisyStl.seasonal, tsSeason));
    expect(worstInterior(twoPasses.seasonal, tsSeason)).toBeLessThan(0.75);
    // The decomposition refuses a period it cannot support.
    expect(classicalDecompose([1, 2, 3], 12)).toBeNull();
    expect(stlDecompose([1, 2, 3], 12)).toBeNull();
  });

  it('measures the trend with Sen\'s slope and the residuals next to it', () => {
    // Reproduces the Mann–Kendall p of R's Kendall package for 1:5.
    const mk = mannKendall([1, 2, 3, 4, 5])!;
    expect(mk.s).toBe(10);
    expect(mk.p).toBeCloseTo(0.0274862, 6);
    expect(senSlope([0, 1, 2, 3, 4], [1, 2, 3, 4, 5])).toBeCloseTo(1, 12);
    // One wild point does not move the median slope.
    expect(senSlope([0, 1, 2, 3, 4], [1, 2, 3, 4, 100])).toBeCloseTo(1, 12);
    expect(senSlope([0, 0], [1, 2])).toBeNull();

    const residual = [0, 1, -1, 0, 1, -1];
    const stats = residualStatsOf(residual);
    expect(stats.n).toBe(6);
    expect(stats.mean).toBeCloseTo(0, 12);
    expect(stats.min).toBe(-1);
    expect(stats.max).toBe(1);
    expect(stats.lag1).toBeLessThan(0);
    expect(residualStatsOf([Number.NaN]).n).toBe(0);
    expect(residualStatsOf([2, 2, 2]).lag1).toBeNull();
  });

  it('fingerprints the time axis and the processed values', () => {
    const time = [0, 1, 2];
    const columns = [{ name: 'a', values: [1, 2, 3] }];
    const first = seriesFingerprint(time, columns, 'relative|s');
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(seriesFingerprint(time, [{ name: 'a', values: [1, 2, 4] }], 'relative|s')).not.toBe(first);
    expect(seriesFingerprint(time, columns, 'timestamp|ms')).not.toBe(first);
  });
});

async function startSeries(text: string) {
  const out = fakeApi();
  const plugin = new TimeSeriesPlugin();
  await plugin.init(out.api);
  await plugin.loadData?.(new File([text], 'series.csv'));
  return { plugin, ...out };
}

describe('time series · plugin', () => {
  it('declares the spec parameters and publishes the time contract', async () => {
    const { plugin } = await startSeries(seasonalCsv());
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('timeKind')).toMatchObject({ type: 'select', value: 'relative' });
    expect(pick('timeUnit')).toMatchObject({ type: 'select', value: 's' });
    expect(pick('missingPolicy')).toMatchObject({ type: 'select', value: 'skip' });
    expect(pick('outlierPolicy')).toMatchObject({ type: 'select', value: 'keep' });
    expect(pick('smooth')).toMatchObject({ type: 'select', value: 'none' });
    expect(pick('decompose')).toMatchObject({ type: 'select', value: 'none' });
    expect(pick('period')).toMatchObject({ type: 'number', value: 12 });
    expect(pick('trendTest')).toMatchObject({ type: 'select', value: 'mann-kendall' });
    expect(pick('alpha')).toMatchObject({ type: 'number', value: 0.05 });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    const options = (key: string) => {
      const def = pick(key);
      return def.type === 'select' ? def.options.map((o) => o.value) : [];
    };
    expect(options('timeKind')).toEqual(['relative', 'timestamp', 'period']);
    expect(options('timeUnit')).toEqual(['ms', 's', 'min', 'h', 'd']);
    expect(options('missingPolicy')).toEqual(['skip', 'interpolate', 'hold']);
    expect(options('outlierPolicy')).toEqual(['keep', 'clip', 'drop']);
    expect(options('smooth')).toEqual(['none', 'moving', 'savitzky-golay']);
    expect(options('decompose')).toEqual(['none', 'classical', 'stl']);
    for (const def of defs) {
      expect(def.labelI18n?.['zh-CN'], def.key + ' zh').toBeTruthy();
      expect(def.labelI18n?.['en-US'], def.key + ' en').toBeTruthy();
    }

    const byKey = published(plugin.manifest.id);
    expect(byKey.n).toBe('120');
    expect(byKey.timeSemantics).toBe('relative · s');
    expect(byKey.timeRange).toBe('0s → 119s');
    expect(byKey.cadence).toBe('1 s');
    expect(Number(byKey.slope.split(' ')[0])).toBeGreaterThan(0.5);
    expect(byKey.trendP).toBe('<1e-4');
    expect(byKey.smoothing).toBe('none');
    expect(byKey.seed).toBe('42');
    expect(byKey.seriesFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.decompose).toBeUndefined();
  });

  it('reports the time-quality census and puts the rows in order', async () => {
    const { plugin, notify } = await startSeries('time,value\n0,1\n10,2\n5,3\n5,4\n');
    const byKey = published(plugin.manifest.id);
    expect(byKey.timeQuality).toContain('1 unordered');
    expect(byKey.timeQuality).toContain('1 duplicate');
    expect(byKey.timeRange).toBe('0s → 10s');
    expect(notify.mock.calls.every((call) => call[0] !== 'warning')).toBe(true);
    // A row whose time does not parse cannot be placed and is dropped.
    const dropped = await startSeries('time,value\n0,1\nx,2\n2,3\n');
    expect(published(dropped.plugin.manifest.id).n).toBe('2');
    expect(published(dropped.plugin.manifest.id).timeQuality).toContain('1 unreadable');
  });

  it('warns when no column carries a number at all', async () => {
    const { notify } = await startSeries('time,a\n0,NA\n1,\n');
    expect(notify).toHaveBeenCalledWith('warning', expect.stringContaining('numeric'));
  });

  it('cleans the values with the declared policies', async () => {
    const { plugin } = await startSeries('time,value\n0,1\n1,\n2,3\n');
    expect(published(plugin.manifest.id).cleaning).toBeUndefined();
    plugin.updateParams({ missingPolicy: 'interpolate' });
    expect(published(plugin.manifest.id).cleaning).toContain('1 imputed');
    const hold = await startSeries('time,value\n0,1\n1,NA\n2,NA\n3,4\n');
    hold.plugin.updateParams({ missingPolicy: 'hold' });
    expect(published(hold.plugin.manifest.id).cleaning).toContain('2 imputed');

    const outlier = await startSeries('time,value\n0,1\n1,2\n2,3\n3,4\n4,5\n5,100\n');
    expect(published(outlier.plugin.manifest.id).cleaning).toContain('1 outliers');
    outlier.plugin.updateParams({ outlierPolicy: 'clip' });
    expect(published(outlier.plugin.manifest.id).cleaning).toContain('1 outliers');
    expect(Number(published(outlier.plugin.manifest.id).slope.split(' ')[0])).toBeLessThan(5);
  });

  it('discloses the smoothing method and uses it for the trend test', async () => {
    const { plugin } = await startSeries(seasonalCsv(60, (t) => t + 0.5 * Math.sin(t)));
    plugin.updateParams({ smooth: 'savitzky-golay', smoothWindow: 7 });
    expect(published(plugin.manifest.id).smoothing).toBe('savitzky-golay (7)');
    plugin.updateParams({ smooth: 'moving' });
    expect(published(plugin.manifest.id).smoothing).toBe('moving (7)');
    plugin.updateParams({ smooth: 'none' });
    expect(published(plugin.manifest.id).smoothing).toBe('none');
  });

  it('publishes the decomposition, its residual statistics and the identity error', async () => {
    const { plugin } = await startSeries(seasonalCsv(240));
    plugin.updateParams({ decompose: 'classical', period: TS_PERIOD });
    const classical = published(plugin.manifest.id);
    expect(classical.decompose).toBe('classical · period 12');
    expect(Number(classical.reconstructionError)).toBeLessThan(1e-9);
    expect(Number(classical.seasonalAmplitude)).toBeCloseTo(6, 1);
    expect(classical.residualStats).toContain('sd');
    const residual = Number(classical.residualStats.split(' ')[1]);
    expect(residual).toBeLessThan(1e-6);

    plugin.updateParams({ decompose: 'stl' });
    const stl = published(plugin.manifest.id);
    expect(stl.decompose).toBe('stl · period 12');
    expect(Number(stl.reconstructionError)).toBeLessThan(1e-9);
    expect(Number(stl.seasonalAmplitude)).toBeCloseTo(6, 0);

    plugin.updateParams({ decompose: 'none' });
    expect(published(plugin.manifest.id).decompose).toBeUndefined();
    plugin.updateParams({ trendTest: 'none' });
    expect(published(plugin.manifest.id).trendP).toBeUndefined();
    // The strip survives a parameter sweep without throwing.
    expect(() => plugin.updateParams({ period: 2, decompose: 'classical' })).not.toThrow();
    expect(published(plugin.manifest.id).decompose).toBe('classical · period 2');
  });

  it('pushes the traces and the decomposition panels into Figure Studio', async () => {
    const host = figureHost();
    setFigureSheetHost(host);
    try {
      const { plugin } = await startSeries(seasonalCsv(240));
      plugin.updateParams({ sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(1));
      plugin.updateParams({ decompose: 'classical', period: TS_PERIOD, sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(3));
      const panels = panelCalls(host);
      expect(panels[0]![1].title).toBe('Time series');
      expect(panels[0]![1].series[0]!.points!.length).toBe(240);
      const decomposition = panels[2]![1];
      expect(decomposition.title).toBe('classical decomposition (period 12)');
      expect(decomposition.series.map((series) => series.name)).toEqual(['trend', 'seasonal', 'residual']);
      const caption = String(sheetCalls(host).at(-1)![1].caption);
      expect(caption).toContain('classical decomposition');
      expect(caption).toContain('identity error');
    } finally {
      setFigureSheetHost(null);
    }
  });

  it('keeps the series fingerprint stable across a cosmetic redraw', async () => {
    const { plugin } = await startSeries(seasonalCsv());
    const before = published(plugin.manifest.id).seriesFingerprint;
    plugin.updateParams({ palette: 'amber', width: 3, grid: false, rollWindow: 10 });
    expect(published(plugin.manifest.id).seriesFingerprint).toBe(before);
    plugin.updateParams({ outlierPolicy: 'clip' });
    expect(published(plugin.manifest.id).seriesFingerprint).not.toBe(before);
  });
});


// ---- Treemap (PDF 020) --------------------------------------------------------

const TREEMAP_CSV = 'A,10\nB,20\nC,30\n';
const TREEMAP_FRAME = { width: 720, height: 480 };

function treeFrom(rows: Array<{ path: string[]; value: number; row?: number }>) {
  return buildTree(rows.map((entry, index) => ({ path: entry.path, value: entry.value, row: entry.row ?? index + 1 })));
}

function tilesOf(rows: Array<{ path: string[]; value: number }>, layout: TreemapLayout = 'squarify') {
  return layoutTreemap(treeFrom(rows).root, { ...TREEMAP_FRAME, layout });
}

describe('treemap · hierarchy contract', () => {
  it('builds the tree from paths and reports implicit parents', () => {
    const build = treeFrom([
      { path: ['src', 'core'], value: 120 },
      { path: ['src', 'plugins'], value: 180 },
    ]);
    expect(build.root.value).toBe(300);
    expect(build.root.children.map((child) => child.name)).toEqual(['src']);
    expect(build.root.children[0]!.children.map((child) => `${child.name}:${child.value}`)).toEqual(['core:120', 'plugins:180']);
    expect(build.root.children[0]!.depth).toBe(1);
    expect(build.root.children[0]!.children[0]!.depth).toBe(2);
    expect(build.maxDepth).toBe(2);
    expect(build.leaves).toBe(2);
    // `src` exists only because a row named it as a parent.
    expect(build.missingNodes).toBe(1);
  });

  it('accumulates repeated paths and drops zero or negative values with a census', () => {
    const build = treeFrom([
      { path: ['a'], value: 10 },
      { path: ['a'], value: 5 },
      { path: ['b'], value: 0 },
      { path: ['c'], value: -3 },
    ]);
    expect(build.root.value).toBe(15);
    expect(build.root.children).toHaveLength(1);
    expect(build.dropped).toBe(2);
    expect(build.issues.map((issue) => `${issue.kind}×${issue.count}`)).toEqual(['zero×1', 'negative×1']);
    expect(build.keptValue).toBe(15);
  });

  it('breaks a parent chain that closes on itself', () => {
    const resolved = resolveParentChains([
      { name: 'a', parent: 'b', value: 5, row: 2 },
      { name: 'b', parent: 'a', value: 5, row: 3 },
      { name: 'c', parent: 'a', value: 5, row: 4 },
    ]);
    expect(resolved.cycles).toBe(3); // every row reaches the loop
    expect(resolved.paths).toEqual([]);
    const acyclic = resolveParentChains([
      { name: 'core', parent: 'src', value: 120, row: 2 },
      { name: 'src', parent: '', value: 0, row: 3 },
    ]);
    expect(acyclic.cycles).toBe(0);
    expect(acyclic.paths).toEqual([
      { path: ['src', 'core'], value: 120, row: 2 },
      { path: ['src'], value: 0, row: 3 }, // the declaration row: counted as zero later
    ]);
    expect(acyclic.missingParents).toBe(0);
    expect(resolveParentChains([{ name: 'leaf', parent: 'ghost', value: 1, row: 1 }]).missingParents).toBe(1);
  });

  it('reads paths, level columns and the legacy pair format', () => {
    const path = parseTreemapRows('a/b,5\nc,3\n', { hierarchyColumns: 'path', valueColumn: -1 });
    expect(path.rows).toEqual([
      { path: ['a', 'b'], value: 5, row: 1 },
      { path: ['c'], value: 3, row: 2 },
    ]);
    const levels = parseTreemapRows('name,group,value\ncore,src,120\n', { hierarchyColumns: '0,1', valueColumn: -1 });
    expect(levels.rows).toEqual([{ path: ['core', 'src'], value: 120, row: 2 }]);
    const named = parseTreemapRows('name,group,value\ncore,src,120\n', { hierarchyColumns: 'name,group', valueColumn: 2 });
    expect(named.rows).toEqual([{ path: ['core', 'src'], value: 120, row: 2 }]);
    const pairs = parseTreemapRows('label,parent,size\ncore,src,120\n', { hierarchyColumns: '', valueColumn: -1 });
    expect(pairs.rows).toEqual([{ path: ['src', 'core'], value: 120, row: 2 }]);
    const flat = parseTreemapRows('label,size\na,10\nb,20\n', { hierarchyColumns: '', valueColumn: -1 });
    expect(flat.rows.map((row) => row.path.join('/'))).toEqual(['a', 'b']);
    expect(flat.header).toEqual(['label', 'size']);
  });

  it('treats a group row with size 0 as a declaration, not a zero value', () => {
    // The bundled schema template for the hierarchy format writes exactly this
    // shape, so a load of its own template must not produce a warning.
    const parsed = parseTreemapRows('label,parent,size\nHardware,,0\nCompute,Hardware,42\nStorage,Hardware,26\n', {
      hierarchyColumns: '',
      valueColumn: -1,
    });
    expect(parsed.rows).toEqual([
      { path: ['Hardware'], value: 0, row: 2, declaration: true },
      { path: ['Hardware', 'Compute'], value: 42, row: 3 },
      { path: ['Hardware', 'Storage'], value: 26, row: 4 },
    ]);
    const build = buildTree(parsed.rows);
    expect(build.issues).toEqual([]);
    expect(build.dropped).toBe(0);
    expect(build.missingNodes).toBe(0);
    expect(build.root.value).toBe(68);
    expect(build.root.children[0]!.name).toBe('Hardware');
    expect(build.root.children[0]!.value).toBe(68);
    expect(build.root.children[0]!.own).toBe(0);
    // A zero *leaf* is still an issue — it has no children to carry its area.
    const orphan = buildTree([{ path: ['x'], value: 0, row: 1 }, { path: ['y'], value: 1, row: 2 }]);
    expect(orphan.issues.map((issue) => issue.kind)).toEqual(['zero']);
    expect(orphan.dropped).toBe(1);
  });
});

describe('treemap · layout and conservation', () => {
  const rows = [
    { path: ['A'], value: 10 },
    { path: ['B'], value: 20 },
    { path: ['C'], value: 30 },
  ];

  it('conserves the parent area in every layout', () => {
    for (const layout of ['squarify', 'binary', 'slice-dice'] as const) {
      const placed = tilesOf(rows, layout);
      expect(placed.tiles).toHaveLength(3);
      expect(placed.conserved).toBe(true);
      expect(placed.maxAreaError).toBeLessThanOrEqual(1e-9);
      // The tiles cover the frame: their areas add up to the whole box.
      const total = placed.tiles.reduce((sum, tile) => sum + tile.area, 0);
      expect(total).toBeCloseTo(TREEMAP_FRAME.width * TREEMAP_FRAME.height, 6);
      for (const tile of placed.tiles) {
        expect(tile.x).toBeGreaterThanOrEqual(-1e-9);
        expect(tile.y).toBeGreaterThanOrEqual(-1e-9);
        expect(tile.x + tile.w).toBeLessThanOrEqual(TREEMAP_FRAME.width + 1e-9);
        expect(tile.y + tile.h).toBeLessThanOrEqual(TREEMAP_FRAME.height + 1e-9);
      }
      expect(placed.frames.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('maps area to value: the shares match within 1e-9', () => {
    const placed = tilesOf(rows);
    const byName = new Map(placed.tiles.map((tile) => [tile.node.name, tile]));
    expect(byName.get('C')!.valueShare).toBeCloseTo(0.5, 12);
    expect(byName.get('C')!.areaShare).toBeCloseTo(0.5, 9);
    expect(byName.get('B')!.areaShare).toBeCloseTo(1 / 3, 9);
    expect(byName.get('A')!.areaShare).toBeCloseTo(1 / 6, 9);
    // Squarify gives the largest tile a full-height block.
    expect(byName.get('C')!.h).toBeCloseTo(TREEMAP_FRAME.height, 6);
    expect(byName.get('C')!.w).toBeCloseTo(TREEMAP_FRAME.width * 0.5, 6);
  });

  it('keeps every layout deterministic and fingerprinted', () => {
    const first = tilesOf(rows);
    const second = tilesOf(rows);
    expect(second.fingerprint).toBe(first.fingerprint);
    expect(first.fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(tilesOf(rows, 'binary').fingerprint).not.toBe(first.fingerprint);
    // The slice-and-dice strips are proportional to the values.
    const strips = tilesOf(rows, 'slice-dice').tiles;
    expect(strips.map((tile) => tile.node.name)).toEqual(['A', 'B', 'C']);
    expect(strips[0]!.w).toBeCloseTo(TREEMAP_FRAME.width / 6, 6);
    expect(strips[2]!.w).toBeCloseTo(TREEMAP_FRAME.width / 2, 6);
  });

  it('skips leaves below the minimum share and counts them', () => {
    const placed = layoutTreemap(treeFrom([...rows, { path: ['D'], value: 1 }]).root, {
      ...TREEMAP_FRAME,
      layout: 'squarify',
      minShare: 0.1,
    });
    expect(placed.belowMinShare).toBe(1);
    expect(placed.excludedValue).toBe(1);
    expect(placed.tiles).toHaveLength(3);
    // The drawn set still tiles the frame exactly.
    expect(placed.conserved).toBe(true);
  });

  it('nests a deeper hierarchy and keeps the child frames inside their parent', () => {
    const build = treeFrom([
      { path: ['src', 'core'], value: 120 },
      { path: ['src', 'plugins'], value: 180 },
      { path: ['docs'], value: 100 },
    ]);
    const placed = layoutTreemap(build.root, { ...TREEMAP_FRAME, layout: 'squarify' });
    expect(placed.tiles).toHaveLength(3);
    expect(placed.depth).toBe(2);
    const core = placed.tiles.find((tile) => tile.node.name === 'core')!;
    const plugins = placed.tiles.find((tile) => tile.node.name === 'plugins')!;
    const srcFrame = placed.frames.find((frame) => frame.node.name === 'src')!;
    for (const tile of [core, plugins]) {
      expect(tile.x).toBeGreaterThanOrEqual(srcFrame.x - 1e-9);
      expect(tile.y).toBeGreaterThanOrEqual(srcFrame.y - 1e-9);
      expect(tile.x + tile.w).toBeLessThanOrEqual(srcFrame.x + srcFrame.w + 1e-9);
      expect(tile.y + tile.h).toBeLessThanOrEqual(srcFrame.y + srcFrame.h + 1e-9);
    }
    expect(core.area + plugins.area).toBeCloseTo(srcFrame.w * srcFrame.h, 6);
  });
});

async function startTreemap(text: string) {
  const out = fakeApi();
  const plugin = new TreemapPlugin();
  await plugin.init(out.api);
  await plugin.loadData?.(new File([text], 'tree.csv'));
  return { plugin, ...out };
}

describe('treemap · plugin', () => {
  it('declares the spec parameters and publishes the conservation report', async () => {
    const { plugin } = await startTreemap(TREEMAP_CSV);
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('layout')).toMatchObject({ type: 'select', value: 'squarify' });
    expect(pick('hierarchyColumns')).toMatchObject({ type: 'text', value: '' });
    expect(pick('valueColumn')).toMatchObject({ type: 'number', value: -1 });
    expect(pick('minArea')).toMatchObject({ type: 'number', value: 0 });
    expect(pick('colorBy')).toMatchObject({ type: 'select', value: 'depth' });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    const options = (key: string) => {
      const def = pick(key);
      return def.type === 'select' ? def.options.map((o) => o.value) : [];
    };
    expect(options('layout')).toEqual(['squarify', 'binary', 'slice-dice']);
    expect(options('colorBy')).toEqual(['depth', 'value']);
    for (const def of defs) {
      expect(def.labelI18n?.['zh-CN'], def.key + ' zh').toBeTruthy();
      expect(def.labelI18n?.['en-US'], def.key + ' en').toBeTruthy();
    }

    const byKey = published(plugin.manifest.id);
    expect(byKey.totalValue).toBe('60');
    expect(byKey.conservation).toBe('PASS');
    expect(Number(byKey.maxAreaError)).toBeLessThanOrEqual(1e-9);
    expect(Number(byKey.shareError)).toBeLessThan(1e-9);
    expect(byKey.depth).toBe('1');
    expect(byKey.nodes).toBe('3');
    expect(byKey.leaves).toBe('3');
    expect(byKey.missingNodes).toBe('0');
    expect(byKey.treeFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('warns about zero, negative and cyclic rows and keeps what is left', async () => {
    const zeros = await startTreemap('label,size\na,10\nb,0\nc,-5\n');
    expect(zeros.notify).toHaveBeenCalledWith('warning', expect.stringContaining('zero'));
    const zerosKey = published(zeros.plugin.manifest.id);
    expect(zerosKey.totalValue).toBe('10');
    expect(zerosKey.dropped).toBe('2');

    const cyclic = await startTreemap('label,parent,size\na,b,5\nb,a,5\nc,a,5\n');
    expect(cyclic.notify).toHaveBeenCalledWith('warning', expect.stringContaining('cycle'));
    expect(cyclic.notify).toHaveBeenCalledWith('warning', expect.any(String));
  });

  it('reports implicit parents and honours the hierarchy declaration', async () => {
    const implicit = await startTreemap('label,parent,size\ncore,src,120\nplugins,src,180\n');
    expect(published(implicit.plugin.manifest.id).missingNodes).toBe('1');
    expect(published(implicit.plugin.manifest.id).depth).toBe('2');

    const path = await startTreemap('a/b,5\nc,3\n');
    path.plugin.updateParams({ hierarchyColumns: 'path' });
    expect(published(path.plugin.manifest.id).depth).toBe('2');
    expect(published(path.plugin.manifest.id).leaves).toBe('2');
  });

  it('re-lays the tree out for every algorithm and keeps the fingerprint stable', async () => {
    const { plugin } = await startTreemap(TREEMAP_CSV);
    const before = published(plugin.manifest.id).treeFingerprint;
    expect(published(plugin.manifest.id).layout).toBe('squarify');
    plugin.updateParams({ layout: 'slice-dice' });
    expect(published(plugin.manifest.id).layout).toBe('slice-dice');
    expect(published(plugin.manifest.id).treeFingerprint).not.toBe(before);
    plugin.updateParams({ layout: 'binary' });
    expect(published(plugin.manifest.id).layout).toBe('binary');
    plugin.updateParams({ layout: 'squarify' });
    expect(published(plugin.manifest.id).treeFingerprint).toBe(before);
    plugin.updateParams({ colorBy: 'value', showLabels: false });
    expect(published(plugin.manifest.id).treeFingerprint).toBe(before);
  });

  it('counts the leaves it skips for being too small', async () => {
    const { plugin } = await startTreemap('A,10\nB,20\nC,30\nD,1\n');
    plugin.updateParams({ minArea: 0.1 });
    const byKey = published(plugin.manifest.id);
    expect(byKey.belowMinArea).toBe('1');
    expect(byKey.conservation).toBe('PASS');
  });

  it('exports the tile table and pushes the layout into Figure Studio', async () => {
    const host = figureHost();
    setFigureSheetHost(host);
    try {
      const { plugin, exportFile } = await startTreemap(TREEMAP_CSV);
      plugin.updateParams({ exportCsv: true });
      const text = await (exportFile.mock.calls[0]![1] as Blob).text();
      const lines = text.replace(/^\uFEFF/, '').split('\r\n').filter((line) => line !== '');
      expect(lines[0]).toBe('path,parent,depth,value,share,x,y,w,h,area,areaShare');
      expect(lines).toHaveLength(4);
      const areas = lines.slice(1).map((line) => Number(line.split(',')[9]));
      const shares = lines.slice(1).map((line) => Number(line.split(',')[4]));
      const total = areas.reduce((sum, area) => sum + area, 0);
      areas.forEach((area, index) => expect(area / total).toBeCloseTo(shares[index]!, 6));

      plugin.updateParams({ sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(1));
      const spec = panelCalls(host)[0]![1];
      expect(spec.title).toBe('Treemap · squarify');
      expect(spec.series[0]!.kind).toBe('bar');
      expect(spec.series[0]!.bars).toHaveLength(3);
      const caption = String(sheetCalls(host).at(-1)![1].caption);
      expect(caption).toContain('area conservation PASS');
      expect(caption).toContain('tree fingerprint');
    } finally {
      setFigureSheetHost(null);
    }
  });
});


// ---- Violin plot (PDF 021) ----------------------------------------------------

const VIOLIN_A = [1, 2, 3, 4];
const VIOLIN_B = [10, 20];

describe('violin · bandwidth rules and density', () => {
  it('reproduces the SciPy bandwidth rules', () => {
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 100];
    const n = values.length;
    const mean = values.reduce((sum, value) => sum + value, 0) / n;
    const sd = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1));
    const sorted = [...values].sort((a, b) => a - b);
    const quantile = (p: number): number => {
      const index = p * (sorted.length - 1);
      const low = Math.floor(index);
      const high = Math.ceil(index);
      return sorted[low]! + (sorted[high]! - sorted[low]!) * (index - low);
    };
    const iqr = quantile(0.75) - quantile(0.25);
    // Scott = σ·n^(−1/5); Silverman = 0.9·min(σ, IQR/1.34)·n^(−1/5) (SciPy).
    expect(scottBandwidth(values)).toBeCloseTo(sd * n ** -0.2, 12);
    expect(silvermanBandwidth(values)).toBeCloseTo(0.9 * Math.min(sd, iqr / 1.34) * n ** -0.2, 12);
    expect(silvermanBandwidth(values)).toBeLessThan(scottBandwidth(values));
    expect(resolveBandwidth(values, 'manual', 0.5)).toEqual({ bw: 0.5, method: 'manual', fallback: false });
    expect(resolveBandwidth(values, 'manual', 0)).toMatchObject({ bw: 1, fallback: true });
  });

  it('falls back when the rule degenerates and reports a single observation', () => {
    const identical = [5, 5, 5, 5, 5];
    expect(Number.isNaN(silvermanBandwidth(identical))).toBe(true);
    // Scott has no IQR term: with σ = 0 it returns 0, which the resolver turns
    // into the same fallback.
    expect(scottBandwidth(identical)).toBe(0);
    expect(resolveBandwidth(identical, 'scott').fallback).toBe(true);
    const fallback = resolveBandwidth(identical, 'silverman');
    expect(fallback.fallback).toBe(true);
    expect(fallback.bw).toBeGreaterThan(0);
    const density = kde(identical, { method: 'silverman', tail: 'none' });
    expect(density.fallback).toBe(true);
    expect(density.degenerate).toBe(false); // five identical points still have a density
    expect(Math.max(...density.y)).toBeGreaterThan(0);
    // A single observation cannot carry a density.
    const single = kde([7], { method: 'scott', tail: 'none' });
    expect(single.degenerate).toBe(true);
    const empty = kde([], { method: 'scott', tail: 'none' });
    expect(empty.degenerate).toBe(true);
    expect(empty.n).toBe(0);
  });

  it('normalises the density to one and reports the mass a cut tail loses', () => {
    const values = [1, 2, 3, 4, 5, 6, 7, 8];
    const full = kde(values, { method: 'silverman', tail: 'none', points: 512 });
    // KDE 积分为 1（误差 < 1e-6）: the density is a probability density over
    // the whole line, checked here on a grid ten bandwidths wide.
    const reach = 10 * full.bw;
    const wideX: number[] = [];
    const wideY: number[] = [];
    for (let i = 0; i < 4000; i += 1) {
      const x = values[0]! - reach + ((2 * reach + (values.at(-1)! - values[0]!)) * i) / 3999;
      wideX.push(x);
      wideY.push(kdeAt(values, x, full.bw));
    }
    expect(Math.abs(integrate(wideX, wideY) - 1)).toBeLessThan(1e-6);
    // The evaluated support keeps almost all of it, and says how much.
    expect(full.covered).toBeGreaterThan(0.99);
    expect(full.covered).toBeCloseTo(integrate(full.x, full.y), 12);
    const exact = kde(values, { method: 'silverman', tail: '0', points: 512 });
    expect(exact.support).toEqual([1, 8]);
    expect(exact.covered).toBeLessThan(1);
    expect(exact.covered).toBeCloseTo(integrate(exact.x, exact.y), 12);
    const oneBw = kde(values, { method: 'silverman', tail: 'max', points: 512 });
    expect(oneBw.support[0]).toBeCloseTo(1 - oneBw.bw, 12);
    expect(oneBw.support[1]).toBeCloseTo(8 + oneBw.bw, 12);
    expect(oneBw.covered).toBeGreaterThan(exact.covered);
    expect(full.support[0]).toBeCloseTo(1 - 3 * full.bw, 12);
    // The density is the mean of the kernels, evaluated by an independent sum.
    const x0 = 4.5;
    const direct = values.reduce((sum, value) => sum + gaussianKernel((x0 - value) / full.bw), 0) / (values.length * full.bw);
    expect(kdeAt(values, x0, full.bw)).toBeCloseTo(direct, 12);
    // The density peaks near the middle of the data and decays at the edge.
    expect(kdeAt(values, 4.5, full.bw)).toBeGreaterThan(kdeAt(values, 1, full.bw));
  });

  it('summarises a group with the shared type-7 quantiles', () => {
    const summary = summarizeGroup('A', VIOLIN_A);
    expect(summary).toMatchObject({ name: 'A', n: 4, min: 1, max: 4 });
    expect(summary.q1).toBeCloseTo(1.75, 12);
    expect(summary.median).toBeCloseTo(2.5, 12);
    expect(summary.q3).toBeCloseTo(3.25, 12);
    expect(summary.mean).toBeCloseTo(2.5, 12);
    expect(summary.sd).toBeCloseTo(Math.sqrt(5 / 3), 12);
    expect(summarizeGroup('empty', []).n).toBe(0);
    expect(Number.isNaN(summarizeGroup('empty', []).median)).toBe(true);
  });
});

describe('violin · bandwidth interval and group tests', () => {
  it('bootstraps the bandwidth reproducibly under the seed', () => {
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    const first = bootstrapBandwidth(values, 'silverman', 42);
    const again = bootstrapBandwidth(values, 'silverman', 42);
    expect(first.method).toBe('bootstrap');
    expect(again.low).toBe(first.low);
    expect(again.high).toBe(first.high);
    const point = resolveBandwidth(values, 'silverman').bw;
    expect(first.low).toBeLessThanOrEqual(point + 1e-12);
    expect(first.high).toBeGreaterThanOrEqual(point - 1e-12);
    expect(bootstrapBandwidth([1, 2], 'silverman', 42)).toMatchObject({ method: 'none' });
    expect(bootstrapBandwidth(values, 'manual', 42)).toMatchObject({ method: 'none' });
  });

  it('compares two groups with the exact Mann–Whitney p', () => {
    const groups = [
      { name: 'A', values: VIOLIN_A },
      { name: 'B', values: VIOLIN_B },
    ];
    const result = compareGroups(groups, 'mannwhitney', { seed: 42 })!;
    expect(result.test).toBe('mannwhitney');
    // Fully separated samples, n = 4 vs 2: the exact two-sided p is 2/15.
    expect(result.p).toBeCloseTo(2 / 15, 12);
    expect(result.pairs).toHaveLength(1);
    expect(result.pairs[0]).toMatchObject({ a: 'A', b: 'B' });
    expect(result.pairs[0]!.deltaMedian).toBeCloseTo(2.5 - 15, 12);
    expect(result.kruskal).toBeNull();
    expect(result.n).toBe(6);
    // Overlapping samples are not significant.
    const overlapping = compareGroups(
      [
        { name: 'A', values: [1, 2, 3, 4, 5] },
        { name: 'B', values: [2, 3, 4, 5, 6] },
      ],
      'mannwhitney',
      {},
    )!;
    expect(overlapping.p).toBeGreaterThan(0.4);
    expect(overlapping.p).toBeGreaterThan(0.05); // overlapping samples are not significant
    expect(compareGroups(groups, 'none')).toBeNull();
    expect(compareGroups([{ name: 'A', values: [] }], 'kruskal')).toBeNull();
  });

  it('Holm-adjusts every pair and reports the Kruskal–Wallis omnibus p', () => {
    const groups = [
      { name: 'A', values: [1, 2, 3, 4] },
      { name: 'B', values: [10, 11, 12, 13] },
      { name: 'C', values: [40, 41, 42, 43] },
    ];
    const pairs = compareGroups(groups, 'mannwhitney', { seed: 7 })!;
    expect(pairs.pairs).toHaveLength(3);
    for (const pair of pairs.pairs) {
      expect(pair.adjusted).toBeGreaterThanOrEqual(pair.p);
      expect(pair.adjusted).toBeLessThanOrEqual(1);
    }
    expect(pairs.pairs[0]!.adjusted).toBeCloseTo(Math.min(1, 3 * pairs.pairs[0]!.p), 12);
    // The headline p is the smallest adjusted p.
    expect(pairs.p).toBe(Math.min(...pairs.pairs.map((pair) => pair.adjusted)));

    const omnibus = compareGroups(groups, 'kruskal', {})!;
    expect(omnibus.test).toBe('kruskal');
    expect(omnibus.kruskal!.df).toBe(2);
    expect(omnibus.kruskal!.h).toBeGreaterThan(0);
    expect(omnibus.p).toBeCloseTo(omnibus.kruskal!.p, 12);
    expect(omnibus.p).toBeLessThan(0.05);
  });

  it('fingerprints the groups and the density parameters', () => {
    const groups = [
      { name: 'A', values: VIOLIN_A },
      { name: 'B', values: VIOLIN_B },
    ];
    const first = densityFingerprint(groups, 'silverman|none');
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(densityFingerprint(groups, 'silverman|none')).toBe(first);
    expect(densityFingerprint(groups, 'scott|none')).not.toBe(first);
    expect(densityFingerprint([{ name: 'A', values: [1, 2, 3, 5] }, groups[1]!], 'silverman|none')).not.toBe(first);
  });
});

async function startViolin(text: string) {
  const out = fakeApi();
  const plugin = new ViolinPlotPlugin();
  await plugin.init(out.api);
  await plugin.loadData?.(new File([text], 'violin.csv'));
  return { plugin, ...out };
}

describe('violin · plugin', () => {
  const sample = 'A,1\nA,2\nA,3\nA,4\nB,10\nB,20\n';

  it('declares the spec parameters and publishes the summary with the bandwidth', async () => {
    const { plugin } = await startViolin(sample);
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('bwMethod')).toMatchObject({ type: 'select', value: 'silverman' });
    expect(pick('bandwidth')).toMatchObject({ type: 'number', value: 1 });
    expect(pick('cut')).toMatchObject({ type: 'select', value: 'none' });
    expect(pick('test')).toMatchObject({ type: 'select', value: 'none' });
    expect(pick('alpha')).toMatchObject({ type: 'number', value: 0.05 });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    const options = (key: string) => {
      const def = pick(key);
      return def.type === 'select' ? def.options.map((o) => o.value) : [];
    };
    expect(options('bwMethod')).toEqual(['silverman', 'scott', 'manual']);
    expect(options('cut')).toEqual(['none', 'max', '0']);
    expect(options('test')).toEqual(['none', 'mannwhitney', 'kruskal']);
    for (const def of defs) {
      expect(def.labelI18n?.['zh-CN'], def.key + ' zh').toBeTruthy();
      expect(def.labelI18n?.['en-US'], def.key + ' en').toBeTruthy();
    }

    const byKey = published(plugin.manifest.id);
    expect(byKey['median:A']).toBe('2.5');
    expect(byKey['q1:A']).toBe('1.75');
    expect(byKey['q3:A']).toBe('3.25');
    expect(byKey['n:A']).toBe('4');
    expect(byKey['n:B']).toBe('2');
    expect(byKey.bwMethod).toBe('silverman');
    expect(Number(byKey.covered)).toBeGreaterThan(0.99);
    expect(byKey.seed).toBe('42');
    expect(byKey.densityFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.pValue).toBeUndefined();
  });

  it('follows the bandwidth rule, the tail rule and the manual value', async () => {
    const { plugin } = await startViolin(sample);
    const bwOf = (key: string): number => Number(published(plugin.manifest.id)[key]);
    const silverman = bwOf('bw:A');
    // The published number is formatted to four significant digits.
    expect(silverman).toBeCloseTo(resolveBandwidth(VIOLIN_A, 'silverman').bw, 3);
    plugin.updateParams({ bwMethod: 'scott' });
    expect(bwOf('bw:A')).toBeCloseTo(resolveBandwidth(VIOLIN_A, 'scott').bw, 3);
    expect(bwOf('bw:A')).toBeGreaterThan(silverman);
    plugin.updateParams({ bwMethod: 'manual', bandwidth: 0.25 });
    expect(bwOf('bw:A')).toBeCloseTo(0.25, 12);
    // The tail rule moves the support and the covered mass.
    plugin.updateParams({ bwMethod: 'silverman', cut: '0' });
    expect(Number(published(plugin.manifest.id).covered)).toBeLessThan(1);
    plugin.updateParams({ cut: 'none' });
    expect(Number(published(plugin.manifest.id).covered)).toBeGreaterThan(0.99);
  });

  it('runs the group test when asked and reports the p-value', async () => {
    const { plugin } = await startViolin(sample);
    plugin.updateParams({ test: 'mannwhitney' });
    const byKey = published(plugin.manifest.id);
    expect(byKey.test).toBe('mannwhitney');
    expect(byKey.pValue).toBe('0.1333'); // 2/15, the exact Mann–Whitney p
    expect(byKey['pair:A-B']).toContain('p 0.1333');
    plugin.updateParams({ test: 'kruskal' });
    const kruskal = published(plugin.manifest.id);
    expect(kruskal.test).toBe('kruskal');
    expect(Number(kruskal.kruskalH)).toBeGreaterThan(0);
    plugin.updateParams({ test: 'none' });
    expect(published(plugin.manifest.id).pValue).toBeUndefined();
  });

  it('warns and degrades gracefully for a single-observation group', async () => {
    const { plugin } = await startViolin('A,5\nB,1\nB,2\nB,3\n');
    const byKey = published(plugin.manifest.id);
    expect(byKey['n:A']).toBe('1');
    expect(byKey.degenerate).toBe('yes');
    expect(() => plugin.updateParams({ bwMethod: 'scott' })).not.toThrow();
  });

  it('pushes the silhouettes and the box overlay into Figure Studio', async () => {
    const host = figureHost();
    setFigureSheetHost(host);
    try {
      const { plugin } = await startViolin(sample);
      plugin.updateParams({ sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(1));
      const spec = panelCalls(host)[0]![1];
      expect(spec.title).toBe('Violin plot');
      const silhouette = spec.series[0]!;
      expect(silhouette.name).toBe('A');
      expect(silhouette.points![0]).toEqual(silhouette.points!.at(-1));
      expect(silhouette.points!.length).toBeGreaterThan(100);
      // The IQR box and the median line follow the type-7 quantiles.
      const iqr = spec.series.find((series) => series.name === 'A · IQR')!;
      expect(iqr.points!.map((point) => point.y)).toEqual([1.75, 1.75, 3.25, 3.25, 1.75]);
      const median = spec.series.find((series) => series.name === 'A · median')!;
      expect(median.points!.every((point) => point.y === 2.5)).toBe(true);
      const caption = String(sheetCalls(host).at(-1)![1].caption);
      expect(caption).toContain('bandwidth');
      expect(caption).toContain('density fingerprint');
    } finally {
      setFigureSheetHost(null);
    }
  });
});


// ---- 3-D voxel renderer (PDF 022) ----------------------------------------------

/** A fully solid n × n × n field: every cell sits above any level ≤ 1. */
const solidField = (n = 3, value = 1): { nx: number; ny: number; nz: number; values: Float32Array } => ({
  nx: n,
  ny: n,
  nz: n,
  values: Float32Array.from({ length: n * n * n }, () => value),
});

function voxelJson(n = 3, value = 1): string {
  const plane = Array.from({ length: n }, () => Array.from({ length: n }, () => value));
  return JSON.stringify(Array.from({ length: n }, () => plane));
}

/**
 * A radial field: 1 at the centre falling to 0 at the lattice corners, so the
 * mid-range isosurface is a closed ball and the metrics have something to
 * measure (a constant field has no iso-crossing for the smooth extraction).
 */
function radialJson(n = 8): string {
  const centre = (n - 1) / 2;
  const corner = Math.sqrt(3) * centre;
  const plane: number[][] = [];
  for (let i = 0; i < n; i += 1) {
    const rows: number[][] = [];
    for (let j = 0; j < n; j += 1) {
      const row: number[] = [];
      for (let k = 0; k < n; k += 1) {
        const distance = Math.hypot(i - centre, j - centre, k - centre);
        row.push(Number((1 - distance / corner).toFixed(6)));
      }
      rows.push(row);
    }
    plane.push(rows);
  }
  return JSON.stringify(plane);
}

describe('voxel · physical declaration', () => {
  it('parses a cubic or anisotropic voxel size', () => {
    expect(parseVoxelSize('1')).toEqual([1, 1, 1]);
    expect(parseVoxelSize('0.5')).toEqual([0.5, 0.5, 0.5]);
    expect(parseVoxelSize('0.5,0.5,2')).toEqual([0.5, 0.5, 2]);
    expect(parseVoxelSize('1, 2')).toEqual([1, 2, 2]);
    expect(parseVoxelSize('0')).toBeNull();
    expect(parseVoxelSize('-1')).toBeNull();
    expect(parseVoxelSize('')).toBeNull();
    expect(parseVoxelSize('abc')).toBeNull();
    expect(isCubic([2, 2, 2])).toBe(true);
    expect(isCubic([2, 2, 3])).toBe(false);
  });

  it('scales the lattice and reports the cell centre in the declared unit', () => {
    const size = parseVoxelSize('0.5,1,2')!;
    const scaled = scalePositions([1, 1, 1, 2, 0, -1], size);
    expect(Array.from(scaled)).toEqual([0.5, 1, 2, 1, 0, -2]);
    expect(cellCentre(1, 2, 3, size)).toEqual([0.75, 2.5, 7]);
    expect(cellCentre(0, 0, 0, size, false)).toEqual([0, 0, 0]);
  });

  it('maps opacity monotonically under every declared map', () => {
    expect(opacityOf(0.5, 0, 1, 'linear')).toBeCloseTo(0.5, 12);
    expect(opacityOf(0.25, 0, 1, 'sqrt')).toBeCloseTo(0.5, 12);
    expect(opacityOf(0.5, 0, 1, 'constant')).toBe(1);
    expect(opacityOf(0.9, 0, 1, 'log')).toBeGreaterThan(opacityOf(0.2, 0, 1, 'log'));
    expect(opacityOf(5, 0, 1, 'linear')).toBe(1);
    expect(opacityOf(-5, 0, 1, 'linear')).toBe(0);
    // A constant field has no span to map onto.
    expect(opacityOf(3, 3, 3, 'linear')).toBe(1);
  });
});

describe('voxel · isosurface metrics', () => {
  it('measures a hand-made mesh and reports no volume for an open one', () => {
    // Two triangles forming a unit square in the z = 0 plane.
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0]);
    const metrics = meshMetrics(positions, null);
    expect(metrics.triangles).toBe(2);
    expect(metrics.area).toBeCloseTo(1, 12);
    expect(metrics.volume).toBeCloseTo(0, 12);
    expect(metrics.min).toEqual([0, 0, 0]);
    expect(metrics.max).toEqual([1, 1, 0]);
    expect(triangleArea([0, 0, 0], [3, 0, 0], [0, 4, 0])).toBeCloseTo(6, 12);
    expect(meshMetrics(new Float32Array(0), null).triangles).toBe(0);
  });

  it('matches the analytic volume and area of a unit cube built from voxels', () => {
    // 3 × 3 × 3 solid cells of size 1/3 span exactly one unit cube.
    const field = solidField(3);
    const size = parseVoxelSize(String(1 / 3))!;
    const mesh = voxelIsosurface(field, 0.5);
    const metrics = meshMetrics(scalePositions(mesh.positions, size), mesh.indices);
    // 单位立方体体数据体积误差 < 1e-6
    expect(Math.abs(metrics.volume)).toBeCloseTo(1, 6);
    expect(Math.abs(Math.abs(metrics.volume) - 1)).toBeLessThan(1e-6);
    // 表面积与解析值对拍: six faces of one square unit each.
    expect(metrics.area).toBeCloseTo(6, 6);
    expect(metrics.triangles).toBe(108); // 54 exposed faces × 2 triangles
    expect(voxelVolume(27, size)).toBeCloseTo(1, 12);
    expect(solidFraction(27, field)).toBeCloseTo(1, 12);
    // The bounds are the unit cube itself.
    expect(metrics.min.map((value) => Number(value.toFixed(6)))).toEqual([0, 0, 0]);
    expect(metrics.max.map((value) => Number(value.toFixed(6)))).toEqual([1, 1, 1]);
  });

  it('keeps the analytic values for an anisotropic lattice', () => {
    const field = solidField(3);
    const size = parseVoxelSize('1,1,0.5')!;
    const mesh = voxelIsosurface(field, 0.5);
    const metrics = meshMetrics(scalePositions(mesh.positions, size), mesh.indices);
    // The block spans 3 × 3 × 1.5.
    expect(Math.abs(metrics.volume)).toBeCloseTo(13.5, 9);
    expect(voxelVolume(27, size)).toBeCloseTo(13.5, 12);
    // 2·(3·3) + 2·(3·1.5) + 2·(3·1.5) = 36
    expect(metrics.area).toBeCloseTo(36, 9);
    expect(Number(metrics.max[2]!.toFixed(6))).toBe(1.5);
  });

  it('fingerprints the field and the mesh deterministically', () => {
    const field = solidField(2);
    const size = parseVoxelSize('1')!;
    const first = voxelFingerprint(field, 0.5, size, 'mm');
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(voxelFingerprint(solidField(2), 0.5, size, 'mm')).toBe(first);
    expect(voxelFingerprint(field, 0.6, size, 'mm')).not.toBe(first);
    expect(voxelFingerprint(field, 0.5, size, 'cm')).not.toBe(first);
    const metrics = meshMetrics(scalePositions(voxelIsosurface(field, 0.5).positions, size), null);
    expect(meshFingerprint(metrics)).toMatch(/^[0-9a-f]{16}$/);
    expect(meshFingerprint(metrics)).toBe(meshFingerprint(metrics));
  });
});

function voxelScene() {
  const added: unknown[] = [];
  const removed: unknown[] = [];
  const handle = {
    scene: { add: (object: unknown) => added.push(object), remove: (object: unknown) => removed.push(object) },
    camera: {
      position: { set: (...args: number[]) => position.push(args), copy: () => {} },
      near: 0.1,
      far: 2000,
      fov: 45,
      updateProjectionMatrix: () => {},
    },
    controls: { target: { set: () => {}, copy: () => {} }, update: () => {} },
    render: () => {},
  };
  const position: number[][] = [];
  return { handle, added, removed, position };
}

async function startVoxel(text: string) {
  const out = fakeApi();
  const plugin = new Voxel3DPlugin();
  await plugin.init(out.api);
  const scene = voxelScene();
  (plugin as unknown as { three: unknown }).three = scene.handle;
  await plugin.loadData?.(new File([text], 'field.json'));
  return { plugin, scene, ...out };
}

describe('voxel · plugin', () => {
  it('declares the spec parameters and publishes the unit-aware metrics', async () => {
    const { plugin } = await startVoxel(radialJson(8));
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('voxelSize')).toMatchObject({ type: 'text', value: '1' });
    expect(pick('unit')).toMatchObject({ type: 'select', value: 'mm' });
    expect(pick('isoValue')).toMatchObject({ type: 'text', value: 'auto' });
    expect(pick('opacityMap')).toMatchObject({ type: 'select', value: 'linear' });
    expect(pick('isosurface')).toMatchObject({ type: 'select', value: 'marching-cubes' });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    const options = (key: string) => {
      const def = pick(key);
      return def.type === 'select' ? def.options.map((o) => o.value) : [];
    };
    expect(options('isosurface')).toEqual(['marching-cubes', 'direct']);
    expect(options('opacityMap')).toEqual(['linear', 'sqrt', 'log', 'constant']);
    expect(options('unit')).toEqual(['m', 'cm', 'mm', 'um', 'nm']);
    for (const def of defs) {
      expect(def.labelI18n?.['zh-CN'], def.key + ' zh').toBeTruthy();
      expect(def.labelI18n?.['en-US'], def.key + ' en').toBeTruthy();
    }

    const byKey = published(plugin.manifest.id);
    const voxels = Number(byKey.voxelCount);
    expect(voxels).toBeGreaterThan(0);
    expect(voxels).toBeLessThan(512);
    expect(byKey.unit).toBe('mm');
    expect(byKey.voxelSize).toBe('1 mm');
    expect(byKey.isosurface).toBe('smooth (marching tets)');
    expect(byKey.opacityMap).toBe('linear');
    // The isotropic lattice ties the three volumes together exactly.
    expect(Number(byKey.voxelVolume)).toBeCloseTo(voxels, 9);
    // The interpolated surface cuts through the boundary cells, so it encloses
    // a little more than the blocky cell count — within one cell layer.
    const enclosed = Number(byKey.volume);
    expect(Math.abs(enclosed - Number(byKey.voxelVolume)) / Number(byKey.voxelVolume)).toBeLessThan(0.1);
    expect(Number(byKey.surfaceArea)).toBeGreaterThan(0);
    expect(byKey.cameraFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.meshFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.fieldFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('scales the drawn geometry and the metrics with the declared voxel size', async () => {
    const { plugin, scene } = await startVoxel(radialJson(8));
    const objectOf = () => scene.added.at(-1) as { scale: { x: number; y: number; z: number }; position: { x: number } };
    expect(objectOf().scale.x).toBe(1);
    const voxels = Number(published(plugin.manifest.id).voxelCount);
    plugin.updateParams({ voxelSize: '0.25' });
    expect(objectOf().scale.x).toBeCloseTo(0.25, 12);
    const byKey = published(plugin.manifest.id);
    expect(byKey.voxelSize).toBe('0.25 mm');
    expect(Number(byKey.voxelVolume)).toBeCloseTo(voxels * 0.25 ** 3, 9);
    plugin.updateParams({ voxelSize: '1,1,0.5', unit: 'cm' });
    const anisotropic = published(plugin.manifest.id);
    expect(anisotropic.voxelSize).toBe('1 × 1 × 0.5 cm');
    expect(anisotropic.unit).toBe('cm');
    expect(Number(anisotropic.voxelVolume)).toBeCloseTo(voxels * 0.5, 9);
    expect(objectOf().scale.z).toBeCloseTo(0.5, 12);
  });

  it('honours the absolute iso value and reports one outside the range', async () => {
    const { plugin } = await startVoxel(radialJson(8));
    const base = Number(published(plugin.manifest.id).voxelCount);
    plugin.updateParams({ isoValue: '0' });
    // Everything is at or above zero, so every cell is inside.
    expect(published(plugin.manifest.id).voxelCount).toBe('512');
    // All 512 cells are inside, so the voxel volume is exact; the smooth
    // surface of a fully solid field carries no iso-crossing at all.
    expect(Number(published(plugin.manifest.id).voxelVolume)).toBeCloseTo(512, 9);
    plugin.updateParams({ isoValue: '2' });
    const outside = published(plugin.manifest.id);
    expect(outside.isoValue).toBe('2');
    expect(outside.voxelCount).toBe('0');
    expect(Number(outside.surfaceArea)).toBe(0);
    plugin.updateParams({ isoValue: 'auto' });
    expect(published(plugin.manifest.id).voxelCount).toBe(String(base));
  });

  it('switches the extraction route and the opacity map', async () => {
    const { plugin } = await startVoxel(radialJson(8));
    plugin.updateParams({ isosurface: 'direct' });
    expect(published(plugin.manifest.id).isosurface).toBe('direct voxel faces');
    plugin.updateParams({ isosurface: 'marching-cubes', opacityMap: 'log' });
    expect(published(plugin.manifest.id).opacityMap).toBe('log');
    // The legacy smooth flag still maps onto the declared route.
    plugin.updateParams({ smooth: false });
    expect(published(plugin.manifest.id).isosurface).toBe('direct voxel faces');
    plugin.updateParams({ smooth: true });
    expect(published(plugin.manifest.id).isosurface).toBe('smooth (marching tets)');
  });

  it('drives the camera from its parameters and keeps the fingerprints stable', async () => {
    const { plugin, scene } = await startVoxel(radialJson(8));
    const before = { ...published(plugin.manifest.id) };
    plugin.updateParams({ cameraAzimuth: 120 });
    const after = published(plugin.manifest.id);
    expect(scene.position.at(-1)).toBeTruthy();
    expect(after.cameraFingerprint).not.toBe(before.cameraFingerprint);
    expect(after.meshFingerprint).toBe(before.meshFingerprint);
    expect(after.fieldFingerprint).toBe(before.fieldFingerprint);
    const state = (plugin as unknown as { state: { cameraAzimuth: number; cameraFov: number } }).state;
    plugin.updateParams({ cameraAzimuth: 999, cameraFov: 5 });
    expect(state.cameraAzimuth).toBe(360);
    expect(state.cameraFov).toBe(15);
  });

  it('keeps an empty field blank and warns', async () => {
    const { plugin, scene, notify } = await startVoxel(voxelJson(3, 0));
    // The field is constant 0 and the declared iso sits above it: nothing is solid.
    plugin.updateParams({ isoValue: '1' });
    expect(notify).toHaveBeenCalledWith('warning', expect.stringContaining('no solid cell'));
    expect(published(plugin.manifest.id).voxelCount).toBe('0');
    expect(scene.added).toHaveLength(0);
    // A field that does not parse at all resets the strip.
    await plugin.loadData?.(new File(['nonsense'], 'bad.json'));
    expect(() => published(plugin.manifest.id)).toThrow();
  });

  it('exports the voxel table and pushes the projection into Figure Studio', async () => {
    const host = figureHost();
    setFigureSheetHost(host);
    try {
      const { plugin, exportFile } = await startVoxel(radialJson(4));
      plugin.updateParams({ exportCsv: true, voxelSize: '0.5', unit: 'cm' });
      const text = await (exportFile.mock.calls.at(-1)![1] as Blob).text();
      const lines = text.replace(/^\uFEFF/, '').split('\r\n').filter((line) => line !== '');
      expect(lines[0]).toBe('i,j,k,x_cm,y_cm,z_cm,value,inside,opacity');
      expect(lines).toHaveLength(65); // header + 4³ cells
      const first = lines[1]!.split(',');
      expect(first.slice(0, 3)).toEqual(['0', '0', '0']);
      expect(first[3]).toBe('0.25'); // (0 + 0.5) · 0.5
      // The membership column reconciles with the published voxel count.
      const inside = lines.slice(1).filter((line) => line.split(',')[7] === 'yes');
      expect(inside).toHaveLength(Number(published(plugin.manifest.id).voxelCount));
      expect(Number(first[8])).toBeGreaterThanOrEqual(0);
      expect(Number(first[8])).toBeLessThanOrEqual(1);

      plugin.updateParams({ sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(1));
      const spec = panelCalls(host)[0]![1];
      expect(spec.series[0]!.kind).toBe('field');
      expect(spec.series[0]!.field!.rows).toBe(4);
      expect(spec.series.some((series) => series.kind === 'scatter')).toBe(true);
      const caption = String(sheetCalls(host).at(-1)![1].caption);
      expect(caption).toContain('solid voxels');
      expect(caption).toContain('mesh fingerprint');
    } finally {
      setFigureSheetHost(null);
    }
  });
});
