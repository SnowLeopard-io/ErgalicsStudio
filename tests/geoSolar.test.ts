import { describe, expect, it } from 'vitest';
import {
  SOLAR_CONSTANT_MJ,
  clearSkyRadiation,
  dayLengthHours,
  equationOfTimeMinutes,
  extraterrestrialRadiation,
  noonElevation,
  polarState,
  runSolarBenchmarks,
  solarDeclination,
  solarToClockHours,
  timezoneFromLongitude,
} from '../packages/plugins/src/builtin/geo/solar/kernel';

describe('geo-solar · geometry identities', () => {
  it('declination peaks near the solstices and crosses zero near the equinoxes', () => {
    expect(solarDeclination(172)).toBeGreaterThan(23);
    expect(solarDeclination(355)).toBeLessThan(-23);
    expect(Math.abs(solarDeclination(80))).toBeLessThan(0.5);
  });

  it('noon elevation = 90 − |lat − decl|', () => {
    expect(noonElevation(40, 20)).toBeCloseTo(70, 12);
    expect(noonElevation(-30, 20)).toBeCloseTo(40, 12);
  });

  it('day length complements between ±latitude at the same declination', () => {
    const d = solarDeclination(80);
    expect(dayLengthHours(45, d) + dayLengthHours(-45, d)).toBeCloseTo(24, 9);
  });

  it('equation of time has the published sign extremes', () => {
    expect(equationOfTimeMinutes(45)).toBeLessThan(-10); // mid-Feb minimum ≈ −14
    expect(equationOfTimeMinutes(308)).toBeGreaterThan(12); // early-Nov maximum ≈ +16
  });

  it('clock conversion wraps into [0,24) and respects the longitude offset', () => {
    expect(timezoneFromLongitude(116)).toBe(8); // Beijing
    const h = solarToClockHours(12, 0, 1);
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThan(24);
  });
});

describe('geo-solar · radiation', () => {
  it('solar constant equals the FAO-56 value', () => {
    expect(SOLAR_CONSTANT_MJ).toBe(0.082);
  });

  it('clear-sky radiation scales with elevation', () => {
    const ra = extraterrestrialRadiation(40, solarDeclination(80), 80);
    expect(ra).toBeGreaterThan(0);
    expect(clearSkyRadiation(ra, 0)).toBeCloseTo(0.75 * ra, 12);
    expect(clearSkyRadiation(ra, 1000)).toBeCloseTo(0.77 * ra, 12);
  });
});

describe('geo-solar · validation benchmarks', () => {
  it('all six benchmarks pass', () => {
    const out = runSolarBenchmarks();
    expect(out).toHaveLength(6);
    for (const b of out) expect(b.pass, `${b.id}: ${b.detail}`).toBe(true);
  });

  it('benchmark ids are unique', () => {
    const ids = runSolarBenchmarks().map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('geo-solar · polar states', () => {
  it('70°N is polar-day at June solstice and polar-night at December solstice', () => {
    expect(polarState(70, solarDeclination(172))).toBe('polar-day');
    expect(polarState(70, solarDeclination(355))).toBe('polar-night');
  });
});
