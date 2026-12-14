// ==========================================================================
// Camera and slice helpers for the 3-D point-cloud viewer (spec 013)
//
// A deterministic spherical camera (azimuth / elevation / fov), a fingerprint
// of its parameters, axis-aligned slab slicing with statistics, and a hash of
// the loaded coordinates. Pure and testable without WebGL.
// ==========================================================================

import { dataFingerprint } from '../../shared/chartResearch';

export type SliceAxis = 'x' | 'y' | 'z';

export interface SliceStats {
  axis: SliceAxis;
  from: number;
  to: number;
  count: number;
  /** Coordinate extremes / mean along the axis among the slice points. */
  min: number;
  max: number;
  mean: number;
  /** Point indices (positions are packed x, y, z). */
  indices: number[];
}

/** "min,max" → an ordered pair; null when fewer than two finite numbers parse. */
export function parseSliceRange(text: string): [number, number] | null {
  const values: number[] = [];
  for (const token of text.split(/[,;\s]+/)) {
    const value = Number(token);
    if (token.trim() !== '' && Number.isFinite(value)) values.push(value);
  }
  if (values.length < 2) return null;
  const a = values[0]!;
  const b = values[1]!;
  return a <= b ? [a, b] : [b, a];
}

/** Points whose coordinate along `axis` lies inside [from, to]. */
export function sliceCloud(
  positions: ArrayLike<number>,
  axis: SliceAxis,
  from: number,
  to: number,
): SliceStats {
  const offset = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const count = Math.floor(positions.length / 3);
  const indices: number[] = [];
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    const value = positions[i * 3 + offset];
    if (value === undefined || !(value >= from) || !(value <= to)) continue;
    indices.push(i);
    if (value < min) min = value;
    if (value > max) max = value;
    sum += value;
  }
  return {
    axis,
    from,
    to,
    count: indices.length,
    min: indices.length > 0 ? min : Number.NaN,
    max: indices.length > 0 ? max : Number.NaN,
    mean: indices.length > 0 ? sum / indices.length : Number.NaN,
    indices,
  };
}

/**
 * Camera position on a sphere around `target`:
 * x = t + d·cos(el)·sin(az), y = t + d·sin(el), z = t + d·cos(el)·cos(az).
 * Azimuth 0 / elevation 0 places the camera on +z, looking at the target.
 */
export function cameraPosition(
  azimuthDeg: number,
  elevationDeg: number,
  distance: number,
  target: readonly [number, number, number],
): [number, number, number] {
  const azimuth = (azimuthDeg * Math.PI) / 180;
  const elevation = (elevationDeg * Math.PI) / 180;
  const horizontal = distance * Math.cos(elevation);
  return [
    target[0] + horizontal * Math.sin(azimuth),
    target[1] + distance * Math.sin(elevation),
    target[2] + horizontal * Math.cos(azimuth),
  ];
}

/** Fingerprint of the camera parameters (rounded to 0.001°). */
export function cameraFingerprint(azimuthDeg: number, elevationDeg: number, fovDeg: number): string {
  return dataFingerprint(
    `${azimuthDeg.toFixed(3)}|${elevationDeg.toFixed(3)}|${fovDeg.toFixed(3)}`,
  );
}

/** Hash of the loaded coordinates (first 4096 points, rounded to 0.001). */
export function positionsFingerprint(positions: ArrayLike<number>): string {
  const count = Math.min(4096, Math.floor(positions.length / 3));
  const parts: string[] = [String(Math.floor(positions.length / 3))];
  for (let i = 0; i < count; i += 1) {
    parts.push(
      `${(positions[i * 3] ?? 0).toFixed(3)},${(positions[i * 3 + 1] ?? 0).toFixed(3)},${(positions[i * 3 + 2] ?? 0).toFixed(3)}`,
    );
  }
  return dataFingerprint(parts.join(';'));
}
