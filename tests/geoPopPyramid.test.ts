import { describe, expect, it } from 'vitest';
import {
  dependencyRatio,
  medianAge,
  parseAgeLabel,
  parsePyramidCsv,
  runPyramidBenchmarks,
  summarizePyramid,
  type PyramidRow,
} from '../packages/plugins/src/builtin/geo/popPyramid/kernel';

describe('geo-pop-pyramid · parser', () => {
  it('parses age labels', () => {
    expect(parseAgeLabel('0-4')).toEqual({ lo: 0, hi: 4 });
    expect(parseAgeLabel('95+')).toEqual({ lo: 95, hi: Infinity });
    expect(parseAgeLabel('bad')).toBeNull();
  });

  it('rejects negative population and sorts by age', () => {
    const d = parsePyramidCsv('# title: Test\nage,male,female\n65+,120,140\n0-14,300,280\n15-64,800,780');
    expect(d!.title).toBe('Test');
    expect(d!.rows.map((r) => r.ageLo)).toEqual([0, 15, 65]);
    expect(parsePyramidCsv('age,male,female\n0-4,-1,5\n5-9,3,4\n10-14,3,4\n15-19,4,4')!.rows).toHaveLength(3);
  });
});

describe('geo-pop-pyramid · indicators', () => {
  const rows: PyramidRow[] = [
    { label: '0-14', ageLo: 0, ageHi: 15, male: 300, female: 280 },
    { label: '15-64', ageLo: 15, ageHi: 65, male: 800, female: 780 },
    { label: '65+', ageLo: 65, ageHi: Infinity, male: 120, female: 140 },
  ];

  it('dependency ratio and median age match hand calculations', () => {
    expect(dependencyRatio(rows)).toBeCloseTo((840 / 1580) * 100, 9);
    expect(medianAge(rows)).toBeCloseTo(15 + ((1210 - 580) / 1580) * 50, 9);
  });

  it('shares sum to 100% and shape is stable', () => {
    const s = summarizePyramid(rows);
    expect(s.youngPct + s.workingPct + s.oldPct).toBeCloseTo(100, 9);
    expect(s.shape).toBe('stable');
  });

  it('median age rejects an empty population', () => {
    expect(medianAge([])).toBeNull();
  });
});

describe('geo-pop-pyramid · validation benchmarks', () => {
  it('all four benchmarks pass', () => {
    const out = runPyramidBenchmarks();
    expect(out).toHaveLength(4);
    for (const b of out) expect(b.pass, `${b.id}: ${b.detail}`).toBe(true);
  });
});
