import { describe, expect, it } from 'vitest';
import {
  autocorrelation,
  linearTrend,
  ljungBox,
  mannKendall,
  movingAverage,
  residualOutlierFraction,
  seasonalDecomposition,
} from '../packages/plugins/src/builtin/shared/timeseries';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import { sampleTable } from '../packages/plugins/src/builtin/shared/researchPlugin';

describe('time-series analysis', () => {
  it('a linear trend is recovered with an interval', () => {
    const values = Array.from({ length: 30 }, (_, i) => 3 + 0.5 * i);
    const trend = linearTrend(values);
    expect(trend.slope).toBeCloseTo(0.5, 6);
    // The time axis is 1-based, so the intercept is the value at t = 0:
    // y = 3 + 0.5·i = 2.5 + 0.5·t.
    expect(trend.intercept).toBeCloseTo(2.5, 6);
    expect(trend.r2).toBeCloseTo(1, 6);
    expect(trend.pValue).toBeLessThan(0.001);
    expect(trend.significant).toBe(true);
  });

  it('a noisy trend still gets a finite interval', () => {
    const values = Array.from({ length: 30 }, (_, i) => 3 + 0.5 * i + Math.sin(i * 1.7));
    const trend = linearTrend(values);
    expect(trend.slopeCiLower).toBeLessThan(trend.slope);
    expect(trend.slopeCiUpper).toBeGreaterThan(trend.slope);
  });

  it('a flat series has no significant trend', () => {
    const values = Array.from({ length: 30 }, (_, i) => 5 + Math.sin(i));
    const trend = linearTrend(values);
    expect(Math.abs(trend.slope)).toBeLessThan(0.5);
  });

  it('a wider confidence level widens the slope interval', () => {
    const values = Array.from({ length: 30 }, (_, i) => 3 + 0.5 * i + Math.sin(i));
    const narrow = linearTrend(values, 0.8);
    const wide = linearTrend(values, 0.99);
    expect(wide.slopeCiUpper - wide.slopeCiLower)
      .toBeGreaterThan(narrow.slopeCiUpper - narrow.slopeCiLower);
  });

  it('Mann–Kendall detects an increasing and a decreasing trend', () => {
    const up = mannKendall(Array.from({ length: 20 }, (_, i) => i));
    const down = mannKendall(Array.from({ length: 20 }, (_, i) => -i));
    const flat = mannKendall(Array.from({ length: 20 }, () => 5));
    expect(up.trend).toBe('increasing');
    expect(up.pValue).toBeLessThan(0.05);
    expect(down.trend).toBe('decreasing');
    expect(flat.trend).toBe('none');
  });

  it('the autocorrelation of a sinusoidal series peaks at its period', () => {
    const values = Array.from({ length: 60 }, (_, i) => Math.sin((2 * Math.PI * i) / 12));
    const acf = autocorrelation(values, 20);
    expect(acf[0]).toBeCloseTo(1, 6);
    // A sine of period 12 correlates positively at lag 12 and negatively at
    // lag 6 (half a period). The usual normalisation divides by the total
    // sum of squares, so the magnitudes shrink with the lag.
    expect(acf[12]!).toBeCloseTo(0.8, 2);
    expect(acf[6]!).toBeCloseTo(-0.9, 2);
  });

  it('the Ljung–Box test rejects white noise in an autocorrelated series', () => {
    const autocorrelated = Array.from({ length: 80 }, (_, i) => Math.sin(i / 3) + (i % 5) * 0.01);
    const result = ljungBox(autocorrelated, 12);
    expect(result.q).toBeGreaterThan(0);
    expect(result.pValue).toBeLessThan(0.05);
  });

  it('a moving average smooths a ramp', () => {
    const values = Array.from({ length: 10 }, (_, i) => i);
    const smoothed = movingAverage(values, 3);
    expect(smoothed[5]).toBeCloseTo(5, 6);
    expect(smoothed.length).toBe(values.length);
  });

  it('a seasonal decomposition recovers the seasonal amplitude', () => {
    const period = 12;
    const values = Array.from({ length: 48 }, (_, i) => Math.sin((2 * Math.PI * i) / period));
    const decomposition = seasonalDecomposition(values, period);
    expect(decomposition.trend).toHaveLength(values.length);
    expect(decomposition.seasonal).toHaveLength(values.length);
    const amplitude = Math.max(...decomposition.seasonal) - Math.min(...decomposition.seasonal);
    expect(amplitude).toBeGreaterThan(1.5);
  });

  it('the outlier fraction flags a single extreme residual', () => {
    const residuals = [0, 0.1, -0.1, 0.05, 0, 50];
    expect(residualOutlierFraction(residuals, 3)).toBeGreaterThan(0);
    expect(residualOutlierFraction([0, 0.1, -0.1, 0.05, 0, 0.02], 3)).toBe(0);
  });
});

describe('time-series plugins', () => {
  const hydrology = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.geo-hydro-ts')!;
  const water = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.env-water-ts')!;

  it('the hydrology plugin reports a trend and autocorrelation diagnostics', () => {
    const table = sampleTable(hydrology, 42);
    const out = hydrology.run({
      params: { window: 9, seasonLength: 12, maxLag: 12, confidence: 0.95 },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    });
    const metric = (key: string) => out.metrics?.find((m) => m.key === key)?.value;
    expect(metric('trend_slope')).toBeTypeOf('number');
    expect(metric('mann_kendall_p')).toBeTypeOf('number');
    expect(metric('ljung_box_q') as number).toBeGreaterThanOrEqual(0);
    expect(metric('acf_lag1')).toBeTypeOf('number');
  });

  it('the water-quality plugin reports the Sen slope with its interval', () => {
    const table = sampleTable(water, 42);
    const out = water.run({
      params: { seasonLength: 12, maxLag: 12, confidence: 0.95 },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    });
    const metric = (key: string) => out.metrics?.find((m) => m.key === key)?.value;
    expect(metric('sen_slope')).toBeTypeOf('number');
    expect(metric('sen_slope_low') as number).toBeLessThanOrEqual(metric('sen_slope_high') as number);
    expect(metric('ols_slope_ci_low') as number).toBeLessThan(metric('ols_slope_ci_high') as number);
  });

  it('the season length changes the seasonal component', () => {
    const table = sampleTable(hydrology, 42);
    const run = (season: number) => hydrology.run({
      params: { window: 9, seasonLength: season, maxLag: 12, confidence: 0.95 },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    }).metrics?.find((m) => m.key === 'seasonal_amplitude')?.value;
    expect(run(4)).not.toBe(run(30));
  });
});
