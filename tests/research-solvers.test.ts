import { describe, expect, it } from 'vitest';
import {
  bisectTracked,
  bracketAndBisect,
  gradientDescentTracked,
  newtonTracked,
  rk4Tracked,
} from '../packages/plugins/src/builtin/shared/solvers';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import { sampleTable } from '../packages/plugins/src/builtin/shared/researchPlugin';

describe('tracked solvers', () => {
  it('gradient descent reports convergence, iterations and the final norm', () => {
    const out = gradientDescentTracked((w) => [2 * (w[0]! - 3)], [0], 0.2, {
      maxIterations: 500,
      tolerance: 1e-8,
      stepMode: 'plain',
    });
    expect(out.converged).toBe(true);
    expect(out.iterations).toBeGreaterThan(0);
    expect(out.finalNorm).toBeLessThanOrEqual(out.tolerance);
    expect(out.value[0]).toBeCloseTo(3, 4);
  });

  it('a tight iteration limit is reported as not converged', () => {
    const out = gradientDescentTracked((w) => [2 * (w[0]! - 3)], [0], 0.01, {
      maxIterations: 3,
      tolerance: 1e-12,
      stepMode: 'plain',
    });
    expect(out.converged).toBe(false);
    expect(out.reason).toBe('max-iterations');
    expect(out.iterations).toBe(3);
  });

  it('a diverging gradient is reported, not silently returned', () => {
    const out = gradientDescentTracked(() => [NaN], [0], 0.1, { maxIterations: 10 });
    expect(out.converged).toBe(false);
    expect(out.reason).toBe('diverged');
  });

  it('the normalised step mode still converges', () => {
    const out = gradientDescentTracked((w) => [2 * (w[0]! - 3)], [0], 0.3, {
      maxIterations: 500,
      tolerance: 1e-8,
      stepMode: 'normalized',
    });
    expect(out.converged).toBe(true);
    expect(out.value[0]).toBeCloseTo(3, 3);
  });

  it('bisection reports its bracket and residual', () => {
    const out = bisectTracked((x) => x * x - 2, 0, 2, { maxIterations: 100, tolerance: 1e-12 });
    expect(out.converged).toBe(true);
    expect(out.value).toBeCloseTo(Math.SQRT2, 8);
  });

  it('bisection refuses a bracket without a sign change', () => {
    const out = bisectTracked((x) => x * x + 1, -1, 1);
    expect(out.converged).toBe(false);
    expect(out.reason).toBe('no-bracket');
  });

  it('the bracket scan finds a root inside an interval without a sign change at the ends', () => {
    // An upward parabola with two roots inside [0, 10]: the ends have the
    // same sign, so a naive bisection over the whole interval fails.
    const out = bracketAndBisect((x) => (x - 3) * (x - 7), 0, 10, { tolerance: 1e-10 });
    expect(out.converged).toBe(true);
    expect(out.value).toBeGreaterThanOrEqual(2.9);
    expect(out.value).toBeLessThanOrEqual(7.1);
  });

  it('Newton converges and reports the residual', () => {
    const out = newtonTracked((x) => x * x - 2, (x) => 2 * x, 1, { tolerance: 1e-12 });
    expect(out.converged).toBe(true);
    expect(out.value).toBeCloseTo(Math.SQRT2, 8);
  });

  it('RK4 detects a divergent step', () => {
    const out = rk4Tracked(() => [Infinity], 0, [1], 0.1, 10);
    expect(out.converged).toBe(false);
    expect(out.reason).toBe('diverged');
  });
});

describe('optimisation plugin', () => {
  const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.math-optimisation')!;

  it('reports a real root and the convergence state', () => {
    const table = sampleTable(spec, 42);
    const out = spec.run({
      params: { a: 2, b: -4, c: 1.5, learningRate: 0.1, maxIterations: 200, tolerance: 1e-8, stepMode: 'plain', method: 'bisection' },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    });
    const metric = (key: string) => out.metrics?.find((m) => m.key === key)?.value;
    expect(metric('root')).toBeTypeOf('number');
    expect(Number.isFinite(metric('root') as number)).toBe(true);
    expect(metric('root_residual') as number).toBeLessThan(1e-4);
    expect(metric('converged')).toBe(1);
    expect(metric('descent_iterations') as number).toBeGreaterThan(0);
  });

  it('the iteration limit changes the answer when it is too small', () => {
    const table = sampleTable(spec, 42);
    const run = (maxIterations: number) => spec.run({
      params: { a: 2, b: -4, c: 1.5, learningRate: 0.1, maxIterations, tolerance: 1e-8, stepMode: 'plain', method: 'bisection' },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    }).metrics?.find((m) => m.key === 'min_error')?.value;
    expect(run(2)).toBeGreaterThan(run(200));
  });

  it('warns when the descent does not converge', () => {
    const table = sampleTable(spec, 42);
    const out = spec.run({
      params: { a: 2, b: -4, c: 1.5, learningRate: 0.001, maxIterations: 5, tolerance: 1e-12, stepMode: 'plain', method: 'bisection' },
      header: table.header,
      rows: table.rows,
      seed: 42,
      zh: false,
    });
    expect(out.warnings?.length).toBeGreaterThan(0);
    expect(out.metrics?.find((m) => m.key === 'converged')?.value).toBe(0);
  });
});
