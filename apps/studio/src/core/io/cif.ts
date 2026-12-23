// ==========================================================================
// Ergalics Studio — CIF / mmCIF (crystallographic & structural biology) reader
//
// Parses `_atom_site` loops from mmCIF/PDBx files (and small-molecule CIF
// fractional coordinates) into an [N, 3] Cartesian coordinate variable with
// atom/site metadata and unit-cell parameters. Zero dependencies.
// ==========================================================================

import type { RawVariable } from './types';
import { decodeUtf8 } from './text';

const scalar = (text: string, key: string): string | undefined => {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = text.match(new RegExp(`^${escaped}\\s+([^\\r\\n#]+)`, 'm'));
  return m?.[1]?.trim().replace(/^['"]|['"]$/g, '');
};

function splitCifRow(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) { out.push(cur); cur = ''; }
    } else {
      cur += ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** Extract the `_atom_site` loop table from a CIF/mmCIF document. */
export function parseAtomSiteLoop(text: string): { columns: string[]; rows: string[][] } | null {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i]!.trim().toLowerCase() !== 'loop_') continue;
    let j = i + 1;
    const columns: string[] = [];
    while (j < lines.length && lines[j]!.trim().startsWith('_')) {
      columns.push(lines[j]!.trim().split(/\s+/)[0]!);
      j += 1;
    }
    if (!columns.some((c) => c.startsWith('_atom_site.'))) {
      i = j - 1;
      continue;
    }
    const rows: string[][] = [];
    while (j < lines.length) {
      const line = lines[j]!.trim();
      if (!line || line.startsWith('#')) { j += 1; continue; }
      if (line.startsWith('loop_') || line.startsWith('_') || line.startsWith('data_')) break;
      rows.push(splitCifRow(lines[j]!));
      j += 1;
    }
    return { columns, rows };
  }
  return null;
}

/** Load atom coordinates from a CIF/mmCIF file. */
export function loadCif(bytes: Uint8Array): RawVariable[] {
  const text = decodeUtf8(bytes);
  const table = parseAtomSiteLoop(text);
  if (!table || table.rows.length === 0) {
    throw new Error('CIF file contains no _atom_site loop');
  }
  const colIdx = (name: string) => table.columns.indexOf(`_atom_site.${name}`);
  const cart = [colIdx('Cartn_x'), colIdx('Cartn_y'), colIdx('Cartn_z')];
  const fract = [colIdx('fract_x'), colIdx('fract_y'), colIdx('fract_z')];
  const useCart = cart.every((i) => i >= 0);
  const coord = useCart ? cart : fract;
  if (!coord.every((i) => i >= 0)) {
    throw new Error('CIF _atom_site loop has no Cartn_ or fract_ coordinates');
  }

  const cell = [scalar(text, '_cell.length_a'), scalar(text, '_cell.length_b'), scalar(text, '_cell.length_c')]
    .map((v) => (v !== undefined ? Number(v) : Number.NaN));

  const validRows = table.rows.filter((r) => coord.every((i) => Number.isFinite(Number(r[i]))));
  if (validRows.length === 0) throw new Error('CIF _atom_site loop has no numeric coordinates');
  const data = new Float64Array(validRows.length * 3);
  const atomLabels: string[] = [];
  const typeSymbols: string[] = [];
  const labelIdx = colIdx('label_atom_id');
  const typeIdx = colIdx('type_symbol');
  for (let i = 0; i < validRows.length; i += 1) {
    const r = validRows[i]!;
    data[i * 3] = Number(r[coord[0]!]!);
    data[i * 3 + 1] = Number(r[coord[1]!]!);
    data[i * 3 + 2] = Number(r[coord[2]!]!);
    atomLabels.push(labelIdx >= 0 ? (r[labelIdx] ?? '') : '');
    typeSymbols.push(typeIdx >= 0 ? (r[typeIdx] ?? '') : '');
  }

  return [{
    name: 'atom_sites',
    data,
    shape: [validRows.length, 3],
    labels: ['atom', 'coordinate'],
    unit: useCart ? 'Å' : 'fractional',
    attrs: {
      format: 'CIF/mmCIF',
      coordinateSystem: useCart ? 'Cartesian' : 'fractional',
      columns: useCart ? ['x', 'y', 'z'] : ['fract_x', 'fract_y', 'fract_z'],
      atomCount: validRows.length,
      atomLabels,
      typeSymbols,
      cellLengths: cell,
      spaceGroup: scalar(text, '_space_group.name_H-M_alt') ?? scalar(text, '_symmetry.space_group_name_H-M'),
    },
  }];
}
