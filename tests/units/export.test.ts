import { describe, expect, it } from 'vitest';
import { buildReport } from '../../apps/studio/src/core/report/builder';
import { scanMetricSpec } from '../../apps/studio/src/core/engineering/export';
import { conversionFactor } from '../../apps/studio/src/core/units/quantity';

describe('R2.3 metric units through exports', () => {
  it('converts between dimension-compatible display units', () => {
    expect(conversionFactor('kN', 'N')).toBeCloseTo(1000);
  });

  it('appends declared units to chart axis labels', () => {
    const spec = scanMetricSpec([
      { id: 'p1', name: 'A', params: { load: 1 }, metrics: { stress: 2 } },
    ] as never, 'stress', { unit: 'MPa' });
    expect(spec.yUnit).toBe('MPa');
  });

  it('carries run metric units into the generated report', async () => {
    const bytes = await buildReport(
      { name: 'p', state: {} } as never,
      {
        title: 'unit report', theme: 'light', lang: 'en',
        sections: [{ type: 'runs-summary', title: 'Runs' }],
      } as never,
      { runs: [{ id: 'r1', projectId: 'p', source: 'plugin', metrics: { stress: 2 }, metricUnits: { stress: 'MPa' }, params: {}, inputFileIds: [], outputFileIds: [], seed: null, durationMs: 10, createdAt: 0 }] } as never,
    );
    const html = new TextDecoder().decode(bytes);
    const idx = html.indexOf('stress');
    expect(idx).toBeGreaterThan(-1);
    expect(html.slice(idx, idx + 200)).toMatch(/MPa/);
  });
});
