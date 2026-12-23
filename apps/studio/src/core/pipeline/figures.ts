// ==========================================================================
// Ergalics Studio — export pipeline chart artifacts through Figure Studio
//
// Pipeline executors emit typed `series` artifacts rather than a live plugin
// canvas, so the canvas overlay export cannot capture them. This module maps
// those artifacts to PlotSpecs and hands them to core/figure/compose (the same
// journal-template, 600 dpi PNG and provenance sidecar pipeline as Figure
// Studio) so a pipeline run saves its figures straight into `figures/`.
// ==========================================================================

import type { ChartKind, PlotSeries, PlotSpec } from '@ergalics/plugin-sdk/plot';
import { payloadOf, type ResearchArtifact } from '@ergalics/plugin-sdk/types';
import { saveFigureToWorkspace, type FigureSpec } from '@/core/figure/compose';
import { safeArtifactStem } from '@/core/workspace-artifacts';
import type { Project } from '@/types/project';
import type { PipelineRunResult, PipelineSpec } from './types';

const SERIES_COLORS = ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00', '#56B4E9'];

export interface PipelineFigure {
  /** Output key, e.g. `chart.series`. */
  port: string;
  title: string;
  plot: PlotSpec;
}

/** Convert one `series` artifact into a renderable PlotSpec. */
export function seriesArtifactToPlotSpec(
  port: string,
  artifact: ResearchArtifact,
  locale: 'zh-CN' | 'en' = 'zh-CN',
): PlotSpec | null {
  const payload = payloadOf(artifact, 'series');
  if (!payload?.series.length) return null;
  const titleKey = locale === 'zh-CN' ? 'zh' : 'en';
  const series: PlotSeries[] = payload.series
    .filter((s) => s.points.length > 0)
    .map((s, i) => ({
      name: s.label?.[titleKey] ?? s.key,
      kind: (s.kind === 'bars' ? 'bar' : s.kind === 'line' ? 'line' : 'scatter') as ChartKind,
      color: s.color ?? SERIES_COLORS[i % SERIES_COLORS.length]!,
      points: s.points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)),
    }))
    .filter((s) => s.points && s.points.length > 0);
  if (series.length === 0) return null;
  const title = artifact.title?.[titleKey] ?? port;
  return {
    width: 800,
    height: 520,
    title,
    grid: true,
    legend: series.length > 1,
    series,
  };
}

/** Collect every chartable figure from a successful pipeline run. */
export function collectSeriesFigures(
  result: PipelineRunResult,
  locale: 'zh-CN' | 'en' = 'zh-CN',
): PipelineFigure[] {
  const figures: PipelineFigure[] = [];
  for (const [port, artifact] of Object.entries(result.outputs)) {
    if (artifact.kind !== 'series') continue;
    const plot = seriesArtifactToPlotSpec(port, artifact, locale);
    if (plot) figures.push({ port, title: plot.title ?? port, plot });
  }
  return figures;
}

/** Wrap a pipeline chart into a single-panel Figure Studio sheet. */
export function pipelineFigureSpec(
  spec: PipelineSpec,
  result: PipelineRunResult,
  fig: PipelineFigure,
): FigureSpec {
  return {
    templateId: 'ieee_single',
    caption: `${spec.id} · ${result.fingerprint.slice(0, 12)}`,
    panels: [{ row: 0, col: 0, spec: fig.plot }],
  };
}

/** Save every chart artifact of a run as PNG into the workspace `figures/`. */
export async function exportPipelineFigures(
  project: Project | null,
  spec: PipelineSpec,
  result: PipelineRunResult,
  options: { locale?: 'zh-CN' | 'en'; dpi?: number } = {},
): Promise<string[]> {
  if (!project) return [];
  const figures = collectSeriesFigures(result, options.locale ?? 'zh-CN');
  const dpi = options.dpi ?? 600;
  const paths: string[] = [];
  for (const fig of figures) {
    const fs = pipelineFigureSpec(spec, result, fig);
    const stem = safeArtifactStem(`${spec.id}-${fig.port}`, 'pipeline-figure');
    paths.push(await saveFigureToWorkspace(project, fs, 'png600', stem, dpi));
  }
  return paths;
}
