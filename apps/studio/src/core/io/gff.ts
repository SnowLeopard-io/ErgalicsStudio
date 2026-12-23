// ==========================================================================
// Ergalics Studio — GFF3 / GTF genome annotation reader
//
// Parses the 9-column tab-delimited GFF3/GTF format into a numeric interval
// table [start, end, score, phase] with feature-type counts and attribute
// summaries in `attrs`. Stops at `##FASTA`. Zero dependencies.
// ==========================================================================

import type { RawVariable } from './types';
import { decodeUtf8 } from './text';

export interface GffFeature {
  seqid: string;
  source: string;
  type: string;
  start: number;
  end: number;
  score: number;
  strand: string;
  phase: number;
  attributes: Record<string, string>;
}

function parseAttributes(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const trimmed = raw.trim();
  if (!trimmed) return out;
  // GTF uses `key "value";`, GFF3 uses `key=value;`.
  if (trimmed.includes('=')) {
    for (const pair of trimmed.split(';')) {
      const eq = pair.indexOf('=');
      if (eq < 0) continue;
      const key = pair.slice(0, eq).trim();
      const val = pair.slice(eq + 1).trim().replace(/^"|"$/g, '');
      if (key) out[key] = decodeURIComponent(val);
    }
  } else {
    for (const pair of trimmed.split(';')) {
      const m = pair.trim().match(/^(\S+)\s+"([^"]*)"/);
      if (m) out[m[1]!] = m[2]!;
    }
  }
  return out;
}

/** Parse GFF3/GTF text into structured feature records. */
export function parseGff(text: string): GffFeature[] {
  const out: GffFeature[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line || line.startsWith('#')) {
      if (line.startsWith('##FASTA')) break;
      continue;
    }
    const cols = line.split('\t');
    if (cols.length < 9) continue;
    const start = Number(cols[3]);
    const end = Number(cols[4]);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    const scoreRaw = cols[5]!.trim();
    const phaseRaw = cols[7]!.trim();
    out.push({
      seqid: cols[0]!,
      source: cols[1]!,
      type: cols[2]!,
      start,
      end,
      score: scoreRaw === '.' || !scoreRaw ? Number.NaN : Number(scoreRaw),
      strand: cols[6]!.trim(),
      phase: phaseRaw === '.' || !phaseRaw ? Number.NaN : Number(phaseRaw),
      attributes: parseAttributes(cols[8]!),
    });
  }
  return out;
}

/** Load a GFF3/GTF file as a numeric feature interval table. */
export function loadGff(bytes: Uint8Array): RawVariable[] {
  const features = parseGff(decodeUtf8(bytes));
  if (features.length === 0) throw new Error('GFF/GTF file contains no decodable features');
  const data = new Float64Array(features.length * 4);
  const typeCounts: Record<string, number> = {};
  const seqids = new Set<string>();
  const strands: Record<string, number> = {};
  for (let i = 0; i < features.length; i += 1) {
    const f = features[i]!;
    data[i * 4] = f.start;
    data[i * 4 + 1] = f.end;
    data[i * 4 + 2] = f.score;
    data[i * 4 + 3] = f.phase;
    typeCounts[f.type] = (typeCounts[f.type] ?? 0) + 1;
    seqids.add(f.seqid);
    strands[f.strand] = (strands[f.strand] ?? 0) + 1;
  }
  return [{
    name: 'gff_features',
    data,
    shape: [features.length, 4],
    labels: ['feature', 'field'],
    unit: 'bp',
    attrs: {
      format: 'GFF/GTF',
      columns: ['start', 'end', 'score', 'phase'],
      featureCount: features.length,
      seqids: [...seqids],
      typeCounts,
      strands,
      attributes: features.map((f) => f.attributes),
    },
  }];
}
