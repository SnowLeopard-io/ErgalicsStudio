// ==========================================================================
// Tests for the chart-plugin enhancements (chartsB set):
//   - export architecture: plugin-level PNG snapshot export was REMOVED from
//     every plugin — the canvas-level unified export menu (CentralArea) owns
//     PNG now. Among chart plugins, CSV export survives on the computed-stat
//     violin plot and on the research-grade bar chart (research spec 001: the
//     CSV must agree row by row with the plotted bars); the passthrough charts
//     (sankey, treemap) declare no export buttons at all. The research-grade
//     bubble chart (spec 003) also keeps a CSV so every source row reconciles
//     with the drawn bubble, and the network graph (spec 010), parallel
//     coordinates (spec 011) and radar chart (spec 014) export their tables.
//   - bar chart gains a Sort select; violin gains Show Points jitter
//
// Node environment: no real canvas — a recording canvas whose 2-D context
// logs every arc() call stands in, exactly like pluginBugfixes.test.ts.
// ==========================================================================

import { describe, it, expect, vi, beforeAll } from 'vitest';
import { ViolinPlotPlugin } from '../packages/plugins/src/builtin/charts/violinPlot/plugin';
import { ParallelCoordinatesPlugin } from '../packages/plugins/src/builtin/charts/parallelCoordinates/plugin';
import { SankeyPlugin } from '../packages/plugins/src/builtin/charts/sankey/plugin';
import { TreemapPlugin } from '../packages/plugins/src/builtin/charts/treemap/plugin';
import { NetworkGraphPlugin } from '../packages/plugins/src/builtin/charts/networkGraph/plugin';
import { BarChartPlugin } from '../packages/plugins/src/builtin/charts/barChart/plugin';
import { BubbleChartPlugin } from '../packages/plugins/src/builtin/charts/bubbleChart/plugin';
import { PolarPlotPlugin } from '../packages/plugins/src/builtin/charts/polarPlot/plugin';
import type {
  ContainerCapabilities,
  ParamDefinition,
  Plugin,
  PluginApi,
} from '@ergalics/plugin-sdk';

const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';

// Canvas-drawing plugins call getComputedStyle(canvas) on the drawn element,
// which node lacks; some plugins also schedule rAF frames.
beforeAll(() => {
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = () => 1;
  (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = () => undefined;
  (globalThis as { getComputedStyle?: unknown }).getComputedStyle = () => ({ backgroundColor: '' });
});

function fakeApi() {
  const exportFile = vi.fn();
  const notify = vi.fn();
  const api: PluginApi = {
    locale: 'en-US',
    t: (k: string) => k,
    onLocaleChange: () => () => {},
    setStatus: () => {},
    reportGpuTime: () => {},
    reportDataScale: () => {},
    notify,
    log: () => {},
    exportFile,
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
  return { api, exportFile, notify };
}

/** Canvas whose 2-D context records every arc() call for point-draw checks. */
function recordingCanvas() {
  const arcs: unknown[][] = [];
  const store: Record<string, unknown> = {
    arc: (...args: unknown[]) => arcs.push(args),
  };
  const ctx = new Proxy(store, {
    get: (t, prop) => (prop in t ? t[prop as string] : () => {}),
    set: (t, prop, value) => {
      t[prop as string] = value;
      return true;
    },
  });
  const canvas = {
    clientWidth: 400,
    clientHeight: 300,
    width: 0,
    height: 0,
    toDataURL: () => PNG_DATA_URL,
    getContext: () => ctx,
  } as unknown as HTMLCanvasElement;
  return { canvas, arcs };
}

function buttonDef(defs: ParamDefinition[], key: string): ParamDefinition {
  const def = defs.find((d) => d.key === key);
  if (!def) throw new Error(`missing param ${key}`);
  return def;
}

async function csvText(exportFile: ReturnType<typeof vi.fn>, callIndex = -1): Promise<string> {
  const calls = exportFile.mock.calls;
  const call = calls[callIndex < 0 ? calls.length - 1 : callIndex]!;
  const text = await (call[1] as Blob).text();
  return text.replace(/^\uFEFF/, '');
}

async function startWith(plugin: Plugin, api: PluginApi, file: File, canvas?: HTMLCanvasElement) {
  await plugin.init(api);
  if (canvas) {
    await plugin.activate?.({
      container: { canvas2d: canvas } as unknown as ContainerCapabilities,
    } as Parameters<NonNullable<Plugin['activate']>>[0]);
  }
  await plugin.loadData?.(file);
}

// ---- cases ------------------------------------------------------------------
//
// Every chart plugin in this set now ships a plugin-level exportCsv button for
// its computed table (research specs 001–022), so the passthrough group is
// empty: the canvas-level menu in CentralArea owns raster exports for all of
// them.

interface PassthroughCaseDef {
  id: string;
  make: () => Plugin;
}

const PASSTHROUGH_CASES: PassthroughCaseDef[] = [];

const BAR_SAMPLE = () => new File(['x,3\ny,1\nz,2\n'], 'bar.csv');
const VIOLIN_SAMPLE = () => new File(['A,1\nA,2\nA,3\nA,4\nB,10\nB,20\n'], 'violin.csv');

// ---- a) the computed-stat plugin keeps a CSV export button ------------------

describe('violin CSV export (computed-stat plugin)', () => {
  it('declares exactly an exportCsv button and no PNG export', async () => {
    const { api } = fakeApi();
    const plugin = new ViolinPlotPlugin();
    await plugin.init(api);
    const defs = await Promise.resolve(plugin.getParams());
    const csv = buttonDef(defs, 'exportCsv');
    expect(csv.type).toBe('button');
    if (csv.type !== 'button') throw new Error('exportCsv is not a button');
    expect(csv.action).toBe('exportCsv');
    expect(csv.labelI18n?.['en-US']).toBeTruthy();
    expect(csv.labelI18n?.['zh-CN']).toBeTruthy();
    // PNG snapshot export moved to the canvas-level menu in CentralArea.
    expect(defs.filter((d) => d.key.startsWith('export')).map((d) => d.key)).toEqual(['exportCsv']);
  });

  it('exports the five-number summary plus the density and test columns', async () => {
    const { api, exportFile } = fakeApi();
    const plugin = new ViolinPlotPlugin();
    await startWith(plugin, api, VIOLIN_SAMPLE());
    plugin.updateParams!({ exportCsv: true });
    expect(exportFile).toHaveBeenCalledTimes(1);
    expect(exportFile.mock.calls[0]![0]).toMatch(/\.csv$/);
    const text = await csvText(exportFile);
    const lines = text.split('\r\n');
    expect(lines[0]).toBe(
      'name,min,q1,median,q3,max,n,bw,bwMethod,tail,supportLow,supportHigh,coveredMass,mean,sd,pValue',
    );
    // Research spec 021: the quartiles are the type-7 quantiles the box plot
    // plugin uses (A = [1,2,3,4] → q1 1.75, median 2.5, q3 3.25).
    expect(lines[1]!.startsWith('A,1,1.75,2.5,3.25,4,4,')).toBe(true);
    expect(lines[2]!.startsWith('B,10,12.5,15,17.5,20,2,')).toBe(true);
    expect(lines).toHaveLength(3); // header + 2 groups
  });

  it('refuses CSV export (no exportFile call) before data is loaded', async () => {
    const { api, exportFile, notify } = fakeApi();
    const plugin = new ViolinPlotPlugin();
    await plugin.init(api);
    plugin.updateParams!({ exportCsv: true });
    expect(exportFile).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith('warning', expect.any(String));
  });

  it('host-style button payload { exportCsv: { action } } also works', async () => {
    const { api, exportFile } = fakeApi();
    const plugin = new ViolinPlotPlugin();
    await startWith(plugin, api, VIOLIN_SAMPLE());
    plugin.updateParams!({ exportCsv: { action: 'exportCsv' } });
    expect(exportFile).toHaveBeenCalledTimes(1);
    expect(exportFile.mock.calls[0]![0]).toMatch(/\.csv$/);
  });
});

// ---- b) passthrough charts declare no export buttons ------------------------

describe.each(PASSTHROUGH_CASES)('$id export buttons', (c) => {
  it('declares no export buttons at all and ignores export payloads', async () => {
    const { api, exportFile } = fakeApi();
    const plugin = c.make();
    await plugin.init(api);
    const defs = await Promise.resolve(plugin.getParams());
    expect(defs.filter((d) => d.key.startsWith('export'))).toEqual([]);
    // A stray payload for a removed button must be a silent no-op.
    expect(() => plugin.updateParams!({ exportCsv: true })).not.toThrow();
    expect(() => plugin.updateParams!({ exportPng: true })).not.toThrow();
    expect(exportFile).not.toHaveBeenCalled();
  });
});

// ---- bar chart CSV export (research-grade plugin) ---------------------------
//
// Research spec 001 requires a CSV that agrees row by row with the plotted
// bars, so the bar chart left the passthrough group above. PNG export still
// belongs to the canvas-level menu.

describe('bar chart CSV export (research-grade plugin)', () => {
  it('declares exactly an exportCsv button and no PNG export', async () => {
    const { api } = fakeApi();
    const plugin = new BarChartPlugin();
    await plugin.init(api);
    const defs = await Promise.resolve(plugin.getParams());
    const csv = buttonDef(defs, 'exportCsv');
    expect(csv.type).toBe('button');
    if (csv.type !== 'button') throw new Error('exportCsv is not a button');
    expect(csv.action).toBe('exportCsv');
    expect(csv.labelI18n?.['en-US']).toBeTruthy();
    expect(csv.labelI18n?.['zh-CN']).toBeTruthy();
    expect(defs.filter((d) => d.key.startsWith('export')).map((d) => d.key)).toEqual(['exportCsv']);
  });

  it('exports one row per plotted bar, in display order', async () => {
    const { api, exportFile } = fakeApi();
    const plugin = new BarChartPlugin();
    await startWith(plugin, api, BAR_SAMPLE());
    plugin.updateParams!({ exportCsv: true });
    expect(exportFile).toHaveBeenCalledTimes(1);
    expect(exportFile.mock.calls[0]![0]).toMatch(/^bar-chart.*\.csv$/);
    const lines = (await csvText(exportFile)).split('\r\n');
    // A single row per bar carries no dispersion estimate: the interval stays empty.
    expect(lines).toEqual([
      'label,series,value,errorLow,errorHigh,n,aggregation,errorType,alpha',
      'x,value,3,,,1,mean,ci,0.05',
      'y,value,1,,,1,mean,ci,0.05',
      'z,value,2,,,1,mean,ci,0.05',
    ]);
  });

  it('refuses CSV export (no exportFile call) before data is loaded', async () => {
    const { api, exportFile, notify } = fakeApi();
    const plugin = new BarChartPlugin();
    await plugin.init(api);
    plugin.updateParams!({ exportCsv: true });
    expect(exportFile).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith('warning', expect.any(String));
  });
});

// ---- bubble chart CSV export (research-grade plugin) -----------------------
//
// Research spec 003 requires a CSV that reconciles row by row with the drawn
// bubbles, including the rows whose size cannot be encoded, so the bubble
// chart left the passthrough group above.

describe('bubble chart CSV export (research-grade plugin)', () => {
  it('declares exactly an exportCsv button and no PNG export', async () => {
    const { api } = fakeApi();
    const plugin = new BubbleChartPlugin();
    await plugin.init(api);
    const defs = await Promise.resolve(plugin.getParams());
    const csv = buttonDef(defs, 'exportCsv');
    expect(csv.type).toBe('button');
    if (csv.type !== 'button') throw new Error('exportCsv is not a button');
    expect(csv.action).toBe('exportCsv');
    expect(defs.filter((d) => d.key.startsWith('export')).map((d) => d.key)).toEqual(['exportCsv']);
  });

  it('exports one row per source bubble and flags the ones that cannot be drawn', async () => {
    const { api, exportFile } = fakeApi();
    const plugin = new BubbleChartPlugin();
    await startWith(plugin, api, new File(['1 2 4\n2 3 0\n3 4 9 cat\n'], 'bubble.dat'));
    plugin.updateParams!({ exportCsv: true });
    expect(exportFile).toHaveBeenCalledTimes(1);
    expect(exportFile.mock.calls[0]![0]).toMatch(/^bubble-chart.*\.csv$/);
    const lines = (await csvText(exportFile)).split('\r\n');
    expect(lines[0]).toBe(
      'row,x,y,size,fourth,drawn,note,level,radiusPx,areaPx2,jitterX,jitterY,color',
    );
    expect(lines).toHaveLength(4);
    const second = lines[2]!.split(',');
    expect(second.slice(0, 7)).toEqual(['2', '2', '3', '0', '', 'no', 'zero size']);
    const third = lines[3]!.split(',');
    expect(third.slice(0, 7)).toEqual(['3', '3', '4', '9', 'cat', 'yes', '']);
  });

  it('refuses CSV export (no exportFile call) before data is loaded', async () => {
    const { api, exportFile, notify } = fakeApi();
    const plugin = new BubbleChartPlugin();
    await plugin.init(api);
    plugin.updateParams!({ exportCsv: true });
    expect(exportFile).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith('warning', expect.any(String));
  });
});

// ---- network graph CSV export (research-grade plugin) ----------------------
//
// Research spec 010 requires the edge table to reconcile with the drawn graph,
// so the network graph left the passthrough group above.

describe('network graph CSV export (research-grade plugin)', () => {
  it('declares exactly an exportCsv button and no PNG export', async () => {
    const { api } = fakeApi();
    const plugin = new NetworkGraphPlugin();
    await plugin.init(api);
    const defs = await Promise.resolve(plugin.getParams());
    const csv = buttonDef(defs, 'exportCsv');
    expect(csv.type).toBe('button');
    if (csv.type !== 'button') throw new Error('exportCsv is not a button');
    expect(csv.action).toBe('exportCsv');
    expect(defs.filter((d) => d.key.startsWith('export')).map((d) => d.key)).toEqual(['exportCsv']);
  });

  it('exports one row per edge with the endpoint degrees', async () => {
    const { api, exportFile } = fakeApi();
    const plugin = new NetworkGraphPlugin();
    await startWith(plugin, api, new File(['A,B,1\nB,C,2\n'], 'net.csv'));
    plugin.updateParams!({ exportCsv: true });
    const lines = (await csvText(exportFile)).split('\r\n');
    expect(lines[0]).toBe('source,target,weight,sourceDegree,targetDegree,directed');
    expect(lines.slice(1)).toEqual(['A,B,1,1,2,no', 'B,C,2,2,1,no']);
  });

  it('refuses CSV export before data is loaded', async () => {
    const { api, exportFile, notify } = fakeApi();
    const plugin = new NetworkGraphPlugin();
    await plugin.init(api);
    plugin.updateParams!({ exportCsv: true });
    expect(exportFile).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith('warning', expect.any(String));
  });
});

// ---- parallel coordinates CSV export (research-grade plugin) ---------------
//
// Research spec 011 exports the standardised table so the figure, the strip and
// the CSV agree, and the axis order is part of the table.

describe('parallel coordinates CSV export (research-grade plugin)', () => {
  it('declares exactly an exportCsv button and no PNG export', async () => {
    const { api } = fakeApi();
    const plugin = new ParallelCoordinatesPlugin();
    await plugin.init(api);
    const defs = await Promise.resolve(plugin.getParams());
    const csv = buttonDef(defs, 'exportCsv');
    expect(csv.type).toBe('button');
    if (csv.type !== 'button') throw new Error('exportCsv is not a button');
    expect(csv.action).toBe('exportCsv');
    expect(defs.filter((d) => d.key.startsWith('export')).map((d) => d.key)).toEqual(['exportCsv']);
  });

  it('exports the standardised table in the current axis order', async () => {
    const { api, exportFile } = fakeApi();
    const plugin = new ParallelCoordinatesPlugin();
    await startWith(plugin, api, new File(['a,b,c\n1,2,3\n4,5,6\n'], 'p.csv'));
    plugin.updateParams!({ exportCsv: true, axisOrder: 'c,a' });
    const lines = (await csvText(exportFile)).split('\r\n');
    expect(lines[0]).toBe('row,c,a,b,category');
    expect(lines[1]).toBe('1,0,0,0,');
    expect(lines[2]).toBe('2,1,1,1,');
  });

  it('refuses CSV export before data is loaded', async () => {
    const { api, exportFile, notify } = fakeApi();
    const plugin = new ParallelCoordinatesPlugin();
    await plugin.init(api);
    plugin.updateParams!({ exportCsv: true });
    expect(exportFile).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith('warning', expect.any(String));
  });
});

// ---- radar chart CSV export (research-grade plugin) ------------------------
//
// Research spec 014 exports the prepared (normalised, missing-policy applied)
// matrix so the drawing and the table agree.

describe('radar chart CSV export (research-grade plugin)', () => {
  it('declares exactly an exportCsv button and no PNG export', async () => {
    const { api } = fakeApi();
    const plugin = new PolarPlotPlugin();
    await plugin.init(api);
    const defs = await Promise.resolve(plugin.getParams());
    const csv = buttonDef(defs, 'exportCsv');
    expect(csv.type).toBe('button');
    if (csv.type !== 'button') throw new Error('exportCsv is not a button');
    expect(csv.action).toBe('exportCsv');
    expect(defs.filter((d) => d.key.startsWith('export')).map((d) => d.key)).toEqual(['exportCsv']);
  });

  it('exports the normalised matrix row by axis', async () => {
    const { api, exportFile } = fakeApi();
    const plugin = new PolarPlotPlugin();
    await startWith(plugin, api, new File(['axis,a,b,c\ns1,1,2,3\ns2,3,6,9\n'], 'radar.csv'));
    plugin.updateParams!({ exportCsv: true });
    const lines = (await csvText(exportFile)).split('\r\n');
    expect(lines[0]).toBe('axis,s1,s2');
    expect(lines.slice(1)).toEqual(['a,0,1', 'b,0,1', 'c,0,1']);
  });

  it('refuses CSV export before data is loaded', async () => {
    const { api, exportFile, notify } = fakeApi();
    const plugin = new PolarPlotPlugin();
    await plugin.init(api);
    plugin.updateParams!({ exportCsv: true });
    expect(exportFile).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith('warning', expect.any(String));
  });
});

// ---- sankey flow table (research-grade plugin) -----------------------------
//
// Research spec 016 requires a flow table that reconciles every ribbon, so the
// sankey diagram left the passthrough group above.

describe('sankey flow CSV export (research-grade plugin)', () => {
  it('declares exactly an exportCsv button and no PNG export', async () => {
    const { api } = fakeApi();
    const plugin = new SankeyPlugin();
    await plugin.init(api);
    const defs = await Promise.resolve(plugin.getParams());
    const csv = buttonDef(defs, 'exportCsv');
    expect(csv.type).toBe('button');
    if (csv.type !== 'button') throw new Error('exportCsv is not a button');
    expect(csv.action).toBe('exportCsv');
    expect(defs.filter((d) => d.key.startsWith('export')).map((d) => d.key)).toEqual(['exportCsv']);
  });

  it('exports one row per flow with the rounded value and the endpoint totals', async () => {
    const { api, exportFile } = fakeApi();
    const plugin = new SankeyPlugin();
    await startWith(plugin, api, new File(['A,B,10\nB,C,10\n'], 'flow.csv'));
    plugin.updateParams!({ exportCsv: true });
    const lines = (await csvText(exportFile)).split('\r\n');
    expect(lines[0]).toBe('source,target,value,drawnValue,drawn,note,share,sourceOutflow,targetInflow');
    expect(lines[1]).toBe('A,B,10,10,yes,,0.500000,10,10');
    expect(lines[2]).toBe('B,C,10,10,yes,,0.500000,10,10');
  });

  it('keeps a cycled edge in the table with drawn = no', async () => {
    const { api, exportFile } = fakeApi();
    const plugin = new SankeyPlugin();
    await startWith(plugin, api, new File(['A,B,5\nB,A,3\n'], 'cycle.csv'));
    plugin.updateParams!({ exportCsv: true });
    const lines = (await csvText(exportFile)).split('\r\n');
    expect(lines[1]).toBe('A,B,5,5,yes,,1.00000,5,5');
    expect(lines[2]!.split(',')[4]).toBe('no');
    expect(lines[2]!.split(',')[5]).toBe('cycle');
  });

  it('refuses CSV export before data is loaded', async () => {
    const { api, exportFile, notify } = fakeApi();
    const plugin = new SankeyPlugin();
    await plugin.init(api);
    plugin.updateParams!({ exportCsv: true });
    expect(exportFile).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith('warning', expect.any(String));
  });
});

// ---- treemap tile table (research-grade plugin) ----------------------------
//
// Research spec 020 requires a tile table that reconciles with the drawing, so
// the treemap left the passthrough group above.

describe('treemap tile CSV export (research-grade plugin)', () => {
  it('declares exactly an exportCsv button and no PNG export', async () => {
    const { api } = fakeApi();
    const plugin = new TreemapPlugin();
    await plugin.init(api);
    const defs = await Promise.resolve(plugin.getParams());
    const csv = buttonDef(defs, 'exportCsv');
    expect(csv.type).toBe('button');
    if (csv.type !== 'button') throw new Error('exportCsv is not a button');
    expect(csv.action).toBe('exportCsv');
    expect(defs.filter((d) => d.key.startsWith('export')).map((d) => d.key)).toEqual(['exportCsv']);
  });

  it('exports one row per tile with its parent, share and geometry', async () => {
    const { api, exportFile } = fakeApi();
    const plugin = new TreemapPlugin();
    await startWith(plugin, api, new File(['A,10\nB,20\nC,30\n'], 'r.csv'));
    plugin.updateParams!({ exportCsv: true });
    expect(exportFile).toHaveBeenCalledTimes(1);
    expect(String(exportFile.mock.calls[0]![0])).toMatch(/^treemap-tiles.*\.csv$/);
    const lines = (await csvText(exportFile)).split('\r\n');
    expect(lines[0]).toBe('path,parent,depth,value,share,x,y,w,h,area,areaShare');
    expect(lines).toHaveLength(4); // header + 3 tiles
    const first = lines[1]!.split(',');
    expect(first[0]).toBe('C'); // the largest tile comes first in squarify
    expect(first[1]).toBe('');
    expect(first[2]).toBe('1');
    expect(first[3]).toBe('30');
    expect(Number(first[4])).toBeCloseTo(0.5, 4);
  });

  it('refuses CSV export before data is loaded', async () => {
    const { api, exportFile, notify } = fakeApi();
    const plugin = new TreemapPlugin();
    await plugin.init(api);
    plugin.updateParams!({ exportCsv: true });
    expect(exportFile).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith('warning', expect.any(String));
  });
});

// ---- bar chart Sort select -------------------------------------------------

describe('bar chart sort select', () => {
  it('defaults to none and updates state + param value on change', async () => {
    const { api } = fakeApi();
    const plugin = new BarChartPlugin();
    await startWith(plugin, api, BAR_SAMPLE());

    const initial = buttonOrSelect(plugin.getParams(), 'order');
    expect(initial.type).toBe('select');
    expect(initial.value).toBe('none');
    expect(initial.options.map((o) => o.value)).toEqual(['none', 'asc', 'desc']);
    for (const o of initial.options) {
      expect(o.labelI18n?.['en-US']).toBeTruthy();
      expect(o.labelI18n?.['zh-CN']).toBeTruthy();
    }

    plugin.updateParams!({ order: 'asc' });
    const state = (plugin as unknown as { state: { order: string } }).state;
    expect(state.order).toBe('asc');
    expect(buttonOrSelect(plugin.getParams(), 'order').value).toBe('asc');

    plugin.updateParams!({ order: 'desc' });
    expect(state.order).toBe('desc');

    plugin.updateParams!({ order: 'none' });
    expect(state.order).toBe('none');

    // Unknown values are ignored.
    plugin.updateParams!({ order: 'sideways' });
    expect(state.order).toBe('none');
  });

  function buttonOrSelect(defs: ParamDefinition[], key: string) {
    const def = buttonDef(defs, key);
    if (def.type !== 'select') throw new Error(`${key} is not a select`);
    return def;
  }
});

// ---- violin Show Points ----------------------------------------------------

describe('violin show points', () => {
  it('defaults to false, toggles state, and draws deterministic jitter', async () => {
    const { api } = fakeApi();
    const before = buttonOrCheckbox(new ViolinPlotPlugin().getParams(), 'showPoints');
    expect(before.type).toBe('checkbox');
    expect(before.value).toBe(false);
    expect(before.labelI18n).toEqual({ 'zh-CN': '显示数据点', 'en-US': 'Show Points' });

    const rec1 = recordingCanvas();
    const plugin = new ViolinPlotPlugin();
    await startWith(plugin, api, VIOLIN_SAMPLE(), rec1.canvas);

    // Toggling on draws points (arc is only used by the point layer here).
    plugin.updateParams!({ showPoints: true });
    expect((plugin as unknown as { state: { showPoints: boolean } }).state.showPoints).toBe(true);
    const firstPass = rec1.arcs.map((a) => a.slice(0, 3));
    expect(firstPass).toHaveLength(6); // 4 values in A + 2 in B

    // A redraw triggered by an unrelated param (box overlay off) must keep
    // every point in exactly the same place — the jitter is a deterministic
    // hash, not Math.random().
    plugin.updateParams!({ showBox: false });
    const secondPass = rec1.arcs.slice(firstPass.length).map((a) => a.slice(0, 3));
    expect(secondPass).toEqual(firstPass);

    // Toggling off removes the point layer without errors.
    plugin.updateParams!({ showPoints: false });
    const state = (plugin as unknown as { state: { showPoints: boolean } }).state;
    expect(state.showPoints).toBe(false);
  });

  it('toggling before any data is loaded does not throw', async () => {
    const { api } = fakeApi();
    const plugin = new ViolinPlotPlugin();
    await plugin.init(api);
    expect(() => plugin.updateParams!({ showPoints: true })).not.toThrow();
    expect(() => plugin.updateParams!({ showPoints: false })).not.toThrow();
  });

  function buttonOrCheckbox(defs: ParamDefinition[], key: string) {
    const def = buttonDef(defs, key);
    if (def.type !== 'checkbox') throw new Error(`${key} is not a checkbox`);
    return def;
  }
});
