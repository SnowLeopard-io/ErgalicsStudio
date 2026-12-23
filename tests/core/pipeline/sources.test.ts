import { describe, it, expect } from 'vitest';
import { payloadOf } from '@ergalics/plugin-sdk/types';
import {
  parseCsvToTable,
  tableToSourceArtifact,
} from '@/core/pipeline/sources';
import { CLEAN_STATS_CHART_EXPORT_PIPELINE, EXAMPLE_PIPELINE_REGISTRY } from '@/core/pipeline/examples';
import { executePipeline } from '@/core/pipeline/engine';

describe('pipeline source helpers', () => {
  it('parses CSV with inferred roles and missing cells as NaN', () => {
    const table = parseCsvToTable('x,y\n1,2\n3,\n4,8\n');
    expect(table.header).toEqual(['x', 'y']);
    expect(table.columns.map((c) => c.role)).toEqual(['x', 'y']);
    expect(table.rows).toHaveLength(3);
    expect(Number.isNaN(table.rows[1]![1]!)).toBe(true);

    const field = parseCsvToTable('x\ty\tvalue\n0\t0\t1\n1\t1\t4\n');
    expect(field.columns.map((c) => c.role)).toEqual(['x', 'y', 'value']);
    expect(field.rows).toEqual([[0, 0, 1], [1, 1, 4]]);
  });

  it('runs a user CSV through the clean -> stats -> chart -> export chain', async () => {
    const table = parseCsvToTable('x,y\n1,2\n2,4\n3,6\n4,8\n');
    const source = tableToSourceArtifact(table, 'user.csv');
    const result = await executePipeline(
      CLEAN_STATS_CHART_EXPORT_PIPELINE,
      EXAMPLE_PIPELINE_REGISTRY,
      { 'clean.raw': source },
    );
    expect(result.ok).toBe(true);
    const model = result.outputs['test.model']!;
    const r = (payloadOf(model, 'model')?.fitMetrics ?? []).find((m) => m.key === 'r');
    expect(r?.value).toBeCloseTo(1, 6);
  });
});
