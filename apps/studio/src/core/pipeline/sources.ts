// ==========================================================================
// Ergalics Studio — pipeline source data helpers
//
// Turns a project CSV data file (or a bundled sample) into the TablePayload
// ResearchArtifact expected by the first step of a cross-plugin pipeline.
// ==========================================================================

import type {
  ArtifactColumn,
  ArtifactPayload,
  ResearchArtifact,
  TablePayload,
} from '@ergalics/plugin-sdk/types';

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

/** Parse a delimited CSV/TSV text into a numeric TablePayload with roles. */
export function parseCsvToTable(csv: string): TablePayload {
  const lines = csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) throw new Error('CSV needs a header and at least one data row');
  const delimiter = lines[0]!.includes('\t') ? '\t' : ',';
  const header = lines[0]!.split(delimiter).map((h) => h.trim().replace(/^"|"$/g, ''));
  if (header.length < 2) throw new Error('CSV needs at least two columns');
  const columns: ArtifactColumn[] = header.map((name, i) => ({
    name,
    role: inferRole(name, i, header.length),
  }));
  const rows = lines.slice(1).map((line) =>
    header.map((_, i) => {
      const cell = line.split(delimiter)[i]?.trim().replace(/^"|"$/g, '') ?? '';
      return cell === '' ? Number.NaN : Number(cell);
    }),
  );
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

