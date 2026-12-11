import { describe, expect, it } from 'vitest';
import { profilePlotSpec, historyPlotSpec } from '../apps/studio/src/core/engineering/probeFigures';
import type { HistoryPoint, ProfilePoint } from '../apps/studio/src/core/engineering/fieldProbe';

function v(name: string, components: number[], unit?: string) {
  return { name, components, magnitude: Math.hypot(...components), ...(unit ? { unit } : {}) };
}

describe('probeFigures: path profile → PlotSpec', () => {
  const profile: ProfilePoint[] = [
    { distance: 0, point: [0, 0, 0], values: [v('T', [300], 'K'), v('u', [1, 2, 3], 'm/s')] },
    { distance: 0.5, point: [0.5, 0, 0], values: [v('T', [310], 'K'), v('u', [2, 3, 4], 'm/s')] },
    { distance: 1, point: [1, 0, 0], values: [v('T', [320], 'K'), v('u', [3, 4, 5], 'm/s')] },
  ];

  it('emits one line series per field component', () => {
    const spec = profilePlotSpec(profile, { title: 'profile' });
    // T (1) + u (3) = 4 series; colors cycle from the Okabe-Ito palette.
    expect(spec.series).toHaveLength(4);
    expect(spec.series.map((s) => s.name)).toEqual(['T', 'u [0]', 'u [1]', 'u [2]']);
    expect(spec.series.every((s) => s.kind === 'line')).toBe(true);
  });

  it('uses arc length for x and field values for y', () => {
    const spec = profilePlotSpec(profile);
    const t = spec.series[0]!;
    expect(t.points).toEqual([
      { x: 0, y: 300 },
      { x: 0.5, y: 310 },
      { x: 1, y: 320 },
    ]);
    const ux = spec.series[1]!;
    expect(ux.points?.map((p) => p.y)).toEqual([1, 2, 3]);
  });

  it('annotates the y axis with field units', () => {
    const spec = profilePlotSpec(profile);
    expect(spec.xLabel).toBe('distance');
    expect(spec.yLabel).toContain('K');
    expect(spec.yLabel).toContain('m/s');
  });

  it('handles empty input without crashing', () => {
    const spec = profilePlotSpec([]);
    expect(spec.series).toEqual([]);
  });
});

describe('probeFigures: point history → PlotSpec', () => {
  const history: HistoryPoint[] = [
    { time: 0, values: [v('T', [300], 'K')] },
    { time: 0.5, values: [v('T', [310], 'K')] },
  ];

  it('uses physical time for x', () => {
    const spec = historyPlotSpec(history);
    expect(spec.xLabel).toBe('time');
    expect(spec.series[0]!.points).toEqual([
      { x: 0, y: 300 },
      { x: 0.5, y: 310 },
    ]);
  });

  it('respects a custom y-axis label', () => {
    const spec = historyPlotSpec(history, { yLabel: 'temperature' });
    expect(spec.yLabel).toBe('temperature');
  });
});
