// ==========================================================================
// Voxel geometry and metrics for the 3-D voxel renderer (spec 022)
//
// Declares the physical voxel size (per axis, so a non-cubic lattice is
// explicit), the unit and the opacity map, and measures what the isosurface
// encloses: the blocky volume from the solid-cell count, the surface area from
// the triangles and the enclosed volume from the divergence theorem. The
// camera helpers are shared with the 3-D point cloud so both declare the same
// spherical camera.
//
// Pure TypeScript: no DOM, no WebGL.
// ==========================================================================

import type { TriangleMesh, VoxelField } from '@ergalics/sci-kernels/gpu/mesh3d';
import { dataFingerprint } from '../../shared/chartResearch';
import { UNIT_TO_METRES, type ModelUnit } from '../modelViewer/meshAnalysis';
import { cameraFingerprint, cameraPosition } from '../pointCloud3D/camera';

export type VoxelUnit = ModelUnit;
export type VoxelIsosurface = 'marching-cubes' | 'direct';
export type OpacityMap = 'linear' | 'constant' | 'sqrt' | 'log';

export { cameraFingerprint, cameraPosition };
export const VOXEL_UNITS: VoxelUnit[] = ['m', 'cm', 'mm', 'um', 'nm'];

/** Metres per declared unit (shared with the model viewer). */
export function unitScale(unit: VoxelUnit): number {
  return UNIT_TO_METRES[unit] ?? 1;
}

/**
 * Parse the voxel size: one number for a cubic lattice, or three for an
 * anisotropic one ("1", "0.5,0.5,2"). Null when nothing usable parses.
 */
export function parseVoxelSize(text: string): [number, number, number] | null {
  const values: number[] = [];
  for (const token of text.split(/[,;\s]+/)) {
    const trimmed = token.trim();
    if (trimmed === '') continue;
    const value = Number(trimmed);
    if (!Number.isFinite(value) || value <= 0) return null;
    values.push(value);
  }
  if (values.length === 0) return null;
  if (values.length === 1) return [values[0]!, values[0]!, values[0]!];
  if (values.length === 2) return [values[0]!, values[1]!, values[1]!];
  return [values[0]!, values[1]!, values[2]!];
}

/** True when the three axes share one size. */
export function isCubic(size: readonly [number, number, number]): boolean {
  return size[0] === size[1] && size[1] === size[2];
}

/** Copy the lattice positions with the per-axis voxel size applied. */
export function scalePositions(
  positions: ArrayLike<number>,
  size: readonly [number, number, number],
): Float32Array {
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    out[i] = (positions[i] ?? 0) * size[0];
    out[i + 1] = (positions[i + 1] ?? 0) * size[1];
    out[i + 2] = (positions[i + 2] ?? 0) * size[2];
  }
  return out;
}

/** Area of one triangle from its three corners. */
export function triangleArea(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
): number {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  const cx = aby * acz - abz * acy;
  const cy = abz * acx - abx * acz;
  const cz = abx * acy - aby * acx;
  return 0.5 * Math.hypot(cx, cy, cz);
}

export interface MeshMetrics {
  triangles: number;
  /** Total triangle area, in the declared unit². */
  area: number;
  /** Enclosed volume from the divergence theorem, in the declared unit³. */
  volume: number;
  /** Axis-aligned bounds of the scaled geometry. */
  min: [number, number, number];
  max: [number, number, number];
}

/**
 * Area and enclosed volume of a triangle mesh. `indices` may be null for a
 * triangle soup (the smooth isosurface emits vertices in triples), in which
 * case the triangles are read sequentially. The volume uses
 * Σ v₀·(v₁ × v₂)/6, which is exact for a closed surface and reports 0 for an
 * open one — so an isosurface that leaks never claims a volume.
 */
export function meshMetrics(positions: ArrayLike<number>, indices: ArrayLike<number> | null): MeshMetrics {
  const vertexCount = Math.floor(positions.length / 3);
  const triangles = indices ? Math.floor(indices.length / 3) : Math.floor(vertexCount / 3);
  if (triangles === 0) {
    return { triangles: 0, area: 0, volume: 0, min: [0, 0, 0], max: [0, 0, 0] };
  }
  const point = (index: number): [number, number, number] => [
    positions[index * 3] ?? 0,
    positions[index * 3 + 1] ?? 0,
    positions[index * 3 + 2] ?? 0,
  ];
  const corner = (triangle: number, corner: number): number =>
    indices ? (indices[triangle * 3 + corner] ?? 0) : triangle * 3 + corner;
  let area = 0;
  let volume = 0;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = positions[i + axis] ?? 0;
      if (value < min[axis]!) min[axis] = value;
      if (value > max[axis]!) max[axis] = value;
    }
  }
  for (let t = 0; t < triangles; t += 1) {
    const a = point(corner(t, 0));
    const b = point(corner(t, 1));
    const c = point(corner(t, 2));
    area += triangleArea(a, b, c);
    volume +=
      (a[0] * (b[1] * c[2] - b[2] * c[1]) +
        a[1] * (b[2] * c[0] - b[0] * c[2]) +
        a[2] * (b[0] * c[1] - b[1] * c[0])) /
      6;
  }
  return { triangles, area, volume, min, max };
}

/** Volume the solid voxels occupy: the cell count times one cell's volume. */
export function voxelVolume(solidCells: number, size: readonly [number, number, number]): number {
  return solidCells * size[0] * size[1] * size[2];
}

/** Fraction of the field's cells that are inside the isosurface. */
export function solidFraction(solidCells: number, field: VoxelField): number {
  const total = field.nx * field.ny * field.nz;
  return total > 0 ? solidCells / total : 0;
}

/** Opacity of one voxel under the declared map (0 outside [min, max]). */
export function opacityOf(value: number, min: number, max: number, map: OpacityMap): number {
  if (map === 'constant') return 1;
  const span = max - min;
  if (!(span > 0)) return 1;
  const t = Math.max(0, Math.min(1, (value - min) / span));
  if (map === 'sqrt') return Math.sqrt(t);
  if (map === 'log') return Math.log1p(9 * t) / Math.log(10);
  return t;
}

/** World position of a voxel cell centre, in the declared unit. */
export function cellCentre(
  x: number,
  y: number,
  z: number,
  size: readonly [number, number, number],
  centred = true,
): [number, number, number] {
  return [
    (x + (centred ? 0.5 : 0)) * size[0],
    (y + (centred ? 0.5 : 0)) * size[1],
    (z + (centred ? 0.5 : 0)) * size[2],
  ];
}

/** Hash of the field, the iso level and the declared physical size. */
export function voxelFingerprint(
  field: VoxelField,
  level: number,
  size: readonly [number, number, number],
  unit: VoxelUnit,
): string {
  const budget = Math.min(4096, field.values.length);
  const parts: string[] = [
    `${field.nx}x${field.ny}x${field.nz}`,
    level.toPrecision(12),
    `${size[0]},${size[1]},${size[2]}`,
    unit,
  ];
  for (let i = 0; i < budget; i += 1) {
    const value = field.values[i] ?? 0;
    parts.push(Number.isFinite(value) ? value.toPrecision(10) : 'x');
  }
  return dataFingerprint(parts.join(','));
}

/** Mesh fingerprint: the triangle count and the rounded scaled geometry. */
export function meshFingerprint(metrics: MeshMetrics): string {
  return dataFingerprint(
    `${metrics.triangles}|${metrics.area.toPrecision(12)}|${metrics.volume.toPrecision(12)}|` +
      `${metrics.min.map((value) => value.toPrecision(8)).join(',')}|${metrics.max.map((value) => value.toPrecision(8)).join(',')}`,
  );
}

/** Re-exported so callers can type a mesh without importing the kernel. */
export type { TriangleMesh, VoxelField };
