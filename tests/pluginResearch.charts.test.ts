// ==========================================================================
// Research upgrade of the visualisation plugins — shared helpers + bar chart
// (插件科研化需求清单 001 example.bar_chart)
//
// Reference values: the spec asks for a comparison against R / SciPy. Those
// runtimes are not available here, so intervals are checked against tabulated
// critical values and closed-form expressions, aggregations against an
// independent reduce() implementation, and resampling against its own
// reproducibility contract.
// ==========================================================================

import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { ContainerCapabilities, ParamDefinition, Plugin, PluginApi } from '@ergalics/plugin-sdk';
import {
  clearScienceOutputs,
  getScienceOutputs,
  setFigureSheetHost,
} from '@ergalics/plugin-sdk/bridges';
import { hashString, mulberry32 } from '@ergalics/plugin-sdk';
import {
  bootstrapInterval,
  cellRng,
  clampNumber,
  dataFingerprint,
  holmAdjust,
  readSeed,
  seedParam,
  starsFor,
  studentInterval,
} from '../packages/plugins/src/builtin/shared/chartResearch';
import {
  BarChartPlugin,
  aggregate,
  barSignificance,
  barStats,
  labelOrder,
  parseBarTable,
  parseBars,
  type BarModel,
} from '../packages/plugins/src/builtin/charts/barChart/plugin';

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

/** Canvas whose 2-D context accepts every call and records arc() draws. */
function recordingCanvas() {
  const arcs: unknown[][] = [];
  const store: Record<string, unknown> = { arc: (...args: unknown[]) => arcs.push(args) };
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
    getContext: () => ctx,
  } as unknown as HTMLCanvasElement;
  return { canvas, arcs };
}

async function startWith(text: string, canvas?: HTMLCanvasElement) {
  const out = fakeApi();
  const plugin = new BarChartPlugin();
  await plugin.init(out.api);
  if (canvas) {
    await plugin.activate?.({
      container: { canvas2d: canvas } as unknown as ContainerCapabilities,
    } as Parameters<NonNullable<Plugin['activate']>>[0]);
  }
  await plugin.loadData?.(new File([text], 'bars.csv'));
  return { plugin, ...out };
}

const model = (patch: Partial<BarModel> = {}): BarModel => ({
  aggregation: 'mean',
  errorType: 'ci',
  alpha: 0.05,
  seed: 42,
  ...patch,
});

// ---- shared helpers ---------------------------------------------------------

describe('chartResearch · seed parameter', () => {
  it('declares a bilingual number param with a hint in the active locale', () => {
    const en = seedParam(42, false);
    expect(en.key).toBe('seed');
    expect(en.type).toBe('number');
    expect(en.value).toBe(42);
    expect(en.labelI18n).toEqual({ 'zh-CN': '随机种子', 'en-US': 'Seed' });
    expect(seedParam(1, true).hint).toContain('种子');
    expect(en.hint).toContain('seed');
  });

  it('normalises seeds from updateParams payloads', () => {
    expect(readSeed(7.9, 1)).toBe(7);
    expect(readSeed(-5, 1)).toBe(0);
    expect(readSeed(1e12, 1)).toBe(4294967295);
    expect(readSeed('x', 9)).toBe(9);
    expect(readSeed(Number.NaN, 9)).toBe(9);
    expect(clampNumber(2, 0, 1, 0.5)).toBe(1);
    expect(clampNumber('x', 0, 1, 0.5)).toBe(0.5);
  });
});

describe('chartResearch · data fingerprint', () => {
  it('is deterministic, 16 hex digits, and sensitive to the rows and their order', () => {
    const a = dataFingerprint('A,1\nB,2\n');
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(dataFingerprint('A,1\nB,2\n')).toBe(a);
    expect(a).not.toBe(dataFingerprint('A,1\nB,3\n'));
    expect(a).not.toBe(dataFingerprint('B,2\nA,1\n'));
    // The second half is an independent pass, not the SDK hash repeated.
    expect(a.slice(8)).not.toBe(hashString('A,1\nB,2\n'));
  });
});

describe('chartResearch · intervals', () => {
  it('Student-t interval matches the tabulated t critical value (df = 4)', () => {
    const values = [1, 2, 3, 4, 5];
    const se = Math.sqrt(2.5) / Math.sqrt(5);
    const ci = studentInterval(values, 0.05);
    expect(ci.method).toBe('analytic');
    expect(ci.low).toBeCloseTo(3 - 2.7764451051977987 * se, 9);
    expect(ci.high).toBeCloseTo(3 + 2.7764451051977987 * se, 9);
    // `scale` carries the interval onto a sum of the same rows.
    const sum = studentInterval(values, 0.05, 5);
    expect(sum.low).toBeCloseTo(15 - 5 * 2.7764451051977987 * se, 9);
    // A single observation has no dispersion estimate.
    const one = studentInterval([4], 0.05);
    expect(one).toEqual({ low: 4, high: 4, method: 'none' });
  });

  it('bootstrap interval is seeded, brackets the estimate and needs two rows', () => {
    const values = Array.from({ length: 200 }, (_, i) => Math.sin(i) + i * 0.001);
    const mean = (s: readonly number[]) => s.reduce((a, b) => a + b, 0) / s.length;
    const first = bootstrapInterval(values, mean, 0.05, 2000, mulberry32(7));
    const again = bootstrapInterval(values, mean, 0.05, 2000, mulberry32(7));
    expect(first).toEqual(again);
    expect(first.method).toBe('bootstrap');
    expect(first.low).toBeLessThan(mean(values));
    expect(first.high).toBeGreaterThan(mean(values));
    expect(bootstrapInterval(values, mean, 0.05, 2000, mulberry32(8))).not.toEqual(first);
    expect(bootstrapInterval([1], mean, 0.05, 2000, mulberry32(7)).method).toBe('none');
    // One generator per (seed, cell): the same cell replays, another cell differs.
    expect(cellRng(42, 0, 0)()).toBe(cellRng(42, 0, 0)());
    expect(cellRng(42, 0, 0)()).not.toBe(cellRng(42, 0, 1)());
    expect(cellRng(42, 0, 0)()).not.toBe(cellRng(43, 0, 0)());
  });

  it('Holm adjustment matches the step-down definition', () => {
    expect(holmAdjust([0.01, 0.04, 0.03]).map((p) => Number(p.toFixed(4)))).toEqual([0.03, 0.06, 0.06]);
    const withNaN = holmAdjust([0.02, Number.NaN, 0.5]);
    expect(withNaN[0]).toBeCloseTo(0.04, 12);
    expect(withNaN[1]).toBeNaN();
    expect(withNaN[2]).toBe(0.5);
    expect(holmAdjust([1e-9, 1e-9, 1e-9])[2]).toBeCloseTo(3e-9, 15);
    expect(starsFor(0.0005, 0.05)).toBe('***');
    expect(starsFor(0.004, 0.05)).toBe('**');
    expect(starsFor(0.03, 0.05)).toBe('*');
    expect(starsFor(0.03, 0.01)).toBe('');
    expect(starsFor(Number.NaN, 0.05)).toBe('');
  });
});

// ---- bar chart: parsing ------------------------------------------------------

describe('bar chart · source table', () => {
  it('reads the legacy label,value and bare-value formats as one series "value"', () => {
    const table = parseBarTable('A,3\nB,1\n');
    expect(table.labels).toEqual(['A', 'B']);
    expect(table.series).toEqual(['value']);
    expect(table.cells).toEqual([[[3]], [[1]]]);
    expect(table.rows).toBe(2);
    expect(parseBarTable('1\n2\n3\n').labels).toEqual(['#1', '#2', '#3']);
    expect(parseBarTable('A 3\nB 1\n').cells).toEqual([[[3]], [[1]]]);
  });

  it('keeps repeated labels as replicates and names unheaded columns col2…', () => {
    const table = parseBarTable('A,3\nA,5\nB,1\n');
    expect(table.labels).toEqual(['A', 'B']);
    expect(table.series).toEqual(['value']);
    expect(table.cells).toEqual([[[3, 5]], [[1]]]);
    const wide = parseBarTable('Jan,142.5,98.3,44.2\nFeb,168,102.1,65.9\n');
    expect(wide.series).toEqual(['col2', 'col3', 'col4']);
    expect(wide.cells[0]).toEqual([[142.5], [98.3], [44.2]]);
  });

  it('uses a header for the series names and skips # comment lines', () => {
    const csv = '# demo\nmonth,revenue,cost\nJanuary,142.5,98.3\nJanuary,140.1,99.0\n';
    const table = parseBarTable(csv);
    expect(table.series).toEqual(['revenue', 'cost']);
    expect(table.labels).toEqual(['January']);
    expect(table.cells[0]).toEqual([[142.5, 140.1], [98.3, 99]]);
  });

  it('returns no labels for empty, comment-only or non-numeric input', () => {
    for (const text of ['', '# only a comment', 'a,b\n', '\n\n']) {
      expect(parseBarTable(text).labels).toEqual([]);
    }
  });

  it('parseBars keeps the legacy one-row-per-source-row view', () => {
    expect(parseBars('A,3\nA,5\nB,1\n')).toEqual([
      { label: 'A', value: 3 },
      { label: 'A', value: 5 },
      { label: 'B', value: 1 },
    ]);
  });

  it('agrees with an independent reduce() implementation', () => {
    const values = [3, 1, 4, 1, 5, 9, 2, 6];
    const median = (s: number[]) => {
      const sorted = [...s].sort((a, b) => a - b);
      const mid = sorted.length >> 1;
      return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
    };
    expect(aggregate(values, 'sum')).toBeCloseTo(values.reduce((a, b) => a + b, 0), 12);
    expect(aggregate(values, 'mean')).toBeCloseTo(values.reduce((a, b) => a + b, 0) / values.length, 12);
    expect(aggregate(values, 'median')).toBe(median(values));
    expect(aggregate([1, 2, 3, 4], 'median')).toBe(2.5);
  });
});

// ---- bar chart: statistics (PDF 001 验证 / 测试 rows) -------------------------

describe('bar chart · bars and error bars', () => {
  const table = parseBarTable('A,1\nA,2\nA,3\nA,4\nA,5\n');
  const cell = (patch: Partial<BarModel>) => barStats(table, model(patch))[0]![0]!;

  it('matches the known mean and standard error to 1e-9', () => {
    const mean = cell({ errorType: 'se' });
    expect(mean.n).toBe(5);
    expect(mean.value).toBeCloseTo(3, 12);
    // SE = sd / √n with sd = √2.5 — an independently written expression.
    const se = Math.sqrt(((1 - 3) ** 2 + (2 - 3) ** 2 + (3 - 3) ** 2 + (4 - 3) ** 2 + (5 - 3) ** 2) / 4) / Math.sqrt(5);
    expect(mean.low).toBeCloseTo(3 - se, 9);
    expect(mean.high).toBeCloseTo(3 + se, 9);
  });

  it('keeps the SD / SE / CI semantics apart', () => {
    const sd = cell({ errorType: 'sd' });
    const se = cell({ errorType: 'se' });
    const ci = cell({ errorType: 'ci' });
    expect(sd.high - sd.value).toBeCloseTo(Math.sqrt(2.5), 12);
    expect(se.high - se.value).toBeCloseTo(Math.sqrt(2.5 / 5), 12);
    expect(ci.high - ci.value).toBeGreaterThan(se.high - se.value);
    expect(ci.high - ci.value).toBeCloseTo((2.7764451051977987 / 1) * (se.high - se.value), 6);
    expect([sd.method, se.method, ci.method]).toEqual(['analytic', 'analytic', 'analytic']);
    expect(cell({ errorType: 'none' }).method).toBe('none');
  });

  it('a single sample has no whisker and negative values stay finite', () => {
    const single = barStats(parseBarTable('A,7\n'), model())[0]![0]!;
    expect(single).toMatchObject({ value: 7, low: 7, high: 7, method: 'none', n: 1 });
    expect(single.sd).toBeNaN();
    const negative = barStats(parseBarTable('A,-1\nA,-2\nA,-3\n'), model())[0]![0]!;
    expect(negative.value).toBeCloseTo(-2, 12);
    expect(negative.low).toBeLessThan(negative.value);
    expect(negative.high).toBeGreaterThan(negative.value);
  });

  it('scales the standard error onto sums and bootstraps the median interval', () => {
    const sum = cell({ aggregation: 'sum', errorType: 'se' });
    expect(sum.value).toBeCloseTo(15, 12);
    expect(sum.high - sum.value).toBeCloseTo(5 * (Math.sqrt(2.5) / Math.sqrt(5)), 12);
    const median = cell({ aggregation: 'median', errorType: 'ci' });
    expect(median.value).toBe(3);
    expect(median.method).toBe('bootstrap');
    expect(median.low).toBeLessThan(3);
    expect(median.high).toBeGreaterThan(3);
    // Deterministic rerun: same seed → identical interval.
    expect(cell({ aggregation: 'median', errorType: 'ci' })).toEqual(median);
    // On continuous data another seed gives another draw (five integers would
    // collapse onto the same two order statistics for most seeds).
    const continuous = parseBarTable(
      Array.from({ length: 40 }, (_, i) => `A,${(i * 0.37 + 0.11).toFixed(2)}`).join('\n'),
    );
    const intervals = [42, 7, 9].map((seed) => {
      const s = barStats(continuous, model({ aggregation: 'median', errorType: 'ci', seed }))[0]![0]!;
      return [s.low, s.high];
    });
    // At least one other seed yields another draw (percentiles of a discrete
    // order statistic can coincide for individual seeds).
    expect(new Set(intervals.map((pair) => pair.join('|'))).size).toBeGreaterThanOrEqual(2);
    // The interval always brackets the point estimate.
    for (let seed = 0; seed < 20; seed += 1) {
      const s = barStats(table, model({ aggregation: 'median', errorType: 'ci', seed }))[0]![0]!;
      expect(s.low).toBeLessThanOrEqual(s.value);
      expect(s.high).toBeGreaterThanOrEqual(s.value);
    }
  });

  it('orders labels by their stacked total without mutating the table', () => {
    const wide = parseBarTable('A,1\nB,3\nC,2\n');
    const stats = barStats(wide, model());
    expect(labelOrder(stats, 'none')).toEqual([0, 1, 2]);
    expect(labelOrder(stats, 'asc')).toEqual([0, 2, 1]);
    expect(labelOrder(stats, 'desc')).toEqual([1, 2, 0]);
    expect(stats[0]![0]!.label).toBe('A');
  });
});

describe('bar chart · significance', () => {
  const csv = [
    'A,10\nA,10.2\nA,9.8\nA,10.1\nA,9.9',
    'B,20\nB,20.3\nB,19.7\nB,20.1\nB,19.9',
    'C,10.05\nC,9.95\nC,10.1\nC,9.9\nC,10.0',
  ].join('\n');

  it('compares every label with the first one (Welch, Holm-adjusted)', () => {
    const sig = barSignificance(parseBarTable(csv), 0.05)!;
    expect(sig.reference).toBe('A');
    expect(sig.anovaP).toBeLessThan(0.001);
    expect(sig.adjusted[1]).toBeLessThan(0.001);
    expect(sig.stars).toEqual(['', '***', '']);
    expect(sig.adjusted[2]).toBeGreaterThan(0.5);
    // Two adjusted p-values: the Holm factor for the smallest one is 2.
    expect(sig.adjusted[1]).toBeLessThan(1e-6);
  });

  it('is undefined without replicated labels and exact for constant samples', () => {
    expect(barSignificance(parseBarTable('A,1\nB,2\n'), 0.05)).toBeNull();
    expect(barSignificance(parseBarTable('A,1\nA,2\nB,2\n'), 0.05)).toBeNull();
    const constant = barSignificance(parseBarTable('A,2\nA,2\nB,5\nB,5\n'), 0.05)!;
    expect(constant.adjusted[1]).toBe(0);
    expect(constant.stars[1]).toBe('***');
  });
});

// ---- bar chart: plugin behaviour ---------------------------------------------

describe('bar chart · research parameters', () => {
  it('declares the spec parameters with bilingual labels and the documented defaults', async () => {
    const { plugin } = await startWith('A,1\n');
    const defs = plugin.getParams();
    const pick = (key: string) => defs.find((d: ParamDefinition) => d.key === key)!;
    expect(pick('aggregation')).toMatchObject({ type: 'select', value: 'mean' });
    expect(pick('aggregation').type === 'select' && pick('aggregation').options.map((o) => o.value)).toEqual([
      'sum',
      'mean',
      'median',
    ]);
    expect(pick('errorType')).toMatchObject({ type: 'select', value: 'ci' });
    expect(pick('alpha')).toMatchObject({ type: 'number', value: 0.05 });
    expect(pick('stackMode')).toMatchObject({ type: 'select', value: 'grouped' });
    expect(pick('seed')).toMatchObject({ type: 'number', value: 42 });
    for (const def of defs) {
      expect(def.labelI18n?.['zh-CN'], `${def.key} zh`).toBeTruthy();
      expect(def.labelI18n?.['en-US'], `${def.key} en`).toBeTruthy();
      if (def.type === 'select') {
        for (const o of def.options) {
          expect(o.labelI18n?.['zh-CN'], `${def.key}.${o.value} zh`).toBeTruthy();
          expect(o.labelI18n?.['en-US'], `${def.key}.${o.value} en`).toBeTruthy();
        }
      }
    }
  });

  it('applies updates, clamps α, and ignores unknown values', async () => {
    const { plugin } = await startWith('A,1\n');
    plugin.updateParams({ aggregation: 'sum', errorType: 'sd', stackMode: 'stacked', seed: 3.9, alpha: 9 });
    const state = (plugin as unknown as { state: Record<string, unknown> }).state;
    expect(state.aggregation).toBe('sum');
    expect(state.errorType).toBe('sd');
    expect(state.stackMode).toBe('stacked');
    expect(state.seed).toBe(3);
    expect(state.alpha).toBe(0.5);
    plugin.updateParams({ alpha: -1, aggregation: 'mode', errorType: 'iqr' });
    expect(state.alpha).toBe(0.001);
    expect(state.aggregation).toBe('sum');
    expect(state.errorType).toBe('sd');
  });

  it('warns on empty data and publishes nothing', async () => {
    // The science-output bus is module-level state shared by every plugin id.
    clearScienceOutputs('example.bar_chart');
    const { plugin, exportFile, notify } = await startWith('');
    expect(notify).toHaveBeenCalledWith('warning', expect.stringContaining('No valid categorical data'));
    expect(getScienceOutputs()['example.bar_chart']).toBeUndefined();
    plugin.updateParams({ exportCsv: true });
    expect(exportFile).not.toHaveBeenCalled();
  });
});

describe('bar chart · published conclusions', () => {
  it('publishes value / interval / n per bar plus the model and the fingerprint', async () => {
    const { plugin } = await startWith('A,1\nA,2\nA,3\nA,4\nA,5\n');
    const metrics = getScienceOutputs()['example.bar_chart']!.metrics;
    const byKey = Object.fromEntries(metrics.map((m) => [m.key, m.value]));
    expect(Number(byKey['value:value:A'])).toBeCloseTo(3, 6);
    expect(Number(byKey['n:value:A'])).toBe(5);
    expect(Number(byKey['low:value:A'])).toBeLessThan(3);
    expect(Number(byKey['high:value:A'])).toBeGreaterThan(3);
    expect(byKey.aggregation).toBe('mean');
    expect(byKey.errorType).toBe('ci');
    expect(Number(byKey.alpha)).toBeCloseTo(0.05, 12);
    expect(byKey.seed).toBe('42');
    expect(byKey.dataHash).toMatch(/^[0-9a-f]{16}$/);
    expect(metrics.find((m) => m.key === 'pAnova')).toBeUndefined();
    // Clearing: destroy drops the plugin's conclusions.
    await plugin.destroy?.();
    expect(getScienceOutputs()['example.bar_chart']).toBeUndefined();
  });

  it('publishes the ANOVA and Holm-adjusted p-values of a replicated table', async () => {
    const { plugin } = await startWith(
      ['A,10\nA,10.2\nA,9.8\nA,10.1\nA,9.9', 'B,20\nB,20.3\nB,19.7\nB,20.1\nB,19.9'].join('\n'),
    );
    const byKey = Object.fromEntries(
      getScienceOutputs()['example.bar_chart']!.metrics.map((m) => [m.key, m.value]),
    );
    expect(byKey.pAnova).toMatch(/e-\d+|0\.0{3,}/);
    expect(byKey['p:B']).toMatch(/e-\d+|0\.0{3,}/);
    expect(getScienceOutputs()['example.bar_chart']!.metrics.find((m) => m.key === 'p:B')!.severity).toBe('warn');
  });

  it('keeps the conclusions stable across a redraw (no record churn)', async () => {
    const { plugin } = await startWith('A,1\nA,2\nB,3\nB,4\n');
    const before = getScienceOutputs()['example.bar_chart']!;
    plugin.updateParams({ showLabels: false });
    plugin.render({ canvas2d: recordingCanvas().canvas } as unknown as ContainerCapabilities);
    const after = getScienceOutputs()['example.bar_chart']!;
    expect(after.seq).toBe(before.seq);
    expect(after.metrics).toEqual(before.metrics);
  });
});

describe('bar chart · export reconciliation and Figure Studio', () => {
  async function exportedCsv(text: string, params: Record<string, unknown> = {}) {
    const { plugin, exportFile } = await startWith(text);
    plugin.updateParams({ exportCsv: true, ...params });
    const textOut = await (exportFile.mock.calls[0]![1] as Blob).text();
    const [header, ...rows] = textOut.replace(/^\uFEFF/, '').split('\r\n').map((line) => line.split(','));
    return { header, rows };
  }

  it('exports exactly the plotted bars, in display order', async () => {
    const { header, rows } = await exportedCsv('A,1\nA,3\nB,10\nB,12\nC,2\n', { order: 'desc', errorType: 'se' });
    expect(header).toEqual(['label', 'series', 'value', 'errorLow', 'errorHigh', 'n', 'aggregation', 'errorType', 'alpha']);
    expect(rows.map((r) => r[0])).toEqual(['B', 'A', 'C']);
    const table = parseBarTable('A,1\nA,3\nB,10\nB,12\nC,2\n');
    const stats = barStats(table, model({ errorType: 'se' }));
    labelOrder(stats, 'desc').forEach((li, k) => {
      const bar = stats[li]![0]!;
      const interval = bar.method === 'none' ? ['', ''] : [String(bar.low), String(bar.high)];
      expect(rows[k]!.slice(0, 6)).toEqual([bar.label, 'value', String(bar.value), ...interval, String(bar.n)]);
    });
    expect(rows[2]!.slice(3, 5)).toEqual(['', '']); // single row → no interval
  });

  it('refuses to export before data is loaded', async () => {
    const { plugin, exportFile, notify } = await startWith('A,1\n');
    clearScienceOutputs('example.bar_chart');
    const fresh = new BarChartPlugin();
    const api = fakeApi();
    await fresh.init(api.api);
    fresh.updateParams({ exportCsv: true });
    expect(api.exportFile).not.toHaveBeenCalled();
    expect(api.notify).toHaveBeenCalledWith('warning', expect.any(String));
    expect(exportFile).not.toHaveBeenCalled();
  });

  it('pushes a vector panel whose stacked segments carry their baseline', async () => {
    const host = {
      getActiveSheetId: () => null,
      createSheet: vi.fn(() => 'sheet-1'),
      addPanel: vi.fn(() => 'panel-1'),
      updateSheet: vi.fn(),
    };
    setFigureSheetHost(host);
    try {
      const { plugin, notify } = await startWith('Jan,3,1\nFeb,4,2\n');
      plugin.updateParams({ stackMode: 'stacked', sendToFigure: true });
      await vi.waitFor(() => expect(host.addPanel).toHaveBeenCalledTimes(1));
      const spec = host.addPanel.mock.calls[0]![1];
      const bars = spec.series.filter((s: { kind: string }) => s.kind === 'bar').map((s) => s.bars[0]);
      // February: the second series starts where the first one ends.
      const feb = bars.filter((b: { x0: number }) => b.x0 > 0);
      expect(feb.map((b: { y: number; y0: number }) => [b.y0, b.y])).toEqual([
        [0, 4],
        [4, 6],
      ]);
      // February stacks to 4 + 2 = 6; the domain covers every segment and zero.
      expect(spec.yDomain[0]).toBeLessThanOrEqual(0);
      expect(spec.yDomain[1]).toBeGreaterThanOrEqual(6);
      expect(notify).toHaveBeenCalledWith('info', expect.stringContaining('Figure Studio'));
      const caption = String(host.updateSheet.mock.calls[0]![1].caption);
      expect(caption).toContain('series stacked');
    } finally {
      setFigureSheetHost(null);
    }
  });

  it('draws whiskers, source rows and markers in both orientations without throwing', async () => {
    for (const orientation of ['vertical', 'horizontal']) {
      const rec = recordingCanvas();
      const { plugin } = await startWith(
        ['A,10\nA,10.2\nA,9.8\nA,10.1\nA,9.9', 'B,20\nB,20.3\nB,19.7\nB,20.1\nB,19.9'].join('\n'),
        rec.canvas,
      );
      plugin.updateParams({ orientation });
      plugin.updateParams({ stackMode: 'stacked' });
      plugin.updateParams({ stackMode: 'grouped', errorType: 'none' });
      plugin.updateParams({ showPoints: false, showLabels: false, order: 'desc' });
      expect(() => plugin.render({ canvas2d: rec.canvas } as unknown as ContainerCapabilities)).not.toThrow();
    }
  });
});
