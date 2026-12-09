import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createResultRecord } from '@/core/result/record';
import {
  archiveHandoff,
  clearHandoffs,
  listHandoffs,
  stageHandoff,
  stageLabHandoff,
  takeHandoff,
} from '@/core/labHandoff';
import { useActivityStore } from '@/stores/activityStore';
import { buildResultLineage, brokenResultLinks, replayBranch } from '@/core/lineage/resultGraph';

function installLocalStorage(): void {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  });
}

describe('v2.8 R4 typed handoff', () => {
  beforeEach(() => {
    installLocalStorage();
    clearHandoffs();
  });

  it('queues typed payloads and preserves symbolic references', () => {
    const first = stageHandoff({
      kind: 'mesh',
      name: 'wing.msh',
      producer: 'gmsh',
      target: 'fea-solver',
      ref: { kind: 'vfsPath', value: 'meshes/wing.msh' },
    });
    const second = stageHandoff({
      kind: 'result',
      name: 'solve-1',
      producer: 'fem.solve',
      ref: { kind: 'resultId', value: first.id },
    });
    expect(listHandoffs()).toHaveLength(2);
    expect(takeHandoff('fea-solver')?.ref).toEqual({ kind: 'vfsPath', value: 'meshes/wing.msh' });
    expect(listHandoffs().map((item) => item.id)).toEqual([second.id]);
    archiveHandoff(second.id);
    expect(listHandoffs()).toHaveLength(0);
    expect(listHandoffs(true)).toHaveLength(1);
  });

  it('keeps the legacy CSV bridge working', () => {
    stageLabHandoff({ name: 'sample', csv: 'x\n1\n2', target: 'uncertainty' });
    const payload = takeHandoff('uncertainty');
    expect(payload?.kind).toBe('csv');
    expect(payload?.ref.value).toBe('x\n1\n2');
  });
});

describe('v2.8 R5 activity model', () => {
  it('tracks the same state machine for panel and code calls', () => {
    const store = useActivityStore.getState();
    const codeId = store.start({ capabilityId: 'fem.solve', source: 'code', label: 'cell' });
    const panelId = store.start({ capabilityId: 'fem.solve', source: 'panel', label: 'solve button' });
    useActivityStore.getState().update(codeId, { progress: { iteration: 3 } });
    useActivityStore.getState().finish(codeId, 'rr-1');
    useActivityStore.getState().fail(panelId, 'mesh missing');
    const states = useActivityStore.getState().activities
      .filter((a) => a.id === codeId || a.id === panelId)
      .map((a) => [a.source, a.status] as const);
    expect(states).toEqual([['panel', 'failed'], ['code', 'done']]);
  });
});

describe('v2.8 R6 result lineage', () => {
  const root = createResultRecord({ pluginId: 'gmsh', params: { mesh: 'a' } });
  const child = createResultRecord({
    pluginId: 'fem.solve',
    params: { step: 's1' },
    parentResultId: root.resultId,
  });
  const orphan = createResultRecord({
    pluginId: 'stats',
    params: {},
    parentResultId: 'rr-missing-parent',
  });

  it('builds parent→child edges and flags broken links', () => {
    const graph = buildResultLineage([root, child, orphan]);
    expect(graph.nodes).toHaveLength(3);
    expect(graph.edges).toEqual([{ from: `result:${root.resultId}`, to: `result:${child.resultId}` }]);
    expect(graph.nodes.find((n) => n.id === `result:${orphan.resultId}`)?.failed).toBe(true);
    expect(brokenResultLinks([root, child, orphan])).toEqual([orphan.resultId]);
  });

  it('expands a local view and replays parents before children', () => {
    const graph = buildResultLineage([root, child, orphan], { centerId: child.resultId, depth: 1 });
    expect(graph.nodes.map((n) => n.id)).toEqual([`result:${root.resultId}`, `result:${child.resultId}`]);
    expect(replayBranch([root, child], child.resultId).map((r) => r.resultId))
      .toEqual([root.resultId, child.resultId]);
  });
});
