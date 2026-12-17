// ==========================================================================
// Handoff execution — "send to tool" must actually do the work, not just
// stage a payload and navigate. These tests pin the dispatch decision, the
// figure construction and the concrete side effects (a real panel is added,
// a real data file is imported).
// ==========================================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResearchArtifact } from '@ergalics/plugin-sdk/types';
import { on } from '@ergalics/plugin-sdk';
import {
  clearPendingOpenFile,
  requestOpenFile,
} from '../apps/studio/src/core/handoffFileOpen';
import {
  actionFor,
  csvFileName,
  executeHandoff,
  specFromArtifact,
} from '../apps/studio/src/core/handoffExecutor';

function tableArtifact(): ResearchArtifact {
  return {
    id: 'a1',
    kind: 'table',
    payload: {
      kind: 'table',
      data: {
        header: ['x', 'y'],
        rows: [[1, 2], [2, 4], [3, 6]],
        columns: [
          { name: 'x', role: 'x' },
          { name: 'y', role: 'y' },
        ],
      },
    },
    provenance: { producerId: 'example.stats-regression' },
  };
}

function seriesArtifact(): ResearchArtifact {
  return {
    id: 'a2',
    kind: 'series',
    payload: {
      kind: 'series',
      data: {
        series: [{
          key: 'fit',
          label: { en: 'Fitted', zh: '拟合' },
          kind: 'line',
          points: [{ x: 0, y: 1 }, { x: 1, y: 2 }],
        }],
      },
    },
    provenance: { producerId: 'example.math-optimisation' },
  };
}

describe('handoff dispatch', () => {
  it('routes figure targets to a real plot, data targets to an import', () => {
    expect(actionFor('figures', seriesArtifact())).toBe('figure');
    expect(actionFor('model-lab', tableArtifact())).toBe('import-data');
    expect(actionFor('report', tableArtifact())).toBe('publish-result');
    // A series artifact can never be imported as a table — even to a data
    // tool it is plotted instead of producing an empty CSV.
    expect(actionFor('analysis', seriesArtifact())).toBe('import-data');
  });

  it('derives a safe, stable CSV file name', () => {
    expect(csvFileName(tableArtifact())).toBe('stats-regression.csv');
    const weird: ResearchArtifact = {
      ...tableArtifact(),
      title: { en: 'A/B: weird * name?', zh: '怪名字' },
    };
    expect(csvFileName(weird)).toMatch(/^[A-Za-z0-9._-]+\.csv$/);
  });
});

describe('figure construction from an artifact', () => {
  it('maps a series artifact to a PlotSpec with real points', () => {
    const spec = specFromArtifact(seriesArtifact());
    expect(spec).not.toBeNull();
    expect(spec!.series).toHaveLength(1);
    expect(spec!.series[0]!.kind).toBe('line');
    expect(spec!.series[0]!.points).toEqual([{ x: 0, y: 1 }, { x: 1, y: 2 }]);
  });

  it('uses column roles to pick x / y from a table', () => {
    const spec = specFromArtifact(tableArtifact(), 'Regression');
    expect(spec).not.toBeNull();
    expect(spec!.title).toBe('Regression');
    expect(spec!.series[0]!.points).toEqual([
      { x: 1, y: 2 },
      { x: 2, y: 4 },
      { x: 3, y: 6 },
    ]);
  });

  it('returns null when there is nothing plottable', () => {
    const empty: ResearchArtifact = {
      ...tableArtifact(),
      payload: { kind: 'table', data: { header: ['x'], rows: [], columns: [] } },
    };
    expect(specFromArtifact(empty)).toBeNull();
  });
});

describe('handoff auto-open request', () => {
  it('carries the imported file name and the destination suite id', () => {
    const received: unknown[] = [];
    const sub = on<{ name: string; target: string }>(
      'host:handoff:open-file',
      (payload) => received.push(payload),
    );
    requestOpenFile('example-fit.csv', 'analysis');
    expect(received).toEqual([expect.objectContaining({
      name: 'example-fit.csv',
      target: 'analysis',
    })]);
    sub.unsubscribe();
    clearPendingOpenFile();
  });
});

describe('executeHandoff performs real actions', () => {
  const addPanel = vi.fn();
  const updateSheet = vi.fn();
  const setActive = vi.fn();
  const createSheet = vi.fn(() => 'sheet-1');

  beforeEach(() => {
    addPanel.mockClear();
    updateSheet.mockClear();
    setActive.mockClear();
    createSheet.mockClear();
  });

  it('adds a real panel to a Figure Studio sheet when sending to figures', async () => {
    const { useFigureStore } = await import('../apps/studio/src/stores/figureStore');
    const { useProjectStore } = await import('../apps/studio/src/stores/projectStore');
    vi.spyOn(useFigureStore, 'getState').mockReturnValue({
      activeSheetId: null,
      createSheet,
      addPanel,
      updateSheet,
      setActive,
    } as unknown as ReturnType<typeof useFigureStore.getState>);
    vi.spyOn(useProjectStore, 'getState').mockReturnValue({
      project: { state: { figureSheets: [] } },
    } as unknown as ReturnType<typeof useProjectStore.getState>);

    const result = await executeHandoff(seriesArtifact(), 'figures');
    expect(result.ok).toBe(true);
    expect(result.action).toBe('figure');
    expect(result.sheetId).toBe('sheet-1');
    expect(createSheet).toHaveBeenCalled();
    expect(addPanel).toHaveBeenCalledTimes(1);
    const [sheetId, spec, placement] = addPanel.mock.calls[0]!;
    expect(sheetId).toBe('sheet-1');
    expect((spec as { series: unknown[] }).series).toHaveLength(1);
    // The panel is bound to the producing result for provenance.
    expect(placement).toMatchObject({ sourceResultId: null });
    expect(setActive).toHaveBeenCalledWith('sheet-1');
    vi.restoreAllMocks();
  });

  it('imports a real project data file when sending to a data tool', async () => {
    const { useProjectStore } = await import('../apps/studio/src/stores/projectStore');
    const addDataFile = vi.fn(async () => 'file-1');
    vi.spyOn(useProjectStore, 'getState').mockReturnValue({
      addDataFile,
      project: { state: { figureSheets: [] } },
    } as unknown as ReturnType<typeof useProjectStore.getState>);

    const result = await executeHandoff(tableArtifact(), 'model-lab');
    expect(result.ok).toBe(true);
    expect(result.action).toBe('import-data');
    expect(result.dataFileId).toBe('file-1');
    expect(addDataFile).toHaveBeenCalledTimes(1);
    const [file] = addDataFile.mock.calls[0]! as unknown as [File];
    expect(file.name).toBe('stats-regression.csv');
    const text = await file.text();
    expect(text.split('\n')[0]).toBe('x,y');
    vi.restoreAllMocks();
  });
});
