// ==========================================================================
// Streamline integration (V2.4 R1.1, pure TS)
// ==========================================================================
//
// Integrate a 2-D/3-D velocity field with RK4. The result is a polyline plus
// per-point speed, uploaded once to the renderer as a static BufferGeometry;
// the CPU never integrates per animation frame. Seeding is uniform over the
// mesh bounding box by default, with optional explicit seeds for click-to-seed
// interactions.
// ==========================================================================

import { probePoint, type Vec3 } from './fieldProbe';
import type { EngineeringField, EngineeringMesh } from './types';

export interface StreamlineOptions {
  /** Integration step length in model units (default: 1% of mesh span). */
  stepSize?: number;
  /** Maximum number of integration steps per seed (default 400). */
  maxSteps?: number;
  /** Stop when speed drops below this value (default 1e-6). */
  minSpeed?: number;
  /** Seeds per axis for automatic uniform seeding (default 12). */
  seedDensity?: number;
  /** Explicit seed points; overrides automatic seeding when non-empty. */
  seeds?: readonly Vec3[];
  /** Max distance from the mesh before stopping (default 0, i.e. strictly inside). */
  maxDist?: number;
}

export interface Streamline {
  points: Vec3[];
  /** Speed magnitude at each point, aligned with `points`. */
  speeds: number[];
}

function velocityAt(
  mesh: EngineeringMesh,
  field: EngineeringField,
  point: Vec3,
  maxDist: number,
): readonly [number, number, number] | null {
  const sample = probePoint(mesh, [field], point, maxDist);
  if (!sample || sample.distance > maxDist) return null;
  const value = sample.values[0];
  if (!value || value.components.length < 2) return null;
  return [value.components[0] ?? 0, value.components[1] ?? 0, value.components[2] ?? 0];
}

/** Uniform seed grid over the mesh bounding box, clipped to the XY plane for 2-D meshes. */
export function seedGrid(mesh: EngineeringMesh, density: number): Vec3[] {
  const n = Math.max(2, Math.floor(density));
  const [minX, minY, minZ, maxX, maxY, maxZ] = mesh.bounds;
  const flat = Math.abs(maxZ - minZ) < 1e-9;
  const seeds: Vec3[] = [];
  for (let i = 0; i < n; i += 1) {
    const x = minX + ((i + 0.5) / n) * (maxX - minX);
    for (let j = 0; j < n; j += 1) {
      const y = minY + ((j + 0.5) / n) * (maxY - minY);
      seeds.push(flat ? [x, y, 0] : [x, y, minZ + ((j + 0.5) / n) * (maxZ - minZ)]);
    }
  }
  return seeds;
}

/** Integrate one streamline from a seed with RK4. */
export function integrateStreamline(
  mesh: EngineeringMesh,
  field: EngineeringField,
  seed: Vec3,
  options: StreamlineOptions = {},
): Streamline {
  const empty: Streamline = { points: [], speeds: [] };
  if (field.components < 2) return empty;
  const [minX, minY, minZ, maxX, maxY, maxZ] = mesh.bounds;
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-9);
  const h = options.stepSize && options.stepSize > 0 ? options.stepSize : span * 0.01;
  const maxSteps = Math.max(1, Math.floor(options.maxSteps ?? 400));
  const minSpeed = Math.max(0, options.minSpeed ?? 1e-6);
  const maxDist = Math.max(0, options.maxDist ?? 0);
  const inside = (p: Vec3): boolean =>
    p[0] >= minX - maxDist && p[0] <= maxX + maxDist &&
    p[1] >= minY - maxDist && p[1] <= maxY + maxDist &&
    p[2] >= minZ - maxDist && p[2] <= maxZ + maxDist;

  // Unit-direction RK4 keeps the step length uniform even when the velocity
  // magnitude varies by orders of magnitude across the field.
  const direction = (p: Vec3): Vec3 | null => {
    const v = velocityAt(mesh, field, p, maxDist);
    if (!v) return null;
    const speed = Math.hypot(v[0], v[1], v[2]);
    if (!Number.isFinite(speed) || speed < minSpeed) return null;
    return [v[0] / speed, v[1] / speed, v[2] / speed];
  };

  const points: Vec3[] = [[...seed]];
  const speeds: number[] = [];
  let current: Vec3 = [...seed];
  for (let step = 0; step < maxSteps; step += 1) {
    const k1 = direction(current);
    if (!k1) break;
    const k2 = direction([
      current[0] + h * k1[0] / 2, current[1] + h * k1[1] / 2, current[2] + h * k1[2] / 2,
    ]);
    const k3 = direction([
      current[0] + h * (k2?.[0] ?? 0) / 2,
      current[1] + h * (k2?.[1] ?? 0) / 2,
      current[2] + h * (k2?.[2] ?? 0) / 2,
    ]);
    const k4 = direction([
      current[0] + h * (k3?.[0] ?? 0), current[1] + h * (k3?.[1] ?? 0), current[2] + h * (k3?.[2] ?? 0),
    ]);
    if (!k2 || !k3 || !k4) break;
    const next: Vec3 = [
      current[0] + h * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]) / 6,
      current[1] + h * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]) / 6,
      current[2] + h * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]) / 6,
    ];
    if (!inside(next)) break;
    const magnitude = velocityAt(mesh, field, next, maxDist);
    if (!magnitude) break;
    speeds.push(Math.hypot(magnitude[0], magnitude[1], magnitude[2]));
    points.push(next);
    current = next;
  }
  return speeds.length > 0 ? { points, speeds } : empty;
}

/** Trace all seeds and drop degenerate streamlines. */
export function traceStreamlines(
  mesh: EngineeringMesh,
  field: EngineeringField,
  options: StreamlineOptions = {},
): Streamline[] {
  const seeds = options.seeds?.length ? options.seeds : seedGrid(mesh, options.seedDensity ?? 12);
  const out: Streamline[] = [];
  for (const seed of seeds) {
    const line = integrateStreamline(mesh, field, seed, options);
    if (line.points.length >= 3) out.push(line);
  }
  return out;
}
