// ==========================================================================
// Visualisation plugins → Figure Studio handoff
// ==========================================================================
// Every 2-D chart plugin in the loaded visualisation group must expose a
// "Send to Figure Studio" action backed by a real vector PlotSpec, not a
// canvas snapshot. The fake sheet host records the exact panel payload.
// ==========================================================================

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ParamDefinition, Plugin, PluginApi } from '@ergalics/plugin-sdk';
import { setFigureSheetHost } from '@ergalics/plugin-sdk/bridges';
import { ScatterPlugin } from '../packages/plugins/src/builtin/charts/scatter/plugin';
import { TimeSeriesPlugin } from '../packages/plugins/src/builtin/charts/timeSeries/plugin';
import { HistogramPlugin } from '../packages/plugins/src/builtin/charts/histogram/plugin';
import { HeatmapPlugin } from '../packages/plugins/src/builtin/charts/heatmap/plugin';
import { ContourPlugin } from '../packages/plugins/src/builtin/charts/contour/plugin';
import { ErrorBandPlugin } from '../packages/plugins/src/builtin/charts/errorband/plugin';
import { QQPlotPlugin } from '../packages/plugins/src/builtin/charts/qqplot/plugin';
import { BoxPlotPlugin } from '../packages/plugins/src/builtin/charts/boxPlot/plugin';
import { ViolinPlotPlugin } from '../packages/plugins/src/builtin/charts/violinPlot/plugin';
import { BarChartPlugin } from '../packages/plugins/src/builtin/charts/barChart/plugin';
import { BubbleChartPlugin } from '../packages/plugins/src/builtin/charts/bubbleChart/plugin';
import { ParallelCoordinatesPlugin } from '../packages/plugins/src/builtin/charts/parallelCoordinates/plugin';
import { TreemapPlugin } from '../packages/plugins/src/builtin/charts/treemap/plugin';
import { NetworkGraphPlugin } from '../packages/plugins/src/builtin/charts/networkGraph/plugin';

// The network plugin starts its force animation from loadData; the browser
// rAF API is not present in the Node test worker.
vi.stubGlobal('requestAnimationFrame', () => 0);
vi.stubGlobal('cancelAnimationFrame', () => {});

function fakeApi(): { api: PluginApi; notify: ReturnType<typeof vi.fn> } {
  const notify = vi.fn();
  const api: PluginApi = {
    locale: 'zh-CN',
    t: (k: string) => k,
    onLocaleChange: () => () => {},
    setStatus: () => {},
    reportGpuTime: () => {},
    reportDataScale: () => {},
    notify,
    log: () => {},
    exportFile: vi.fn(),
    cache: {
      get: async () => undefined,
      set: async () => {},
      delete: async () => false,
      clear: async () => {},
      keys: async () => [],
    },
    openFile: async () => null,
    readText: async () => '',
    readBinary: async () => new ArrayBuffer(0),
    getParam: () => undefined,
    setParam: () => {},
  };
  return { api, notify };
}

function fakeHost() {
  const host = {
    getActiveSheetId: () => null,
    createSheet: vi.fn(() => 'sheet-1'),
    addPanel: vi.fn(() => 'panel-1'),
    updateSheet: vi.fn(),
  };
  setFigureSheetHost(host);
  return host;
}

const file = (name: string, text: string) => new File([text], name);
const grid = JSON.stringify([[1, 2, 3], [4, 5, 6], [7, 8, 9]]);

interface Case {
  name: string;
  Ctor: new () => Plugin;
  sample: () => File | null;
  /** Panels the plugin pushes; research spec 017 sends the scatter + residuals. */
  panels?: number;
}

const CASES: Case[] = [
  { name: 'scatter', Ctor: ScatterPlugin, sample: () => file('s.csv', 'x,y\n1,2\n2,4\n3,6\n'), panels: 2 },
  { name: 'timeSeries', Ctor: TimeSeriesPlugin, sample: () => file('t.csv', 'time,a,b\n0,1,3\n1,2,4\n2,3,5\n') },
  { name: 'histogram', Ctor: HistogramPlugin, sample: () => file('h.csv', '1\n2\n3\n4\n5\n') },
  { name: 'heatmap', Ctor: HeatmapPlugin, sample: () => file('m.json', grid) },
  { name: 'contour', Ctor: ContourPlugin, sample: () => file('m.json', grid) },
  { name: 'errorband', Ctor: ErrorBandPlugin, sample: () => file('e.csv', '0,1,0.1\n1,2,0.2\n2,3,0.1\n') },
  { name: 'qqplot', Ctor: QQPlotPlugin, sample: () => file('q.csv', '1\n2\n3\n4\n5\n') },
  { name: 'boxPlot', Ctor: BoxPlotPlugin, sample: () => file('b.csv', 'A,1\nA,2\nA,3\nB,10\nB,11\nB,12\n') },
  { name: 'violinPlot', Ctor: ViolinPlotPlugin, sample: () => file('v.csv', 'A,1\nA,2\nA,3\nB,10\nB,11\nB,12\n') },
  { name: 'barChart', Ctor: BarChartPlugin, sample: () => file('c.csv', 'A,3\nB,1\nC,2\n') },
  { name: 'bubbleChart', Ctor: BubblePluginCtor(), sample: () => file('u.csv', '1,2,3\n2,4,5\n3,6,7\n') },
  { name: 'parallelCoordinates', Ctor: ParallelCoordinatesPlugin, sample: () => file('p.csv', 'a,b,c\n1,2,3\n4,5,6\n') },
  { name: 'treemap', Ctor: TreemapPlugin, sample: () => file('r.csv', 'A,10\nB,20\nC,30\n') },
  { name: 'networkGraph', Ctor: NetworkGraphPlugin, sample: () => file('n.csv', 'A,B,1\nB,C,1\nC,A,1\n') },
];

function BubblePluginCtor(): new () => Plugin {
  return BubbleChartPlugin as unknown as new () => Plugin;
}

afterEach(() => setFigureSheetHost(null));

describe.each(CASES)('$name → Figure Studio', (c) => {
  it('declares a bilingual send action and pushes its vector panels', async () => {
    const host = fakeHost();
    const { api, notify } = fakeApi();
    const plugin = new c.Ctor();
    await plugin.init(api);
    const sample = c.sample();
    if (sample) await plugin.loadData?.(sample);

    const action = plugin.getParams().find((p: ParamDefinition) => p.key === 'sendToFigure');
    expect(action).toBeDefined();
    expect(action?.labelI18n?.['zh-CN']).toContain('Figure Studio');

    const panels = c.panels ?? 1;
    plugin.updateParams({ sendToFigure: { action: 'sendToFigure' } });
    await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(panels));
    const spec = host.addPanel.mock.calls[0]![1];
    expect(spec.width).toBe(336);
    expect(spec.height).toBe(252);
    expect(spec.series.length).toBeGreaterThan(0);
    expect(host.updateSheet).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('info', expect.stringContaining('Figure Studio'));
  });

  it('warns instead of creating an empty sheet before data is loaded', async () => {
    fakeHost();
    const { api, notify } = fakeApi();
    const plugin = new c.Ctor();
    await plugin.init(api);
    plugin.updateParams({ sendToFigure: true });
    await vi.waitFor(() => expect(notify).toHaveBeenCalled());
    expect(notify.mock.calls.some((call: unknown[]) => call[0] === 'warning')).toBe(true);
  });
});
