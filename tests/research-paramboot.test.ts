// ==========================================================================
// Paramboot — a percentile interval for every research plugin.
//
// The research shell re-runs a kernel on resampled rows to put an interval
// on its headline statistic. This checks that the interval exists, is
// reproducible from the seed, and is actually reported.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import type { PluginApi } from '@ergalics/plugin-sdk';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import { createResearchPlugin } from '../packages/plugins/src/builtin/shared/researchPlugin';

function mockApi(text = ''): PluginApi {
  return {
    locale: 'en-US',
    t: (k) => k,
    onLocaleChange: () => () => {},
    setStatus: () => {},
    reportGpuTime: () => {},
    reportDataScale: () => {},
    notify: () => {},
    log: () => {},
    readText: async () => text,
  } as unknown as PluginApi;
}

function fileOf(content: string, name: string): File {
  return new File([content], name, { type: 'text/csv' });
}

function csvOf(header: string[], rows: number[][]): string {
  return `${header.join(',')}\n${rows.map((r) => r.join(',')).join('\n')}\n`;
}

describe('paramboot interval', () => {
  it('publishes a lower and an upper bound for the headline metric', async () => {
    const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.stats-regression')!;
    const csv = csvOf(['y', 'x1', 'x2'], [
      [2, 1, 0.5], [4, 2, 1.1], [5, 3, 2.2], [8, 4, 3.0], [9, 5, 4.4],
      [11, 6, 5.1], [12, 7, 6.3], [14, 8, 7.0], [15, 9, 8.2], [17, 10, 9.1],
    ]);
    const plugin = createResearchPlugin(spec);
    await plugin.init(mockApi(csv));
    await plugin.loadData(fileOf(csv, 't.csv'));
    await plugin.updateParams({ bootReplicates: 50, bootConfidence: 0.95 });

    const out = await plugin.compute();
    const metrics = (out as { output?: { metrics?: Array<{ key: string; value: unknown }> } })
      .output?.metrics ?? [];
    const low = metrics.find((m) => m.key.endsWith('_ci_low'));
    const high = metrics.find((m) => m.key.endsWith('_ci_high'));
    expect(low).toBeTruthy();
    expect(high).toBeTruthy();
    expect(low!.value as number).toBeLessThan(high!.value as number);
    expect(metrics.find((m) => m.key === 'bootstrap_valid_replicates')?.value as number)
      .toBeGreaterThan(0);
  });

  it('is reproducible for a fixed seed and changes with the seed', async () => {
    const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.stats-cleaning')!;
    // The cleaning plugin flags outliers, so the sample needs one.
    const csv = csvOf(['x'], [...Array.from({ length: 29 }, (_, i) => [i + 1]), [500]]);
    const run = async (seed: number) => {
      const plugin = createResearchPlugin(spec);
      await plugin.init(mockApi(csv));
      await plugin.loadData(fileOf(csv, 't.csv'));
      await plugin.updateParams({ bootReplicates: 50, seed });
      const out = await plugin.compute();
      const metrics = (out as { output?: { metrics?: Array<{ key: string; value: unknown }> } })
        .output?.metrics ?? [];
      // The whole interval, not just one bound: a lower bound can sit at 0
      // for every seed while the upper bound still moves.
      return metrics
        .filter((m) => m.key.endsWith('_ci_low') || m.key.endsWith('_ci_high'))
        .map((m) => m.value);
    };
    expect(await run(42)).toEqual(await run(42));
    expect(await run(42)).not.toEqual(await run(7));
  });

  it('is off by default so the shared control never costs anything', async () => {
    const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.stats-cleaning')!;
    const csv = csvOf(['x'], Array.from({ length: 30 }, (_, i) => [i + 1]));
    const plugin = createResearchPlugin(spec);
    await plugin.init(mockApi(csv));
    await plugin.loadData(fileOf(csv, 't.csv'));
    const out = await plugin.compute();
    const metrics = (out as { output?: { metrics?: Array<{ key: string }> } }).output?.metrics ?? [];
    expect(metrics.some((m) => m.key.endsWith('_ci_low'))).toBe(false);
  });

  it('the replicate count is exposed on every plugin', async () => {
    for (const spec of ALL_RESEARCH_SPECS) {
      const plugin = createResearchPlugin(spec);
      await plugin.init(mockApi());
      const keys = new Set(plugin.getParams().map((p) => p.key));
      expect(keys.has('bootReplicates'), spec.id).toBe(true);
      expect(keys.has('bootConfidence'), spec.id).toBe(true);
    }
  });
});
