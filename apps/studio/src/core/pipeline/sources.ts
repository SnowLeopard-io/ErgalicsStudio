// ==========================================================================
// Ergalics Studio — pipeline source data helpers
//
// Turns a project CSV data file (or a bundled sample) into the TablePayload
// ResearchArtifact expected by the first step of a cross-plugin pipeline.
// Delimited-text parsing delegates to the canonical parseDelimitedColumns so
// BOM, comments, missing cells and column typing stay identical to the rest
// of the workbench.
// ==========================================================================

import type {
  ArtifactColumn,
  ArtifactPayload,
  ResearchArtifact,
  TablePayload,
} from '@ergalics/plugin-sdk/types';
import { parseDelimitedColumns } from '@/core/data/parseDelimited';

/** Built-in sample for the clean -> statistics -> chart -> export chain. */
export const SAMPLE_XY_TABLE: TablePayload = {
  header: ['x', 'y'],
  columns: [{ name: 'x', role: 'x' }, { name: 'y', role: 'y' }],
  rows: [
    [1, 2], [2, 4.1], [3, 5.9], [4, 8.2], [5, 9.8],
    [Number.NaN, 3], [6, 12.1],
  ],
};

/** Built-in sample for the field -> physics solver -> chart -> export chain. */
export const SAMPLE_FIELD_TABLE: TablePayload = {
  header: ['x', 'y', 'value'],
  columns: [
    { name: 'x', role: 'x' },
    { name: 'y', role: 'y' },
    { name: 'value', role: 'value' },
  ],
  rows: [
    [0, 0, 1], [1, 0, 2], [0, 1, 3], [1, 1, 4],
    [0.5, 0.5, 2.5],
  ],
};

function inferRole(name: string, index: number, count: number): ArtifactColumn['role'] {
  const lower = name.toLowerCase();
  if (/^(x|time|t|abscissa|independent|m\/z|wavenumber)$/.test(lower)) return 'x';
  if (/^(y|value|z|field|signal|response|dependent|intensity|temp)$/.test(lower)) {
    return count >= 3 && index >= 2 ? 'value' : 'y';
  }
  if (index === 0) return 'x';
  if (index === 1) return 'y';
  return 'value';
}

/** Parse delimited CSV/TSV text into a numeric TablePayload with roles. */
export function parseCsvToTable(csv: string): TablePayload {
  const parsed = parseDelimitedColumns(csv);
  const header = parsed.columns.map((c) => c.name);
  const columns: ArtifactColumn[] = header.map((name, i) => ({
    name,
    role: inferRole(name, i, header.length),
  }));
  const rows: number[][] = Array.from({ length: parsed.rows }, () => header.map(() => Number.NaN));
  parsed.columns.forEach((col, c) => {
    if (col.type !== 'f64') return;
    const data = col.data as Float64Array;
    for (let r = 0; r < parsed.rows; r += 1) rows[r]![c] = data[r]!;
  });
  return { header, columns, rows };
}

/** Wrap a table as the source artifact bound to a pipeline's first input port. */
export function tableToSourceArtifact(table: TablePayload, id = 'pipeline_source'): ResearchArtifact {
  return {
    id,
    kind: 'table',
    payload: { kind: 'table', data: table } as ArtifactPayload,
    provenance: { producerId: 'pipeline.source' },
  };
}
