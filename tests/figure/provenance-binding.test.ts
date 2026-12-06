// "Send to Figure Studio" specs come from live page data, not necessarily
// from the active plugin. They must stay unbound instead of silently claiming
// the active plugin's latest ResultRecord as their provenance.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlotSpec } from '@ergalics/plugin-sdk/plot';

const figure = vi.hoisted(() => ({
  activeSheetId: 'sheet-1' as string | null,
  createSheet: vi.fn<(name: string) => string>(),
  updateSheet: vi.fn(),
  addPanel: vi.fn(),
}));
const project = vi.hoisted(() => ({
  project: { state: { figureSheets: [{ id: 'sheet-1' }] } } as unknown as null,
}));

vi.mock('@/stores/figureStore', () => ({ useFigureStore: { getState: () => figure } }));
vi.mock('@/stores/projectStore', () => ({ useProjectStore: { getState: () => project } }));

import { sendSpecToFigure } from '@/pages/research/researchUi';

const spec: PlotSpec = {
  width: 300,
  height: 200,
  series: [{ name: 'a', kind: 'line', color: '#000', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }],
};

describe('sendSpecToFigure provenance', () => {
  beforeEach(() => {
    figure.activeSheetId = 'sheet-1';
    figure.addPanel.mockClear();
    project.project = { state: { figureSheets: [{ id: 'sheet-1' }] } } as unknown as null;
  });

  it('leaves a page-generated panel unbound', () => {
    expect(sendSpecToFigure('Figure', spec)).toBe(true);
    expect(figure.addPanel).toHaveBeenCalledWith(
      'sheet-1',
      spec,
      { sourceResultId: null },
    );
  });

  it('creates a sheet when none is active and still leaves it unbound', () => {
    figure.activeSheetId = null;
    figure.createSheet.mockReturnValueOnce('sheet-2');
    project.project = { state: { figureSheets: [] } } as unknown as null;

    expect(sendSpecToFigure('Figure', spec)).toBe(true);
    expect(figure.addPanel).toHaveBeenCalledWith(
      'sheet-2',
      spec,
      { sourceResultId: null },
    );
  });
});
