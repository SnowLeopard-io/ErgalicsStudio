import { describe, expect, it } from 'vitest';
import { reproduceInference } from '../../apps/studio/src/core/inference/reproduce';

describe('inference repro-lock runner', () => {
  const config = {
    chains: 2,
    warmup: 30,
    samples: 40,
    seed: 2026,
    algorithm: 'nuts' as const,
    targetAccept: 0.8,
  };
  const arrays = {
    y: Float64Array.from([1.02, 0.98, 1.11, 0.94, 1.05, 1.0, 0.97, 1.08, 1.01, 0.99]),
  };

  it('reproduces identical diagnostic metrics with the same seed', async () => {
    const a = await reproduceInference({ config, template: 'normal-mean', arrays });
    const b = await reproduceInference({ config, template: 'normal-mean', arrays });
    for (const key of ['rHatMax', 'essBulkMin', 'divergences', 'acceptRate', 'elpdWaic', 'elpdLoo'] as const) {
      expect(a[key], key).toBe(b[key]);
    }
  });

  it('emits the metric keys recorded by the Forge run', async () => {
    const metrics = await reproduceInference({ config, template: 'normal-mean', arrays });
    expect(metrics).toHaveProperty('rHatMax');
    expect(metrics).toHaveProperty('essBulkMin');
    expect(metrics).toHaveProperty('divergences');
    expect(metrics).toHaveProperty('acceptRate');
    expect(metrics).toHaveProperty('elpdWaic');
    expect(metrics).toHaveProperty('elpdLoo');
    expect(Number.isFinite(metrics.rHatMax)).toBe(true);
  });
});
