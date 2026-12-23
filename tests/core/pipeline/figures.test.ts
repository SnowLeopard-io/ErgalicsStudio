import { describe, it, expect } from 'vitest';
import { renderSVG } from '@ergalics/plugin-sdk/plot';
import type { ArtifactPayload, ResearchArtifact, TablePayload } from '@ergalics/plugin-sdk/types';
import { executePipeline } from '@/core/pipeline/engine';
import {
  CLEAN_STATS_CHART_EXPORT_PIPELINE,
  EXAMPLE_PIPELINE_REGISTRY,
} from '@/core/pipeline/examples';
import {
  collectSeriesFigures,
  pipelineFigureSpec,
  seriesArtifactToPlotSpec,
} from '@/core/pipeline/figures';

const xyTable: TablePayload = {
  header: ['x', 'y'],
  columns: [{ name: 'x', role: 'x' }, { name: 'y', role: 'y' }],
  rows: [[1, 2], [2, 4], [3, 6], [4, 8], [5, 10]],
};

describe('pipeline figure export mapping', () => {
  it('maps a successful pipeline run to a renderable Figure Studio sheet', async () => {
    const sources = {
      'clean.raw': {
        id: 'src_xy',
        kind: 'table',
        payload: { kind: 'table', data: xyTable } as ArtifactPayload,
        provenance: { producerId: 'test.import' },
      } satisfies ResearchArtifact,
    };
    const result = await executePipeline(CLEAN_STATS_CHART_EXPORT_PIPELINE, EXAMPLE_PIPELINE_REGISTRY, sources);
    expect(result.ok).toBe(true);

    const figures = collectSeriesFigures(result, 'zh-CN');
    expect(figures).toHaveLength(1);
    expect(figures[0]!.port).toBe('chart.series');
    expect(figures[0]!.plot.title).toBe('散点图');
    expect(figures[0]!.plot.series[0]!.kind).toBe('scatter');
    expect(figures[0]!.plot.series[0]!.points).toHaveLength(5);

    const sheet = pipelineFigureSpec(CLEAN_STATS_CHART_EXPORT_PIPELINE, result, figures[0]!);
    expect(sheet.templateId).toBe('ieee_single');
    expect(sheet.panels).toHaveLength(1);
    expect(sheet.caption).toContain(CLEAN_STATS_CHART_EXPORT_PIPELINE.id);
    expect(sheet.caption).toContain(result.fingerprint.slice(0, 12));
    expect(renderSVG(sheet.panels[0]!.spec)).toContain('<svg');
  });

  it('filters invalid points and maps series kinds to plot kinds', () => {
    const artifact: ResearchArtifact = {
      id: 'art',
      kind: 'series',
      payload: {
        kind: 'series',
        data: {
          series: [
            {
              key: 'line-1',
              label: { en: 'Trend', zh: '趋势' },
              kind: 'line',
              points: [{ x: 0, y: 1 }, { x: Number.NaN, y: 2 }, { x: 1, y: 3 }],
            },
            {
              key: 'bars-1',
              label: { en: 'Bars', zh: '柱状' },
              kind: 'bars',
              points: [],
            },
          ],
        },
      } as ArtifactPayload,
      provenance: { producerId: 'test.chart' },
    };
    const plot = seriesArtifactToPlotSpec('step.series', artifact, 'en');
    expect(plot?.series).toHaveLength(1);
    expect(plot?.series[0]).toMatchObject({ name: 'Trend', kind: 'line' });
    expect(plot?.series[0]!.points).toEqual([{ x: 0, y: 1 }, { x: 1, y: 3 }]);
  });
});
