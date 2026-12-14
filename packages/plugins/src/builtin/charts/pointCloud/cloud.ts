// ==========================================================================
// Point-cloud geometry and sampling for the point-cloud viewer (spec 012)
//
// Pure 3-D helpers: exact bounding box, seeded random subsampling, voxel-grid
// downsampling (one centroid per occupied voxel, order-independent), density,
// robust outlier count and a fingerprint. Deterministic for a given seed.
// ==========================================================================

import { cellRng, dataFingerprint } from '../../shared/chartResearch';

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

export type Sampling = 'none' | 'random' | 'voxel';

export interface CloudModel {
  sampling: Sampling;
  sampleN: number;
  /** Voxel edge length in model units; values <= 0 fall back to no sampling. */
  voxelSize: number;
  seed: number;
}

export interface Bbox3 {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
  diagonal: number;
}

/** Exact axis-aligned bounds over the finite points; zeros when empty. */
export function bbox3(points: readonly Point3[]): Bbox3 {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const point of points) {
    const values: [number, number, number] = [point.x, point.y, point.z];
    for (let k = 0; k < 3; k += 1) {
      const value = values[k]!;
      if (!Number.isFinite(value)) continue;
      if (value < min[k]!) min[k] = value;
      if (value > max[k]!) max[k] = value;
    }
  }
  if (!Number.isFinite(min[0])) {
    return { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0], diagonal: 0 };
  }
  const size: [number, number, number] = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  return { min, max, size, diagonal: Math.hypot(size[0], size[1], size[2]) };
}

/**
 * One centroid per occupied voxel. The result is sorted by voxel key, so the
 * order (and therefore the fingerprint) does not depend on the input order.
 */
export function voxelize(points: readonly Point3[], voxelSize: number): { points: Point3[]; voxels: number } {
  if (!(voxelSize > 0)) return { points: [...points], voxels: points.length };
  const cells = new Map<string, { sx: number; sy: number; sz: number; n: number }>();
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) continue;
    const ix = Math.floor(point.x / voxelSize);
    const iy = Math.floor(point.y / voxelSize);
    const iz = Math.floor(point.z / voxelSize);
    const key = `${ix},${iy},${iz}`;
    const cell = cells.get(key);
    if (cell) {
      cell.sx += point.x;
      cell.sy += point.y;
      cell.sz += point.z;
      cell.n += 1;
    } else {
      cells.set(key, { sx: point.x, sy: point.y, sz: point.z, n: 1 });
    }
  }
  const keys = [...cells.keys()].sort();
  return {
    points: keys.map((key) => {
      const cell = cells.get(key)!;
      return { x: cell.sx / cell.n, y: cell.sy / cell.n, z: cell.sz / cell.n };
    }),
    voxels: cells.size,
  };
}

/** The number of occupied voxels for a size (the theoretical sample count). */
export function voxelCount(points: readonly Point3[], voxelSize: number): number {
  return voxelize(points, voxelSize).voxels;
}

/**
 * Apply the sampling strategy. `random` is a seeded partial Fisher–Yates over
 * a copy; `voxel` averages each occupied cell; `none` keeps every point.
 */
export function sampleCloud(
  points: readonly Point3[],
  model: CloudModel,
): { points: Point3[]; mode: Sampling; voxels: number | null; fallback: boolean } {
  if (model.sampling === 'voxel') {
    if (!(model.voxelSize > 0)) return { points: [...points], mode: 'none', voxels: null, fallback: true };
    const result = voxelize(points, model.voxelSize);
    return { points: result.points, mode: 'voxel', voxels: result.voxels, fallback: false };
  }
  if (model.sampling === 'random') {
    const limit = Math.max(1, Math.round(model.sampleN));
    if (points.length <= limit) return { points: [...points], mode: 'random', voxels: null, fallback: false };
    const copy = [...points];
    const rng = cellRng(model.seed, points.length, 5);
    for (let i = 0; i < limit; i += 1) {
      const j = i + Math.floor(rng() * (copy.length - i));
      [copy[i], copy[j]] = [copy[j]!, copy[i]!];
    }
    return { points: copy.slice(0, limit), mode: 'random', voxels: null, fallback: false };
  }
  return { points: [...points], mode: 'none', voxels: null, fallback: false };
}

/** Points per unit volume of the bbox; NaN for a degenerate volume. */
export function densityOf(points: readonly Point3[], bbox: Bbox3): number {
  const volume = bbox.size[0] * bbox.size[1] * bbox.size[2];
  return volume > 0 ? points.length / volume : Number.NaN;
}

/**
 * Robust outlier count: points farther from the centroid than three times the
 * median distance. Data without spread reports no outliers.
 */
export function outlierCount(points: readonly Point3[]): number {
  const finite = points.filter(
    (p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z),
  );
  if (finite.length < 3) return 0;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const p of finite) {
    cx += p.x;
    cy += p.y;
    cz += p.z;
  }
  cx /= finite.length;
  cy /= finite.length;
  cz /= finite.length;
  const distances = finite.map((p) => Math.hypot(p.x - cx, p.y - cy, p.z - cz)).sort((a, b) => a - b);
  const median = distances[Math.floor(distances.length / 2)] ?? 0;
  if (!(median > 0)) return 0;
  return distances.filter((d) => d > 3 * median).length;
}

/** Fingerprint of the sampled cloud (coordinates rounded to 0.001). */
export function cloudFingerprint(points: readonly Point3[]): string {
  const text = points
    .slice(0, 4096)
    .map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)}`)
    .join(';');
  return dataFingerprint(`${points.length}|${text}`);
}
