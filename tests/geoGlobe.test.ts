import { describe, expect, it } from 'vitest';
import {
  GLOBE_RADIUS_KM,
  directGeodesic,
  greatCircleKm,
  initialBearing,
  runGlobeBenchmarks,
} from '../packages/plugins/src/builtin/geo/globe/kernel';

describe('geo-globe · spherical geodesy', () => {
  it('uses the geoCore mean radius', () => {
    expect(GLOBE_RADIUS_KM).toBe(6371.0088);
  });

  it('a point to itself has zero distance', () => {
    expect(greatCircleKm(30, 110, 30, 110)).toBe(0);
  });

  it('antipodal points are πR apart', () => {
    expect(greatCircleKm(0, 0, 0, 180)).toBeCloseTo(Math.PI * GLOBE_RADIUS_KM, 6);
  });

  it('direct geodesic round-trips to the start', () => {
    const dest = directGeodesic(30, 110, 47.3, 4000);
    const back = initialBearing(dest.lat, dest.lon, 30, 110);
    const ret = directGeodesic(dest.lat, dest.lon, back, 4000);
    expect(greatCircleKm(30, 110, ret.lat, ret.lon)).toBeLessThan(1e-6);
  });

  it('due north increases latitude', () => {
    const dest = directGeodesic(0, 0, 0, 1000);
    expect(dest.lat).toBeGreaterThan(0);
    expect(dest.lon).toBeCloseTo(0, 9);
  });
});

describe('geo-globe · validation benchmarks', () => {
  it('all four benchmarks pass', () => {
    const out = runGlobeBenchmarks();
    expect(out).toHaveLength(4);
    for (const b of out) expect(b.pass, `${b.id}: ${b.detail}`).toBe(true);
  });
});
