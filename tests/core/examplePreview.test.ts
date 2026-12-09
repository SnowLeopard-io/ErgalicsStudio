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
import { useProjectStore } from '@/stores/projectStore';
import type { Project } from '@/types/project';

describe('example-data preview attribution', () => {
  const pluginId = 'test.example-preview';
  const metrics = [{ key: 'k', label: 'K', value: '1' }];

  beforeEach(() => {
    initResultStore();
    clearScienceOutputs(pluginId);
    useResultStore.setState({ records: [], latestByPlugin: {} });
    useProjectStore.setState({ project: null, dirty: false });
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

  it('does not lose a project record when a save replaces the project object', () => {
    const project = {
      id: 'audit-project',
      name: 'Audit',
      state: { results: [] },
    } as unknown as Project;
    useProjectStore.setState({ project });
    setScienceOutputs(pluginId, [{ ...metrics[0]! }]);
    const before = useResultStore.getState().records;
    expect(before).toHaveLength(1);

    // A save/apply step writes an older results snapshot back into the store.
    useProjectStore.setState({
      project: { ...project, state: { ...project.state, results: [] } },
    });

    expect(useResultStore.getState().records).toEqual(before);
    expect(useProjectStore.getState().project?.state.results).toEqual(before);
  });

  it('starts a clean mirror when a different project is opened', () => {
    const first = { id: 'p1', name: 'P1', state: { results: [] } } as unknown as Project;
    useProjectStore.setState({ project: first });
    setScienceOutputs(pluginId, [{ ...metrics[0]! }]);
    expect(useResultStore.getState().records).toHaveLength(1);

    const second = { id: 'p2', name: 'P2', state: { results: [] } } as unknown as Project;
    useProjectStore.setState({ project: second });
    expect(useResultStore.getState().records).toEqual([]);
  });
});
