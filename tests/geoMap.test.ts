import { describe, expect, it } from 'vitest';
import {
  featureBbox,
  geometryTypes,
  hasSelfIntersection,
  isRingClosed,
  numericPropertyKeys,
  parseGeoJSON,
  runGeoMapBenchmarks,
  validateTopology,
} from '../packages/plugins/src/builtin/geo/geoMap/kernel';

describe('geo-map · parser', () => {
  it('parses a FeatureCollection with mixed geometries', () => {
    const features = parseGeoJSON(JSON.stringify({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: { type: 'Point', coordinates: [10, 20] }, properties: { v: 1 } },
        { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }, properties: { v: 2 } },
      ],
    }));
    expect(features).toHaveLength(2);
    expect(geometryTypes(features).Point).toBe(1);
    expect(numericPropertyKeys(features)).toEqual(['v']);
  });

  it('returns empty on malformed JSON', () => {
    expect(parseGeoJSON('{not json')).toEqual([]);
  });
});

describe('geo-map · topology', () => {
  it('detects closed and unclosed rings', () => {
    expect(isRingClosed([[0, 0], [1, 0], [1, 1], [0, 0]])).toBe(true);
    expect(isRingClosed([[0, 0], [1, 0], [1, 1]])).toBe(false);
  });

  it('detects self-intersection but not on a valid convex ring', () => {
    expect(hasSelfIntersection([[0, 0], [2, 2], [0, 2], [2, 0], [0, 0]])).toBe(true);
    expect(hasSelfIntersection([[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]])).toBe(false);
  });

  it('validateTopology reports issues on a bad collection', () => {
    const bad = parseGeoJSON(JSON.stringify({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1]]] },
      properties: {},
    }));
    const issues = validateTopology(bad);
    expect(issues.some((i) => i.kind === 'unclosed')).toBe(true);
  });
});

describe('geo-map · statistics', () => {
  it('computes the bounding box', () => {
    const bbox = featureBbox(parseGeoJSON(JSON.stringify({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: { type: 'Point', coordinates: [10, 20] }, properties: {} },
        { type: 'Feature', geometry: { type: 'Point', coordinates: [-5, 3] }, properties: {} },
      ],
    })))!;
    expect(bbox).toEqual({ minLon: -5, maxLon: 10, minLat: 3, maxLat: 20 });
  });
});

describe('geo-map · validation benchmarks', () => {
  it('all four benchmarks pass', () => {
    const out = runGeoMapBenchmarks();
    expect(out).toHaveLength(4);
    for (const b of out) expect(b.pass, `${b.id}: ${b.detail}`).toBe(true);
  });
});
