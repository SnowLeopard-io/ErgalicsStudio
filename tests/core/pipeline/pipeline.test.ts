import { describe, it, expect } from 'vitest';
import type { ArtifactPayload, ResearchArtifact, TablePayload } from '@ergalics/plugin-sdk/types';
import {
  deserializePipeline,
  executePipeline,
  runPipelineSweep,
  serializePipeline,
  validatePipeline,
} from '@/core/pipeline/engine';
import {
  CLEAN_STATS_CHART_EXPORT_PIPELINE,
  EXAMPLE_PIPELINE_REGISTRY,
  FIELD_SOLVE_CHART_EXPORT_PIPELINE,
} from '@/core/pipeline/examples';
import type { PipelineRegistry, PipelineSpec } from '@/core/pipeline/types';

function tableArtifact(id: string, payload: TablePayload): ResearchArtifact {
  return {
    id,
    kind: 'table',
    payload: { kind: 'table', data: payload } as ArtifactPayload,
    provenance: { producerId: 'test.import' },
  };
}

const xyTable: TablePayload = {
  header: ['x', 'y'],
  columns: [
    { name: 'x', role: 'x' },
    { name: 'y', role: 'y' },
  ],
  rows: [
    [1, 2], [2, 4.1], [3, 5.9], [4, 8.2], [5, 9.8],
    [Number.NaN, 3], [6, 12.1],
  ],
};

const fieldTable: TablePayload = {
  header: ['x', 'y', 'value'],
  columns: [
    { name: 'x', role: 'x' },
    { name: 'y', role: 'y' },
    { name: 'value', role: 'value' },
  ],
  rows: [
    [0, 0, 1], [1, 0, 2], [0, 1, 3], [1, 1, 4],
    [0.5, 0.5, 2.5],
  ],
};

describe('cross-plugin pipeline engine', () => {
  it('runs clean -> statistics -> chart -> export end to end', async () => {
    const sources = { 'clean.raw': tableArtifact('src_xy', xyTable) };
    const result = await executePipeline(CLEAN_STATS_CHART_EXPORT_PIPELINE, EXAMPLE_PIPELINE_REGISTRY, sources);
    expect(result.failures).toEqual([]);
    expect(result.ok).toBe(true);

    const cleaned = result.outputs['clean.clean']!;
    expect(cleaned.kind).toBe('table');
    expect((cleaned.payload.data as TablePayload).rows).toHaveLength(6);
    expect(cleaned.warnings?.[0]?.en).toContain('Dropped 1');

    const model = result.outputs['test.model']!;
    expect(model.kind).toBe('model');
    const modelData = model.payload.data as { coefficients: Array<{ name: string; estimate: number }>; fitMetrics: Array<{ key: string; value: number }> };
    expect(modelData.coefficients[0]!.name).toBe('slope');
    expect(modelData.coefficients[0]!.estimate).toBeCloseTo(2, 1);
    expect(modelData.fitMetrics.find((m) => m.key === 'r')!.value).toBeGreaterThan(0.99);

    const diagnostics = result.outputs['test.diagnostics']!;
    expect(diagnostics.kind).toBe('diagnostics');
    const pValue = (diagnostics.payload.data as { entries: Array<{ key: string; value: number }> })
      .entries.find((e) => e.key === 'pValue')!.value;
    expect(pValue).toBeLessThan(0.001);

    const series = result.outputs['chart.series']!;
    expect(series.kind).toBe('series');
    expect((series.payload.data as { series: Array<{ points: unknown[] }> }).series[0]!.points).toHaveLength(6);

    const bundle = result.outputs['export.bundle']!;
    expect(bundle.kind).toBe('workflow');
    expect((bundle.payload.data as { nodes: unknown[] }).nodes).toHaveLength(4);
  });

  it('runs import field -> physics solver -> chart -> export end to end', async () => {
    const sources = { 'field.raw': tableArtifact('src_field', fieldTable) };
    const result = await executePipeline(FIELD_SOLVE_CHART_EXPORT_PIPELINE, EXAMPLE_PIPELINE_REGISTRY, sources);
    expect(result.failures).toEqual([]);
    expect(result.ok).toBe(true);

    const grid = result.outputs['field.grid']!.payload.data as { rows: number[][] };
    expect(grid.rows).toHaveLength(12);
    expect(grid.rows[0]).toHaveLength(12);

    const solution = result.outputs['solve.solution']!.payload.data as { rows: number[][] };
    expect(solution.rows).toHaveLength(12);
    expect(solution.rows[5]![5]).not.toBe(grid.rows[5]![5]);

    const profile = result.outputs['profile.series']!.payload.data as { series: Array<{ points: Array<{ x: number; y: number }> }> };
    expect(profile.series[0]!.points).toHaveLength(12);
    expect((result.outputs['export.bundle']!.payload.data as { nodes: unknown[] }).nodes).toHaveLength(2);
  });

  it('reproduces the same fingerprint after save/reload and changes it on param edit', async () => {
    const sources = { 'clean.raw': tableArtifact('src_xy', xyTable) };
    const first = await executePipeline(CLEAN_STATS_CHART_EXPORT_PIPELINE, EXAMPLE_PIPELINE_REGISTRY, sources);
    const reloaded = deserializePipeline(serializePipeline(CLEAN_STATS_CHART_EXPORT_PIPELINE));
    const second = await executePipeline(reloaded, EXAMPLE_PIPELINE_REGISTRY, sources);
    expect(second.ok).toBe(true);
    expect(second.fingerprint).toBe(first.fingerprint);

    const edited: PipelineSpec = {
      ...reloaded,
      steps: reloaded.steps.map((s) => (s.id === 'clean' ? { ...s, params: { dropInvalid: 0 } } : s)),
    };
    const third = await executePipeline(edited, EXAMPLE_PIPELINE_REGISTRY, sources);
    expect(third.fingerprint).not.toBe(first.fingerprint);
  });

  it('locates failures to step and port', async () => {
    const missing = await executePipeline(CLEAN_STATS_CHART_EXPORT_PIPELINE, EXAMPLE_PIPELINE_REGISTRY, {});
    expect(missing.ok).toBe(false);
    expect(missing.failures[0]).toMatchObject({ stepId: 'clean', port: 'raw', phase: 'missing-input' });

    const badTable = tableArtifact('src_bad', {
      header: ['a', 'b'],
      columns: [{ name: 'a', role: 'label' }, { name: 'b', role: 'label' }],
      rows: [[1, 2]],
    });
    const contract = await executePipeline(
      CLEAN_STATS_CHART_EXPORT_PIPELINE,
      EXAMPLE_PIPELINE_REGISTRY,
      { 'clean.raw': badTable },
    );
    expect(contract.ok).toBe(false);
    expect(contract.failures[0]).toMatchObject({ stepId: 'test', port: 'data', phase: 'contract' });
    expect(contract.failures[0]?.reasons?.length).toBeGreaterThan(0);
  });

  it('detects cycles, unknown executors and execution errors', async () => {
    const cycle: PipelineSpec = {
      id: 'cycle',
      steps: [
        { id: 'a', pluginId: 'a', executorId: 'clean-table' },
        { id: 'b', pluginId: 'b', executorId: 'clean-table' },
      ],
      edges: [
        { from: { step: 'a', port: 'clean' }, to: { step: 'b', port: 'raw' } },
        { from: { step: 'b', port: 'clean' }, to: { step: 'a', port: 'raw' } },
      ],
    };
    expect(validatePipeline(cycle, EXAMPLE_PIPELINE_REGISTRY).failures.some((f) => f.phase === 'cycle')).toBe(true);
    expect(validatePipeline({
      id: 'bad', steps: [{ id: 'x', pluginId: 'x', executorId: 'nope' }], edges: [],
    }, EXAMPLE_PIPELINE_REGISTRY).failures[0]?.phase).toBe('spec');

    const throwing: PipelineRegistry = {
      ...EXAMPLE_PIPELINE_REGISTRY,
      'clean-table': {
        ...EXAMPLE_PIPELINE_REGISTRY['clean-table']!,
        run() { throw new Error('solver exploded'); },
      },
    };
    const result = await executePipeline(
      CLEAN_STATS_CHART_EXPORT_PIPELINE,
      throwing,
      { 'clean.raw': tableArtifact('src_xy', xyTable) },
    );
    expect(result.failures[0]).toMatchObject({ stepId: 'clean', phase: 'execution' });
    expect(result.failures[0]?.message).toContain('solver exploded');
  });

  it('detects an executor that omits a declared output port', async () => {
    const partial: PipelineRegistry = {
      ...EXAMPLE_PIPELINE_REGISTRY,
      'scatter-from-data': {
        ...EXAMPLE_PIPELINE_REGISTRY['scatter-from-data']!,
        run() { return {}; },
      },
    };
    const result = await executePipeline(
      CLEAN_STATS_CHART_EXPORT_PIPELINE,
      partial,
      { 'clean.raw': tableArtifact('src_xy', xyTable) },
    );
    expect(result.failures[0]).toMatchObject({ stepId: 'chart', port: 'series', phase: 'output' });
  });

  it('sweeps a parameter and tracks per-point fingerprints', async () => {
    const points = await runPipelineSweep(
      FIELD_SOLVE_CHART_EXPORT_PIPELINE,
      EXAMPLE_PIPELINE_REGISTRY,
      { 'field.raw': tableArtifact('src_field', fieldTable) },
      { stepId: 'solve', param: 'iterations', values: [1, 10, 40] },
    );
    expect(points).toHaveLength(3);
    expect(points.every((p) => p.ok)).toBe(true);
    expect(new Set(points.map((p) => p.fingerprint)).size).toBe(3);
  });
});
