import { describe, it, expect } from 'vitest';
import { GRAPH_NODE_W, GRAPH_PAD, layoutPipelineGraph } from '@/core/pipeline/layout';
import {
  CLEAN_STATS_CHART_EXPORT_PIPELINE,
  EXAMPLE_PIPELINE_REGISTRY,
  FIELD_SOLVE_CHART_EXPORT_PIPELINE,
} from '@/core/pipeline/examples';
import type { PipelineRunResult } from '@/core/pipeline/types';

describe('pipeline visual DAG layout', () => {
  it('layers steps by topological depth and draws every declared edge', () => {
    const g = layoutPipelineGraph(CLEAN_STATS_CHART_EXPORT_PIPELINE, EXAMPLE_PIPELINE_REGISTRY);
    expect(g.nodes.map((n) => n.id)).toEqual(['clean', 'test', 'chart', 'export']);
    expect(g.nodes.find((n) => n.id === 'clean')!.depth).toBe(0);
    expect(g.nodes.find((n) => n.id === 'test')!.depth).toBe(1);
    expect(g.nodes.find((n) => n.id === 'chart')!.depth).toBe(1);
    expect(g.nodes.find((n) => n.id === 'export')!.depth).toBe(2);
    expect(g.edges).toHaveLength(CLEAN_STATS_CHART_EXPORT_PIPELINE.edges.length);
    expect(g.nodes.every((n) => n.x >= GRAPH_PAD && n.y >= GRAPH_PAD)).toBe(true);
    expect(g.width).toBeGreaterThan(GRAPH_NODE_W * 3);
  });

  it('places chained field steps in four distinct layers', () => {
    const g = layoutPipelineGraph(FIELD_SOLVE_CHART_EXPORT_PIPELINE, EXAMPLE_PIPELINE_REGISTRY);
    expect(g.nodes.map((n) => n.depth)).toEqual([0, 1, 2, 3]);
  });

  it('marks step status from the last run result', () => {
    const result: PipelineRunResult = {
      ok: false,
      fingerprint: 'abc',
      outputs: {},
      stepOutputs: { clean: { clean: {} as never } },
      failures: [{ stepId: 'test', phase: 'run', message: 'boom' }],
      durationMs: 1,
    };
    const g = layoutPipelineGraph(CLEAN_STATS_CHART_EXPORT_PIPELINE, EXAMPLE_PIPELINE_REGISTRY, result);
    expect(g.nodes.find((n) => n.id === 'clean')!.status).toBe('done');
    expect(g.nodes.find((n) => n.id === 'test')!.status).toBe('error');
    expect(g.nodes.find((n) => n.id === 'chart')!.status).toBe('idle');
  });
});
