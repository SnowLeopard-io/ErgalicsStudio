// ==========================================================================
// geo-climograph — climate diagram data model (pure, testable)
//
// Monthly normals parsing + a compact Köppen-style first-pass classification
// used by the classroom climatograph. Validation benchmarks check annual
// rainfall summation, Köppen group assignment on canonical station normals,
// and negative-rainfall rejection.
// ==========================================================================

import { parseDelimited } from '@ergalics/plugin-sdk/tools';

export interface ClimateMonth {
  month: number; // 1-12
  temp: number; // °C
  precip: number; // mm
}

export interface ClimateStation {
  station: string;
  months: ClimateMonth[];
}

const MONTH_KEYS = /^(month|月份|m)$/i;
const TEMP_KEYS = /^(temp|temperature|气温|气温℃|temp_c|tavg|t)$/i;
const PRCP_KEYS = /^(precip|precipitation|降水|降水量|prcp|p|rain)$/i;

/** Parse a month/temp/precip CSV (header optional; `# station:` names it). */
export function parseClimateCsv(text: string): ClimateStation | null {
  let station = '';
  const st = /^#\s*station\s*[:=]\s*(.+)$/im.exec(text);
  if (st) station = st[1]!.trim();

  const dataRows = parseDelimited(text);
  if (dataRows.length < 6) return null;

  let mCol = 0;
  let tCol = 1;
  let pCol = 2;
  let body = dataRows;
  const head = dataRows[0]!.map((c) => c.toLowerCase());
  const headerHit = head.some((c) => MONTH_KEYS.test(c) || TEMP_KEYS.test(c) || PRCP_KEYS.test(c));
  if (headerHit) {
    const findCol = (re: RegExp, fallback: number): number => {
      const i = head.findIndex((c) => re.test(c));
      return i >= 0 ? i : fallback;
    };
    mCol = findCol(MONTH_KEYS, 0);
    tCol = findCol(TEMP_KEYS, 1);
    pCol = findCol(PRCP_KEYS, 2);
    body = dataRows.slice(1);
  }

  const months: ClimateMonth[] = [];
  for (const row of body) {
    const month = Number(row[mCol]);
    const temp = Number(row[tCol]);
    const precip = Number(row[pCol]);
    if (!Number.isFinite(month) || !Number.isFinite(temp) || !Number.isFinite(precip)) continue;
    if (month < 1 || month > 12) continue;
    months.push({ month: Math.round(month), temp, precip: Math.max(0, precip) });
  }
  if (months.length < 6) return null;
  months.sort((a, b) => a.month - b.month);
  return { station, months };
}

export interface ClimateSummary {
  coldest: number;
  warmest: number;
  annualTemp: number;
  annualPrecip: number;
  range: number;
  /** Wet-season placement: 'summer' | 'winter' | 'year-round' | 'arid'. */
  regime: 'summer' | 'winter' | 'year-round' | 'arid';
  /** Köppen-style first guess from coldest-month / warmest-month temps. */
  group: 'A' | 'B' | 'C' | 'D' | 'E';
}

/**
 * Compact classroom Köppen-style reading. Group thresholds follow the
 * standard scheme (A >18 °C coldest month; B arid via precipitation;
 * E <10 °C warmest month; C vs D by the −3 °C coldest-month line).
 */
export function summarizeClimate(months: ClimateMonth[]): ClimateSummary {
  const temps = months.map((m) => m.temp);
  const precip = months.map((m) => m.precip);
  const coldest = Math.min(...temps);
  const warmest = Math.max(...temps);
  const annualTemp = temps.reduce((a, b) => a + b, 0) / temps.length;
  const annualPrecip = precip.reduce((a, b) => a + b, 0);

  const total = Math.max(annualPrecip, 1e-9);
  const winter = precip[11]! + precip[0]! + precip[1]!; // DJF
  const summer = precip[5]! + precip[6]! + precip[7]!; // JJA
  let regime: ClimateSummary['regime'] = 'year-round';
  if (annualPrecip < 250) regime = 'arid';
  else if (summer / total > 0.4) regime = 'summer';
  else if (winter / total > 0.4) regime = 'winter';

  let group: ClimateSummary['group'];
  if (coldest >= 18) group = 'A';
  else if (warmest < 10) group = 'E';
  else if (annualPrecip < 250) group = 'B';
  else if (coldest < -3) group = 'D';
  else group = 'C';

  return { coldest, warmest, annualTemp, annualPrecip, range: warmest - coldest, regime, group };
}

// ---- validation benchmarks --------------------------------------------------

export interface ClimographBenchmark {
  id: string;
  pass: boolean;
  detail: string;
}

/** A uniform 12-month normals series. */
function uniform(temps: number[], precip: number[]): ClimateMonth[] {
  return temps.map((temp, i) => ({ month: i + 1, temp, precip: precip[i] ?? 0 }));
}

export function runClimographBenchmarks(): ClimographBenchmark[] {
  const out: ClimographBenchmark[] = [];

  // 1. Annual rainfall is the exact arithmetic sum of monthly normals.
  const rain = [80, 60, 55, 40, 30, 20, 15, 20, 35, 60, 75, 90];
  const temps = Array(12).fill(15) as number[];
  const s = summarizeClimate(uniform(temps, rain));
  const expected = rain.reduce((a, b) => a + b, 0);
  out.push({
    id: 'annual-rain-sum',
    pass: Math.abs(s.annualPrecip - expected) < 1e-9,
    detail: `Σrain=${s.annualPrecip} (expected ${expected})`,
  });

  // 2. Köppen groups on canonical station normals:
  //    Singapore (A, ~27°C all year), Cairo (B, arid), London (C, mild winter),
  //    Moscow (D, cold winter), and a polar station (E, warmest <10°C).
  const singapore = summarizeClimate(uniform(Array(12).fill(27), [180, 160, ...Array(10).fill(170)]));
  const cairo = summarizeClimate(uniform([14, 16, 20, 25, 29, 33, 35, 34, 30, 25, 20, 15], Array(12).fill(1)));
  const london = summarizeClimate(uniform([5, 6, 9, 11, 15, 18, 20, 19, 16, 12, 8, 5], Array(12).fill(55)));
  const moscow = summarizeClimate(uniform([-8, -6, -1, 6, 13, 17, 19, 17, 11, 4, -2, -7], Array(12).fill(55)));
  const polar = summarizeClimate(uniform([-25, -24, -20, -12, -3, 4, 6, 4, -2, -12, -20, -24], Array(12).fill(20)));
  const groupOk =
    singapore.group === 'A' &&
    cairo.group === 'B' &&
    london.group === 'C' &&
    moscow.group === 'D' &&
    polar.group === 'E';
  out.push({
    id: 'koppen-groups',
    pass: groupOk,
    detail: `A=${singapore.group} B=${cairo.group} C=${london.group} D=${moscow.group} E=${polar.group}`,
  });

  // 3. Wet-season regime: northern summer peak vs Mediterranean winter peak.
  const mon = summarizeClimate(uniform(Array(12).fill(20), [10, 10, 15, 30, 60, 120, 140, 110, 50, 20, 10, 10]));
  const med = summarizeClimate(uniform(Array(12).fill(18), [90, 80, 60, 30, 15, 5, 2, 5, 20, 50, 80, 95]));
  out.push({
    id: 'wet-season-regime',
    pass: mon.regime === 'summer' && med.regime === 'winter',
    detail: `monsoon=${mon.regime}, mediterranean=${med.regime}`,
  });

  // 4. Parser clamps negative precipitation to zero.
  const parsed = parseClimateCsv('month,temp,precip\n1,10,-5\n2,11,20\n3,12,30\n4,13,40\n5,14,50\n6,15,60');
  const clamped = !!parsed && parsed.months[0]!.precip === 0;
  out.push({
    id: 'negative-precip-clamp',
    pass: clamped,
    detail: clamped ? 'negative precip → 0' : 'parser did not clamp negative precip',
  });

  return out;
}
