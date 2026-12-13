// ==========================================================================
// geo-map — GeoJSON parsing, feature statistics & topology validation
// (pure, dependency-free)
//
// Validation benchmarks check feature counting against a known collection,
// ring closure / self-intersection detection on synthetic polygons, and bbox
// computation. The parser accepts FeatureCollection / Feature / bare geometry.
// ==========================================================================

// ---- GeoJSON parsing (exported for tests) --------------------------------

export interface GeoFeature {
  /** Ring coordinates in projected order: lon, lat (degrees). */
  polygons: number[][][]; // each ring: [ [lon,lat], ... ]
  lines: number[][][]; // each polyline: [ [lon,lat], ... ]
  points: number[][]; // each: [lon, lat]
  props: Record<string, unknown>;
}

function pushRing(target: number[][][], ring: unknown): boolean {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  const out: number[][] = [];
  for (const pt of ring) {
    if (!Array.isArray(pt) || pt.length < 2) return false;
    const lon = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return false;
    out.push([lon, lat]);
  }
  target.push(out);
  return true;
}

function collectGeometry(geom: unknown, feature: GeoFeature): boolean {
  if (!geom || typeof geom !== 'object') return false;
  const g = geom as Record<string, unknown>;
  const type = typeof g.type === 'string' ? g.type : '';
  const coords = g.coordinates;
  switch (type) {
    case 'Polygon':
      if (!Array.isArray(coords)) return false;
      return (coords as unknown[]).every((ring) => pushRing(feature.polygons, ring));
    case 'MultiPolygon':
      if (!Array.isArray(coords)) return false;
      return (coords as unknown[]).every((poly) =>
        Array.isArray(poly) ? (poly as unknown[]).every((ring) => pushRing(feature.polygons, ring)) : false,
      );
    case 'LineString':
      if (!Array.isArray(coords)) return false;
      return pushLine(feature.lines, coords);
    case 'MultiLineString':
      if (!Array.isArray(coords)) return false;
      return (coords as unknown[]).every((line) => (Array.isArray(line) ? pushLine(feature.lines, line) : false));
    case 'Point':
      return pushPoint(feature.points, coords);
    case 'MultiPoint':
      if (!Array.isArray(coords)) return false;
      return (coords as unknown[]).every((pt) => pushPoint(feature.points, pt));
    case 'GeometryCollection': {
      const geoms = (g as Record<string, unknown>).geometries;
      if (!Array.isArray(geoms)) return false;
      return geoms.every((sub) => collectGeometry(sub, feature));
    }
    default:
      return false;
  }
}

function pushLine(target: number[][][], coords: unknown): boolean {
  if (!Array.isArray(coords) || coords.length < 2) return false;
  const line: number[][] = [];
  for (const pt of coords) {
    if (!Array.isArray(pt) || pt.length < 2) return false;
    const lon = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return false;
    line.push([lon, lat]);
  }
  target.push(line);
  return true;
}

function pushPoint(target: number[][], coords: unknown): boolean {
  if (!Array.isArray(coords) || coords.length < 2) return false;
  const lon = Number(coords[0]);
  const lat = Number(coords[1]);
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return false;
  target.push([lon, lat]);
  return true;
}

/**
 * Parse GeoJSON text into a flat feature list. Accepts a FeatureCollection,
 * a single Feature, or a bare geometry. Returns an empty array when nothing
 * usable is found — the caller reports the parse error.
 */
export function parseGeoJSON(text: string): GeoFeature[] {
  let root: unknown;
  try {
    root = JSON.parse(text) as unknown;
  } catch {
    return [];
  }
  const features: GeoFeature[] = [];
  const rootObj = root as Record<string, unknown> | null;
  if (!rootObj || typeof rootObj !== 'object') return [];

  let nodes: unknown[];
  if (rootObj.type === 'FeatureCollection' && Array.isArray(rootObj.features)) {
    nodes = rootObj.features;
  } else {
    nodes = [root];
  }

  for (const node of nodes.slice(0, 20000)) {
    if (!node || typeof node !== 'object') continue;
    const obj = node as Record<string, unknown>;
    const feature: GeoFeature = { polygons: [], lines: [], points: [], props: {} };
    if (obj.type === 'Feature') {
      const props = obj.properties;
      if (props && typeof props === 'object' && !Array.isArray(props)) {
        for (const [k, v] of Object.entries(props as Record<string, unknown>)) {
          if (v !== null && v !== undefined) feature.props[k] = v;
        }
      }
      if (!collectGeometry(obj.geometry, feature)) continue;
    } else if (!collectGeometry(node, feature)) {
      // Bare geometry or unknown node.
      continue;
    }
    if (feature.polygons.length || feature.lines.length || feature.points.length) {
      features.push(feature);
    }
  }
  return features;
}

/** Numeric property names across all features, in first-seen order. */
export function numericPropertyKeys(features: GeoFeature[]): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const f of features) {
    for (const [k, v] of Object.entries(f.props)) {
      if (typeof v === 'number' && Number.isFinite(v) && !seen.has(k)) {
        seen.add(k);
        keys.push(k);
      }
    }
  }
  return keys;
}

/**
 * Pick a sensible default choropleth key: the first numeric key that is not
 * an administrative code (`adcode` codes color regions in bureaucratic
 * order, which reads as noise), or '' when only such keys exist.
 */
export function defaultChoroplethKey(keys: string[]): string {
  return keys.find((k) => k !== 'adcode' && k !== 'code' && k !== 'id') ?? '';
}


// ---- feature statistics & topology validation --------------------------------

export interface Bbox {
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
}

/** Axis-aligned bounding box over every coordinate in the feature list. */
export function featureBbox(features: GeoFeature[]): Bbox | null {
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  const visit = (pt: number[]): void => {
    const [lon, lat] = pt as [number, number];
    minLon = Math.min(minLon, lon); maxLon = Math.max(maxLon, lon);
    minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat);
  };
  for (const f of features) {
    for (const ring of f.polygons) for (const pt of ring) visit(pt);
    for (const line of f.lines) for (const pt of line) visit(pt);
    for (const pt of f.points) visit(pt);
  }
  return minLon <= maxLon ? { minLon, maxLon, minLat, maxLat } : null;
}

/** Count features by their dominant geometry type. */
export function geometryTypes(features: GeoFeature[]): Record<'Point' | 'LineString' | 'Polygon' | 'none', number> {
  const counts = { Point: 0, LineString: 0, Polygon: 0, none: 0 };
  for (const f of features) {
    if (f.points.length) counts.Point += 1;
    else if (f.lines.length) counts.LineString += 1;
    else if (f.polygons.length) counts.Polygon += 1;
    else counts.none += 1;
  }
  return counts;
}

/** True if a linear ring's first and last coordinates coincide. */
export function isRingClosed(ring: number[][]): boolean {
  if (ring.length < 4) return false;
  const a = ring[0]!;
  const b = ring[ring.length - 1]!;
  return a[0] === b[0] && a[1] === b[1];
}

function orient(a: number[], b: number[], c: number[]): number {
  return (b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!);
}

function segmentsCross(a: number[], b: number[], c: number[], d: number[]): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

/** Detect a non-adjacent self-intersection in a linear ring (O(n²)). */
export function hasSelfIntersection(ring: number[][]): boolean {
  const n = ring.length;
  const m = isRingClosed(ring) ? n - 1 : n;
  for (let i = 0; i < m; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % m]!;
    for (let j = i + 2; j < m; j += 1) {
      if (i === 0 && j === m - 1) continue; // adjacent through the closure
      const c = ring[j]!;
      const d = ring[(j + 1) % m]!;
      if (segmentsCross(a, b, c, d)) return true;
    }
  }
  return false;
}

export interface TopologyIssue {
  featureIndex: number;
  ringIndex: number;
  kind: 'unclosed' | 'self-intersection';
}

/** Validate all polygon rings, reporting unclosed / self-intersecting rings. */
export function validateTopology(features: GeoFeature[]): TopologyIssue[] {
  const issues: TopologyIssue[] = [];
  features.forEach((f, fi) => {
    f.polygons.forEach((ring, ri) => {
      if (!isRingClosed(ring)) issues.push({ featureIndex: fi, ringIndex: ri, kind: 'unclosed' });
      if (hasSelfIntersection(ring)) issues.push({ featureIndex: fi, ringIndex: ri, kind: 'self-intersection' });
    });
  });
  return issues;
}

export interface GeoMapBenchmark {
  id: string;
  pass: boolean;
  detail: string;
}

export function runGeoMapBenchmarks(): GeoMapBenchmark[] {
  const out: GeoMapBenchmark[] = [];

  // 1. Feature counting against a hand-written FeatureCollection.
  const fc = JSON.stringify({
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', geometry: { type: 'Point', coordinates: [10, 20] }, properties: { v: 1 } },
      { type: 'Feature', geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] }, properties: { v: 2 } },
      {
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
        properties: { v: 3 },
      },
    ],
  });
  const features = parseGeoJSON(fc);
  const types = geometryTypes(features);
  out.push({
    id: 'feature-count',
    pass: features.length === 3 && types.Point === 1 && types.LineString === 1 && types.Polygon === 1,
    detail: `${features.length} features: ${JSON.stringify(types)}`,
  });

  // 2. Bbox over the collection = [0,10]×[0,20].
  const bbox = featureBbox(features)!;
  out.push({
    id: 'bbox',
    pass: bbox.minLon === 0 && bbox.maxLon === 10 && bbox.minLat === 0 && bbox.maxLat === 20,
    detail: `[${bbox.minLon},${bbox.maxLon}]×[${bbox.minLat},${bbox.maxLat}]`,
  });

  // 3. Topology: a bow-tie polygon is self-intersecting; an unclosed ring is flagged.
  const bowtie: number[][] = [[0, 0], [2, 2], [0, 2], [2, 0], [0, 0]];
  const unclosed: number[][] = [[0, 0], [1, 0], [1, 1]];
  const selfHit = hasSelfIntersection(bowtie);
  const closedHit = isRingClosed(unclosed) === false;
  out.push({
    id: 'topology-detection',
    pass: selfHit && closedHit,
    detail: `bow-tie self-intersection=${selfHit}, unclosed detected=${closedHit}`,
  });

  // 4. A well-formed square ring passes topology validation.
  const good = parseGeoJSON(JSON.stringify({
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]] },
    properties: {},
  }));
  const issues = validateTopology(good);
  out.push({
    id: 'topology-valid',
    pass: issues.length === 0,
    detail: issues.length ? JSON.stringify(issues) : 'valid square ring: 0 issues',
  });

  return out;
}
