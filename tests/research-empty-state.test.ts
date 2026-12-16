import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { PluginApi } from '@ergalics/plugin-sdk';
import {
  clearScienceOutputs,
  getFigureSheetHost,
  getScienceOutputs,
  setFigureSheetHost,
  type FigurePanelSpec,
} from '@ergalics/plugin-sdk/bridges';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import { createResearchPlugin } from '../packages/plugins/src/builtin/shared/researchPlugin';
import { EconometricsPlugin } from '../packages/plugins/src/builtin/econ/econometrics/plugin';
import { postprocessResult, type ResearchRunOutput } from '../packages/plugins/src/builtin/shared/researchPlugin';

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
    readText: vi.fn(async () => text),
  } as unknown as PluginApi;
}

function fileOf(content: string, name: string): File {
  return new File([content], name, { type: 'text/csv' });
}

describe('data-driven research plugins start empty', () => {
  it('no declarative plugin computes a result before data is loaded', async () => {
    for (const spec of ALL_RESEARCH_SPECS) {
      const plugin = createResearchPlugin(spec);
      await plugin.init(mockApi());
      const out = await plugin.compute();
      expect(out.ok, spec.id).toBe(false);
    }
  });

  it('loads the bundled sample CSV and computes a real result', async () => {
    for (const spec of ALL_RESEARCH_SPECS) {
      const filename = `research-${spec.id.replace(/^example\./, '')}.csv`;
      const text = readFileSync(resolve('examples/data', filename), 'utf8');
      const plugin = createResearchPlugin(spec);
      const api = mockApi(text);
      await plugin.init(api);
      await plugin.loadData(fileOf(text, filename));
      const out = await plugin.compute();
      expect(out.ok, spec.id).toBe(true);
      expect(api.readText).toHaveBeenCalled();
    }
  });

  it('Figure Studio command keeps the published metric strip', async () => {
    const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.econ-finance')!;
    const filename = `research-${spec.id.replace(/^example\./, '')}.csv`;
    const text = readFileSync(resolve('examples/data', filename), 'utf8');
    const plugin = createResearchPlugin(spec);
    clearScienceOutputs(spec.id);
    await plugin.init(mockApi(text));
    await plugin.loadData(fileOf(text, filename));
    expect(getScienceOutputs()[spec.id]).toBeTruthy();

    // Simulate a host that invalidated outputs before forwarding the click.
    clearScienceOutputs(spec.id);
    await plugin.updateParams({ sendToFigure: { action: 'sendToFigure' } });
    await new Promise((r) => setTimeout(r, 0));
    expect(getScienceOutputs()[spec.id]).toBeTruthy();
  });

  it('sends bar series as real bars with a short panel tag', async () => {
    const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.psych-psychometrics')!;
    const filename = `research-${spec.id.replace(/^example\./, '')}.csv`;
    const text = readFileSync(resolve('examples/data', filename), 'utf8');
    const panels: FigurePanelSpec[] = [];
    const previous = getFigureSheetHost();
    setFigureSheetHost({
      getActiveSheetId: () => null,
      createSheet: () => 'test-sheet',
      addPanel: (_id, plot, placement) => {
        panels.push({ spec: plot, row: placement?.row ?? 0, col: placement?.col ?? 0, tag: placement?.tag ?? 'a' });
      },
      updateSheet: () => {},
    });
    try {
      const plugin = createResearchPlugin(spec);
      await plugin.init(mockApi(text));
      await plugin.loadData(fileOf(text, filename));
      await plugin.updateParams({ sendToFigure: { action: 'sendToFigure' } });
      await new Promise((r) => setTimeout(r, 0));
      expect(panels).toHaveLength(1);
      expect(panels[0]!.tag).toBe('a');
      expect(panels[0]!.spec.series[0]!.kind).toBe('bar');
      expect(panels[0]!.spec.series[0]!.bars?.length).toBeGreaterThan(0);
    } finally {
      setFigureSheetHost(previous);
    }
  });

  it('econometrics workbench starts empty and loads its bundled sample', async () => {
    const plugin = new EconometricsPlugin();
    await plugin.init(mockApi());
    expect((await plugin.compute()).ok).toBe(false);

    const text = readFileSync(resolve('examples/data', 'research-econ-econometrics.csv'), 'utf8');
    const api = mockApi(text);
    await plugin.init(api);
    await plugin.loadData(fileOf(text, 'research-econ-econometrics.csv'));
    const out = await plugin.compute();
    expect(out.ok).toBe(true);
    expect(api.readText).toHaveBeenCalled();
  });

  it('analysis controls visibly change the plotted series and metrics', () => {
    const base: ResearchRunOutput = {
      metrics: [{ key: 'm', en: 'm', zh: 'm', value: 1.23456789 }],
      series: [{ key: 's', en: 's', zh: 's', points: [{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 2 }, { x: 3, y: 8 }] }],
    };
    const plain = postprocessResult(base, { smoothing: 0, sampleStep: 1, yTransform: 'linear', precision: 4 });
    const smooth = postprocessResult(base, { smoothing: 3, sampleStep: 1, yTransform: 'linear', precision: 4 });
    const step = postprocessResult(base, { smoothing: 0, sampleStep: 2, yTransform: 'linear', precision: 4 });
    const symlog = postprocessResult(base, { smoothing: 0, sampleStep: 1, yTransform: 'symlog', precision: 4 });
    const precise = postprocessResult(base, { smoothing: 0, sampleStep: 1, yTransform: 'linear', precision: 8 });

    expect(smooth.series![0]!.points).not.toEqual(plain.series![0]!.points);
    expect(step.series![0]!.points.length).toBeLessThan(plain.series![0]!.points.length);
    expect(symlog.series![0]!.points).not.toEqual(plain.series![0]!.points);
    expect(precise.metrics[0]!.value).not.toEqual(plain.metrics[0]!.value);
  });

  it('analysis controls are present on every plugin', () => {
    for (const spec of ALL_RESEARCH_SPECS) {
      const plugin = createResearchPlugin(spec);
      const keys = plugin.getParams().map((p) => p.key);
      for (const control of ['smoothing', 'sampleStep', 'yTransform', 'precision', 'sendToFigure']) {
        expect(keys, `${spec.id}/${control}`).toContain(control);
      }
    }
  });

  it('every declarative plugin has a matching bundled sample file', () => {
    const files = new Set(readdirSync(resolve('examples/data')).filter((f) => f.startsWith('research-') && f.endsWith('.csv')));
    for (const spec of ALL_RESEARCH_SPECS) {
      expect(files.has(`research-${spec.id.replace(/^example\./, '')}.csv`), spec.id).toBe(true);
    }
    // Plus the standalone econometrics workbench.
    expect(files.has('research-econ-econometrics.csv')).toBe(true);
  });
});
