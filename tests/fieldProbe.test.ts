import { describe, expect, it } from 'vitest';
import {
  probePoint,
  probePoints,
  samplePath,
  sampleHistory,
  samplePackedHistory,
  seriesFromSamples,
  type HistoryFrame,
} from '../apps/studio/src/core/engineering/fieldProbe';
import {
  makeStudy,
  type EngineeringField,
  type EngineeringMesh,
} from '../apps/studio/src/core/engineering/types';

/** Six tetrahedra (Freudenthal split) filling the unit cube along the 0-6 diagonal. */
function cubeMesh(): EngineeringMesh {
  const coords: [number, number, number][] = [
    [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
    [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1],
  ];
  return makeStudy('cube', 'vtk', {
    nodes: coords.map(([x, y, z], i) => ({ id: i, x, y, z })),
    elements: [
      { id: 0, type: 'tet4', nodes: [0, 1, 2, 6] },
      { id: 1, type: 'tet4', nodes: [0, 1, 5, 6] },
      { id: 2, type: 'tet4', nodes: [0, 3, 2, 6] },
      { id: 3, type: 'tet4', nodes: [0, 3, 7, 6] },
      { id: 4, type: 'tet4', nodes: [0, 4, 5, 6] },
      { id: 5, type: 'tet4', nodes: [0, 4, 7, 6] },
    ],
    groups: [],
    bounds: [0, 0, 0, 1, 1, 1],
  }).mesh;
}

/** Linear nodal field T = 2x + 3y - z + 10 (should interpolate exactly). */
function linearField(mesh: EngineeringMesh): EngineeringField {
  const values = new Float64Array(mesh.nodes.length);
  for (let i = 0; i < mesh.nodes.length; i += 1) {
    const n = mesh.nodes[i]!;
    values[i] = 2 * n.x + 3 * n.y - n.z + 10;
  }
  return { name: 'T', location: 'node', components: 1, values, unit: 'K' };
}

/** Constant element field: value = element index + 1. */
function elementField(mesh: EngineeringMesh): EngineeringField {
  const values = new Float64Array(mesh.elements.length);
  mesh.elements.forEach((_, i) => { values[i] = i + 1; });
  return { name: 'cellId', location: 'element', components: 1, values, unit: '' };
}

describe('fieldProbe: point interpolation', () => {
  const mesh = cubeMesh();
  const field = linearField(mesh);

  it('reproduces a linear nodal field exactly inside an element', () => {
    // Interior points of the cube; a linear field interpolates exactly in any
    // tetra of the Freudenthal split, so the containing element is irrelevant.
    const pts: [number, number, number][] = [
      [0.1, 0.1, 0.1],
      [0.25, 0.25, 0.2],
      [0.5, 0.2, 0.1],
    ];
    for (const p of pts) {
      const s = probePoint(mesh, [field], p)!;
      expect(s).not.toBeNull();
      expect(s.values[0]!.magnitude).toBeCloseTo(2 * p[0] + 3 * p[1] - p[2] + 10, 8);
      expect(s.distance).toBe(0);
    }
  });

  it('tags the readout with the field unit and component count', () => {
    const s = probePoint(mesh, [field], [0.1, 0.1, 0.1])!;
    expect(s.values[0]!.unit).toBe('K');
    expect(s.values[0]!.components).toHaveLength(1);
  });

  it('reads element (piecewise-constant) fields by containing element', () => {
    const cell = elementField(mesh);
    const s = probePoint(mesh, [cell], [0.1, 0.1, 0.1])!;
    expect(s.values[0]!.magnitude).toBe(s.elementIndex + 1);
  });

  it('snaps an outside point to the nearest element within maxDist', () => {
    const outside: [number, number, number] = [1.2, 1.2, 1.2];
    expect(probePoint(mesh, [field], outside, 0.01)).toBeNull();
    const snapped = probePoint(mesh, [field], outside, 1)!;
    expect(snapped).not.toBeNull();
    expect(snapped.distance).toBeGreaterThan(0);
  });

  it('returns null only for an empty mesh', () => {
    expect(probePoint({ nodes: [], elements: [], groups: [], bounds: [0, 0, 0, 0, 0, 0] }, [field], [0, 0, 0])).toBeNull();
  });

  it('batch probing returns one sample per point', () => {
    const out = probePoints(mesh, [field], [[0.1, 0.1, 0.1], [0.2, 0.2, 0.2]]);
    expect(out).toHaveLength(2);
  });
});

describe('fieldProbe: vector fields', () => {
  it('samples each component and computes magnitude', () => {
    const mesh = cubeMesh();
    const values = new Float64Array(mesh.nodes.length * 3);
    for (let i = 0; i < mesh.nodes.length; i += 1) {
      const n = mesh.nodes[i]!;
      values[i * 3 + 0] = n.x;
      values[i * 3 + 1] = n.y;
      values[i * 3 + 2] = n.z;
    }
    const vfield: EngineeringField = { name: 'u', location: 'node', components: 3, values, unit: 'm/s' };
    const s = probePoint(mesh, [vfield], [0.1, 0.2, 0.1])!;
    const u = s.values[0]!;
    expect(u.components[0]).toBeCloseTo(0.1, 8);
    expect(u.components[1]).toBeCloseTo(0.2, 8);
    expect(u.components[2]).toBeCloseTo(0.1, 8);
    expect(u.magnitude).toBeCloseTo(Math.hypot(0.1, 0.2, 0.1), 8);
    expect(u.unit).toBe('m/s');
  });
});

describe('fieldProbe: path profile', () => {
  const mesh = cubeMesh();
  const field = linearField(mesh);

  it('produces monotone arc-length samples along a line', () => {
    const path = samplePathLocal(mesh, field, [[0.1, 0.1, 0.1], [0.3, 0.1, 0.1]], 8);
    expect(path.length).toBeGreaterThan(2);
    for (let i = 1; i < path.length; i += 1) {
      expect(path[i]!.distance).toBeGreaterThan(path[i - 1]!.distance);
    }
    expect(path[path.length - 1]!.distance).toBeCloseTo(Math.hypot(0.2, 0, 0), 6);
  });

  it('tracks the linear field value along the path', () => {
    const path = samplePathLocal(mesh, field, [[0.1, 0.1, 0.1], [0.3, 0.1, 0.1]], 8);
    const series = seriesFromSamples(path, 'T');
    expect(series[0]).toBeCloseTo(2 * 0.1 + 3 * 0.1 - 0.1 + 10, 6);
    expect(series[series.length - 1]!).toBeCloseTo(2 * 0.3 + 3 * 0.1 - 0.1 + 10, 6);
  });

  it('returns empty for a degenerate path', () => {
    expect(samplePathLocal(mesh, field, [[0.1, 0.1, 0.1]], 8)).toEqual([]);
  });
});

// Local wrapper to keep the test calls terse while exercising the public API.
function samplePathLocal(
  mesh: EngineeringMesh,
  field: EngineeringField,
  path: [number, number, number][],
  n: number,
) {
  return samplePath(mesh, [field], path, { samplesPerSegment: n });
}

describe('fieldProbe: point history', () => {
  const mesh = cubeMesh();
  const p: [number, number, number] = [0.1, 0.1, 0.1];
  const frames: HistoryFrame[] = [0, 1, 2, 3].map((t) => {
    const f = linearField(mesh);
    for (let i = 0; i < f.values.length; i += 1) f.values[i] += t;
    return { time: t * 0.5, fields: [f] };
  });

  it('samples a fixed point across frames with time tags', () => {
    const hist = sampleHistory(mesh, frames, p);
    expect(hist).toHaveLength(4);
    expect(hist.map((h) => h.time)).toEqual([0, 0.5, 1, 1.5]);
    const series = seriesFromSamples(hist, 'T');
    // T(0.1,0.1,0.1) = 0.2 + 0.3 - 0.1 + 10 = 10.4, plus each frame's t (0..3).
    expect(series[0]).toBeCloseTo(10.4, 6);
    expect(series[3]).toBeCloseTo(10.4 + 3, 6);
  });

  it('filters by field name', () => {
    const extra = elementField(mesh);
    const withExtra: HistoryFrame[] = frames.map((f) => ({ ...f, fields: [...f.fields, extra] }));
    const hist = sampleHistory(mesh, withExtra, p, ['T']);
    expect(hist[0]!.values).toHaveLength(1);
    expect(hist[0]!.values[0]!.name).toBe('T');
  });

  it('unpacks the solver-packed temperature history field', () => {
    const count = 3;
    const base = linearField(mesh);
    const values = new Float64Array(mesh.nodes.length * count);
    for (let f = 0; f < count; f += 1) {
      for (let i = 0; i < mesh.nodes.length; i += 1) {
        values[i * count + f] = base.values[i]! * (f + 1);
      }
    }
    const packed: EngineeringField = {
      ...base, name: 'temperatureHistory', components: count, values,
    };
    const hist = samplePackedHistory(mesh, packed, p, { finalTime: 1 });
    expect(hist.map((h) => h.time)).toEqual([0, 0.5, 1]);
    const series = seriesFromSamples(hist, 'temperatureHistory');
    expect(series[0]).toBeCloseTo(10.4, 6);
    expect(series[1]).toBeCloseTo(20.8, 6);
    expect(series[2]).toBeCloseTo(31.2, 6);
  });
});
