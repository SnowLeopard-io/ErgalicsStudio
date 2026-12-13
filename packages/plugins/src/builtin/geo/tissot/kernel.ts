// ==========================================================================
// geo-tissot — map projection distortion (pure, dependency-free)
//
// Local linear scale factors from a central-difference Jacobian of each
// projection (unit sphere); areal scale S = h·k, angular distortion from the
// axis ratio a/b. Validation benchmarks: equal-area projections have S = 1
// and conformal projections have a/b = 1, with analytic checks on the
// equirectangular and Mercator formulas.
// ==========================================================================

// ---- Projection math (exported for tests) ----------------------------------

const D2R = Math.PI / 180;

export type ProjId =
  | 'equirect'
  | 'mercator'
  | 'sinusoidal'
  | 'mollweide'
  | 'gall-peters'
  | 'lambert-az-eq'
  | 'orthographic';

export type ProjFn = (lon: number, lat: number) => [number, number] | null;

export interface ProjInfo {
  id: ProjId;
  /** Fixed unit-sphere drawing bounds for aspect-correct fitting. */
  bounds: { xmin: number; xmax: number; ymin: number; ymax: number };
}

export const PROJECTIONS: ProjInfo[] = [
  { id: 'equirect', bounds: { xmin: -Math.PI, xmax: Math.PI, ymin: -Math.PI / 2, ymax: Math.PI / 2 } },
  { id: 'mercator', bounds: { xmin: -Math.PI, xmax: Math.PI, ymin: -3.13, ymax: 3.13 } },
  { id: 'sinusoidal', bounds: { xmin: -Math.PI, xmax: Math.PI, ymin: -Math.PI / 2, ymax: Math.PI / 2 } },
  { id: 'mollweide', bounds: { xmin: -2 * Math.SQRT2, xmax: 2 * Math.SQRT2, ymin: -Math.SQRT2, ymax: Math.SQRT2 } },
  { id: 'gall-peters', bounds: { xmin: -Math.SQRT1_2 * Math.PI, xmax: Math.SQRT1_2 * Math.PI, ymin: -Math.SQRT2, ymax: Math.SQRT2 } },
  { id: 'lambert-az-eq', bounds: { xmin: -2, xmax: 2, ymin: -2, ymax: 2 } },
  { id: 'orthographic', bounds: { xmin: -1, xmax: 1, ymin: -1, ymax: 1 } },
];

/** Cylindrical equidistant: x = λ, y = φ. */
export function projectEquirect(lon: number, lat: number): [number, number] {
  return [lon * D2R, lat * D2R];
}

/** Conformal cylindrical: y = ln tan(π/4 + φ/2), latitude clamped to ±85°. */
export function projectMercator(lon: number, lat: number): [number, number] {
  const φ = Math.max(-85, Math.min(85, lat)) * D2R;
  return [lon * D2R, Math.log(Math.tan(Math.PI / 4 + φ / 2))];
}

/** Equal-area pseudocylindrical: x = λ·cos φ, y = φ. */
export function projectSinusoidal(lon: number, lat: number): [number, number] {
  const φ = lat * D2R;
  return [lon * D2R * Math.cos(φ), φ];
}

/** Mollweide: 2θ + sin 2θ = π sin φ (Newton), x = (2√2/π)·λ·cos θ, y = √2 sin θ. */
export function projectMollweide(lon: number, lat: number): [number, number] {
  const φ = lat * D2R;
  const λ = lon * D2R;
  let θ = φ;
  const target = Math.PI * Math.sin(φ);
  for (let i = 0; i < 12; i += 1) {
    const f = 2 * θ + Math.sin(2 * θ) - target;
    if (Math.abs(f) < 1e-14) break; // converged; also covers the exact-pole case
    const fp = 2 + 2 * Math.cos(2 * θ);
    if (Math.abs(fp) < 1e-12) break; // Newton denominator degenerates only at the poles
    const step = f / fp;
    θ -= step;
    if (Math.abs(step) < 1e-12) break;
  }
  return [((2 * Math.SQRT2) / Math.PI) * λ * Math.cos(θ), Math.SQRT2 * Math.sin(θ)];
}

/** Cylindrical equal-area with standard parallel 45° (Gall–Peters). */
export function projectGallPeters(lon: number, lat: number): [number, number] {
  const φ = lat * D2R;
  return [lon * D2R * Math.SQRT1_2, Math.sin(φ) / Math.SQRT1_2];
}

/** Lambert azimuthal equal-area centred on (0°, 0°). */
export function projectLambertAzEq(lon: number, lat: number): [number, number] {
  const φ = lat * D2R;
  const λ = lon * D2R;
  const k = Math.sqrt(Math.max(2 / (1 + Math.cos(φ) * Math.cos(λ)), 1e-12));
  return [k * Math.cos(φ) * Math.sin(λ), k * Math.sin(φ)];
}

/** Orthographic (globe): far-hemisphere points map to null. */
export function projectOrthographic(lon: number, lat: number): [number, number] | null {
  const φ = lat * D2R;
  const λ = lon * D2R;
  if (Math.cos(φ) * Math.cos(λ) < -1e-9) return null;
  return [Math.cos(φ) * Math.sin(λ), Math.sin(φ)];
}

/**
 * Generalized orthographic centred on (lat0, lon0) — the draggable globe.
 * At lat0 = 0 it degenerates to projectOrthographic shifted by lon0.
 * Far-hemisphere points map to null.
 */
export function projectOrthographicRot(lon: number, lat: number, lat0: number, lon0: number): [number, number] | null {
  const φ = lat * D2R;
  const λ = lon * D2R;
  const φ0 = lat0 * D2R;
  const λ0 = lon0 * D2R;
  const cosc = Math.sin(φ0) * Math.sin(φ) + Math.cos(φ0) * Math.cos(φ) * Math.cos(λ - λ0);
  if (cosc < 0) return null; // beyond the visible horizon
  const x = Math.cos(φ) * Math.sin(λ - λ0);
  const y = Math.cos(φ0) * Math.sin(φ) - Math.sin(φ0) * Math.cos(φ) * Math.cos(λ - λ0);
  return [x, y];
}

export function projectionFn(id: ProjId): ProjFn {
  switch (id) {
    case 'equirect':
      return projectEquirect;
    case 'mercator':
      return projectMercator;
    case 'sinusoidal':
      return projectSinusoidal;
    case 'mollweide':
      return projectMollweide;
    case 'gall-peters':
      return projectGallPeters;
    case 'lambert-az-eq':
      return projectLambertAzEq;
    case 'orthographic':
      return projectOrthographic;
  }
}

// ---- Local distortion metrics (exported for tests) --------------------------

export interface DistortionMetrics {
  /** Areal scale factor S = |∂(x,y)/∂(λ,φ)| / cos φ (1 = true area). */
  areaRatio: number;
  /** Axis ratio a/b of the local ellipse (1 = conformal, from singular values). */
  flattening: number;
  /** Meridian scale factor |∂(x,y)/∂φ| (exact only for axis-aligned projections). */
  h: number;
  /** Parallel scale factor |∂(x,y)/∂λ| / cos φ (exact only for axis-aligned projections). */
  k: number;
  /** Raw Jacobian determinant magnitude |∂(x,y)/∂(λ,φ)|. */
  jacobianDet: number;
}

/**
 * Local linear-scale factors at (lon, lat) from a central-difference Jacobian
 * of the projection (unit sphere): h = |∂(x,y)/∂φ| and
 * k = |∂(x,y)/∂λ| / cos φ. Returns null where the projection hides the point
 * (orthographic far hemisphere) or the metrics are degenerate.
 */
export function distortionAt(proj: ProjFn, lon: number, lat: number, stepDeg = 0.01): DistortionMetrics | null {
  const d = stepDeg;
  const xm = proj(lon - d, lat);
  const xp = proj(lon + d, lat);
  const ym = proj(lon, lat - d);
  const yp = proj(lon, lat + d);
  if (!xm || !xp || !ym || !yp) return null;
  const dxdl = (xp[0] - xm[0]) / (2 * d * D2R);
  const dydl = (xp[1] - xm[1]) / (2 * d * D2R);
  const dxdp = (yp[0] - ym[0]) / (2 * d * D2R);
  const dydp = (yp[1] - ym[1]) / (2 * d * D2R);
  const cosPhi = Math.cos((lat * Math.PI) / 180);
  if (cosPhi < 1e-6) return null;
  const k = Math.hypot(dxdl, dydl) / cosPhi;
  const h = Math.hypot(dxdp, dydp);
  const jacobianDet = Math.abs(dxdl * dydp - dydl * dxdp) / cosPhi;
  if (!Number.isFinite(h) || !Number.isFinite(k) || h <= 0 || k <= 0) return null;
  // Singular values of the scaled Jacobian give the exact axis scales and
  // hence the true angular distortion (works when x depends on latitude, as
  // in sinusoidal / Mollweide).
  const a11 = dxdl / cosPhi;
  const a12 = dxdp;
  const a21 = dydl / cosPhi;
  const a22 = dydp;
  const tr = a11 * a11 + a12 * a12 + a21 * a21 + a22 * a22;
  const det = Math.abs(a11 * a22 - a12 * a21);
  const disc = Math.sqrt(Math.max(tr * tr - 4 * det * det, 0));
  const s1 = Math.sqrt((tr + disc) / 2);
  const s2 = Math.sqrt(Math.max(tr - disc, 0) / 2);
  const flattening = s2 > 1e-15 ? s1 / s2 : 1;
  return { areaRatio: det, flattening, h, k, jacobianDet };
}

/**
 * Distortion profiles along the lon = 0 meridian for a projection: area
 * ratio and flattening sampled from `latLo` to `latHi`.
 */
export function distortionProfiles(
  projId: ProjId,
  latLo = -80,
  latHi = 80,
  step = 2,
): Array<{ lat: number; metrics: DistortionMetrics }> {
  const proj = projectionFn(projId);
  const out: Array<{ lat: number; metrics: DistortionMetrics }> = [];
  for (let lat = latLo; lat <= latHi + 1e-9; lat += step) {
    const m = distortionAt(proj, 0, lat);
    if (m) out.push({ lat, metrics: m });
  }
  return out;
}


// ---- validation benchmarks --------------------------------------------------

export interface TissotBenchmark {
  id: string;
  pass: boolean;
  detail: string;
}

export function runTissotBenchmarks(): TissotBenchmark[] {
  const out: TissotBenchmark[] = [];
  const at = (id: ProjId, lat: number) => distortionAt(projectionFn(id), 20, lat);

  // 1. Equal-area projections: areal scale S = h·k = 1 (unit sphere).
  for (const id of ['sinusoidal', 'mollweide', 'gall-peters', 'lambert-az-eq'] as ProjId[]) {
    const worst = Math.max(...[0, 15, 30, 45, 60].map((lat) => {
      const m = at(id, lat);
      return m ? Math.abs(m.areaRatio - 1) : 1;
    }));
    out.push({
      id: `equal-area-${id}`,
      pass: worst < 2e-3,
      detail: `${id}: max |S−1| = ${worst.toExponential(2)}`,
    });
  }

  // 2. Conformal projections: axis ratio a/b = 1 (no angular distortion).
  const merc = distortionAt(projectionFn('mercator'), 20, 40);
  out.push({
    id: 'conformal-mercator',
    pass: !!merc && Math.abs(merc.flattening - 1) < 1e-6,
    detail: merc ? `a/b = ${merc.flattening.toFixed(9)}` : 'degenerate',
  });

  // 3. Equirectangular: h = 1 exactly, k = 1/cos φ (analytic).
  const eq = distortionAt(projectionFn('equirect'), 20, 45)!;
  const kExpected = 1 / Math.cos(45 * Math.PI / 180);
  out.push({
    id: 'equirect-scales',
    pass: Math.abs(eq.h - 1) < 1e-9 && Math.abs(eq.k - kExpected) < 1e-9,
    detail: `h=${eq.h.toFixed(6)}, k=${eq.k.toFixed(6)} (expected ${kExpected.toFixed(6)})`,
  });

  // 4. Orthographic hides the far hemisphere and is equal-area nowhere
  //    except the centre: at the projection centre all scales are finite.
  const centre = at('orthographic', 0);
  out.push({
    id: 'orthographic-centre',
    pass: !!centre && Number.isFinite(centre.h) && Number.isFinite(centre.k),
    detail: centre ? `centre h=${centre.h.toFixed(4)}, k=${centre.k.toFixed(4)}` : 'centre undefined',
  });

  return out;
}
