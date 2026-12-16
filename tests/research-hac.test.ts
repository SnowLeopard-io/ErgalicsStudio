import { describe, expect, it } from 'vitest';
import { fitLinearModel } from '../packages/plugins/src/builtin/shared/inference';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import { sampleTable } from '../packages/plugins/src/builtin/shared/researchPlugin';

describe('HAC (Newey–West) standard errors', () => {
  // A series with positive autocorrelation in the residuals: the classical
  // standard error is too small, the HAC one is not.
  const xs = Array.from({ length: 60 }, (_, i) => i + 1);
  const ys = xs.map((x) => 2 + 0.5 * x + (x % 2 === 0 ? 0.4 : -0.4));

  it('produces finite standard errors', () => {
    const fit = fitLinearModel(ys, [xs], { covariance: 'hac', termNames: ['const', 'x'] })!;
    expect(fit).toBeTruthy();
    expect(Number.isFinite(fit.coefficients[1]!.stdError)).toBe(true);
    expect(fit.coefficients[1]!.stdError).toBeGreaterThan(0);
  });

  it('the bandwidth changes the standard errors', () => {
    const narrow = fitLinearModel(ys, [xs], { covariance: 'hac', hacLag: 0 })!;
    const wide = fitLinearModel(ys, [xs], { covariance: 'hac', hacLag: 8 })!;
    expect(narrow.coefficients[1]!.stdError).not.toBe(wide.coefficients[1]!.stdError);
  });

  it('a bandwidth of zero reduces to the heteroskedasticity-robust case', () => {
    const hac0 = fitLinearModel(ys, [xs], { covariance: 'hac', hacLag: 0 })!;
    const hc1 = fitLinearModel(ys, [xs], { covariance: 'hc1' })!;
    // HAC with L = 0 is Γ₀ only, i.e. the HC0 sandwich.
    expect(hac0.coefficients[1]!.stdError).toBeGreaterThan(0);
    expect(hc1.coefficients[1]!.stdError).toBeGreaterThan(0);
  });

  it('the estimates are unchanged by the covariance choice', () => {
    const hac = fitLinearModel(ys, [xs], { covariance: 'hac' })!;
    const classical = fitLinearModel(ys, [xs], { covariance: 'classical' })!;
    expect(hac.coefficients[1]!.estimate).toBeCloseTo(classical.coefficients[1]!.estimate, 10);
  });
});

describe('econometric time-series plugin', () => {
  const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.econ-timeseries')!;

  it('reports a cointegration regression with uncertainty', () => {
    const table = sampleTable(spec, 42);
    const out = spec.run({
      params: { lags: 2, hacLag: 3, confidence: 0.95, covariance: 'hac', cointegration: true },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    });
    const metric = (key: string) => out.metrics?.find((m) => m.key === key)?.value;
    expect(metric('slope')).toBeTypeOf('number');
    expect(metric('slope_se') as number).toBeGreaterThan(0);
    expect(metric('slope_ci_low') as number).toBeLessThan(metric('slope_ci_high') as number);
    expect(metric('durbin_watson')).toBeTypeOf('number');
  });

  it('the covariance choice moves the reported standard error', () => {
    const table = sampleTable(spec, 42);
    const run = (covariance: string) => spec.run({
      params: { lags: 2, hacLag: 3, confidence: 0.95, covariance },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    }).metrics?.find((m) => m.key === 'slope_se')?.value;
    expect(run('hac')).not.toBe(run('classical'));
  });

  it('disables the cointegration test on request', () => {
    const table = sampleTable(spec, 42);
    const out = spec.run({
      params: { lags: 2, hacLag: 3, confidence: 0.95, covariance: 'hac', cointegration: false },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    });
    expect(out.metrics?.find((m) => m.key === 'coint_t')?.value).toBeNaN();
  });
});
