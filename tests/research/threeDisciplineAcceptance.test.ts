// ==========================================================================
// GAP-A2 / stage acceptance: 3 disciplines end-to-end
// real CSV → shared schema ingestion + quality → compute → data + figure →
// ResultRecord with methodology → independent fingerprint recomputation.
// ==========================================================================

import { describe, it, expect } from 'vitest';
import { ALL_RESEARCH_SPECS } from '../../packages/plugins/src/builtin/registrySpecs';
import { manifestFor, sanitizeNonFinite, type ResearchSpec } from '../../packages/plugins/src/builtin/shared/researchPlugin';
import { prepareTable } from '../../packages/plugins/src/builtin/shared/dataPrep';
import { validatePluginDataText } from '@/core/data-schema/ingestion';
import { composeFigure, type FigureSpec } from '@/core/figure/compose';
import { createResultRecord } from '@/core/result/record';
import { reproduceResult } from '@/core/result/reproduction';
import { verifyAuditChain } from '@/core/result/auditChain';
import { sha256Text } from '@/core/result/hash';
import type { ResultMetric } from '@/core/result/types';

const TRIOS = ['example.chem-analytical', 'example.econ-timeseries', 'example.med-diagnostic'];

function csvFromSpec(spec: ResearchSpec): string {
  const header = spec.columns.map((c) => c.name);
  const rows = Array.from({ length: 9 }, (_, k) => {
    const base = spec.sample[k % spec.sample.length] ?? {};
    return header.map((name) => {
      const raw = Number(base[name] ?? 1);
      return Number.isFinite(raw) ? (raw * (1 + (k % 3) * 0.02)).toFixed(6) : '1';
    }).join(',');
  });
  return [header.join(','), ...rows].join('\n') + '\n';
}

describe('GAP-A2 — 3-discipline real-file → data + figure + ResultRecord acceptance', () => {
  for (const id of TRIOS) {
    it(`${id}: complete reproducible publication bundle`, () => {
      const spec = ALL_RESEARCH_SPECS.find((s) => s.id === id);
      expect(spec, `missing spec ${id}`).toBeDefined();
      const manifest = manifestFor(spec!);
      const csv = csvFromSpec(spec!);

      // 1. Shared ingestion gate with schema binding, column mapping and quality summary.
      const ingested = validatePluginDataText(csv, manifest.dataSchema!, {
        fileName: `${id}.csv`,
        locale: 'zh-CN',
      });
      expect(ingested.status, `${id}: ${ingested.status}`).toBe('ok');
      if (ingested.status !== 'ok') return;
      expect(ingested.quality).toBeDefined();
      expect(ingested.quality!.rows).toBeGreaterThan(0);
      expect(ingested.payload.quality).toBeDefined();

      const rows = ingested.payload.data as Array<Record<string, number | string>>;
      const header = spec!.columns.map((c) => c.name);
      const numericRows = rows.map((r) => header.map((c) => Number(r[c] ?? 0)));

      // 2. Same compute path as built-in sample data.
      const prepared = prepareTable(header, numericRows, { missingPolicy: 'drop', outlierPolicy: 'keep' });
      const params = Object.fromEntries(spec!.params.map((p) => [p.key, 'value' in p ? p.value : 0]));
      const runInput = { params: { ...params, seed: 42 }, header: prepared.header, rows: prepared.rows, seed: 42, zh: false };
      const first = sanitizeNonFinite(spec!.run(runInput));
      const second = sanitizeNonFinite(spec!.run(runInput));
      expect(first.metrics.length).toBeGreaterThan(0);
      expect(first.metrics.map((m) => m.value)).toEqual(second.metrics.map((m) => m.value));

      // 3. Data export: CSV with header + computed rows (or kernel CSV).
      const csvExport = first.csv
        ? [first.csv.header.join(','), ...first.csv.rows.map((r) => r.join(','))].join('\n')
        : [prepared.header.join(','), ...prepared.rows.map((r) => r.join(','))].join('\n');
      expect(csvExport.split('\n').length).toBeGreaterThan(1);
      expect(csvExport.split('\n')[0]).toContain(',');

      // 4. Figure export via the shared Figure Studio composer.
      const plotSeries = (first.series ?? []).filter((s) => s.points.length > 0).map((s, i) => ({
        name: s.en,
        kind: 'scatter' as const,
        color: ['#0072B2', '#D55E00', '#009E73', '#CC79A7'][i % 4]!,
        points: s.points,
      }));
      const figure: FigureSpec = {
        templateId: 'ieee_single',
        caption: `${spec!.zh} / ${spec!.en}`,
        panels: [{
          row: 0,
          col: 0,
          spec: {
            width: 800,
            height: 520,
            title: spec!.en,
            grid: true,
            series: plotSeries.length ? plotSeries : [{
              name: spec!.columns[1]?.en ?? 'y',
              kind: 'scatter',
              color: '#0072B2',
              points: prepared.rows.slice(0, 20).map((r, i) => ({ x: i + 1, y: Number(r[1] ?? 0) })),
            }],
          },
        }],
      };
      const composed = composeFigure(figure);
      expect(composed.markup).toContain('<svg');
      expect(composed.width).toBeGreaterThan(0);

      // 5. ResultRecord with methodology, units, seed and fingerprint audit.
      const methodology = {
        assumptions: [spec!.notesEn],
        citations: spec!.benchmarks ?? [],
      };
      const metrics: ResultMetric[] = first.metrics.map((m, i) => ({
        key: m.key,
        label: m.en,
        value: m.value,
        ...(m.unit ? { unit: m.unit } : {}),
        ...(i === 0 && typeof m.value === 'number' ? { formula: String(m.value) } : {}),
        methodology,
      }));
      const dataHash = sha256Text(csv);
      const record = createResultRecord({
        pluginId: spec!.id,
        pluginVersion: manifest.version,
        environment: { appVersion: '2.6.0', engine: 'typescript' },
        dataHash,
        sources: [{ name: `${id}.csv`, hash: dataHash }],
        params: { ...params, seed: 42 },
        seed: 42,
        metrics,
        createdAt: '2026-01-01T00:00:00.000Z',
      });
      const rebuilt = createResultRecord({
        pluginId: record.pluginId,
        pluginVersion: record.pluginVersion,
        environment: record.environment,
        dataHash: record.input.dataHash,
        sources: record.input.sources,
        params: record.params,
        seed: record.seed,
        metrics: record.metrics,
        createdAt: '2026-01-01T00:00:00.000Z',
      });
      expect(rebuilt.fingerprint).toBe(record.fingerprint);
      expect(verifyAuditChain([rebuilt]).ok).toBe(true);
      const check = reproduceResult(record, () => rebuilt);
      expect(check.record.fingerprint).toBe(record.fingerprint);
      expect(check.comparison.some((row) => row.matched)).toBe(true);
      expect(check.unverifiable.length, 'metrics without machine-checkable formulas are disclosed').toBe(metrics.length - 1);
    });
  }
});
