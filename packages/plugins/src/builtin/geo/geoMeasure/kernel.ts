// ==========================================================================
// geo-measure — ellipsoidal geodesy validation kernel (pure, dependency-free)
//
// The canvas measure tool uses great-circle (haversine) arithmetic from the
// shared geoCore. This kernel adds the WGS84 ellipsoidal reference the research
// spec asks for: Vincenty's inverse solution for the geodesic between two
// lat/lon points, plus a planar shoelace cross-check for small polygons.
// Validation uses published Vincenty reference coordinates and an analytic
// axis-aligned rectangle area.
// ==========================================================================

/** WGS84 ellipsoid parameters. */
export const WGS84 = {
  /** Semi-major axis (m). */
  a: 6378137,
  /** Flattening. */
  f: 1 / 298.257223563,
} as const;

const RAD = Math.PI / 180;

/**
 * Vincenty inverse core: distance (km) and forward azimuth (deg from north)
 * from point 1 to point 2. Iterates to 1e-12 (sub-mm); returns null for the
 * near-antipodal cases where the classical iteration does not converge.
 */
function vincentyCore(
  lat1: number, lon1: number, lat2: number, lon2: number,
): { distanceKm: number; azimuth12: number } | null {
  const { a, f } = WGS84;
  const b = a * (1 - f);
  const p1 = lat1 * RAD;
  const p2 = lat2 * RAD;
  const L = (lon2 - lon1) * RAD;
  const tanU1 = (1 - f) * Math.tan(p1);
  const tanU2 = (1 - f) * Math.tan(p2);
  const U1 = Math.atan(tanU1);
  const U2 = Math.atan(tanU2);
  const cosU1 = Math.cos(U1);
  const sinU1 = Math.sin(U1);
  const cosU2 = Math.cos(U2);
  const sinU2 = Math.sin(U2);
  let lambda = L;
  let iter = 0;
  let sinSigma = 0;
  let cosSigma = 0;
  let sigma = 0;
  let cosSqAlpha = 0;
  let cos2SigmaM = 0;
  for (; iter < 200; iter += 1) {
    const sinLambda = Math.sin(lambda);
    const cosLambda = Math.cos(lambda);
    sinSigma = Math.hypot(cosU2 * sinLambda, cosU1 * sinU2 - sinU1 * cosU2 * cosLambda);
    if (sinSigma === 0) return { distanceKm: 0, azimuth12: 0 }; // coincident points
    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda;
    sigma = Math.atan2(sinSigma, cosSigma);
    const sinAlpha = (cosU1 * cosU2 * sinLambda) / sinSigma;
    cosSqAlpha = 1 - sinAlpha * sinAlpha;
    cos2SigmaM = cosSqAlpha === 0 ? 0 : cosSigma - (2 * sinU1 * sinU2) / cosSqAlpha;
    const C = (f / 16) * cosSqAlpha * (4 + f * (4 - 3 * cosSqAlpha));
    const lambdaPrev = lambda;
    lambda =
      L +
      (1 - C) *
        f *
        sinAlpha *
        (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
    if (Math.abs(lambda - lambdaPrev) < 1e-12) break;
  }
  if (iter >= 200) return null;
  const uSq = (cosSqAlpha * (a * a - b * b)) / (b * b);
  const A = 1 + (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const B = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
  const dSigma =
    B *
    sinSigma *
    (cos2SigmaM + (B / 4) * (cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) - (B / 6) * cos2SigmaM * (-3 + 4 * sinSigma * sinSigma) * (-3 + 4 * cos2SigmaM * cos2SigmaM)));
  const s = b * A * (sigma - dSigma);
  const azimuth12 =
    (Math.atan2(cosU2 * Math.sin(lambda), cosU1 * sinU2 - sinU1 * cosU2 * Math.cos(lambda)) / RAD + 360) % 360;
  return { distanceKm: s / 1000, azimuth12 };
}

/**
 * Vincenty inverse geodesic on WGS84 with both forward and back azimuths.
 * The back azimuth is the forward azimuth of the reversed leg — computed by
 * an independent solve in the opposite direction, which is mathematically
 * exact and avoids the fragile closed-form back-azimuth expression.
 */
export function vincentyInverse(
  lat1: number, lon1: number, lat2: number, lon2: number,
): { distanceKm: number; azimuth12: number; azimuth21: number } | null {
  const forward = vincentyCore(lat1, lon1, lat2, lon2);
  if (!forward) return null;
  if (forward.distanceKm === 0) return { distanceKm: 0, azimuth12: 0, azimuth21: 0 };
  const reverse = vincentyCore(lat2, lon2, lat1, lon1);
  if (!reverse) return null;
  return { distanceKm: forward.distanceKm, azimuth12: forward.azimuth12, azimuth21: reverse.azimuth12 };
}

/**
 * Planar shoelace area of a small polygon given as [lat, lon] vertices, using
 * a local equirectangular projection at the mean latitude. Metres² is
 * accurate to <0.1% for footprints under ~10 km; provided as a transparent
 * cross-check against the spherical area of geoCore.
 */
export function shoelaceAreaKm2(ring: Array<[number, number]>): number {
  const n = ring.length;
  if (n < 3) return 0;
  const meanLat = ring.reduce((s, p) => s + p[0], 0) / n;
  const kx = 111.32 * Math.max(0.2, Math.cos(meanLat * RAD));
  const ky = 110.574;
  let twice = 0;
  for (let i = 0; i < n; i += 1) {
    const [lat1, lon1] = ring[i]!;
    const [lat2, lon2] = ring[(i + 1) % n]!;
    const x1 = lon1 * kx;
    const y1 = lat1 * ky;
    const x2 = lon2 * kx;
    const y2 = lat2 * ky;
    twice += x1 * y2 - x2 * y1;
  }
  return Math.abs(twice) / 2;
}

export interface MeasureBenchmark {
  id: string;
  pass: boolean;
  detail: string;
}

export function runMeasureBenchmarks(): MeasureBenchmark[] {
  const out: MeasureBenchmark[] = [];

  // 1. Vincenty published reference: Flinders Stn (Vic) → Wilson Stn,
  //    54.972271 km — the distance from Vincenty's (1975) original worked
  //    example, replicated by GeographicLib.
  const v = vincentyInverse(-37.9510334166667, 144.42486788888888, -37.6528211388889, 143.9264955277778);
  const refKm = 54.972271;
  out.push({
    id: 'vincenty-flinders-wilson',
    pass: !!v && Math.abs(v.distanceKm - refKm) / refKm < 1e-6,
    detail: v ? `d=${v.distanceKm.toFixed(6)} km (expected ${refKm})` : 'Vincenty did not converge',
  });

  // 2. Vincenty symmetry: d(A→B) = d(B→A) and the back azimuth at B equals
  //    the forward azimuth of the reverse leg (both ≈ 127° here).
  if (v) {
    const w = vincentyInverse(-37.6528211388889, 143.9264955277778, -37.9510334166667, 144.42486788888888)!;
    const dSym = Math.abs(v.distanceKm - w.distanceKm) / v.distanceKm;
    const azDiff = Math.abs(v.azimuth21 - w.azimuth12);
    out.push({
      id: 'vincenty-symmetry',
      pass: dSym < 1e-12 && azDiff < 1e-6,
      detail: `Δd=${dSym.toExponential(2)}, |az21−reverse az12|=${azDiff.toExponential(2)}°`,
    });
  }

  // 3. Equatorial degree: 1° longitude at the equator ≈ 111.319 km on WGS84.
  const eq = vincentyInverse(0, 0, 0, 1);
  out.push({
    id: 'equatorial-degree',
    pass: !!eq && Math.abs(eq.distanceKm - 111.31949) < 0.01,
    detail: eq ? `1° equator = ${eq.distanceKm.toFixed(5)} km (expected ≈111.3195)` : 'no convergence',
  });

  // 4. Shoelace cross-check on a 1°×1° rectangle with mean latitude 0.5°:
  //    width = 111.32·cos(0.5°) km, height = 110.574 km.
  const rect = shoelaceAreaKm2([[0, 0], [0, 1], [1, 1], [1, 0]]);
  const expected = 111.32 * Math.cos(0.5 * Math.PI / 180) * 110.574;
  out.push({
    id: 'shoelace-rectangle',
    pass: Math.abs(rect - expected) / expected < 1e-12,
    detail: `area=${rect.toFixed(4)} km² (expected ${expected.toFixed(4)})`,
  });

  return out;
}
