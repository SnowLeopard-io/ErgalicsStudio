// Built-in example loading computes a preview inside plugin.loadData(). That
// is machine-triggered and must not enter the compute timeline; a later
// user-triggered run on the same sample must be recorded normally.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearScienceOutputs,
  getScienceOutputs,
  setScienceOutputs,
} from '@ergalics/plugin-sdk/bridges';
import { initResultStore, useResultStore, withExamplePreview } from '@/stores/resultStore';

describe('example-data preview attribution', () => {
  const pluginId = 'test.example-preview';
  const metrics = [{ key: 'k', label: 'K', value: '1' }];

  beforeEach(() => {
    initResultStore();
    clearScienceOutputs(pluginId);
    useResultStore.setState({ records: [], latestByPlugin: {} });
  });

  it('keeps preview metrics in the strip without minting an audit record', async () => {
    await withExamplePreview(async () => {
      setScienceOutputs(pluginId, metrics);
    });

    expect(getScienceOutputs()[pluginId]?.metrics).toEqual(metrics);
    expect(getScienceOutputs()[pluginId]?.resultId).toBeUndefined();
    expect(useResultStore.getState().records).toHaveLength(0);
  });

  it('records a user-triggered run on the same sample outside the window', async () => {
    await withExamplePreview(async () => {
      setScienceOutputs(pluginId, metrics);
    });
    // Pressing Run recomputes the same numbers; the idempotent bus still
    // calls the publisher because the preview left no provenance behind.
    setScienceOutputs(pluginId, [{ ...metrics[0]! }]);

    expect(getScienceOutputs()[pluginId]?.resultId).toBeTruthy();
    expect(useResultStore.getState().records).toHaveLength(1);
  });
});
