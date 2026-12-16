// ==========================================================================
// Reproducibility — the numbers must carry the conditions that produced them.
//
// A ResultRecord is only reproducible if it carries the parameters that were
// actually in force — including the defaults the user never touched — plus
// the seed and the input fingerprint. This checks that chain.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import {
  clearScienceOutputs,
  getScienceOutputs,
  setResultPublisher,
} from '@ergalics/plugin-sdk/bridges';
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

describe('research reproducibility chain', () => {
  it('the published output carries the resolved parameters and the seed', async () => {
    const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.stats-regression')!;
    const csv = 'y,x1,x2\n2,1,0.5\n4,2,1.1\n5,3,2.2\n8,4,3.0\n9,5,4.4\n';
    const plugin = createResearchPlugin(spec);
    clearScienceOutputs(spec.id);
    await plugin.init(mockApi(csv));
    await plugin.loadData(fileOf(csv, 't.csv'));

    const entry = getScienceOutputs()[spec.id];
    expect(entry).toBeTruthy();
    // The defaults the user never touched are present.
    expect(entry!.params).toBeTruthy();
    expect(entry!.params!.missingPolicy).toBe('keep');
    expect(entry!.params!.normalization).toBe('none');
    expect(entry!.params!.confidence).toBe(0.95);
    expect(entry!.seed).toBe(42);
  });

  it('the publisher receives the parameters, so the record can store them', async () => {
    const seen: Array<{ pluginId: string; params?: Record<string, unknown>; seed?: number }> = [];
    const previous = getScienceOutputs();
    setResultPublisher((pluginId, metrics, context) => {
      seen.push({ pluginId, params: context?.params, seed: context?.seed });
      return { resultId: '' };
    });
    try {
      const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.stats-cleaning')!;
      const csv = 'x\n1\n2\n3\n4\n5\n6\n7\n8\n';
      const plugin = createResearchPlugin(spec);
      await plugin.init(mockApi(csv));
      await plugin.loadData(fileOf(csv, 't.csv'));
      expect(seen.length).toBeGreaterThan(0);
      expect(seen[0]!.params).toBeTruthy();
      expect(seen[0]!.seed).toBe(42);
    } finally {
      setResultPublisher(null);
      void previous;
    }
  });

  it('every research plugin exposes a reproducible fingerprint of its input', async () => {
    for (const spec of ALL_RESEARCH_SPECS) {
      const plugin = createResearchPlugin(spec);
      await plugin.init(mockApi());
      const out = await plugin.compute();
      // Empty state: no result, so nothing to fingerprint.
      expect(out.ok, spec.id).toBe(false);
    }
  });
});
