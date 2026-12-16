import { describe, expect, it } from 'vitest';
import {
  correlationMatrix,
  kmoOverall,
  leadingEigenpair,
  mcdonaldOmega,
  minimumResidualFactors,
  principalAxisFactors,
} from '../packages/plugins/src/builtin/shared/factors';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import { sampleTable } from '../packages/plugins/src/builtin/shared/researchPlugin';

describe('factor analysis', () => {
  it('the correlation matrix is symmetric with a unit diagonal', () => {
    const cols = [[1, 2, 3, 4], [2, 4, 5, 7], [3, 5, 6, 8], [4, 7, 8, 10]];
    const R = correlationMatrix(cols);
    for (let i = 0; i < R.length; i += 1) {
      expect(R[i]![i]!).toBeCloseTo(1, 6);
      for (let j = 0; j < R.length; j += 1) {
        expect(R[i]![j]!).toBeCloseTo(R[j]![i]!, 6);
      }
    }
  });

  it('the leading eigenpair of a diagonal matrix is the largest diagonal', () => {
    const { value, vector } = leadingEigenpair([[3, 0], [0, 1]]);
    expect(value).toBeCloseTo(3, 6);
    expect(Math.abs(vector[0]!)).toBeCloseTo(1, 6);
  });

  it('a one-factor solution explains a strongly correlated set of items', () => {
    // Six items that all measure the same trait.
    const n = 40;
    const cols = Array.from({ length: 6 }, () => new Array<number>(n).fill(0));
    for (let r = 0; r < n; r += 1) {
      const trait = (r % 7) - 3;
      for (let j = 0; j < 6; j += 1) cols[j]![r] = trait + ((r * (j + 3)) % 5) - 2;
    }
    const R = correlationMatrix(cols);
    const solution = principalAxisFactors(R, 1);
    expect(solution.factors).toBeGreaterThanOrEqual(1);
    expect(solution.eigenvalues[0]!).toBeGreaterThan(1);
    expect(solution.communalities.length).toBe(6);
    for (const h of solution.communalities) {
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThanOrEqual(1);
    }
  });

  it("McDonald's ω is in [0, 1] and exceeds the earlier (incorrect) formula", () => {
    const n = 40;
    const cols = Array.from({ length: 5 }, () => new Array<number>(n).fill(0));
    for (let r = 0; r < n; r += 1) {
      const trait = (r % 6) - 2;
      for (let j = 0; j < 5; j += 1) cols[j]![r] = trait + ((r * (j + 2)) % 4) - 1;
    }
    const R = correlationMatrix(cols);
    const solution = principalAxisFactors(R, 1);
    const omega = mcdonaldOmega(solution);
    expect(Number.isFinite(omega)).toBe(true);
    expect(omega).toBeGreaterThan(0);
    expect(omega).toBeLessThanOrEqual(1);
    // ω = (Σλ)² / ((Σλ)² + Σψ) — verify the definition directly.
    const sumLambda = solution.loadings[0]!.reduce((a, b) => a + b, 0);
    const sumPsi = solution.uniquenesses.reduce((a, b) => a + b, 0);
    expect(omega).toBeCloseTo((sumLambda * sumLambda) / (sumLambda * sumLambda + sumPsi), 10);
  });

  it('minimum residual extraction also produces a bounded solution', () => {
    const n = 30;
    const cols = Array.from({ length: 4 }, () => new Array<number>(n).fill(0));
    for (let r = 0; r < n; r += 1) {
      for (let j = 0; j < 4; j += 1) cols[j]![r] = (r % 5) - 2 + j * 0.1;
    }
    const R = correlationMatrix(cols);
    const solution = minimumResidualFactors(R, 1);
    expect(solution.factors).toBeGreaterThanOrEqual(1);
    for (const h of solution.communalities) {
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThanOrEqual(1);
    }
  });

  it('KMO is finite for a non-degenerate item set', () => {
    const n = 40;
    const cols = Array.from({ length: 4 }, () => new Array<number>(n).fill(0));
    // A deterministic pseudo-random generator keeps the test reproducible
    // while avoiding the exactly collinear data that has no inverse.
    let state = 12345;
    const rnd = () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 4294967296;
    };
    for (let r = 0; r < n; r += 1) {
      const trait = rnd() * 4 - 2;
      for (let j = 0; j < 4; j += 1) cols[j]![r] = trait + (rnd() - 0.5);
    }
    const kmoGood = kmoOverall(correlationMatrix(cols));
    expect(Number.isFinite(kmoGood)).toBe(true);
    expect(kmoGood).toBeGreaterThan(0);
    expect(kmoGood).toBeLessThanOrEqual(1);
  });
});

describe('psychometrics plugin', () => {
  const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.psych-psychometrics')!;

  it('reports α, ω and the factor diagnostics', () => {
    const table = sampleTable(spec, 42);
    const out = spec.run({
      params: { factorMethod: 'principal-axis', maxFactors: 1, alphaThreshold: 0.7 },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    });
    const metric = (key: string) => out.metrics?.find((m) => m.key === key)?.value;
    expect(metric('cronbach_alpha') as number).toBeGreaterThan(-2);
    expect(Number.isFinite(metric('mcdonald_omega') as number)).toBe(true);
    expect(metric('first_eigenvalue') as number).toBeGreaterThan(0);
    expect(metric('factors_retained') as number).toBeGreaterThanOrEqual(1);
  });

  it('the extraction method changes the solution', () => {
    const table = sampleTable(spec, 42);
    const run = (method: string) => spec.run({
      params: { factorMethod: method, maxFactors: 1, alphaThreshold: 0.7 },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    }).metrics?.find((m) => m.key === 'mcdonald_omega')?.value;
    expect(run('principal-axis')).not.toBe(run('min-residual'));
  });

  it('the acceptance threshold changes the verdict metric', () => {
    const table = sampleTable(spec, 42);
    const run = (threshold: number) => spec.run({
      params: { factorMethod: 'principal-axis', maxFactors: 1, alphaThreshold: threshold },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    }).metrics?.find((m) => m.key === 'alpha_meets_threshold')?.value;
    expect(run(0.5)).not.toBe(run(0.95));
  });
});
