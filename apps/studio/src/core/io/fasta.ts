// ==========================================================================
// Ergalics Studio — FASTA / FASTQ reader
//
// Zero-dependency parser for sequence files. Produces one numeric variable
// with per-sequence composition and quality statistics (length, A/C/G/T/N,
// GC fraction and mean Phred score), so sequence files flow through the same
// scientific dispatcher and CSV injection path as HDF5/mzML/NWB.
// ==========================================================================

import type { RawVariable } from './types';

const COLUMNS = [
  'length', 'A', 'C', 'G', 'T', 'N', 'gcFraction', 'meanPhred',
] as const;

interface SequenceRecord {
  id: string;
  description: string;
  sequence: string;
  quality?: number[];
}

function decode(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}

function parseFasta(text: string): SequenceRecord[] {
  const out: SequenceRecord[] = [];
  let current: SequenceRecord | null = null;
  const chunks: string[] = [];
  const flush = () => {
    if (!current) return;
    current.sequence = chunks.join('').toUpperCase();
    out.push(current);
    chunks.length = 0;
  };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';')) continue;
    if (line.startsWith('>')) {
      flush();
      const header = line.slice(1).trim();
      const sp = header.search(/\s/);
      current = {
        id: sp < 0 ? header : header.slice(0, sp),
        description: sp < 0 ? '' : header.slice(sp + 1).trim(),
        sequence: '',
      };
    } else if (current) {
      // Ignore FASTA comment lines and numbering often emitted by alignment tools.
      chunks.push(line.replace(/[\s0-9*-]/g, ''));
    }
  }
  flush();
  return out;
}

function parseFastq(text: string): SequenceRecord[] {
  const lines = text.split(/\r?\n/);
  const out: SequenceRecord[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!lines[i]!.trim()) { i += 1; continue; }
    const header = lines[i]!.trim();
    if (!header.startsWith('@')) {
      throw new Error(`invalid FASTQ record header at line ${i + 1}`);
    }
    const seqLine = lines[i + 1]?.trim();
    const plusLine = lines[i + 2]?.trim();
    const qualLine = lines[i + 3]?.trim();
    if (seqLine === undefined || plusLine === undefined || qualLine === undefined) {
      throw new Error('truncated FASTQ record');
    }
    if (!plusLine.startsWith('+')) {
      throw new Error(`invalid FASTQ separator at line ${i + 3}`);
    }
    if (qualLine.length !== seqLine.length) {
      throw new Error('FASTQ quality string length does not match sequence length');
    }
    const idField = header.slice(1).trim();
    const sp = idField.search(/\s/);
    out.push({
      id: sp < 0 ? idField : idField.slice(0, sp),
      description: sp < 0 ? '' : idField.slice(sp + 1).trim(),
      sequence: seqLine.toUpperCase(),
      // Sanger / Illumina 1.8+ Phred+33 encoding.
      quality: Array.from(qualLine, (ch) => ch.charCodeAt(0) - 33),
    });
    i += 4;
  }
  return out;
}

/** Parse FASTA or FASTQ text into a per-sequence numeric composition table. */
export function loadFasta(bytes: Uint8Array): RawVariable[] {
  const text = decode(bytes).trim();
  if (!text) throw new Error('empty sequence file');
  const isFastq = text.startsWith('@');
  const records = isFastq ? parseFastq(text) : parseFasta(text);
  if (records.length === 0) throw new Error('no sequence records found');

  const data = new Float64Array(records.length * COLUMNS.length);
  const ids: string[] = [];
  const descriptions: string[] = [];
  for (let r = 0; r < records.length; r += 1) {
    const rec = records[r]!;
    const counts = { A: 0, C: 0, G: 0, T: 0, N: 0 };
    let acgt = 0;
    for (const ch of rec.sequence) {
      if (ch === 'A' || ch === 'C' || ch === 'G' || ch === 'T' || ch === 'N') {
        counts[ch] += 1;
        if (ch !== 'N') acgt += 1;
      }
    }
    const meanPhred = rec.quality && rec.quality.length
      ? rec.quality.reduce((a, b) => a + b, 0) / rec.quality.length
      : Number.NaN;
    const row = r * COLUMNS.length;
    data[row] = rec.sequence.length;
    data[row + 1] = counts.A;
    data[row + 2] = counts.C;
    data[row + 3] = counts.G;
    data[row + 4] = counts.T;
    data[row + 5] = counts.N;
    data[row + 6] = acgt > 0 ? (counts.G + counts.C) / acgt : Number.NaN;
    data[row + 7] = meanPhred;
    ids.push(rec.id);
    descriptions.push(rec.description);
  }

  return [{
    name: isFastq ? 'fastq_sequences' : 'fasta_sequences',
    data,
    shape: [records.length, COLUMNS.length],
    labels: ['sequence', 'composition'],
    unit: null,
    attrs: {
      format: isFastq ? 'FASTQ' : 'FASTA',
      columns: [...COLUMNS],
      sequenceIds: ids,
      descriptions,
      recordCount: records.length,
    },
  }];
}
