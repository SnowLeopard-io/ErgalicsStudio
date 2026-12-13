import { describe, expect, it } from 'vitest';
import {
  crossValidate,
  idwAt,
  runInterpBenchmarks,
  splineCoefficients,
  splineInterp,
  type InterpPoint,
} from '../packages/plugins/src/builtin/geo/spatialInterp/kernel';

const field = (lon: number, lat: number): number => {
  const x = lon - 110;
  const y = lat - 30;
  return 20 + 0.5 * x - 0.3 * y + 0.02 * x * x + 0.01 * y * y;
};
const stations: InterpPoint[] = Array.from({ length: 36 }, (_, k) => {
  const i = k % 6;
  const j = Math.floor(k / 6);
  const lon = 109.9 + 0.2 * i + 0.008 * ((i + j) % 3);
  const lat = 29.9 + 0.2 * j + 0.007 * ((i * j) % 2);
  return { lon, lat, value: field(lon, lat) };
});

describe('geo-interp · spline', () => {
  it('interpolates its own stations exactly', () => {
    const c = splineCoefficients(stations)!;
    for (const p of stations) {
      const evalAt = splineInterp(stations, p.lon, p.lat)!;
      expect(Math.abs(evalAt - p.value)).toBeLessThan(1e-8);
    }
    expect(c).toHaveLength(stations.length + 3);
  });

  it('reproduces the analytic field between stations', () => {
    const got = splineInterp(stations, 110.05, 30.05)!;
    expect(Math.abs(got - field(110.05, 30.05))).toBeLessThan(0.1);
  });

  it('returns null for too few stations', () => {
    expect(splineCoefficients(stations.slice(0, 2))).toBeNull();
  });
});

describe('geo-interp · cross-validation', () => {
  it('LOOCV reports near-zero mean error on a smooth field', () => {
    const cv = crossValidate(stations, 'spline')!;
    expect(cv.n).toBe(36);
    expect(Math.abs(cv.meanError)).toBeLessThan(1e-3);
    expect(cv.rmse).toBeGreaterThan(0);
  });

  it('IDW reproduces a station value at the station', () => {
    expect(idwAt(stations, stations[0]!.lon, stations[0]!.lat, 2)).toBeCloseTo(stations[0]!.value, 9);
  });
});

describe('geo-interp · validation benchmarks', () => {
  it('all four benchmarks pass', () => {
    const out = runInterpBenchmarks();
    expect(out).toHaveLength(4);
    for (const b of out) expect(b.pass, `${b.id}: ${b.detail}`).toBe(true);
  });
});
