import { describe, expect, it } from 'vitest';
import {
  ASCENT_THRESHOLD_M,
  detectOutliers,
  median,
  parseGpx,
  runGpxBenchmarks,
  trackAscentDescent,
  trackDistanceKm,
  trackStats,
} from '../packages/plugins/src/builtin/geo/gpxTrack/kernel';

describe('geo-gpx · parser', () => {
  it('parses trkpt/rtept with optional ele and time', () => {
    const pts = parseGpx(`<gpx><trk><trkseg>
      <trkpt lat="30" lon="110"><ele>100.5</ele><time>2026-01-01T00:00:00Z</time></trkpt>
      <trkpt lat="30.01" lon="110.01"/>
      </trkseg></trk></gpx>`);
    expect(pts).toHaveLength(2);
    expect(pts[0]!.ele).toBe(100.5);
    expect(pts[1]!.ele).toBeUndefined();
  });

  it('skips points with invalid coordinates', () => {
    expect(parseGpx('<trkpt lat="x" lon="110"/><trkpt lat="30" lon="110"/>')).toHaveLength(1);
  });
});

describe('geo-gpx · track numerics', () => {
  it('distance uses analytic great-circle length', () => {
    expect(trackDistanceKm([{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }])).toBeCloseTo((6371.0088 * Math.PI) / 180, 9);
  });

  it('hysteresis discards sub-threshold jitter', () => {
    expect(ASCENT_THRESHOLD_M).toBe(2);
    const r = trackAscentDescent([
      { lat: 0, lon: 0, ele: 100 },
      { lat: 0, lon: 0.001, ele: 101 },
      { lat: 0, lon: 0.002, ele: 99 },
      { lat: 0, lon: 0.003, ele: 110 },
    ]);
    expect(r.ascent).toBe(10);
    expect(r.descent).toBe(0);
  });

  it('stats report extremes and average speed', () => {
    const s = trackStats([
      { lat: 30, lon: 110, ele: 100, time: '2026-01-01T00:00:00Z' },
      { lat: 31, lon: 110, ele: 200, time: '2026-01-01T00:10:00Z' },
    ]);
    expect(s.minEle).toBe(100);
    expect(s.maxEle).toBe(200);
    expect(s.durationSec).toBe(600);
    expect(s.avgSpeedKmh).toBeCloseTo(s.totalKm / 600 * 3600, 9);
  });

  it('median handles even and odd samples', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });
});

describe('geo-gpx · outlier diagnostics', () => {
  it('flags a speed spike but not a normal segment', () => {
    const flagged = detectOutliers([
      { lat: 30, lon: 110, time: '2026-01-01T00:00:00Z' },
      { lat: 30.001, lon: 110, time: '2026-01-01T00:10:00Z' },
      { lat: 31, lon: 110, time: '2026-01-01T00:20:00Z' },
    ], 100);
    expect(flagged.filter((o) => o.kind === 'speed')).toHaveLength(1);
  });

  it('flags an elevation jump', () => {
    const flagged = detectOutliers([
      { lat: 30, lon: 110, ele: 100 },
      { lat: 30.001, lon: 110, ele: 300 },
    ]);
    expect(flagged.some((o) => o.kind === 'elevation')).toBe(true);
  });
});

describe('geo-gpx · validation benchmarks', () => {
  it('all four benchmarks pass', () => {
    const out = runGpxBenchmarks();
    expect(out).toHaveLength(4);
    for (const b of out) expect(b.pass, `${b.id}: ${b.detail}`).toBe(true);
  });
});
