
import { ExtrudeGeometry, Path, Shape } from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { contains } from './import';
import type { Board, Bounds, Drill, Point } from './types';

export interface SubstrateGeometry {
  position: Float32Array;
  normal: Float32Array;
  index: Uint16Array | Uint32Array;
}

function capsule(drill: Drill): Point[] {
  const { start, end, diameter } = drill;
  const a = Math.atan2(end[1] - start[1], end[0] - start[0]);
  const points: Point[] = [];
  for (const [center, offset] of [[end, -Math.PI / 2], [start, Math.PI / 2]] as const) {
    for (let i = 0; i <= 8; i++) {
      const theta = a + offset + i * Math.PI / 8;
      const point: Point = [center[0] + diameter * Math.cos(theta) / 2, center[1] + diameter * Math.sin(theta) / 2];
      const prev = points.at(-1);
      if (!prev || Math.hypot(point[0] - prev[0], point[1] - prev[1]) > 1e-8) points.push(point);
    }
  }
  return points;
}

interface Cutout {
  ring: Point[];
  bounds: Bounds;
}

function cutout(ring: Point[]): Cutout {
  const bounds: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of ring) {
    bounds[0] = Math.min(bounds[0], x);
    bounds[1] = Math.min(bounds[1], y);
    bounds[2] = Math.max(bounds[2], x);
    bounds[3] = Math.max(bounds[3], y);
  }
  return { ring, bounds };
}

function overlaps(a: Bounds, b: Bounds): boolean {
  return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
}

export function buildSubstrate(board: Board): SubstrateGeometry | undefined {
  const { bounds, contours, drills, warnings } = board;
  if (!contours.length) return undefined;
  if (contours.reduce((sum, ring) => sum + ring.length, 0) > 15_000) {
    warnings.push('Board profile exceeded the substrate meshing limit.');
    return undefined;
  }
  const shapes: { outer: Point[]; holes: Cutout[] }[] = [];
  for (const ring of contours) {
    const parents = contours.slice(0, contours.indexOf(ring))
      .filter((outer) => ring.every((p) => contains(outer, p)));
    if (parents.length % 2 === 0) {
      // Separate closed profiles can exist in a panel. Skip ambiguous overlaps.
      if (shapes.some(({ outer }) => !parents.includes(outer) && (ring.some((p) => contains(outer, p))
        || outer.some((p) => contains(ring, p))))) {
        warnings.push('Overlapping profile contour excluded from the substrate.');
        continue;
      }
      shapes.push({ outer: ring, holes: [] });
    } else {
      shapes.find(({ outer }) => outer === parents.at(-1))?.holes.push(cutout(ring));
    }
  }
  if (drills.length > 1200) warnings.push('Substrate drill cutouts are disabled above 1,200 holes.');
  else for (const drill of drills) {
    const ring = capsule(drill);
    const hole = cutout(ring);
    const body = shapes.find(({ outer, holes }) => ring.every((point) => contains(outer, point))
      && holes.every((existing) => !overlaps(existing.bounds, hole.bounds)
        || (!ring.some((p) => contains(existing.ring, p)) && !existing.ring.some((p) => contains(ring, p)))));
    body?.holes.push(hole);
  }
  const centerX = (bounds[0] + bounds[2]) / 2;
  const centerY = (bounds[1] + bounds[3]) / 2;
  function trace(path: Path, ring: Point[]) {
    path.moveTo(ring[0]![0] - centerX, ring[0]![1] - centerY);
    for (const [x, y] of ring.slice(1)) path.lineTo(x - centerX, y - centerY);
    path.closePath();
    return path;
  }
  const geometry = new ExtrudeGeometry(shapes.map(({ outer, holes }) => {
    const shape = trace(new Shape(), outer) as Shape;
    shape.holes = holes.map(({ ring }) => trace(new Path(), ring));
    return shape;
  }), { depth: 1, bevelEnabled: false });
  geometry.translate(0, 0, -0.5);
  geometry.rotateX(-Math.PI / 2);
  // The substrate uses a uniform material. Keep only position and normal so
  // equal vertices on each planar face can share an index.
  geometry.deleteAttribute('uv');
  const indexed = mergeVertices(geometry, 1e-6);
  return {
    position: indexed.getAttribute('position').array as Float32Array,
    normal: indexed.getAttribute('normal').array as Float32Array,
    index: indexed.getIndex()!.array as Uint16Array | Uint32Array,
  };
}
