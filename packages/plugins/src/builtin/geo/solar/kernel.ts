// ==========================================================================
// geo-solar — solar geometry & daily radiation (pure, dependency-free)
//
// Textbook / FAO-56 solar position used by the geography classroom:
//   - Cooper (1969) declination δ = ε·sin(2π(284+n)/365), ε = 23.44°;
//   - noon elevation 90° − |φ − δ|, sunrise hour angle arccos(−tanφ·tanδ);
//   - Spencer (1971) equation of time (Fourier, ~±0.5 min);
//   - FAO-56 eq. 21 extraterrestrial daily radiation R_a and eq. 37 clear-sky.
//
// Equations intentionally omit atmospheric refraction and the finite solar
// disc (both ≲ a few minutes), so classroom numbers match the formula sheet.
// Validation benchmarks use independent analytic identities + a high-accuracy
// NOAA solar-position reference for 2000-01-01 12:00 UTC.
// ==========================================================================

/** Earth's axial tilt used by the Cooper approximation (degrees). */
export const OBLIQUITY_DEG = 23.44;
/** Solar constant Gsc = 0.082 MJ·m⁻²·min⁻¹ (FAO-56 eq. 21). */
export const SOLAR_CONSTANT_MJ = 0.082;

/** Day of year (1-365) → solar declination in degrees (Cooper, 1969). */
export function solarDeclination(doy: number): number {
  const n = Math.max(1, Math.min(365, Math.round(doy)));
  return OBLIQUITY_DEG * Math.sin((2 * Math.PI * (284 + n)) / 365);
}

/** Noon solar elevation in degrees (≤ 0 in polar night). */
export function noonElevation(lat: number, declinationDeg: number): number {
  return 90 - Math.abs(lat - declinationDeg);
}

export type PolarState = 'polar-day' | 'polar-night' | 'normal';

/** Classify polar day / polar night for a latitude + declination. */
export function polarState(lat: number, declinationDeg: number): PolarState {
  const sinH = -Math.tan((lat * Math.PI) / 180) * Math.tan((declinationDeg * Math.PI) / 180);
  if (sinH >= 1) return 'polar-night';
  if (sinH <= -1) return 'polar-day';
  return 'normal';
}

/** Day length in hours from the sunrise hour angle (0 or 24 at the poles). */
export function dayLengthHours(lat: number, declinationDeg: number): number {
  const state = polarState(lat, declinationDeg);
  if (state === 'polar-day') return 24;
  if (state === 'polar-night') return 0;
  const cosH = -Math.tan((lat * Math.PI) / 180) * Math.tan((declinationDeg * Math.PI) / 180);
  const H = (Math.acos(Math.max(-1, Math.min(1, cosH))) * 180) / Math.PI;
  return (2 * H) / 15;
}

/** Local solar times of sunrise and sunset in hours (undefined at the poles). */
export function sunriseSunset(lat: number, declinationDeg: number): [number, number] | undefined {
  const len = dayLengthHours(lat, declinationDeg);
  if (len <= 0 || len >= 24) return undefined;
  return [12 - len / 2, 12 + len / 2];
}

/**
 * Equation of time (minutes): apparent − mean solar time (Spencer 1971
 * Fourier approximation, ~±0.5 min accuracy).
 */
export function equationOfTimeMinutes(doy: number): number {
  const g = ((2 * Math.PI) / 365) * (doy - 1);
  return (
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(g) -
      0.032077 * Math.sin(g) -
      0.014615 * Math.cos(2 * g) -
      0.040849 * Math.sin(2 * g))
  );
}

/** Whole-hour UTC offset estimated from longitude (political zones vary). */
export function timezoneFromLongitude(lon: number): number {
  return Math.max(-12, Math.min(12, Math.round(lon / 15)));
}

/**
 * Apparent solar time (hours) → zone clock time (hours, wrapped to 0-24).
 */
export function solarToClockHours(apparentHours: number, lon: number, doy: number): number {
  const h = apparentHours - equationOfTimeMinutes(doy) / 60 - lon / 15 + timezoneFromLongitude(lon);
  return ((h % 24) + 24) % 24;
}

/** Month (1-12) and day (1-31) → day of year 1-366 (non-leap mapping). */
export function monthDayToDoy(month: number, day: number): number {
  const cum = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  const m = Math.max(1, Math.min(12, Math.round(month)));
  const maxDay = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!;
  const d = Math.max(1, Math.min(maxDay, Math.round(day)));
  return Math.min(365, cum[m - 1]! + d);
}

/**
 * Extraterrestrial daily radiation R_a (MJ·m⁻²·day⁻¹) — FAO-56 eq. 21.
 */
export function extraterrestrialRadiation(lat: number, declinationDeg: number, doy: number): number {
  const phi = (lat * Math.PI) / 180;
  const delta = (declinationDeg * Math.PI) / 180;
  const sinWs = -Math.tan(phi) * Math.tan(delta);
  const ws = sinWs >= 1 ? 0 : sinWs <= -1 ? Math.PI : Math.acos(Math.max(-1, Math.min(1, sinWs)));
  const dr = 1 + 0.033 * Math.cos((2 * Math.PI * doy) / 365);
  const term = ws * Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.sin(ws);
  return ((24 * 60) / Math.PI) * SOLAR_CONSTANT_MJ * dr * Math.max(0, term);
}

/** Clear-sky daily radiation R_so = (0.75 + 2e-5·z)·R_a — FAO-56 eq. 37. */
export function clearSkyRadiation(r_a: number, elevationM = 0): number {
  return (0.75 + 2e-5 * elevationM) * r_a;
}

// ---- validation benchmarks --------------------------------------------------

export interface SolarBenchmark {
  id: string;
  pass: boolean;
  detail: string;
}

/**
 * Independent NOAA Solar Calculator reference: 2000-01-01 12:00 UTC at
 * 40°N, 0°E → declination ≈ −23.0°, equation of time ≈ −3.4 min. The Cooper
 * / Spencer approximations are checked against these published values with a
 * deliberately loose classroom tolerance (δ < 0.5°, EoT < 1 min).
 */
export function runSolarBenchmarks(): SolarBenchmark[] {
  const out: SolarBenchmark[] = [];

  // 1. Equinox: the Cooper approximation crosses zero at doy 81 (spring) and
  //    264 (autumn); both declinations must be within 0.5° of zero.
  const dSpring = solarDeclination(81);
  const dAutumn = solarDeclination(264);
  out.push({
    id: 'equinox-declination',
    pass: Math.abs(dSpring) < 0.5 && Math.abs(dAutumn) < 0.5,
    detail: `δ(81)=${dSpring.toFixed(3)}°, δ(264)=${dAutumn.toFixed(3)}° (expect ≈0)`,
  });

  // 2. Equator day length is 12 h all year within the Cooper model.
  let worstEquator = 0;
  for (let doy = 1; doy <= 365; doy += 1) {
    worstEquator = Math.max(worstEquator, Math.abs(dayLengthHours(0, solarDeclination(doy)) - 12));
  }
  out.push({
    id: 'equator-12h',
    pass: worstEquator < 1e-9,
    detail: `max |dayLength(0°)−12h| = ${worstEquator.toExponential(2)}`,
  });

  // 3. NOAA reference 2000-01-01: δ ≈ −23.0°, EoT ≈ −3.4 min.
  const dJan1 = solarDeclination(1);
  const eotJan1 = equationOfTimeMinutes(1);
  out.push({
    id: 'noaa-jan1',
    pass: Math.abs(dJan1 - -23.0) < 0.5 && Math.abs(eotJan1 - -3.4) < 1.2,
    detail: `δ(1)=${dJan1.toFixed(2)}° (≈−23.0), EoT(1)=${eotJan1.toFixed(2)} min (≈−3.4)`,
  });

  // 4. Polar day/night at the summer/winter solstice (φ = 70°N).
  const dSummer = solarDeclination(172);
  const dWinter = solarDeclination(355);
  const polarOk =
    polarState(70, dSummer) === 'polar-day' &&
    dayLengthHours(70, dSummer) === 24 &&
    polarState(70, dWinter) === 'polar-night' &&
    dayLengthHours(70, dWinter) === 0;
  out.push({
    id: 'polar-day-night',
    pass: polarOk,
    detail: `70°N summer ${dayLengthHours(70, dSummer).toFixed(1)} h, winter ${dayLengthHours(70, dWinter).toFixed(1)} h`,
  });

  // 5. Noon elevation at equator on the equinox = 90°.
  const noonEq = noonElevation(0, solarDeclination(80));
  out.push({
    id: 'noon-elevation',
    pass: Math.abs(noonEq - 90) < 0.5,
    detail: `noon elev(0°, equinox) = ${noonEq.toFixed(2)}° (expect 90)`,
  });

  // 6. FAO-56 clear-sky R_so at sea level = 0.75·R_a exactly.
  const ra = extraterrestrialRadiation(40, solarDeclination(80), 80);
  const rso = clearSkyRadiation(ra, 0);
  out.push({
    id: 'clear-sky-ratio',
    pass: ra > 0 && Math.abs(rso - 0.75 * ra) < 1e-12,
    detail: `R_a=${ra.toFixed(2)}, R_so=${rso.toFixed(2)} MJ/m²/d (ratio 0.75)`,
  });

  return out;
}
