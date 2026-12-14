import { describe, expect, it } from 'vitest';
import {
  distributionStats,
  reproducibilityCheck,
  trainingDiagnostics,
  createMlp,
  makeDataset,
  type MlpConfig,
} from '../packages/plugins/src/builtin/cs/neuralviz/kernel';

const config: MlpConfig = { sizes: [2, 8, 1], activation: 'tanh', seed: 42 };
const opts = { epochs: 200, learningRate: 0.3 };

describe('cs-neuralviz · fixed-seed reproducibility', () => {
  it('reproduces loss curves, accuracy and weights point-for-point', () => {
    const data = makeDataset('xor', 80, 7);
    const report = reproducibilityCheck(config, data, opts);
    expect(report.passed, report.detail).toBe(true);
    expect(report.maxPointwiseLossDiff).toBe(0);
    expect(report.weightsEqual).toBe(true);
  });

  it('detects a different seed', () => {
    const data = makeDataset('xor', 80, 7);
    const report = reproducibilityCheck(config, data, opts, 1, 2);
    expect(report.passed).toBe(false);
    expect(report.weightsEqual).toBe(false);
  });
});

describe('cs-neuralviz · gradient and activation diagnostics', () => {
  it('reports a decreasing loss and a positive gradient norm', () => {
    const net = createMlp(config);
    const data = makeDataset('xor', 80, 7);
    const diag = trainingDiagnostics(net, data, opts);
    expect(diag.passed, diag.detail).toBe(true);
    expect(diag.lossDecreased).toBe(true);
    expect(diag.gradientNorm).toBeGreaterThan(0);
    expect(diag.activationStats.count).toBeGreaterThan(0);
  });

  it('computes distribution statistics correctly on a known sample', () => {
    const s = distributionStats([0, 0, 2, 4]);
    expect(s.count).toBe(4);
    expect(s.mean).toBeCloseTo(1.5, 12);
    expect(s.min).toBe(0);
    expect(s.max).toBe(4);
    expect(s.deadFraction).toBeCloseTo(0.5, 12);
  });

  it('handles an empty distribution', () => {
    expect(distributionStats([]).count).toBe(0);
  });
});
