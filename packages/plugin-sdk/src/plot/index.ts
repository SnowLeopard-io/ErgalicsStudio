// ==========================================================================
// Ergalics Studio — publication-grade plotting (pure TS, vector output)
// ==========================================================================

export type {
  ChartKind,
  ScaleKind,
  BarRect,
  PlotSeries,
  PlotSpec,
  FieldData,
  SvgPlotPayload,
  CategoricalTicks,
} from './types';
export { renderSVG, fieldColorCss } from './svg';
export {
  niceTicks,
  makeScale,
  formatTick,
  type Scale,
} from './scale';
export {
  dataTableToLine,
  dataTableToScatter,
  dataTableToHistogram,
  dataTableToBar,
  type ChartOptions,
} from './charts';
export { exportSVG, exportPDF, exportPNG, computeRasterSize, downloadText, downloadBytes, rasterizePNG, buildPDF } from './export';
export { svgAspectRatio, fitSvgBox } from './pdf-svg';
export * from './geometry';
export {
  boxPlotSpec,
  boxPlotSpecFromStats,
  densityContourPlotSpec,
  dualAxisPlotSpec,
  errorBarPlotSpec,
  qqPlotSpec,
  regressionPlotSpec,
  violinPlotSpec,
  type BoxSummary,
  type ErrorBarItem,
  type GroupSample,
  type StatChartOptions,
  type XYPoint,
} from './statistics';
