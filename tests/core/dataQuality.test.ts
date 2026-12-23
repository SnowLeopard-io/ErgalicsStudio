import { describe, it, expect } from 'vitest';
import { summarizeDataQuality, validatePluginDataText } from '@/core/data-schema';
import type { TabularDataSchema, TabularRow } from '@ergalics/plugin-sdk/types';

const schema: TabularDataSchema = {
  id: 'primary',
  kind: 'tabular',
  title: 'Measurements',
  extensions: ['.csv'],
  minRows: 2,
  sampleRows: [{ x: 1, y: 2 }],
  rowSchema: {
    type: 'object',
    properties: {
      x: { type: 'number', 'x-ergalics': { role: 'x', unit: 's' } },
      y: { type: 'number', 'x-ergalics': { role: 'y' } },
    },
    required: ['x', 'y'],
  },
};

describe('shared tabular data-quality diagnostics', () => {
  it('reports missing cells, constant columns, duplicate rows and unit coverage', () => {
    const rows: TabularRow[] = [
      { x: 1, y: 2 },
      { x: 1, y: 2 },
      { x: 3, y: 2 },
      { x: null, y: 2 },
    ];
    const q = summarizeDataQuality(rows, schema);
    expect(q.rows).toBe(4);
    expect(q.columns).toBe(2);
    expect(q.missingCells).toBe(1);
    expect(q.duplicateRows).toBe(1);
    const x = q.columnsDetail.find((c) => c.name === 'x')!;
    const y = q.columnsDetail.find((c) => c.name === 'y')!;
    expect(x.missing).toBe(1);
    expect(x.unique).toBe(2);
    expect(x.unit).toBe('s');
    expect(y.constant).toBe(true);
    expect(q.warnings.map((w) => w.code)).toContain('quality.duplicate_rows');
    expect(q.warnings.map((w) => w.code)).toContain('quality.constant_column');
    expect(q.warnings.some((w) => w.code === 'quality.missing_unit' && w.column === 'y')).toBe(true);
    expect(q.warnings.some((w) => w.code === 'quality.missing_unit' && w.column === 'x')).toBe(false);
  });

  it('flags non-finite numeric values without throwing', () => {
    const rows: TabularRow[] = [
      { x: Number.NaN, y: 1 },
      { x: 2, y: 4 },
    ];
    const q = summarizeDataQuality(rows, schema);
    expect(q.columnsDetail.find((c) => c.name === 'x')!.nonFinite).toBe(1);
    expect(q.warnings.some((w) => w.code === 'quality.non_finite' && w.column === 'x')).toBe(true);
  });

  it('emits a quality summary through the unified ingestion gate', () => {
    const result = validatePluginDataText(
      'x,y\n1,2\n1,2\n3,4\n',
      { ...schema, minRows: 3 },
      { fileName: 'measurements.csv' },
    );
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.quality?.rows).toBe(3);
    expect(result.quality?.duplicateRows).toBe(1);
    expect(result.payload.quality?.duplicateRows).toBe(1);
  });
});
