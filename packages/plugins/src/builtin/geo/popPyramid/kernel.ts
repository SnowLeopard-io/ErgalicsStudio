// ==========================================================================
// geo-pop-pyramid — population pyramid data model (pure, testable)
//
// Age/male/female CSV parsing + classroom demographic indicators:
// age-band shares, sex ratio, total dependency ratio and median age.
// Validation benchmarks check exact group-sum conservation, the dependency-
// ratio identity and median-age interpolation on a known distribution.
// ==========================================================================

import { parseDelimited } from '@ergalics/plugin-sdk/tools';

export interface PyramidRow {
  label: string;
  ageLo: number;
  ageHi: number; // Infinity for "95+"
  male: number;
  female: number;
}

export interface PyramidData {
  title: string;
  rows: PyramidRow[];
}

const AGE_RANGE = /^(\d+)\s*[-–—~到]\s*(\d+)$/;
const AGE_PLUS = /^(\d+)\s*\+$/;

export function parseAgeLabel(label: string): { lo: number; hi: number } | null {
  const s = label.trim();
  let m = AGE_RANGE.exec(s);
  if (m) return { lo: Number(m[1]), hi: Number(m[2]) };
  m = AGE_PLUS.exec(s);
  if (m) return { lo: Number(m[1]), hi: Infinity };
  const n = Number(s);
  if (Number.isFinite(n)) return { lo: n, hi: n + 4 };
  return null;
}

/** Parse an age/male/female CSV (header optional; `# station:` names it). */
export function parsePyramidCsv(text: string): PyramidData | null {
  let title = '';
  const st = /^#\s*(?:station|title|name)\s*[:=]\s*(.+)$/im.exec(text);
  if (st) title = st[1]!.trim();

  const dataRows = parseDelimited(text);
  if (dataRows.length < 3) return null;

  const head = dataRows[0]!.map((c) => c.toLowerCase());
  const isHeader = head.some((c) => /^(age|年龄|age_group|group)$/.test(c)) || /^male/.test(head[1] ?? '');
  const body = isHeader ? dataRows.slice(1) : dataRows;

  const out: PyramidRow[] = [];
  for (const row of body) {
    const label = row[0] ?? '';
    const male = Number(row[1]);
    const female = Number(row[2]);
    const ages = parseAgeLabel(label);
    if (!ages || !Number.isFinite(male) || !Number.isFinite(female)) continue;
    if (male < 0 || female < 0) continue;
    out.push({ label: label.trim(), ageLo: ages.lo, ageHi: ages.hi, male, female });
  }
  if (out.length < 3) return null;
  out.sort((a, b) => a.ageLo - b.ageLo);
  return { title, rows: out };
}

export type PyramidShape = 'expansive' | 'stable' | 'contractive';

export interface PyramidSummary {
  total: number;
  male: number;
  female: number;
  /** Overall sex ratio: males per 100 females. */
  sexRatio: number;
  youngPct: number; // 0-14
  workingPct: number; // 15-64
  oldPct: number; // 65+
  shape: PyramidShape;
}

/** Population in a band [lo, hi) using the parsed age ranges. */
function bandPop(rows: PyramidRow[], lo: number, hi: number): number {
  let sum = 0;
  for (const r of rows) {
    if (r.ageHi > lo && r.ageLo < hi) sum += r.male + r.female;
  }
  return sum;
}

/**
 * Classroom shape reading: expansive when the base is broad (young ≥ 25 %
 * and ≥ 2× the elderly), contractive when the top outweighs the base
 * (elderly ≥ young or young < 15 %), stable otherwise.
 */
export function summarizePyramid(rows: PyramidRow[]): PyramidSummary {
  let male = 0;
  let female = 0;
  for (const r of rows) {
    male += r.male;
    female += r.female;
  }
  const total = male + female || 1;
  const young = bandPop(rows, 0, 15);
  const working = bandPop(rows, 15, 65);
  const old = bandPop(rows, 65, Infinity);
  const youngPct = (young / total) * 100;
  const workingPct = (working / total) * 100;
  const oldPct = (old / total) * 100;

  let shape: PyramidShape;
  if (youngPct >= 25 && young >= 2 * old) shape = 'expansive';
  else if (old >= young * 1.1 || youngPct < 15) shape = 'contractive';
  else shape = 'stable';

  return {
    total,
    male,
    female,
    sexRatio: (male / (female || 1)) * 100,
    youngPct,
    workingPct,
    oldPct,
    shape,
  };
}

/**
 * Total dependency ratio = (0-14 + 65+) / (15-64) × 100. Returns Infinity
 * when there is no working-age population (division by zero).
 */
export function dependencyRatio(rows: PyramidRow[]): number {
  const dependents = bandPop(rows, 0, 15) + bandPop(rows, 65, Infinity);
  const working = bandPop(rows, 15, 65);
  return working > 0 ? (dependents / working) * 100 : Number.POSITIVE_INFINITY;
}

/**
 * Median age from grouped data by linear interpolation inside the band that
 * contains the 50th percentile. An open-ended top band ("95+") is assigned a
 * width of 5 years so the interpolation stays finite.
 */
export function medianAge(rows: PyramidRow[]): number | null {
  const sorted = [...rows].sort((a, b) => a.ageLo - b.ageLo);
  const total = sorted.reduce((s, r) => s + r.male + r.female, 0);
  if (total <= 0) return null;
  const half = total / 2;
  let cum = 0;
  for (const r of sorted) {
    const pop = r.male + r.female;
    if (cum + pop >= half && pop > 0) {
      const width = Number.isFinite(r.ageHi) ? r.ageHi - r.ageLo : 5;
      return r.ageLo + ((half - cum) / pop) * width;
    }
    cum += pop;
  }
  return sorted.length ? sorted[sorted.length - 1]!.ageLo : null;
}

// ---- validation benchmarks --------------------------------------------------

export interface PyramidBenchmark {
  id: string;
  pass: boolean;
  detail: string;
}

export function runPyramidBenchmarks(): PyramidBenchmark[] {
  const out: PyramidBenchmark[] = [];
  const rows: PyramidRow[] = [
    { label: '0-14', ageLo: 0, ageHi: 15, male: 300, female: 280 },
    { label: '15-64', ageLo: 15, ageHi: 65, male: 800, female: 780 },
    { label: '65+', ageLo: 65, ageHi: Infinity, male: 120, female: 140 },
  ];

  // 1. Group-sum conservation, shares sum to 100.
  const s = summarizePyramid(rows);
  const sumOk = s.total === 2420 && Math.abs(s.youngPct + s.workingPct + s.oldPct - 100) < 1e-9;
  out.push({
    id: 'group-sum-conservation',
    pass: sumOk,
    detail: `total=${s.total}, shares=${(s.youngPct + s.workingPct + s.oldPct).toFixed(9)}%`,
  });

  // 2. Dependency ratio identity: (580+260)/1580 × 100 = 53.1645569...
  const expectedDr = ((300 + 280 + 120 + 140) / (800 + 780)) * 100;
  const dr = dependencyRatio(rows);
  out.push({
    id: 'dependency-ratio',
    pass: Math.abs(dr - expectedDr) < 1e-9,
    detail: `DR=${dr.toFixed(6)} (expected ${expectedDr.toFixed(6)})`,
  });

  // 3. Median age: cumulative reaches 1210 inside the 15-64 band
  //    (580 young, then need 630 of 1580 working → 15 + (630/1580)*50).
  const expectedMedian = 15 + ((1210 - 580) / 1580) * 50;
  const med = medianAge(rows);
  out.push({
    id: 'median-age',
    pass: med !== null && Math.abs(med - expectedMedian) < 1e-9,
    detail: med !== null ? `median=${med.toFixed(4)} (expected ${expectedMedian.toFixed(4)})` : 'no population',
  });

  // 4. Sex ratio: males per 100 females.
  const expectedSr = ((300 + 800 + 120) / (280 + 780 + 140)) * 100;
  out.push({
    id: 'sex-ratio',
    pass: Math.abs(s.sexRatio - expectedSr) < 1e-9,
    detail: `sex ratio=${s.sexRatio.toFixed(4)} (expected ${expectedSr.toFixed(4)})`,
  });

  return out;
}
