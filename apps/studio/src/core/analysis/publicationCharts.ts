// ==========================================================================
// Publication chart family (V2.4 R3.1) — host compatibility facade
// ==========================================================================
//
// The vector adapters live in @ergalics/plugin-sdk/plot so both workbench
// suites and built-in visualisation plugins send exactly the same PlotSpec
// shape into Figure Studio. This module keeps the original host import path
// stable for the analysis workbench and its tests.
// ==========================================================================

export {
  boxPlotSpec,
  densityContourPlotSpec,
  dualAxisPlotSpec,
  errorBarPlotSpec,
  qqPlotSpec,
  regressionPlotSpec,
  violinPlotSpec,
  type ErrorBarItem,
  type GroupSample,
  type XYPoint,
} from '@ergalics/plugin-sdk/plot';
export type { StatChartOptions as ChartOptions } from '@ergalics/plugin-sdk/plot';
