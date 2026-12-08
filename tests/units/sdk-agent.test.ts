import { describe, expect, it } from 'vitest';
import { renderSVG, type PlotSpec } from '@ergalics/plugin-sdk/plot';
import { validateToolArgsDetailed } from '../../apps/studio/src/core/ai/tools/registry';

describe('R2.2 SDK / agent units', () => {
  const spec: PlotSpec = {
    width: 400, height: 300, xLabel: 'time', yLabel: 'displacement', xUnit: 's', yUnit: 'mm',
    series: [{ kind: 'line', points: [[0, 0], [1, 1]] }],
  } as PlotSpec;

  it('renders axis units through the Figure Studio SVG pipeline', () => {
    const svg = renderSVG(spec);
    expect(svg).toContain('time [s]');
    expect(svg).toContain('displacement [mm]');
  });

  it('validates declared schema units and warns on bare numbers', () => {
    const schema = { type: 'object' as const, properties: { force: { type: 'number' as const, unit: 'N' } } };
    expect(validateToolArgsDetailed(schema, { force: 5 }).warnings[0]).toContain('bare number');
    expect(validateToolArgsDetailed(schema, { force: { value: 5, unit: 'kN' } }).warnings[0]).toContain('converted');
    const bad = validateToolArgsDetailed(schema, { force: { value: 5, unit: 'Pa' } });
    expect(bad.error).toContain('expected N, got Pa');
  });
});
