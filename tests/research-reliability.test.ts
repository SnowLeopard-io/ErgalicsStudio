import { describe, expect, it } from 'vitest';
import {
  gammaFunction,
  weibullB10,
  weibullCdf,
  weibullFitMLE,
  weibullFitRegression,
  weibullHazard,
  weibullMtbf,
  weibullReliability,
} from '../packages/plugins/src/builtin/shared/reliability';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import { sampleTable } from '../packages/plugins/src/builtin/shared/researchPlugin';

/** Deterministic Weibull sample: R(t) = exp(-(t/eta)^beta) inverted by inversion. */
function weibullSample(n: number, beta: number, eta: number): number[] {
  const out: number[] = [];
  let state = 987654321;
  const rnd = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let i = 0; i < n; i += 1) {
    const u = Math.min(1 - 1e-12, Math.max(1e-12, rnd()));
    out.push(eta * (-Math.log(u)) ** (1 / beta));
  }
  return out.sort((a, b) => a - b);
}

describe('reliability', () => {
  it('the MLE recovers the parameters of a Weibull sample', () => {
    const life = weibullSample(400, 2, 100);
    const fit = weibullFitMLE(life);
    expect(fit.converged).toBe(true);
    expect(fit.beta).toBeCloseTo(2, 0);
    // Sampling error at n = 400 is about 1 % of the scale.
    expect(Math.abs(fit.eta - 100)).toBeLessThan(10);
    expect(fit.n).toBe(400);
  });

  it('the regression estimator also recovers the parameters', () => {
    const life = weibullSample(400, 1.5, 80);
    const fit = weibullFitRegression(life);
    expect(fit.beta).toBeCloseTo(1.5, 0);
    expect(Math.abs(fit.eta - 80)).toBeLessThan(10);
  });

  it('the MLE reports an interval that widens with the confidence level', () => {
    const life = weibullSample(120, 2, 100);
    const narrow = weibullFitMLE(life, 0.8);
    const wide = weibullFitMLE(life, 0.99);
    expect(wide.betaCiUpper - wide.betaCiLower)
      .toBeGreaterThan(narrow.betaCiUpper - narrow.betaCiLower);
  });

  it('the reliability functions agree with the definition', () => {
    expect(weibullReliability(0, 2, 100)).toBe(1);
    expect(weibullReliability(100, 2, 100)).toBeCloseTo(Math.exp(-1), 6);
    expect(weibullCdf(100, 2, 100)).toBeCloseTo(1 - Math.exp(-1), 6);
    expect(weibullHazard(100, 2, 100)).toBeCloseTo(2 / 100, 6);
  });

  it('the MTTF and the B10 life follow the Weibull definition', () => {
    // η·Γ(1 + 1/β) with η = 100, β = 2 → 100·Γ(1.5) ≈ 88.07
    expect(weibullMtbf(2, 100)).toBeCloseTo(100 * gammaFunction(1.5), 6);
    expect(gammaFunction(1.5)).toBeCloseTo(0.8862, 3);
    // B10: the time at which R = 0.9 → η·(−ln 0.9)^(1/β)
    expect(weibullB10(2, 100)).toBeCloseTo(100 * (-Math.log(0.9)) ** 0.5, 6);
  });

  it('a degenerate sample does not crash the estimator', () => {
    const fit = weibullFitMLE([1, 2]);
    expect(fit.n).toBe(2);
    expect(Number.isNaN(fit.beta) || fit.converged).toBe(true);
  });
});

describe('reliability plugin', () => {
  const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.eng-reliability')!;

  it('reports the parameters with their uncertainty and the mission reliability', () => {
    const table = sampleTable(spec, 42);
    const out = spec.run({
      params: { method: 'mle', missionTime: 50, confidence: 0.95 },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    });
    const metric = (key: string) => out.metrics?.find((m) => m.key === key)?.value;
    expect(metric('shape_beta') as number).toBeGreaterThan(0);
    expect(metric('scale_eta') as number).toBeGreaterThan(0);
    expect(metric('shape_beta_ci_low') as number).toBeLessThan(metric('shape_beta') as number);
    expect(metric('reliability_at_mission') as number).toBeGreaterThan(0);
    expect(metric('reliability_at_mission') as number).toBeLessThanOrEqual(1);
    expect(metric('failure_prob_mission') as number).toBeGreaterThanOrEqual(0);
  });

  it('the estimator choice changes the parameters', () => {
    const table = sampleTable(spec, 42);
    const run = (method: string) => spec.run({
      params: { method, missionTime: 50, confidence: 0.95 },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    }).metrics?.find((m) => m.key === 'shape_beta')?.value;
    expect(run('mle')).not.toBe(run('regression'));
  });

  it('the mission time changes the reliability', () => {
    const table = sampleTable(spec, 42);
    const run = (t: number) => spec.run({
      params: { method: 'mle', missionTime: t, confidence: 0.95 },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    }).metrics?.find((m) => m.key === 'reliability_at_mission')?.value;
    expect(run(10)).toBeGreaterThan(run(500));
  });
});
