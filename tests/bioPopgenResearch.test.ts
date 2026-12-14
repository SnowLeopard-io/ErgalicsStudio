import { describe, expect, it } from 'vitest';
import {
  expectedHeterozygosity,
  fixationTimes,
  runPopgenResearchBenchmarks,
  trajectoryCI,
  wrightFisher,
} from '../packages/plugins/src/builtin/bio/popgen/popgen';

describe('bio-popgen · research diagnostics', () => {
  it('passes the embedded research battery (analytic drift vs Monte-Carlo)', () => {
    const checks = runPopgenResearchBenchmarks();
    expect(checks.length).toBe(5);
    for (const c of checks) expect(c.pass, `${c.key}: relErr=${c.relErr}`).toBe(true);
  });

  it('is reproducible for a fixed seed', () => {
    expect(runPopgenResearchBenchmarks(41)).toEqual(runPopgenResearchBenchmarks(41));
  });

  it('the closed-form heterozygosity decay has the exact neutral factor', () => {
    expect(expectedHeterozygosity(0.5, 100, 0)).toBeCloseTo(0.5, 12);
    expect(expectedHeterozygosity(0.5, 100, 1)).toBeCloseTo(0.5 * (1 - 1 / 200), 12);
    expect(expectedHeterozygosity(0.5, 100, 3)).toBeCloseTo(0.5 * (1 - 1 / 200) ** 3, 12);
    expect(expectedHeterozygosity(0, 100, 5)).toBe(0);
  });

  it('reads fixation times directly from paths', () => {
    const paths = [
      [0.5, 0.3, 1, 1],
      [0.5, 0.8, 0, 0],
      [0.5, 0.4, 0.2, 0.1],
    ];
    const r = fixationTimes(paths);
    expect(r.times).toEqual([2, 2]);
    expect(r.mean).toBe(2);
    expect(r.median).toBe(2);
    expect(r.fixedA).toBe(1);
    expect(r.lostA).toBe(1);
    expect(fixationTimes([]).mean).toBeNull();
  });

  it('agrees with the simulator’s own fixation-time statistic', () => {
    const wf = wrightFisher({ p0: 0.5, diploidN: 8, generations: 120, replicates: 30, selection: 0, dominance: 0.5, seed: 3 });
    expect(fixationTimes(wf.paths).mean).toBeCloseTo(wf.meanFixationTime!, 12);
  });

  it('trajectory CI is ordered, clipped and narrower with more replicates', () => {
    const wf = wrightFisher({ p0: 0.5, diploidN: 50, generations: 10, replicates: 60, selection: 0, dominance: 0.5, seed: 9 });
    const ci = trajectoryCI(wf.paths);
    expect(ci).toHaveLength(11);
    for (const c of ci) {
      expect(c.lo).toBeLessThanOrEqual(c.mean);
      expect(c.mean).toBeLessThanOrEqual(c.hi);
      expect(c.lo).toBeGreaterThanOrEqual(0);
      expect(c.hi).toBeLessThanOrEqual(1);
    }
    // All replicates share p₀ at generation 0 → zero variance; after drift
    // the cross-replicate band must widen.
    expect(ci[0]!.halfWidth).toBe(0);
    expect(ci[5]!.halfWidth).toBeGreaterThan(0);
    expect(trajectoryCI([])).toEqual([]);
  });
});
