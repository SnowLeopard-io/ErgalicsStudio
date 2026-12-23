import { describe, it, expect } from 'vitest';
import {
  CLEAN_STATS_CHART_EXPORT_PIPELINE,
  EXAMPLE_PIPELINE_REGISTRY,
  FIELD_SOLVE_CHART_EXPORT_PIPELINE,
} from '@/core/pipeline/examples';
import type { PipelineSpec } from '@/core/pipeline/types';
import { inferSourcePort, inferSweepTarget } from '@/core/pipeline/wiring';

describe('pipeline UI wiring', () => {
  it('infers the source port from the spec, not from a hard-coded chain id', () => {
    expect(inferSourcePort(CLEAN_STATS_CHART_EXPORT_PIPELINE, EXAMPLE_PIPELINE_REGISTRY))
      .toMatchObject({ key: 'clean.raw', requiredRoles: [] });
    expect(inferSourcePort(FIELD_SOLVE_CHART_EXPORT_PIPELINE, EXAMPLE_PIPELINE_REGISTRY))
      .toMatchObject({ key: 'field.raw', requiredRoles: ['x', 'y', 'value'] });

    // Renaming a step must move the source binding with it.
    const renamed: PipelineSpec = {
      ...CLEAN_STATS_CHART_EXPORT_PIPELINE,
      steps: CLEAN_STATS_CHART_EXPORT_PIPELINE.steps.map((s) =>
        s.id === 'clean' ? { ...s, id: 'prepare' } : s),
      edges: CLEAN_STATS_CHART_EXPORT_PIPELINE.edges.map((e) => ({
        from: e.from.step === 'clean' ? { ...e.from, step: 'prepare' } : e.from,
        to: e.to,
      })),
    };
    expect(inferSourcePort(renamed, EXAMPLE_PIPELINE_REGISTRY)?.key).toBe('prepare.raw');
  });

  it('returns null when no unbound table input exists', () => {
    const noTableInput: PipelineSpec = {
      id: 'export-only',
      steps: [{ id: 'export', pluginId: 'test.export', executorId: 'export-bundle' }],
      edges: [],
    };
    expect(inferSourcePort(noTableInput, EXAMPLE_PIPELINE_REGISTRY)).toBeNull();
  });

  it('infers a sweep target from the actual steps of built-in and custom specs', () => {
    expect(inferSweepTarget(CLEAN_STATS_CHART_EXPORT_PIPELINE, EXAMPLE_PIPELINE_REGISTRY))
      .toEqual({ stepId: 'clean', param: 'dropInvalid', values: [0, 1] });
    expect(inferSweepTarget(FIELD_SOLVE_CHART_EXPORT_PIPELINE, EXAMPLE_PIPELINE_REGISTRY))
      .toEqual({ stepId: 'solve', param: 'iterations', values: [1, 10, 40] });

    const custom: PipelineSpec = {
      id: 'custom',
      steps: [
        { id: 'solver', pluginId: 'custom.solver', executorId: 'poisson-solve', params: { iterations: 20 } },
      ],
      edges: [],
    };
    expect(inferSweepTarget(custom, EXAMPLE_PIPELINE_REGISTRY))
      .toEqual({ stepId: 'solver', param: 'iterations', values: [1, 10, 40] });
  });

  it('skips non-integer parameters like confidenceLevel on custom specs', () => {
    const custom: PipelineSpec = {
      id: 'stats-only',
      steps: [
        { id: 'test', pluginId: 'custom.stats', executorId: 'pearson-test', params: { confidenceLevel: 0.95 } },
      ],
      edges: [],
    };
    expect(inferSweepTarget(custom, EXAMPLE_PIPELINE_REGISTRY)).toBeNull();
  });
});
