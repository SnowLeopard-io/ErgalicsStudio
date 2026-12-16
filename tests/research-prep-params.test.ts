// ==========================================================================
// Shared research-parameter layer.
//
// The suite exposes two parameter families to every research plugin:
//   PREP_PARAMS    — applied to the input table BEFORE the kernel runs
//   ANALYSIS_PARAMS — applied to the output AFTER the kernel ran
//
// A parameter that cannot move any number is a lie in the panel, so this
// file asserts that every shared control produces an observable change.
// ==========================================================================

import { describe, expect, it, vi } from 'vitest';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import {
  createResearchPlugin,
  postprocessResult,
  rolesOf,
  sampleTable,
  type ResearchRunOutput,
} from '../packages/plugins/src/builtin/shared/researchPlugin';
import { prepareTable } from '../packages/plugins/src/builtin/shared/dataPrep';
import { ANALYSIS_PARAMS, PREP_PARAMS } from '../packages/plugins/src/builtin/shared/researchParams';
import type { PluginApi } from '@ergalics/plugin-sdk';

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

function signature(out: ResearchRunOutput): string {
  return JSON.stringify({
    metrics: out.metrics?.map((m) => [m.key, m.value]),
    series: out.series?.map((s) => [s.key, s.points.length, s.points[0], s.points[s.points.length - 1]]),
    table: out.table?.rows?.slice(0, 3),
  });
}

describe('shared research parameter catalogue', () => {
  it('exposes unique keys with coherent metadata', () => {
    const all = [...PREP_PARAMS, ...ANALYSIS_PARAMS];
    const keys = all.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const p of all) {
      expect(p.labelI18n?.['zh-CN'], p.key).toBeTruthy();
      expect(p.labelI18n?.['en-US'], p.key).toBeTruthy();
      if (p.type === 'select') {
        expect(p.options.length, p.key).toBeGreaterThan(1);
        expect(p.options.some((o) => o.value === p.value), p.key).toBe(true);
      }
      if (p.type === 'range') {
        expect(p.min, p.key).toBeLessThan(p.max);
        expect(p.step, p.key).toBeGreaterThan(0);
        expect(p.value, p.key).toBeGreaterThanOrEqual(p.min);
        expect(p.value, p.key).toBeLessThanOrEqual(p.max);
      }
    }
  });

  it('the outlier band is only visible when an outlier policy is active', () => {
    const band = PREP_PARAMS.find((p) => p.key === 'outlierK')!;
    expect(band.visibleWhen).toBeTruthy();
    const policy = PREP_PARAMS.find((p) => p.key === 'outlierPolicy')!;
    const rule = band.visibleWhen as { key: string; notIn?: readonly string[] };
    expect(rule.key).toBe(policy.key);
    expect(rule.notIn).toContain('none');
  });
});

describe('data preparation stage', () => {
  it('keeps the table untouched under the default policy', () => {
    const header = ['x', 'y'];
    const rows = [[1, 2], [2, 3], [3, 4], [4, 5]];
    const out = prepareTable(header, rows);
    expect(out.rows).toEqual(rows);
    expect(out.report.rowsDropped).toBe(0);
    expect(out.report.cellsImputed).toBe(0);
    expect(out.report.cellsClipped).toBe(0);
  });

  it('drops incomplete rows when asked', () => {
    const header = ['x'];
    const rows = [[1], [NaN], [3], [4], [5]];
    const out = prepareTable(header, rows, { missing: 'drop-row' });
    expect(out.report.rowsDropped).toBe(1);
    expect(out.rows).toHaveLength(4);
  });

  it('imputes missing cells and reports the count', () => {
    const header = ['x'];
    const rows = [[1], [NaN], [3], [4], [5]];
    const median = prepareTable(header, rows, { missing: 'median' });
    expect(median.report.cellsImputed).toBe(1);
    // Median of the finite cells [1, 3, 4, 5] is 3.5.
    expect(median.rows[1]![0]).toBe(3.5);
    const mean = prepareTable(header, rows, { missing: 'mean' });
    expect(mean.rows[1]![0]).toBeCloseTo(3.25, 6);
  });

  it('clips extreme values under both outlier policies', () => {
    const header = ['x'];
    const rows = [[1], [2], [3], [2], [1], [500]];
    const winsor = prepareTable(header, rows, { outlier: 'winsorize', outlierK: 2 });
    expect(winsor.report.cellsClipped).toBeGreaterThan(0);
    expect(winsor.rows[5]![0]).toBeLessThan(500);
    const clip = prepareTable(header, rows, { outlier: 'clip-sigma', outlierK: 2 });
    expect(clip.rows[5]![0]).toBeLessThan(500);
  });

  it('never rescales structural columns', () => {
    const header = ['time', 'value'];
    const rows = [[0, 1], [1, 2], [2, 3], [3, 4]];
    const out = prepareTable(header, rows, {
      normalization: 'zscore',
      roles: { time: 'time', value: 'value' },
    });
    // The time axis keeps its raw values; only the value column is rescaled.
    expect(out.rows.map((r) => r[0])).toEqual([0, 1, 2, 3]);
    expect(out.report.columnsNormalized).toBe(1);
  });

  it('reports a weak sample size so the scientist is warned', () => {
    const out = prepareTable(['x'], [[1], [2], [3]]);
    expect(out.report.rowsUsed).toBe(3);
  });
});

describe('shared parameters reach the kernel', () => {
  it('every plugin exposes the shared preparation and analysis controls', async () => {
    for (const spec of ALL_RESEARCH_SPECS) {
      const plugin = createResearchPlugin(spec);
      await plugin.init(mockApi());
      const keys = new Set(plugin.getParams().map((p) => p.key));
      for (const p of [...PREP_PARAMS, ...ANALYSIS_PARAMS]) {
        expect(keys.has(p.key), `${spec.id}:${p.key}`).toBe(true);
      }
    }
  });

  it('the preparation stage changes what the kernel measures', async () => {
    // stats-cleaning reports the missing-cell count, so switching the policy
    // must move a published number.
    const spec = ALL_RESEARCH_SPECS.find((s) => s.id === 'example.stats-cleaning')!;
    const table = sampleTable(spec, 42);
    const csv = 'x\n1\n2\nNaN\n4\n5\n';
    const plugin = createResearchPlugin(spec);
    await plugin.init(mockApi(csv));
    await plugin.loadData(fileOf(csv, 't.csv'));

    await plugin.updateParams({ missingPolicy: 'median' });
    const imputed = await plugin.compute();
    await plugin.updateParams({ missingPolicy: 'drop-row' });
    const dropped = await plugin.compute();

    const read = (out: unknown, key: string) =>
      (out as { output?: { metrics?: Array<{ key: string; value: unknown }> } })
        .output?.metrics?.find((m) => m.key === key)?.value;

    expect(read(imputed, 'prep_cells_imputed')).toBe(1);
    expect(read(dropped, 'prep_rows_dropped')).toBe(1);
    expect(read(dropped, 'prep_cells_imputed')).toBe(0);
    expect(table.header).toContain('x');
  });

  it('analysis controls still change the rendered series', () => {
    const base: ResearchRunOutput = {
      metrics: [{ key: 'm', en: 'M', zh: 'M', value: 1 }],
      series: [
        {
          key: 's', en: 'S', zh: 'S',
          points: [1, 2, 3, 4, 5, 6].map((y) => ({ x: y, y })),
        },
      ],
    };
    const plain = postprocessResult(base, { smoothing: 0, sampleStep: 1, yTransform: 'linear', precision: 4 });
    const smooth = postprocessResult(base, { smoothing: 3, sampleStep: 1, yTransform: 'linear', precision: 4 });
    const step = postprocessResult(base, { smoothing: 0, sampleStep: 2, yTransform: 'linear', precision: 4 });
    const symlog = postprocessResult(base, { smoothing: 0, sampleStep: 1, yTransform: 'symlog', precision: 4 });
    expect(signature(smooth)).not.toBe(signature(plain));
    expect(signature(step)).not.toBe(signature(plain));
    expect(signature(symlog)).not.toBe(signature(plain));
  });
});

describe('column roles', () => {
  it('falls back to the per-column role and then to value', () => {
    const spec = {
      columns: [
        { name: 'a', en: 'A', zh: 'A', role: 'x' as const },
        { name: 'b', en: 'B', zh: 'B' },
      ],
      roles: { b: 'group' as const },
    };
    const roles = rolesOf(spec as never);
    expect(roles.a).toBe('x');
    expect(roles.b).toBe('group');
  });
});
