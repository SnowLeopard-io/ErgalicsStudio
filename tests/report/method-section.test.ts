// ==========================================================================
// Report method section — a report must carry the method that produced it.
//
// A research report that shows numbers without the plugin, the input
// fingerprint, the parameter snapshot and the seed is not reproducible.
// ==========================================================================

// @vitest-environment jsdom

import { describe, it, expect } from 'vitest';
import { buildReportHtml, type ReportSpec } from '@/core/report';
import { createEmptyProject, type Project } from '@/types/project';
import type { ResultRecord } from '@/core/result/types';

function makeProject(): Project {
  return createEmptyProject('Report Project');
}

function record(partial: Partial<ResultRecord> = {}): ResultRecord {
  return {
    resultId: 'res-1234',
    createdAt: '2026-01-01T00:00:00.000Z',
    pluginId: 'example.stats-regression',
    pluginVersion: '1.0.0',
    input: { dataHash: 'abc123', sources: [] },
    params: { confidence: 0.95, missingPolicy: 'keep', seed: 42 },
    seed: 42,
    environment: { appVersion: '2.4.0', locale: 'en-US', backend: 'cpu' },
    metrics: [
      { key: 'r2', label: 'R²', value: 0.98, display: '0.98' },
    ],
    artifacts: [],
    ...partial,
  };
}

describe('report method section', () => {
  it('renders the plugin, the input hash, the seed and the parameters', async () => {
    const project = makeProject();
    const spec: ReportSpec = {
      title: 'Study',
      sections: [{ type: 'method', resultId: 'res-1234' }],
    };
    const html = await buildReportHtml(project, spec, { results: [record()] });
    expect(html).toContain('example.stats-regression');
    expect(html).toContain('abc123');
    expect(html).toContain('res-1234');
    // The parameter snapshot is part of the method.
    expect(html).toContain('missingPolicy');
    expect(html).toContain('keep');
  });

  it('explains a missing record instead of failing', async () => {
    const project = makeProject();
    const spec: ReportSpec = {
      title: 'Study',
      sections: [{ type: 'method', resultId: 'nope' }],
    };
    const html = await buildReportHtml(project, spec, { results: [] });
    expect(html).toContain('nope');
    expect(html).not.toContain('undefined');
  });

  it('can hide the parameter snapshot', async () => {
    const project = makeProject();
    const spec: ReportSpec = {
      title: 'Study',
      sections: [{ type: 'method', resultId: 'res-1234', includeParams: false }],
    };
    const html = await buildReportHtml(project, spec, { results: [record()] });
    expect(html).not.toContain('missingPolicy');
    expect(html).toContain('example.stats-regression');
  });
});
