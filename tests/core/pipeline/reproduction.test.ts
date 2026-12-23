import { describe, it, expect } from 'vitest';
import { payloadOf, type ModelPayload, type DiagnosticsPayload } from '@ergalics/plugin-sdk/types';
import { executePipeline } from '@/core/pipeline/engine';
import {
  CLEAN_STATS_CHART_EXPORT_PIPELINE,
  EXAMPLE_PIPELINE_REGISTRY,
} from '@/core/pipeline/examples';
import { parseCsvToTable, tableToSourceArtifact } from '@/core/pipeline/sources';
import { inferSourcePort } from '@/core/pipeline/wiring';
import { createResultRecord, type CreateResultRecordArgs } from '@/core/result/record';
import { reproduceResult } from '@/core/result/reproduction';
import { verifyAuditChain } from '@/core/result/auditChain';
import type { ResultMetric, ResultRecord } from '@/core/result/types';

/** Real delimited upload with a missing cell and a non-numeric header row. */
const DIRTY_CSV = 'x,y\n1,2\n2,4\n3,6\n4,\n4.5,9\n5,10\n';

function sourcesFromCsv(csv: string) {
  const source = tableToSourceArtifact(parseCsvToTable(csv), 'upload.csv');
  const port = inferSourcePort(CLEAN_STATS_CHART_EXPORT_PIPELINE, EXAMPLE_PIPELINE_REGISTRY)!;
  return { source, sources: { [port.key]: source } };
}

const FIXED_TIME = '2026-01-01T00:00:00.000Z';
const publish = (args: CreateResultRecordArgs): ResultRecord =>
  createResultRecord({ ...args, createdAt: FIXED_TIME });

describe('real CSV → pipeline → reproducible result bundle', () => {
  it('runs a dirty CSV through the full chain with deterministic fingerprints', async () => {
    const { sources } = sourcesFromCsv(DIRTY_CSV);
    const first = await executePipeline(
      CLEAN_STATS_CHART_EXPORT_PIPELINE,
      EXAMPLE_PIPELINE_REGISTRY,
      sources,
    );
    const second = await executePipeline(
      CLEAN_STATS_CHART_EXPORT_PIPELINE,
      EXAMPLE_PIPELINE_REGISTRY,
      sources,
    );
    expect(first.ok).toBe(true);
    expect(first.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(first.fingerprint).toBe(second.fingerprint);
    expect(first.outputs['clean.clean']?.payload.kind).toBe('table');
    expect(first.outputs['chart.series']?.payload.kind).toBe('series');
    expect(first.outputs['export.bundle']?.payload.kind).toBe('workflow');

    const model = payloadOf(first.outputs['test.model']!, 'model') as ModelPayload;
    const diagnostics = payloadOf(first.outputs['test.diagnostics']!, 'diagnostics') as DiagnosticsPayload;
    const slope = model.coefficients.find((c) => c.name === 'slope')!.estimate;
    expect(slope).toBeCloseTo(2, 10);
    expect(diagnostics.entries.find((e) => e.key === 'n')!.value).toBe(5);
  });

  it('recomputes the same result fingerprint from a serialized result bundle', async () => {
    const { source, sources } = sourcesFromCsv(DIRTY_CSV);
    const run = await executePipeline(
      CLEAN_STATS_CHART_EXPORT_PIPELINE,
      EXAMPLE_PIPELINE_REGISTRY,
      sources,
    );
    const model = payloadOf(run.outputs['test.model']!, 'model') as ModelPayload;
    const diagnostics = payloadOf(run.outputs['test.diagnostics']!, 'diagnostics') as DiagnosticsPayload;
    const methodology = {
      assumptions: ['independent paired observations', 'linear relation through intercept'],
      approximations: [],
      citations: ['Pearson, K. (1895). Phil. Mag. 39:359–375'],
    };
    const metrics: ResultMetric[] = [
      {
        key: 'slope',
        label: 'Slope',
        value: model.coefficients.find((c) => c.name === 'slope')!.estimate,
        unit: 'y/x',
        formula: 'm.slope',
        methodology,
      },
      {
        key: 'r',
        label: 'Pearson r',
        value: model.fitMetrics.find((m) => m.key === 'r')!.value,
        formula: 'm.r',
        methodology,
      },
      {
        key: 'n',
        label: 'Sample size',
        value: diagnostics.entries.find((e) => e.key === 'n')!.value,
        formula: 'm.n',
        methodology,
      },
    ];
    const record = createResultRecord({
      pluginId: 'example.stats-pearson',
      pluginVersion: '1.0.0',
      dataHash: source.payload.data ? run.fingerprint : '',
      params: { pipeline: CLEAN_STATS_CHART_EXPORT_PIPELINE.id, confidenceLevel: 0.95 },
      metrics,
      createdAt: FIXED_TIME,
    });
    const bundle = JSON.parse(JSON.stringify(record)) as ResultRecord;

    const rebuilt = publish({
      pluginId: bundle.pluginId,
      pluginVersion: bundle.pluginVersion,
      environment: bundle.environment,
      dataHash: bundle.input.dataHash,
      sources: bundle.input.sources,
      params: bundle.params,
      metrics: bundle.metrics,
    });
    expect(rebuilt.fingerprint).toBe(record.fingerprint);
    expect(verifyAuditChain([rebuilt]).ok).toBe(true);

    const check = reproduceResult(bundle, publish);
    expect(check.unverifiable).toEqual([]);
    expect(check.comparison.every((row) => row.matched)).toBe(true);
  });
});
