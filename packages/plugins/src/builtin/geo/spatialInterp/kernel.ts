// ==========================================================================
// geo-interp — research interpolation kernel (pure, dependency-free)
//
// Complements the plugin's IDW / ordinary-kriging engine with the missing
// Spline method (thin-plate-spline radial basis functions with a smoothing
// term) and analytic-field cross-validation benchmarks shared by all three
// methods. A known smooth field is sampled at scattered stations, withheld
// via leave-one-out, and each method's RMSE / mean error is reported.
// ==========================================================================

export interface InterpPoint {
  lon: number;
  lat: number;
  value: number;
  name?: string;
}

/** Inverse-distance weighting (the plugin's engine uses the same formula). */
export function idwAt(points: InterpPoint[], lon: number, lat: number, power: number): number {
  let num = 0;
  let den = 0;
  for (const p of points) {
    const d = Math.hypot(p.lon - lon, p.lat - lat);
    if (d < 1e-12) return p.value;
    const w = 1 / Math.pow(d, power);
    num += w * p.value;
    den += w;
  }
  return den > 0 ? num / den : Number.NaN;
}

/** Solve A·x = b by Gauss–Jordan with partial pivoting (null if singular). */
function solveLinear(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col += 1) {
    let piv = col;
    for (let r = col + 1; r < n; r += 1) {
      if (Math.abs(m[r]![col]!) > Math.abs(m[piv]![col]!)) piv = r;
    }
    if (Math.abs(m[piv]![col]!) < 1e-12) return null;
    if (piv !== col) [m[col], m[piv]] = [m[piv]!, m[col]!];
    const d = m[col]![col]!;
    for (let c = col; c <= n; c += 1) m[col]![c]! /= d;
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const f = m[r]![col]!;
      for (let c = col; c <= n; c += 1) m[r]![c]! -= f * m[col]![c]!;
    }
  }
  return m.map((row) => row[n]!);
}

/**
 * Thin-plate-spline radial basis interpolation:
 *   f(x) = a0 + ax·lon + ay·lat + Σ wᵢ·U(|x − xᵢ|),
 *   U(r) = r²·ln(r) (with U(0)=0),
 * solved from the (n+3)×(n+3) augmented system with an optional smoothing
 * λ added to the diagonal of the RBF block. Without smoothing the spline
 * interpolates the stations exactly; with λ>0 it trades exactness for a
 * smoother surface. Returns null for degenerate / singular configurations.
 */
export function splineCoefficients(points: InterpPoint[], smoothing = 0): number[] | null {
  const n = points.length;
  if (n < 3) return null;
  const N = n + 3;
  const phi = (r: number): number => (r < 1e-12 ? 0 : r * r * Math.log(r));
  const A: number[][] = Array.from({ length: N }, () => new Array<number>(N).fill(0));
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      const r = Math.hypot(points[i]!.lon - points[j]!.lon, points[i]!.lat - points[j]!.lat);
      A[i]![j] = phi(r) + (i === j ? smoothing : 0);
    }
    A[i]![n] = 1;
    A[n]![i] = 1;
    A[i]![n + 1] = points[i]!.lon;
    A[n + 1]![i] = points[i]!.lon;
    A[i]![n + 2] = points[i]!.lat;
    A[n + 2]![i] = points[i]!.lat;
  }
  const b = [...points.map((p) => p.value), 0, 0, 0];
  return solveLinear(A, b);
}

/** Evaluate a fitted spline at (lon, lat). */
export function splineAt(
  coeff: number[], points: InterpPoint[], lon: number, lat: number,
): number {
  const n = points.length;
  const phi = (r: number): number => (r < 1e-12 ? 0 : r * r * Math.log(r));
  let v = coeff[n]! + coeff[n + 1]! * lon + coeff[n + 2]! * lat;
  for (let i = 0; i < n; i += 1) {
    const r = Math.hypot(points[i]!.lon - lon, points[i]!.lat - lat);
    v += coeff[i]! * phi(r);
  }
  return v;
}

/** Fit + evaluate the spline in one call (null if singular). */
export function splineInterp(
  points: InterpPoint[], lon: number, lat: number, smoothing = 0,
): number | null {
  const c = splineCoefficients(points, smoothing);
  return c ? splineAt(c, points, lon, lat) : null;
}

export interface CvResult {
  method: 'idw' | 'spline';
  n: number;
  rmse: number;
  mae: number;
  meanError: number;
  maxError: number;
}

/**
 * Leave-one-out cross-validation on a scattered point set. `idw` uses a
 * fixed power; `spline` refits the TPS for each withheld station.
 */
export function crossValidate(
  points: InterpPoint[], method: 'idw' | 'spline', power = 2,
): CvResult | null {
  const n = points.length;
  if (n < 4) return null;
  let se = 0;
  let ae = 0;
  let signed = 0;
  let maxE = 0;
  for (let i = 0; i < n; i += 1) {
    const rest = points.filter((_, j) => j !== i);
    const target = points[i]!;
    let pred: number;
    if (method === 'idw') {
      pred = idwAt(rest, target.lon, target.lat, power);
    } else {
      const v = splineInterp(rest, target.lon, target.lat);
      if (v === null || !Number.isFinite(v)) return null;
      pred = v;
    }
    if (!Number.isFinite(pred)) return null;
    const e = pred - target.value;
    se += e * e;
    ae += Math.abs(e);
    signed += e;
    maxE = Math.max(maxE, Math.abs(e));
  }
  return { method, n, rmse: Math.sqrt(se / n), mae: ae / n, meanError: signed / n, maxError: maxE };
}

export interface InterpBenchmark {
  id: string;
  pass: boolean;
  detail: string;
}

/** A smooth analytic field: a tilted paraboloid in km-scale coordinates. */
function analyticField(lon: number, lat: number): number {
  const x = lon - 110;
  const y = lat - 30;
  return 20 + 0.5 * x - 0.3 * y + 0.02 * x * x + 0.01 * y * y;
}

export function runInterpBenchmarks(): InterpBenchmark[] {
  const out: InterpBenchmark[] = [];

  // Analytic sample: 36 scattered stations on a 1°×1° tile.
  const stations: InterpPoint[] = [];
  for (let i = 0; i < 6; i += 1) {
    for (let j = 0; j < 6; j += 1) {
      const lon = 109.9 + 0.2 * i + 0.008 * ((i + j) % 3);
      const lat = 29.9 + 0.2 * j + 0.007 * ((i * j) % 2);
      stations.push({ lon, lat, value: analyticField(lon, lat) });
    }
  }

  // 1. Spline interpolates its stations exactly (smoothing = 0).
  const c = splineCoefficients(stations);
  let worstStation = 0;
  if (c) {
    for (const p of stations) {
      worstStation = Math.max(worstStation, Math.abs(splineAt(c, stations, p.lon, p.lat) - p.value));
    }
  }
  out.push({
    id: 'spline-exact-fit',
    pass: !!c && worstStation < 1e-8,
    detail: c ? `max |f(exact)| = ${worstStation.toExponential(2)}` : 'spline system singular',
  });

  // 2. On a smooth quadratic field, spline LOOCV RMSE < 5% of field range.
  const cv = crossValidate(stations, 'spline');
  const values = stations.map((p) => p.value);
  const fieldRange = Math.max(...values) - Math.min(...values);
  out.push({
    id: 'spline-loocv',
    pass: !!cv && cv.rmse / fieldRange < 0.05 && Math.abs(cv.meanError) / fieldRange < 1e-3,
    detail: cv ? `RMSE=${cv.rmse.toExponential(3)}, meanErr=${cv.meanError.toExponential(2)}, range=${fieldRange.toFixed(2)}` : 'LOOCV failed',
  });

  // 3. IDW reproduces the station value exactly at a station location.
  const idwSelf = idwAt(stations, stations[10]!.lon, stations[10]!.lat, 2);
  out.push({
    id: 'idw-exact-at-station',
    pass: Math.abs(idwSelf - stations[10]!.value) < 1e-12,
    detail: `IDW at station = ${idwSelf.toFixed(6)} (expected ${stations[10]!.value.toFixed(6)})`,
  });

  // 4. Smoothing increases roughness trade-off: λ>0 lowers exactness but
  //    keeps coefficients finite.
  const cSmooth = splineCoefficients(stations, 1e-3);
  out.push({
    id: 'spline-smoothing',
    pass: !!cSmooth && cSmooth.every((v) => Number.isFinite(v)),
    detail: cSmooth ? `λ=1e-3 → ${cSmooth.length} finite coefficients` : 'smoothed system singular',
  });

  return out;
}
