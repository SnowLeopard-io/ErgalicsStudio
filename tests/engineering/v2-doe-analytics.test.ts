// ==========================================================================
// V2 / R3.2 — unit tests for the pure DOE analytics module.
// Run: npx vitest run tests/engineering/v2-doe-analytics.test.ts
// ==========================================================================

import { describe, expect, it } from 'vitest';
import {
  differenceStatistics,
  extractCurveFamily,
  paretoFront,
  scanParetoInput,
  syntheticNodalField,
  type ParetoPoint,
  type ScanRowLike,
} from '../../apps/studio/src/pages/industrial/v2/doeAnalytics';

describe('paretoFront', () => {
  it('returns the correct front for mixed min/max objectives', () => {
    const points: ParetoPoint<string>[] = [
      { id: 'p1', objectives: [1, 10] },
      { id: 'p2', objectives: [1, 5] },
      { id: 'p3', objectives: [2, 12] },
      { id: 'p4', objectives: [3, 4] },
    ];
    // Objective 0 minimised, objective 1 maximised.
    const result = paretoFront(points, ['min', 'max']);

    expect(result.directions).toEqual(['min', 'max']);
    expect(result.front.map((p) => p.id)).toEqual(['p1', 'p3']);

    const byId = new Map(result.classified.map((p) => [p.id, p]));
    expect(byId.get('p1')!.dominated).toBe(false);
    expect(byId.get('p2')!.dominatedBy).toEqual(['p1']);
    expect(byId.get('p3')!.dominated).toBe(false);
    expect(byId.get('p4')!.dominatedBy).toEqual(['p1', 'p2', 'p3']);
  });

  it('handles an all-min objective set (classic non-dominated set)', () => {
    const points: ParetoPoint<string>[] = [
      { id: 'a', objectives: [1, 5] },
      { id: 'b', objectives: [2, 4] },
      { id: 'c', objectives: [3, 3] },
      { id: 'd', objectives: [3, 4] },
      { id: 'e', objectives: [4, 2] },
    ];
    const result = paretoFront(points, ['min', 'min']);
    expect(result.front.map((p) => p.id)).toEqual(['a', 'b', 'c', 'e']);
    expect(result.classified.find((p) => p.id === 'd')!.dominatedBy).toEqual(['b', 'c']);
  });

  it('defaults missing directions to min and tolerates duplicates', () => {
    const points: ParetoPoint<number>[] = [
      { id: 'x', objectives: [1, 1] },
      { id: 'y', objectives: [1, 1] },
    ];
    const result = paretoFront(points, []);
    expect(result.directions).toEqual(['min', 'min']);
    // Equal points do not dominate one another: both stay on the front.
    expect(result.front).toHaveLength(2);
  });

  it('maps scan rows to Pareto points using selected objectives', () => {
    const rows: ScanRowLike[] = [
      { id: 'r1', name: 'r1', params: { t: 1 }, metrics: { mass: 2, freq: 30 } },
      { id: 'r2', name: 'r2', params: { t: 2 }, metrics: { mass: 4, freq: 50 } },
      { id: 'r3', name: 'r3', params: { t: 3 }, metrics: { mass: 8 } }, // missing freq -> skipped
    ];
    const input = scanParetoInput(rows, [
      { metric: 'mass', direction: 'min' },
      { metric: 'freq', direction: 'max' },
    ]);
    expect(input.map((p) => p.id)).toEqual(['r1', 'r2']);
    expect(paretoFront(input, ['min', 'max']).front.map((p) => p.id)).toEqual(['r1', 'r2']);
  });
});

describe('extractCurveFamily', () => {
  const scan: ScanRowLike[] = [
    { id: 'a', name: 'a', params: { thickness: 2 }, metrics: { maxDisp: 0.5, maxStress: 100 } },
    { id: 'b', name: 'b', params: { thickness: 1 }, metrics: { maxDisp: 1.0, maxStress: 400 } },
    // Repeated measurement at x = 2: must be collapsed into one point.
    { id: 'c', name: 'c', params: { thickness: 2 }, metrics: { maxDisp: 0.7, maxStress: 120 } },
    { id: 'd', name: 'd', params: { thickness: 3 }, metrics: { maxDisp: 0.25, maxStress: 60 } },
  ];

  it('sorts by parameter value, de-duplicates x, and groups by metric', () => {
    const family = extractCurveFamily(scan);
    expect(family.parameter).toBe('thickness');
    expect(family.rowCount).toBe(4);
    expect(family.series.map((s) => s.key)).toEqual(['maxDisp', 'maxStress']);

    const disp = family.series[0]!;
    expect(disp.points.map((p) => p.x)).toEqual([1, 2, 3]);
    expect(disp.points.map((p) => p.y)[0]).toBeCloseTo(1.0);
    expect(disp.points.map((p) => p.y)[1]).toBeCloseTo(0.6); // mean of 0.5 and 0.7
    expect(disp.points.map((p) => p.y)[2]).toBeCloseTo(0.25);

    const stress = family.series[1]!;
    expect(stress.points.map((p) => p.y)[1]).toBeCloseTo(110); // mean of 100 and 120
  });

  it('supports first/last de-duplication and explicit parameter/metric filters', () => {
    const first = extractCurveFamily(scan, { duplicate: 'first', metrics: ['maxDisp'] });
    expect(first.series).toHaveLength(1);
    expect(first.series[0]!.points[1]!.y).toBeCloseTo(0.5);

    const last = extractCurveFamily(scan, { duplicate: 'last', metrics: ['maxDisp'] });
    expect(last.series[0]!.points[1]!.y).toBeCloseTo(0.7);

    const explicit = extractCurveFamily(scan, { parameter: 'thickness', metrics: ['maxStress'] });
    expect(explicit.parameter).toBe('thickness');
    expect(explicit.series.map((s) => s.key)).toEqual(['maxStress']);
  });

  it('produces empty series when the requested parameter is absent', () => {
    const family = extractCurveFamily(scan, { parameter: 'missing' });
    expect(family.series.every((s) => s.points.length === 0)).toBe(true);
  });

  it('infers design-point index (empty parameter) when several parameters exist', () => {
    const multi: ScanRowLike[] = [
      { id: 'm1', name: 'm1', params: { a: 1, b: 2 }, metrics: { y: 5 } },
      { id: 'm2', name: 'm2', params: { a: 2, b: 1 }, metrics: { y: 8 } },
    ];
    const family = extractCurveFamily(multi);
    expect(family.parameter).toBe('');
    // With no shared x parameter the series stays empty rather than inventing an axis.
    expect(family.series[0]!.points).toHaveLength(0);
  });
});

describe('differenceStatistics', () => {
  it('returns exact max/min/L2 for two known fields', () => {
    const a = [1, 2, 3, 4];
    const b = [1, 4, 3, 0];
    // differences: [0, -2, 0, 4]
    const stats = differenceStatistics(a, b);
    expect(stats.count).toBe(4);
    expect(stats.max).toBe(4);
    expect(stats.min).toBe(-2);
    expect(stats.maxAbs).toBe(4);
    expect(stats.l2).toBeCloseTo(Math.sqrt(20));
    expect(stats.rms).toBeCloseTo(Math.sqrt(5));
    expect(stats.mean).toBeCloseTo(0.5);
  });

  it('reproduces the 3-4-5 L2 norm', () => {
    const stats = differenceStatistics([0, 0, 0], [3, 4, 0]);
    expect(stats.max).toBe(0);
    expect(stats.min).toBe(-4);
    expect(stats.maxAbs).toBe(4);
    expect(stats.l2).toBeCloseTo(5);
  });

  it('skips non-finite pairs and handles empty input', () => {
    const stats = differenceStatistics([1, Number.NaN, 3], [0, 2, 3]);
    expect(stats.count).toBe(2);
    expect(stats.max).toBe(1);
    expect(stats.min).toBe(0);
    expect(stats.l2).toBeCloseTo(1);

    const empty = differenceStatistics([], [1, 2]);
    expect(empty.count).toBe(0);
    expect(empty.l2).toBe(0);
  });
});

describe('syntheticNodalField', () => {
  it('is deterministic and row-dependent', () => {
    const xs = [0, 1, 2, 3];
    const ys = [0, 0, 1, 1];
    const rowA: ScanRowLike = {
      id: 'a', name: 'a', params: {}, metrics: { u: 1, v: 2 },
    };
    const rowB: ScanRowLike = {
      id: 'b', name: 'b', params: {}, metrics: { u: 4, v: 1 },
    };
    const fieldA = syntheticNodalField(rowA, xs, ys);
    const again = syntheticNodalField(rowA, xs, ys);
    const fieldB = syntheticNodalField(rowB, xs, ys);

    expect(Array.from(fieldA)).toEqual(Array.from(again));
    expect(Array.from(fieldA)).not.toEqual(Array.from(fieldB));
    expect(Array.from(fieldA).every(Number.isFinite)).toBe(true);
  });
});
