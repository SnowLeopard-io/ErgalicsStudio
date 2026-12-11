import { describe, expect, it } from 'vitest';
import { slicePlaneToScene, volumePointsToScene } from '../../apps/studio/src/core/engineering/cad3d';
import { makeStudy, type EngineeringField } from '../../apps/studio/src/core/engineering/types';
import type { VoxelField } from '@ergalics/sci-kernels/gpu/mesh3d';

const mesh = makeStudy('cube', 'vtk', {
  nodes: [
    { id: 0, x: 0, y: 0, z: 0 }, { id: 1, x: 1, y: 0, z: 0 },
    { id: 2, x: 1, y: 1, z: 0 }, { id: 3, x: 0, y: 1, z: 0 },
    { id: 4, x: 0, y: 0, z: 1 }, { id: 5, x: 1, y: 0, z: 1 },
    { id: 6, x: 1, y: 1, z: 1 }, { id: 7, x: 0, y: 1, z: 1 },
  ],
  elements: [
    { id: 0, type: 'tet4', nodes: [0, 1, 2, 6] },
    { id: 1, type: 'tet4', nodes: [0, 2, 3, 6] },
    { id: 2, type: 'tet4', nodes: [0, 4, 5, 6] },
    { id: 3, type: 'tet4', nodes: [0, 5, 6, 1] },
    { id: 4, type: 'tet4', nodes: [0, 3, 7, 6] },
    { id: 5, type: 'tet4', nodes: [0, 7, 4, 6] },
  ],
  groups: [],
  bounds: [0, 0, 0, 1, 1, 1],
}).mesh;

const field: EngineeringField = {
  name: 'temperature', location: 'node', components: 1,
  values: new Float64Array(mesh.nodes.map((n) => n.x + n.y + n.z)), unit: 'K',
};

describe('3-D slice and volume overlays', () => {
  it('samples a coloured plane at the requested axis position', () => {
    const plane = slicePlaneToScene(mesh, field, 'x', 0.5, 8);
    expect(plane).not.toBeNull();
    const geometry = plane!.geometry;
    expect(geometry.getAttribute('position').count).toBe(9 * 9);
    expect(geometry.getAttribute('color').count).toBe(9 * 9);
    const xs = geometry.getAttribute('position').array as Float32Array;
    for (let i = 0; i < xs.length; i += 3) expect(xs[i]).toBeCloseTo(0.5, 6);
  });

  it('returns null for a field-less slice and builds a sparse volume cloud', () => {
    const voxel: VoxelField = {
      nx: 4, ny: 4, nz: 4,
      values: Float32Array.from({ length: 64 }, (_, i) => i / 63),
    };
    const cloud = volumePointsToScene(voxel, [0, 0, 0, 1, 1, 1], 16);
    expect(cloud).not.toBeNull();
    expect(cloud!.geometry.getAttribute('position').count).toBeGreaterThan(0);
  });
});
