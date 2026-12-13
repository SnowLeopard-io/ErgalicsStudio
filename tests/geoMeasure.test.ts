import { describe, expect, it } from 'vitest';
import {
  WGS84,
  runMeasureBenchmarks,
  shoelaceAreaKm2,
  vincentyInverse,
} from '../packages/plugins/src/builtin/geo/geoMeasure/kernel';

describe('geo-measure · WGS84 geodesy', () => {
  it('Vincenty reproduces the Flinders–Wilson reference distance', () => {
    expect(WGS84.a).toBe(6378137);
    const v = vincentyInverse(-37.9510334166667, 144.42486788888888, -37.6528211388889, 143.9264955277778);
    expect(v).not.toBeNull();
    expect(v!.distanceKm).toBeCloseTo(54.972271, 3);
  });

  it('coincident points give zero distance', () => {
    expect(vincentyInverse(30, 110, 30, 110)!.distanceKm).toBe(0);
  });

  it('forward and reverse legs agree to sub-mm', () => {
    const f = vincentyInverse(30, 110, 31, 112)!;
    const r = vincentyInverse(31, 112, 30, 110)!;
    expect(Math.abs(f.distanceKm - r.distanceKm)).toBeLessThan(1e-9);
    expect(Math.abs(f.azimuth21 - r.azimuth12)).toBeLessThan(1e-6);
  });
});

describe('geo-measure · shoelace', () => {
  it('returns zero for degenerate rings', () => {
    expect(shoelaceAreaKm2([[0, 0], [1, 1]])).toBe(0);
  });

  it('rectangle area matches the local equirectangular analytic value', () => {
    const a = shoelaceAreaKm2([[0, 0], [0, 1], [1, 1], [1, 0]]);
    expect(a).toBeCloseTo(111.32 * Math.cos(0.5 * Math.PI / 180) * 110.574, 6);
  });
});

describe('geo-measure · validation benchmarks', () => {
  it('all four benchmarks pass', () => {
    const out = runMeasureBenchmarks();
    expect(out).toHaveLength(4);
    for (const b of out) expect(b.pass, `${b.id}: ${b.detail}`).toBe(true);
  });
});
