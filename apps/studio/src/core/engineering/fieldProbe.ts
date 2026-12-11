// ==========================================================================
// Ergalics Studio — engineering field probe (V2.4 R1.3, pure TS)
// ==========================================================================
//
// Sample engineering fields at arbitrary points in a mesh, independent of
// any rendering backend. Three use cases share one interpolation core:
//
//   1. Point probe  — locate the element containing a clicked point and read
//                     every field there (with units), so the readout matches
//                     the slice colour map at that exact location.
//   2. Path profile — sample fields along a polyline, producing distance-vs-
//                     value series ready to feed Figure Studio as a line plot.
//   3. Point history— sample a fixed point across transient frames, producing
//                     a time series for R2.1/R3.
//
// Design rules:
//   • Nodal fields use linear shape functions on the element's corner nodes.
//     This is the SAME interpolation the volume/slice renderer uses (tet
//     barycentric), so probe and colour-map readouts agree within round-off.
//   • Element fields are piecewise constant (value of the containing element).
//   • Vector fields are sampled per component; helpers expose magnitude and
//     individual components without copying arrays unnecessarily.
//   • No Three.js / DOM dependency — fully unit-testable in Node.
// ==========================================================================

import type {
  EngineeringField,
  EngineeringMesh,
  EngineeringNode,
} from './types';
import { ELEMENT_CORNER_COUNT } from './types';

export type Vec3 = readonly [number, number, number];

/** A field value at one probe point, tagged with its physical unit. */
export interface ProbeValue {
  name: string;
  unit?: string;
  /** One entry per field component (scalar fields have length 1). */
  components: number[];
  /** Euclidean magnitude of the component vector (abs for scalars). */
  magnitude: number;
}

/** Result of probing one spatial point across a set of fields. */
export interface ProbeSample {
  point: Vec3;
  /** Index of the containing element, or -1 when the point is outside. */
  elementIndex: number;
  /** Distance from the query point to the element (0 when contained). */
  distance: number;
  values: ProbeValue[];
}

/** One sample along a path profile. */
export interface ProfilePoint {
  /** Arc length from the path start. */
  distance: number;
  point: Vec3;
  values: ProbeValue[];
}

/** One sample of a fixed point over transient frames. */
export interface HistoryPoint {
  time: number;
  values: ProbeValue[];
}

// ---- interpolation core ---------------------------------------------------

interface LocatedElement {
  index: number;
  /** Corner node indices (only the topology's corner count). */
  nodes: number[];
  /** Shape weights at the point, aligned with `nodes`; sum ≈ 1. */
  weights: number[];
  /** Squared distance from the point to the element (0 when inside). */
  distSq: number;
}

function nodeXYZ(node: EngineeringNode): Vec3 {
  return [node.x, node.y, node.z];
}

/** Barycentric coordinates of p in tetra (a,b,c,d), or null if degenerate. */
function tetBarycentric(
  p: Vec3, a: Vec3, b: Vec3, c: Vec3, d: Vec3,
): [number, number, number, number] | null {
  const v0x = b[0] - a[0], v0y = b[1] - a[1], v0z = b[2] - a[2];
  const v1x = c[0] - a[0], v1y = c[1] - a[1], v1z = c[2] - a[2];
  const v2x = d[0] - a[0], v2y = d[1] - a[1], v2z = d[2] - a[2];
  const vpx = p[0] - a[0], vpy = p[1] - a[1], vpz = p[2] - a[2];
  const det =
    v0x * (v1y * v2z - v1z * v2y) -
    v0y * (v1x * v2z - v1z * v2x) +
    v0z * (v1x * v2y - v1y * v2x);
  if (Math.abs(det) < 1e-14) return null;
  const solve = (col: number): number => {
    const m00 = col === 0 ? vpx : v0x, m01 = col === 1 ? vpx : v1x, m02 = col === 2 ? vpx : v2x;
    const m10 = col === 0 ? vpy : v0y, m11 = col === 1 ? vpy : v1y, m12 = col === 2 ? vpy : v2y;
    const m20 = col === 0 ? vpz : v0z, m21 = col === 1 ? vpz : v1z, m22 = col === 2 ? vpz : v2z;
    return (
      m00 * (m11 * m22 - m12 * m21) -
      m01 * (m10 * m22 - m12 * m20) +
      m02 * (m10 * m21 - m11 * m20)
    ) / det;
  };
  const l1 = solve(0), l2 = solve(1), l3 = solve(2);
  return [1 - l1 - l2 - l3, l1, l2, l3];
}

/** Barycentric coordinates of a 2D point (x,y) in triangle (a,b,c). */
function triBarycentric(p: Vec3, a: Vec3, b: Vec3, c: Vec3): [number, number, number] | null {
  const det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
  if (Math.abs(det) < 1e-14) return null;
  const l1 = ((p[0] - a[0]) * (c[1] - a[1]) - (p[1] - a[1]) * (c[0] - a[0])) / det;
  const l2 = ((b[0] - a[0]) * (p[1] - a[1]) - (p[0] - a[0]) * (b[1] - a[1])) / det;
  return [1 - l1 - l2, l1, l2];
}

/** Bilinear weights of (x,y) in quad a,b,c,d (corner order), + inside flag. */
function quadWeights(p: Vec3, a: Vec3, b: Vec3, c: Vec3, d: Vec3): { w: number[]; inside: boolean } | null {
  // Solve inverse isoparametric map with a few Newton steps. Start at centroid.
  let xi = 0, eta = 0;
  for (let iter = 0; iter < 12; iter += 1) {
    const n0 = 0.25 * (1 - xi) * (1 - eta);
    const n1 = 0.25 * (1 + xi) * (1 - eta);
    const n2 = 0.25 * (1 + xi) * (1 + eta);
    const n3 = 0.25 * (1 - xi) * (1 + eta);
    const x = n0 * a[0] + n1 * b[0] + n2 * c[0] + n3 * d[0];
    const y = n0 * a[1] + n1 * b[1] + n2 * c[1] + n3 * d[1];
    const dx = x - p[0], dy = y - p[1];
    if (Math.abs(dx) < 1e-12 && Math.abs(dy) < 1e-12) break;
    const dxdxi = 0.25 * (-(1 - eta) * a[0] + (1 - eta) * b[0] + (1 + eta) * c[0] - (1 + eta) * d[0]);
    const dxdeta = 0.25 * (-(1 - xi) * a[0] - (1 + xi) * b[0] + (1 + xi) * c[0] + (1 - xi) * d[0]);
    const dydxi = 0.25 * (-(1 - eta) * a[1] + (1 - eta) * b[1] + (1 + eta) * c[1] - (1 + eta) * d[1]);
    const dydeta = 0.25 * (-(1 - xi) * a[1] - (1 + xi) * b[1] + (1 + xi) * c[1] + (1 - xi) * d[1]);
    const jac = dxdxi * dydeta - dxdeta * dydxi;
    if (Math.abs(jac) < 1e-14) return null;
    xi -= (dx * dydeta - dy * dxdeta) / jac;
    eta -= (dy * dxdxi - dx * dydxi) / jac;
  }
  if (!Number.isFinite(xi) || !Number.isFinite(eta)) return null;
  return {
    w: [
      0.25 * (1 - xi) * (1 - eta),
      0.25 * (1 + xi) * (1 - eta),
      0.25 * (1 + xi) * (1 + eta),
      0.25 * (1 - xi) * (1 + eta),
    ],
    inside: xi >= -1e-6 && xi <= 1 + 1e-6 && eta >= -1e-6 && eta <= 1 + 1e-6,
  };
}

function distSqToSegment(p: Vec3, a: Vec3, b: Vec3): number {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const apx = p[0] - a[0], apy = p[1] - a[1], apz = p[2] - a[2];
  const len2 = abx * abx + aby * aby + abz * abz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / len2)) : 0;
  const dx = apx - t * abx, dy = apy - t * aby, dz = apz - t * abz;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Locate a point in the mesh, returning linear shape weights on the
 * containing element. Falls back to the nearest element (by corner-edge
 * distance) when the point lies outside, so a probe never silently reads 0.
 * `maxDist` (world units) rejects nearest-element matches beyond a threshold.
 */
function locate(
  mesh: EngineeringMesh,
  p: Vec3,
  maxDist = Infinity,
): LocatedElement | null {
  let best: LocatedElement | null = null;
  let bestDist = Infinity;
  for (let ei = 0; ei < mesh.elements.length; ei += 1) {
    const el = mesh.elements[ei]!;
    const cornerCount = ELEMENT_CORNER_COUNT[el.type];
    if (cornerCount < 2) continue;
    const idx = el.nodes.slice(0, cornerCount);
    if (idx.length < cornerCount) continue;
    const corners = idx.map((i) => nodeXYZ(mesh.nodes[i]!));
    let weights: number[] | null = null;
    let inside = false;
    if (el.type === 'tet4') {
      const w = tetBarycentric(p, corners[0]!, corners[1]!, corners[2]!, corners[3]!);
      if (w) { weights = w; inside = w.every((v) => v >= -1e-6); }
    } else if (el.type === 'tri3') {
      const w = triBarycentric(p, corners[0]!, corners[1]!, corners[2]!);
      if (w) { weights = w; inside = w.every((v) => v >= -1e-6); }
    } else if (el.type === 'quad4') {
      const r = quadWeights(p, corners[0]!, corners[1]!, corners[2]!, corners[3]!);
      if (r) { weights = r.w; inside = r.inside; }
    }
    if (inside && weights) {
      return { index: ei, nodes: idx, weights, distSq: 0 };
    }
    // Nearest-element fallback for points just outside a coarse mesh.
    let d2 = Infinity;
    for (let k = 0; k < corners.length; k += 1) {
      const a = corners[k]!, b = corners[(k + 1) % corners.length]!;
      const ds = distSqToSegment(p, a, b);
      if (ds < d2) d2 = ds;
    }
    if (d2 < bestDist) {
      bestDist = d2;
      // Outside: clamp to the nearest corner so weights remain a convex combo.
      let nearest = 0, nd = Infinity;
      for (let k = 0; k < corners.length; k += 1) {
        const c = corners[k]!;
        const dd = (c[0] - p[0]) ** 2 + (c[1] - p[1]) ** 2 + (c[2] - p[2]) ** 2;
        if (dd < nd) { nd = dd; nearest = k; }
      }
      const w = new Array<number>(idx.length).fill(0);
      w[nearest] = 1;
      best = { index: ei, nodes: idx, weights: w, distSq: d2 };
    }
  }
  if (best && bestDist <= maxDist * maxDist) return best;
  return null;
}

// ---- field sampling -------------------------------------------------------

/** Read one field's component vector at a located element. */
function readField(field: EngineeringField, loc: LocatedElement): number[] {
  const c = field.components;
  const out = new Array<number>(c).fill(0);
  if (field.location === 'element') {
    const base = loc.index * c;
    for (let k = 0; k < c; k += 1) out[k] = field.values[base + k] ?? 0;
    return out;
  }
  // Nodal (or integration treated as nodal): weighted sum of corner values.
  for (let n = 0; n < loc.nodes.length; n += 1) {
    const w = loc.weights[n] ?? 0;
    if (w === 0) continue;
    const node = loc.nodes[n]!;
    for (let k = 0; k < c; k += 1) {
      out[k] = (out[k] ?? 0) + (field.values[node * c + k] ?? 0) * w;
    }
  }
  return out;
}

function magnitudeOf(components: number[]): number {
  if (components.length === 1) return Math.abs(components[0] ?? 0);
  let sum = 0;
  for (const v of components) sum += v * v;
  return Math.sqrt(sum);
}

function toProbeValue(field: EngineeringField, loc: LocatedElement): ProbeValue {
  const components = readField(field, loc);
  return {
    name: field.name,
    ...(field.unit ? { unit: field.unit } : {}),
    components,
    magnitude: magnitudeOf(components),
  };
}

/**
 * Probe all fields at one spatial point. Returns `null` only when the mesh is
 * empty; points outside the mesh snap to the nearest element within `maxDist`.
 */
export function probePoint(
  mesh: EngineeringMesh,
  fields: readonly EngineeringField[],
  point: Vec3,
  maxDist = Infinity,
): ProbeSample | null {
  const loc = locate(mesh, point, maxDist);
  if (!loc) return null;
  return {
    point,
    elementIndex: loc.index,
    distance: Math.sqrt(loc.distSq),
    values: fields.map((f) => toProbeValue(f, loc)),
  };
}

/**
 * Sample fields at multiple points with a single mesh traversal shared by
 * `probePoint` (kept separate so callers can batch without reimplementing).
 */
export function probePoints(
  mesh: EngineeringMesh,
  fields: readonly EngineeringField[],
  points: readonly Vec3[],
  maxDist = Infinity,
): ProbeSample[] {
  const out: ProbeSample[] = [];
  for (const p of points) {
    const s = probePoint(mesh, fields, p, maxDist);
    if (s) out.push(s);
  }
  return out;
}

export interface PathOptions {
  /** Samples per path segment (default 64). */
  samplesPerSegment?: number;
  /** Reject samples farther than this from the mesh (default Infinity). */
  maxDist?: number;
}

/**
 * Sample fields along a polyline at uniform arc-length intervals, producing
 * a distance-vs-value profile. Feed the result into Figure Studio as a line
 * series (one series per field component).
 */
export function samplePath(
  mesh: EngineeringMesh,
  fields: readonly EngineeringField[],
  path: readonly Vec3[],
  options: PathOptions = {},
): ProfilePoint[] {
  if (path.length < 2) return [];
  const perSeg = Math.max(2, Math.floor(options.samplesPerSegment ?? 64));
  const out: ProfilePoint[] = [];
  let travelled = 0;
  for (let seg = 0; seg < path.length - 1; seg += 1) {
    const a = path[seg]!, b = path[seg + 1]!;
    const segLen = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (segLen <= 0) continue;
    // Skip the first sample of later segments to avoid duplicate distances.
    const start = seg === 0 ? 0 : 1;
    for (let i = start; i <= perSeg; i += 1) {
      const t = i / perSeg;
      const p: Vec3 = [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
      ];
      const sample = probePoint(mesh, fields, p, options.maxDist);
      if (sample) out.push({ distance: travelled + segLen * t, point: p, values: sample.values });
    }
    travelled += segLen;
  }
  return out;
}

export interface HistoryFrame {
  time: number;
  fields: readonly EngineeringField[];
}

/**
 * Sample a fixed point across transient frames, producing a time series for
 * one or more fields. Optionally restrict to a subset of field names.
 */
export function sampleHistory(
  mesh: EngineeringMesh,
  frames: readonly HistoryFrame[],
  point: Vec3,
  fieldNames?: readonly string[],
  maxDist = Infinity,
): HistoryPoint[] {
  const out: HistoryPoint[] = [];
  for (const frame of frames) {
    const fields = fieldNames
      ? frame.fields.filter((f) => fieldNames.includes(f.name))
      : frame.fields;
    const cell = probePoint(mesh, fields, point, maxDist);
    if (cell) out.push({ time: frame.time, values: cell.values });
  }
  return out;
}

export interface PackedHistoryOptions {
  /** Uniform physical time step. Overrides `finalTime`. */
  dt?: number;
  /** Physical time of the last frame, used when `dt` is absent. */
  finalTime?: number;
  /** Reject points farther than this from the mesh (default Infinity). */
  maxDist?: number;
}

/**
 * Sample the packed transient field produced by the heat solver. The solver
 * stores all snapshots in one field, with `components` = frame count and
 * values interleaved per entry (`values[entry * frames + frame]`). This helper
 * unpacks each frame and probes the same fixed point, yielding a history that
 * the shared plot adapter can consume directly.
 */
export function samplePackedHistory(
  mesh: EngineeringMesh,
  field: EngineeringField,
  point: Vec3,
  options: PackedHistoryOptions = {},
): HistoryPoint[] {
  const frames = field.components;
  if (frames < 2) return [];
  const entryCount = field.location === 'element' ? mesh.elements.length : mesh.nodes.length;
  if (field.values.length < entryCount * frames) return [];
  const out: HistoryPoint[] = [];
  const dt = options.dt ?? (frames > 1 && options.finalTime !== undefined ? options.finalTime / (frames - 1) : 1);
  for (let f = 0; f < frames; f += 1) {
    const values = new Float64Array(entryCount);
    for (let i = 0; i < entryCount; i += 1) values[i] = field.values[i * frames + f]!;
    const sampled = probePoint(mesh, [{
      name: field.name,
      location: field.location,
      components: 1,
      values,
      ...(field.unit ? { unit: field.unit } : {}),
    }], point, options.maxDist);
    if (sampled) out.push({ time: f * dt, values: sampled.values });
  }
  return out;
}

/** Extract a single component series from a path or history for plotting. */
export function seriesFromSamples(
  samples: readonly { values: ProbeValue[] }[],
  fieldName: string,
  component = 0,
): number[] {
  return samples.map((s) => {
    const v = s.values.find((x) => x.name === fieldName);
    return v?.components[component] ?? Number.NaN;
  });
}
