// ==========================================================================
// Mesh diagnostics and measurement for the 3-D model viewer (spec 009)
//
// Pure geometry over indexed triangle soup: bounding box, edge manifoldness,
// degenerate triangles, duplicate vertices and self-intersections (with a
// size cap), plus unit conversion and distance / angle measurement. Three.js
// is not needed here, so the diagnostics run in tests and headless hosts.
// ==========================================================================

export type ModelUnit = 'm' | 'cm' | 'mm' | 'um' | 'nm';

/** Metres per declared unit. */
export const UNIT_TO_METRES: Record<ModelUnit, number> = {
  m: 1,
  cm: 0.01,
  mm: 0.001,
  um: 1e-6,
  nm: 1e-9,
};

/** Distance in metres for a value expressed in `unit`, times the model scale. */
export function toMetres(value: number, unit: ModelUnit, scaleFactor = 1): number {
  return value * (UNIT_TO_METRES[unit] ?? 1) * scaleFactor;
}

/** Format a length in metres with a unit that keeps it readable. */
export function formatMetres(metres: number): string {
  if (!Number.isFinite(metres)) return '—';
  const abs = Math.abs(metres);
  if (abs >= 1) return `${metres.toFixed(4)} m`;
  if (abs >= 1e-3) return `${(metres * 1e3).toFixed(4)} mm`;
  if (abs >= 1e-6) return `${(metres * 1e6).toFixed(4)} µm`;
  return `${(metres * 1e9).toFixed(4)} nm`;
}

export interface MeshIssues {
  /** Edges used by exactly one triangle. */
  boundaryEdges: number;
  /** Edges used by more than two triangles. */
  nonManifoldEdges: number;
  /** Triangles with (near) zero area. */
  degenerateTriangles: number;
  /** Distinct vertices that share a position within the tolerance. */
  duplicateVertices: number;
  /** Intersecting triangle pairs; NaN when the mesh is over the cap. */
  selfIntersections: number;
  /** True when the self-intersection scan was skipped for size. */
  selfIntersectionSkipped: boolean;
}

export interface MeshAnalysis {
  min: [number, number, number];
  max: [number, number, number];
  /** bbox diagonal in model units. */
  diagonal: number;
  vertices: number;
  triangles: number;
  issues: MeshIssues;
}

/** Triangles beyond this count skip the O(n²) self-intersection scan. */
export const SELF_INTERSECTION_LIMIT = 500;

type Vec3 = [number, number, number];

const vec = (positions: ArrayLike<number>, index: number): Vec3 => [
  positions[index * 3] ?? 0,
  positions[index * 3 + 1] ?? 0,
  positions[index * 3 + 2] ?? 0,
];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

/** Möller–Trumbore segment (orig → orig+dir) against a triangle. */
function segmentHitsTriangle(orig: Vec3, dir: Vec3, p0: Vec3, p1: Vec3, p2: Vec3, epsilon: number): boolean {
  const e1 = sub(p1, p0);
  const e2 = sub(p2, p0);
  const h = cross(dir, e2);
  const a = dot(e1, h);
  if (Math.abs(a) < epsilon) return false;
  const f = 1 / a;
  const s = sub(orig, p0);
  const u = f * dot(s, h);
  if (u < -epsilon || u > 1 + epsilon) return false;
  const q = cross(s, e1);
  const v = f * dot(dir, q);
  if (v < -epsilon || u + v > 1 + epsilon) return false;
  const t = f * dot(e2, q);
  return t > epsilon && t < 1 - epsilon;
}

/** Do two triangles intersect in their interiors? Edges are tested both ways. */
function trianglesIntersect(a: Vec3[], b: Vec3[], epsilon: number): boolean {
  for (let i = 0; i < 3; i += 1) {
    if (segmentHitsTriangle(a[i]!, sub(a[(i + 1) % 3]!, a[i]!), b[0]!, b[1]!, b[2]!, epsilon)) return true;
    if (segmentHitsTriangle(b[i]!, sub(b[(i + 1) % 3]!, b[i]!), a[0]!, a[1]!, a[2]!, epsilon)) return true;
  }
  return false;
}

/**
 * Diagnostics for an indexed (or triangle-soup) mesh. Non-finite positions
 * are skipped; the edge analysis counts every triangle and can therefore flag
 * the boundary and non-manifold edges a broken file produces.
 */
export function analyseGeometry(
  positions: ArrayLike<number>,
  indices: ArrayLike<number> | null,
  tolerance = 1e-6,
): MeshAnalysis {
  const vertexCount = Math.floor(positions.length / 3);
  const index = (i: number): number => (indices ? indices[i] ?? 0 : i);
  const triangleCount = Math.floor((indices ? indices.length : positions.length / 3) / 3);
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < vertexCount; v += 1) {
    const p = vec(positions, v);
    for (let k = 0; k < 3; k += 1) {
      if (p[k]! < min[k]!) min[k] = p[k]!;
      if (p[k]! > max[k]!) max[k] = p[k]!;
    }
  }
  if (!Number.isFinite(min[0])) {
    min[0] = min[1] = min[2] = 0;
    max[0] = max[1] = max[2] = 0;
  }
  const size: Vec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const diagonal = norm(size);

  // Duplicate vertices by quantised position.
  const seen = new Set<string>();
  let duplicateVertices = 0;
  const quantum = Math.max(tolerance, 1e-12);
  for (let v = 0; v < vertexCount; v += 1) {
    const p = vec(positions, v);
    const key = p.map((value) => Math.round(value / quantum)).join(',');
    if (seen.has(key)) duplicateVertices += 1;
    else seen.add(key);
  }

  const edgeCounts = new Map<string, number>();
  let degenerateTriangles = 0;
  const tris: Vec3[][] = [];
  for (let t = 0; t < triangleCount; t += 1) {
    const ia = index(t * 3);
    const ib = index(t * 3 + 1);
    const ic = index(t * 3 + 2);
    const a = vec(positions, ia);
    const b = vec(positions, ib);
    const c = vec(positions, ic);
    const area2 = norm(cross(sub(b, a), sub(c, a)));
    if (area2 < tolerance) degenerateTriangles += 1;
    if (tris.length < SELF_INTERSECTION_LIMIT) tris.push([a, b, c]);
    for (const [p, q] of [[ia, ib], [ib, ic], [ic, ia]] as Array<[number, number]>) {
      const key = p < q ? `${p}:${q}` : `${q}:${p}`;
      edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
    }
  }
  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  for (const count of edgeCounts.values()) {
    if (count === 1) boundaryEdges += 1;
    else if (count > 2) nonManifoldEdges += 1;
  }
  const selfIntersectionSkipped = triangleCount > SELF_INTERSECTION_LIMIT;
  let selfIntersections = Number.NaN;
  if (!selfIntersectionSkipped) {
    let pairs = 0;
    for (let i = 0; i < tris.length; i += 1) {
      for (let j = i + 1; j < tris.length; j += 1) {
        if (trianglesIntersect(tris[i]!, tris[j]!, tolerance)) pairs += 1;
      }
    }
    selfIntersections = pairs;
  }
  return {
    min,
    max,
    diagonal,
    vertices: vertexCount,
    triangles: triangleCount,
    issues: {
      boundaryEdges,
      nonManifoldEdges,
      degenerateTriangles,
      duplicateVertices,
      selfIntersections,
      selfIntersectionSkipped,
    },
  };
}

/** Combine per-mesh analyses into one model-level summary. */
export function mergeAnalyses(parts: readonly MeshAnalysis[]): MeshAnalysis {
  if (parts.length === 0) {
    return {
      min: [0, 0, 0],
      max: [0, 0, 0],
      diagonal: 0,
      vertices: 0,
      triangles: 0,
      issues: {
        boundaryEdges: 0,
        nonManifoldEdges: 0,
        degenerateTriangles: 0,
        duplicateVertices: 0,
        selfIntersections: 0,
        selfIntersectionSkipped: false,
      },
    };
  }
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  let vertices = 0;
  let triangles = 0;
  let skipped = false;
  let selfIntersections = 0;
  const issues: MeshIssues = {
    boundaryEdges: 0,
    nonManifoldEdges: 0,
    degenerateTriangles: 0,
    duplicateVertices: 0,
    selfIntersections: 0,
    selfIntersectionSkipped: false,
  };
  for (const part of parts) {
    for (let k = 0; k < 3; k += 1) {
      min[k] = Math.min(min[k]!, part.min[k]!);
      max[k] = Math.max(max[k]!, part.max[k]!);
    }
    vertices += part.vertices;
    triangles += part.triangles;
    issues.boundaryEdges += part.issues.boundaryEdges;
    issues.nonManifoldEdges += part.issues.nonManifoldEdges;
    issues.degenerateTriangles += part.issues.degenerateTriangles;
    issues.duplicateVertices += part.issues.duplicateVertices;
    if (part.issues.selfIntersectionSkipped) skipped = true;
    else selfIntersections += part.issues.selfIntersections;
  }
  issues.selfIntersectionSkipped = skipped;
  issues.selfIntersections = skipped ? Number.NaN : selfIntersections;
  return {
    min,
    max,
    diagonal: norm([max[0] - min[0], max[1] - min[1], max[2] - min[2]]),
    vertices,
    triangles,
    issues,
  };
}

/** Distance between two points in model units, with the declared unit applied. */
export function measureDistance(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  unit: ModelUnit,
  scaleFactor = 1,
): { model: number; metres: number; display: string } {
  const model = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const metres = toMetres(model, unit, scaleFactor);
  return { model, metres, display: formatMetres(metres) };
}

/** Angle at `b` (degrees) for the polyline a–b–c. */
export function measureAngle(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
): number {
  const u: Vec3 = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const v: Vec3 = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
  const lengths = norm(u) * norm(v);
  if (!(lengths > 0)) return Number.NaN;
  return (Math.acos(Math.max(-1, Math.min(1, dot(u, v) / lengths))) * 180) / Math.PI;
}
