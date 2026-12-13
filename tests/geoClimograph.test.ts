import { describe, expect, it } from 'vitest';
import {
  parseClimateCsv,
  runClimographBenchmarks,
  summarizeClimate,
  type ClimateMonth,
} from '../packages/plugins/src/builtin/geo/climograph/kernel';

const uniform = (temps: number[], precip: number[]): ClimateMonth[] =>
  temps.map((temp, i) => ({ month: i + 1, temp, precip: precip[i] ?? 0 }));

describe('geo-climograph · parser', () => {
  it('parses a header CSV and names the station', () => {
    const st = parseClimateCsv(
      '# station: Testville\nmonth,temp,precip\n1,5,50\n2,6,60\n3,9,70\n4,11,80\n5,15,90\n6,18,100',
    );
    expect(st).not.toBeNull();
    expect(st!.station).toBe('Testville');
    expect(st!.months).toHaveLength(6);
    expect(st!.months[0]).toEqual({ month: 1, temp: 5, precip: 50 });
  });

  it('rejects too-few months and clamps negative rain', () => {
    expect(parseClimateCsv('month,temp,precip\n1,5,50\n2,6,60')).toBeNull();
    const st = parseClimateCsv('month,temp,precip\n1,5,-9\n2,6,60\n3,9,70\n4,11,80\n5,15,90\n6,18,100');
    expect(st!.months[0]!.precip).toBe(0);
  });
});

describe('geo-climograph · summary', () => {
  it('annual temp is the mean and range = warmest − coldest', () => {
    const s = summarizeClimate(uniform([0, 10, 20, 30], [10, 20, 30, 40]));
    expect(s.annualTemp).toBeCloseTo(15, 12);
    expect(s.range).toBeCloseTo(30, 12);
    expect(s.annualPrecip).toBeCloseTo(100, 12);
  });
});

describe('geo-climograph · validation benchmarks', () => {
  it('all four benchmarks pass', () => {
    const out = runClimographBenchmarks();
    expect(out).toHaveLength(4);
    for (const b of out) expect(b.pass, `${b.id}: ${b.detail}`).toBe(true);
  });
});
