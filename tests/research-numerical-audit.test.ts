// ==========================================================================
// Numerical robustness audit — every research plugin, adversarial inputs.
//
// The suite reported that the new plugins were "numerically unstable". This
// file is the standing guard: every plugin is driven through its REAL path
// (load a table → compute → publish) with degenerate and extreme data, and
// it must either cope or fail loudly.
//
// Rules:
//   - loading a degenerate table never throws;
//   - the published result never contains an Infinity (NaN is the suite's
//     established way of saying "not computable from this data" and stays
//     allowed);
//   - a problem is disclosed (a NaN metric or a warning), never hidden
//     behind a plausible-looking number;
//   - the same input always produces the same output.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import type { PluginApi } from '@ergalics/plugin-sdk';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import { createResearchPlugin, sampleTable } from '../packages/plugins/src/builtin/shared/researchPlugin';

interface Case {
  name: string;
  rows: number[][];
}

const CASES: Case[] = [
  { name: 'a single row', rows: [[1, 2]] },
  { name: 'constant columns', rows: Array.from({ length: 12 }, () => [3, 7]) },
  { name: 'a zero-variance column beside a varying one', rows: Array.from({ length: 12 }, (_, i) => [0, i]) },
  { name: 'huge magnitudes', rows: Array.from({ length: 12 }, (_, i) => [1e12 + i, -1e12]) },
  { name: 'tiny magnitudes', rows: Array.from({ length: 12 }, (_, i) => [1e-12 * (i + 1), 1e-12]) },
  { name: 'alternating signs', rows: Array.from({ length: 12 }, (_, i) => [i % 2 === 0 ? 1 : -1, i % 3 === 0 ? -5 : 5]) },
  { name: 'duplicate rows', rows: Array.from({ length: 12 }, () => [2, 4]) },
  { name: 'an almost-zero spread', rows: Array.from({ length: 12 }, (_, i) => [1 + i * 1e-12, 2 + i * 1e-12]) },
];

interface Published {
  metrics: Array<{ key: string; value: unknown }>;
  warnings?: Array<[string, string]>;
  table?: { rows: Array<Array<string | number>> };
}

function mockApi(text: string): PluginApi {
  return {
    locale: 'en-US',
    t: (k) => k,
    onLocaleChange: () => () => {},
    setStatus: () => {},
    reportGpuTime: () => {},
    reportDataScale: () => {},
    notify: () => {},
    log: () => {},
    readText: async () => text,
  } as unknown as PluginApi;
}

function csvOf(header: string[], rows: number[][]): string {
  return `${header.join(',')}\n${rows.map((r) => r.join(',')).join('\n')}\n`;
}

/** Header of the columns the spec declares. */
function headerFor(spec: (typeof ALL_RESEARCH_SPECS)[number]): string[] {
  return spec.columns.map((c) => c.name);
}

/** Rows that populate every declared column with plausible values. */
function rowsFor(spec: (typeof ALL_RESEARCH_SPECS)[number], n = 24): number[][] {
  return Array.from({ length: n }, (_, i) =>
    spec.columns.map((_, j) => {
      const base = (j + 1) * 10;
      return base + i * (j % 2 === 0 ? 1 : 0.5) + ((i * (j + 3)) % 7) * 0.1;
    }));
}

/** Drive a plugin through its real path and return the published output. */
async function drive(
  spec: (typeof ALL_RESEARCH_SPECS)[number],
  header: string[],
  rows: number[][],
): Promise<Published | null> {
  const csv = csvOf(header, rows);
  const plugin = createResearchPlugin(spec);
  await plugin.init(mockApi(csv));
  await plugin.loadData(new File([csv], 'audit.csv', { type: 'text/csv' }));
  const out = await plugin.compute();
  if (!out.ok) return null;
  return out.output as unknown as Published;
}

describe('numerical robustness audit', () => {
  it('no plugin fails to load a degenerate table', async () => {
    const failures: string[] = [];
    for (const spec of ALL_RESEARCH_SPECS) {
      const header = headerFor(spec);
      for (const testCase of CASES) {
        const rows = testCase.rows.map((row) => header.map((_, j) => row[j % row.length]!));
        try {
          await drive(spec, header, rows);
        } catch (error) {
          failures.push(`${spec.id} / ${testCase.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('no published metric is an Infinity', async () => {
    const failures: string[] = [];
    for (const spec of ALL_RESEARCH_SPECS) {
      const header = headerFor(spec);
      for (const testCase of CASES) {
        const rows = testCase.rows.map((row) => header.map((_, j) => row[j % row.length]!));
        let out;
        try {
          out = await drive(spec, header, rows);
        } catch {
          continue;
        }
        for (const metric of out?.metrics ?? []) {
          if (metric.value === Infinity || metric.value === -Infinity) {
            failures.push(`${spec.id} / ${testCase.name} / ${metric.key}: ${metric.value}`);
          }
        }
        for (const row of out?.table?.rows ?? []) {
          for (const cell of row) {
            if (cell === Infinity || cell === -Infinity) {
              failures.push(`${spec.id} / ${testCase.name} / table cell: ${cell}`);
            }
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('a constant table is disclosed instead of producing a plausible number', async () => {
    const silent: string[] = [];
    for (const spec of ALL_RESEARCH_SPECS) {
      const header = headerFor(spec);
      const rows = Array.from({ length: 20 }, () => header.map(() => 5));
      let out;
      try {
        out = await drive(spec, header, rows);
      } catch {
        continue;
      }
      const hasWarnings = (out?.warnings?.length ?? 0) > 0;
      const hasNonFinite = (out?.metrics ?? []).some(
        (m) => typeof m.value === 'number' && !Number.isFinite(m.value),
      );
      if (!hasWarnings && !hasNonFinite) silent.push(spec.id);
    }
    expect(silent).toEqual([]);
  });

  it('the same input always produces the same output', async () => {
    for (const spec of ALL_RESEARCH_SPECS) {
      const header = headerFor(spec);
      const rows = rowsFor(spec);
      const a = await drive(spec, header, rows);
      const b = await drive(spec, header, rows);
      expect(JSON.stringify(a?.metrics ?? null), spec.id).toBe(JSON.stringify(b?.metrics ?? null));
    }
  });
});

describe('degenerate-input behaviour of the sample data', () => {
  it('the bundled sample tables are non-degenerate', () => {
    for (const spec of ALL_RESEARCH_SPECS) {
      const table = sampleTable(spec, 42);
      expect(table.rows.length, spec.id).toBeGreaterThan(0);
      for (const row of table.rows) {
        for (const cell of row) {
          expect(Number.isFinite(cell), `${spec.id} sample cell`).toBe(true);
        }
      }
    }
  });
});
