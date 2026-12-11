import { describe, expect, it } from 'vitest';
import { integrateStreamline, seedGrid, traceStreamlines } from '../../apps/studio/src/core/engineering/streamlines';
import { makeStudy, type EngineeringField, type EngineeringMesh } from '../../apps/studio/src/core/engineering/types';

function quadMesh(): EngineeringMesh {
  return makeStudy('quad', 'vtk', {
    nodes: [
      { id: 0, x: 0, y: 0, z: 0 }, { id: 1, x: 1, y: 0, z: 0 },
      { id: 2, x: 1, y: 1, z: 0 }, { id: 3, x: 0, y: 1, z: 0 },
    ],
    elements: [
      { id: 0, type: 'tri3', nodes: [0, 1, 2] },
      { id: 1, type: 'tri3', nodes: [0, 2, 3] },
    ],
    groups: [],
    bounds: [0, 0, 0, 1, 1, 0],
  }).mesh;
}

function uniformVelocity(): EngineeringField {
  return {
    name: 'velocity', location: 'element', components: 2,
    values: new Float64Array([1, 0, 1, 0]), unit: 'm/s',
  };
}

describe('engineering streamlines', () => {
  const mesh = quadMesh();
  const field = uniformVelocity();

  it('integrates a uniform field along +X and stops at the domain edge', () => {
    const line = integrateStreamline(mesh, field, [0.1, 0.2, 0], {
      stepSize: 0.1, maxSteps: 50,
    });
    expect(line.points.length).toBeGreaterThan(5);
    expect(line.points[0]).toEqual([0.1, 0.2, 0]);
    expect(line.points[1]![0]).toBeCloseTo(0.2, 6);
    for (let i = 1; i < line.points.length; i += 1) {
      expect(line.points[i]![0]).toBeGreaterThan(line.points[i - 1]![0]);
      expect(line.points[i]![1]).toBeCloseTo(0.2, 6);
    }
    expect(line.speeds.every((s) => Math.abs(s - 1) < 1e-9)).toBe(true);
  });

  it('stops when the field speed falls below the threshold', () => {
    const zero = { ...field, values: new Float64Array([0, 0, 0, 0]) };
    expect(integrateStreamline(mesh, zero, [0.5, 0.5, 0]).points).toEqual([]);
  });

  it('uses explicit seeds and uniform bounding-box grids', () => {
    expect(seedGrid(mesh, 3)).toHaveLength(9);
    expect(seedGrid(mesh, 3)[0]![2]).toBe(0);
    const lines = traceStreamlines(mesh, field, {
      seeds: [[0.2, 0.3, 0]], stepSize: 0.1, maxSteps: 10,
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]!.points.length).toBeGreaterThan(2);
  });
});
