// ==========================================================================
// geo-globe — spherical geodesy for the 3D globe (pure, dependency-free)
//
// The globe renders coastlines / Tissot circles on a unit sphere. This kernel
// supplies the WGS84-mean-sphere measurement basis the research spec asks for:
// great-circle distance (haversine), the direct geodesic problem and its
// inverse round-trip. Benchmarks use known great-circle distances and exact
// closure of the direct→inverse pair.
// ==========================================================================

/** Mean Earth radius used by the globe (km), matching shared/geoCore. */
export const GLOBE_RADIUS_KM = 6371.0088;
const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

/** Great-circle distance between two (lat, lon) points in degrees. */
export function greatCircleKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = lat1 * RAD;
  const p2 = lat2 * RAD;
  const dp = (lat2 - lat1) * RAD;
  const dl = (lon2 - lon1) * RAD;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * GLOBE_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Direct geodesic on the sphere: from (lat, lon) travel `distanceKm` along
 * initial bearing `bearingDeg` (clockwise from north) → destination (lat, lon).
 */
export function directGeodesic(
  lat: number, lon: number, bearingDeg: number, distanceKm: number,
): { lat: number; lon: number } {
  const p1 = lat * RAD;
  const l1 = lon * RAD;
  const theta = bearingDeg * RAD;
  const delta = distanceKm / GLOBE_RADIUS_KM;
  const sinP2 =
    Math.sin(p1) * Math.cos(delta) + Math.cos(p1) * Math.sin(delta) * Math.cos(theta);
  const p2 = Math.asin(Math.max(-1, Math.min(1, sinP2)));
  const l2 =
    l1 +
    Math.atan2(
      Math.sin(theta) * Math.sin(delta) * Math.cos(p1),
      Math.cos(delta) - Math.sin(p1) * sinP2,
    );
  return { lat: p2 * DEG, lon: (((l2 * DEG + 540) % 360) - 180) };
}

/** Initial bearing (deg from north) from point 1 to point 2 along the great circle. */
export function initialBearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = lat1 * RAD;
  const p2 = lat2 * RAD;
  const dl = (lon2 - lon1) * RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * DEG + 360) % 360);
}

export interface GlobeBenchmark {
  id: string;
  pass: boolean;
  detail: string;
}

export function runGlobeBenchmarks(): GlobeBenchmark[] {
  const out: GlobeBenchmark[] = [];

  // 1. Known great-circle distance: London (51.5N, 0E) ↔ New York (40.7N, 74W)
  //    ≈ 5570 km (spherical, R=6371.0088 km).
  const londonNy = greatCircleKm(51.5, 0, 40.7, -74);
  out.push({
    id: 'great-circle-london-ny',
    pass: Math.abs(londonNy - 5570) < 30,
    detail: `London→NY = ${londonNy.toFixed(1)} km (expected ≈5570)`,
  });

  // 2. One degree of latitude = R·π/180 ≈ 111.195 km.
  const oneDegree = greatCircleKm(0, 0, 1, 0);
  const expected = (GLOBE_RADIUS_KM * Math.PI) / 180;
  out.push({
    id: 'great-circle-degree',
    pass: Math.abs(oneDegree - expected) < 1e-9,
    detail: `1° lat = ${oneDegree.toFixed(6)} km (expected ${expected.toFixed(6)})`,
  });

  // 3. Direct → inverse round-trip closes to sub-mm over a long leg.
  const start = { lat: 30, lon: 110 };
  const bearing = 47.3;
  const distance = 4000;
  const dest = directGeodesic(start.lat, start.lon, bearing, distance);
  const recovered = greatCircleKm(start.lat, start.lon, dest.lat, dest.lon);
  // A great circle's back azimuth differs from forward+180 by meridian
  // convergence, so the exact invariant is the return trip: travel the same
  // distance from the destination along the inverse bearing and land back at
  // the start.
  const backBearing = initialBearing(dest.lat, dest.lon, start.lat, start.lon);
  const returned = directGeodesic(dest.lat, dest.lon, backBearing, distance);
  const returnErr = greatCircleKm(start.lat, start.lon, returned.lat, returned.lon);
  out.push({
    id: 'direct-inverse-closure',
    pass: Math.abs(recovered - distance) < 1e-6 && returnErr < 1e-6,
    detail: `distance Δ=${Math.abs(recovered - distance).toExponential(2)} km, return-trip error ${returnErr.toExponential(2)} km`,
  });

  // 4. Equator crossing due east keeps latitude at 0.
  const east = directGeodesic(0, 0, 90, 1000);
  out.push({
    id: 'equator-east',
    pass: Math.abs(east.lat) < 1e-9 && east.lon > 0,
    detail: `due-east from equator: lat=${east.lat.toExponential(2)}, lon=${east.lon.toFixed(3)}°`,
  });

  return out;
}
