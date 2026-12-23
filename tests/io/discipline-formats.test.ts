import { describe, it, expect } from 'vitest';
import { loadFasta } from '@/core/io/fasta';
import { loadNewick } from '@/core/io/newick';
import { decodeJcampNumber, loadJcamp } from '@/core/io/jcamp';
import { loadEdf } from '@/core/io/edf';
import { loadGff } from '@/core/io/gff';
import { loadCif } from '@/core/io/cif';
import { loadScientificData } from '@/core/io/scientific';
import { detectScientificFormat, scientificFormatFromName } from '@/core/fileFormat';

const enc = (s: string) => new TextEncoder().encode(s);

function edfField(value: string | number, len: number): Uint8Array {
  const out = new Uint8Array(len);
  out.fill(0x20);
  const s = String(value).padEnd(len, ' ').slice(0, len);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}

function writeField(target: Uint8Array, offset: number, value: string | number, len: number): void {
  target.set(edfField(value, len), offset);
}

function makeEdf(digitalSamples: number[]): Uint8Array {
  const records = 2;
  const samplesPerRecord = digitalSamples.length / records;
  const headerBytes = 256 + 256;
  const recordBytes = samplesPerRecord * 2;
  const bytes = new Uint8Array(headerBytes + records * recordBytes);
  writeField(bytes, 0, 'EDF+', 8);
  writeField(bytes, 8, 'X Test', 80);
  writeField(bytes, 88, 'X Recording', 80);
  writeField(bytes, 168, '01.01.26', 8);
  writeField(bytes, 176, '10.00.00', 8);
  writeField(bytes, 184, headerBytes, 8);
  writeField(bytes, 236, records, 8);
  writeField(bytes, 244, 1, 8); // 1 s per record → sampleRate = samplesPerRecord
  writeField(bytes, 252, 1, 4);
  const off = 256;
  writeField(bytes, off, 'ECG', 16);
  writeField(bytes, off + 96, 'uV', 8);
  writeField(bytes, off + 104, -100, 8);
  writeField(bytes, off + 112, 100, 8);
  writeField(bytes, off + 120, -1000, 8);
  writeField(bytes, off + 128, 1000, 8);
  writeField(bytes, off + 216, samplesPerRecord, 8);
  const view = new DataView(bytes.buffer);
  digitalSamples.forEach((v, i) => view.setInt16(headerBytes + i * 2, v, true));
  return bytes;
}

describe('discipline-specific scientific readers', () => {
  it('parses FASTA composition and IDs', () => {
    const raw = loadFasta(enc('>seq1 first gene\nACGTACGTNN\n>seq2\nGGCC\n'))[0]!;
    expect(raw.shape).toEqual([2, 8]);
    expect(raw.attrs?.format).toBe('FASTA');
    expect(raw.attrs?.sequenceIds).toEqual(['seq1', 'seq2']);
    expect(Array.from(raw.data.slice(0, 8))).toEqual([10, 2, 2, 2, 2, 2, 0.5, Number.NaN]);
    expect(raw.data[6 + 8]).toBe(1); // seq2 GC fraction
  });

  it('parses FASTQ with Phred+33 quality and rejects length mismatch', () => {
    const raw = loadFasta(enc('@r1\nACGT\n+\nIIII\n'))[0]!;
    expect(raw.attrs?.format).toBe('FASTQ');
    expect(raw.data[0]).toBe(4);
    expect(raw.data[7]).toBe(40); // 'I' = 73 - 33
    expect(() => loadFasta(enc('@r1\nACGT\n+\nII\n'))).toThrow(/length/);
  });

  it('parses Newick trees with quoted labels and branch lengths', () => {
    const raw = loadNewick(enc("(A:0.1,'B leaf':0.3,(C:0.2,D:0.4)internal:0.5)root;"))[0]!;
    expect(raw.shape).toEqual([5, 3]); // 6 nodes - 1 edge for root
    expect(raw.attrs?.leafCount).toBe(4);
    expect(raw.attrs?.leafNames).toEqual(['A', 'B leaf', 'C', 'D']);
    expect(raw.attrs?.rootLabel).toBe('root');
    expect(raw.attrs?.treeHeight).toBeCloseTo(0.9);
    expect(raw.data[0]).toBe(0); // root is parent of the first edge
  });

  it('decodes JCAMP digit compression and XYDATA / XYPOINTS with scale factors', () => {
    expect(decodeJcampNumber('1.2+3')).toBe(1.223); // '+' repeats the preceding digit
    expect(decodeJcampNumber('1.0E+2')).toBe(100);
    const xydata = [
      '##TITLE=Demo Spectrum',
      '##JCAMP-DX=5.00',
      '##XUNITS=cm-1',
      '##YUNITS=absorbance',
      '##XFACTOR=10',
      '##YFACTOR=0.1',
      '##FIRSTX=100',
      '##LASTX=130',
      '##DELTAX=10',
      '##XYDATA=(X++(Y..Y))',
      '10 5 6 7',
      '13 8 9',
      '##END=',
    ].join('\n');
    const var1 = loadJcamp(enc(xydata))[0]!;
    expect(var1.shape).toEqual([5, 2]);
    expect(Array.from(var1.data.filter((_, i) => i % 2 === 0))).toEqual([100, 110, 120, 130, 140]);
    [0.5, 0.6, 0.7, 0.8, 0.9].forEach((v, i) => expect(var1.data[i * 2 + 1]).toBeCloseTo(v));
    expect(var1.attrs?.title).toBe('Demo Spectrum');

    const points = [
      '##XYPOINTS=(XY..XY)',
      '1 2',
      '3 4',
      '##END=',
    ].join('\n');
    const var2 = loadJcamp(enc(points))[0]!;
    expect(Array.from(var2.data)).toEqual([1, 2, 3, 4]);
  });

  it('decodes EDF little-endian samples into physical units', () => {
    const bytes = makeEdf([-1000, 0, 1000, 500]);
    const vars = loadEdf(bytes);
    expect(vars).toHaveLength(1);
    expect(vars[0]!.name).toBe('ECG');
    expect(vars[0]!.unit).toBe('uV');
    expect(vars[0]!.shape).toEqual([4]);
    expect(Array.from(vars[0]!.data)).toEqual([-100, 0, 100, 50]);
    expect(vars[0]!.attrs?.sampleRate).toBe(2);
    expect(vars[0]!.attrs?.startDate).toBe('01.01.26');
  });

  it('parses GFF3 and GTF attributes, counts and stops at ##FASTA', () => {
    const gff = [
      '##gff-version 3',
      'chr1\tsrc\texon\t100\t200\t.\t+\t0\tID=e1;Parent=g1',
      'chr1\tsrc\tgene\t50\t300\t12.5\t-\t.\tID=g1;Name=Alpha%20Beta',
      '##FASTA',
      '>chr1',
      'ACGT',
    ].join('\n');
    const raw = loadGff(enc(gff))[0]!;
    expect(raw.shape).toEqual([2, 4]);
    expect(raw.attrs?.typeCounts).toEqual({ exon: 1, gene: 1 });
    expect(raw.attrs?.seqids).toEqual(['chr1']);
    expect(raw.attrs?.attributes[1]).toEqual({ ID: 'g1', Name: 'Alpha Beta' });
    expect(raw.data[2]).toBe(Number.NaN); // missing score
    expect(raw.data[4 + 2]).toBe(12.5);

    const gtf = 'chr2\tsrc\tCDS\t10\t30\t.\t+\t1\tgene_id "G1"; transcript_id "T1";\n';
    expect(loadGff(enc(gtf))[0]!.attrs?.attributes[0]).toEqual({ gene_id: 'G1', transcript_id: 'T1' });
  });

  it('extracts mmCIF atom sites and unit-cell metadata', () => {
    const cif = [
      'data_1ABC',
      '_cell.length_a 10.5',
      '_space_group.name_H-M_alt "P 1 21 1"',
      'loop_',
      '_atom_site.group_PDB',
      '_atom_site.label_atom_id',
      '_atom_site.type_symbol',
      '_atom_site.Cartn_x',
      '_atom_site.Cartn_y',
      '_atom_site.Cartn_z',
      'ATOM CA C 1.0 2.0 3.0',
      'ATOM N  N 4.0 5.0 6.0',
      '#',
    ].join('\n');
    const raw = loadCif(enc(cif))[0]!;
    expect(raw.shape).toEqual([2, 3]);
    expect(raw.unit).toBe('Å');
    expect(Array.from(raw.data)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(raw.attrs?.atomLabels).toEqual(['CA', 'N']);
    expect(raw.attrs?.typeSymbols).toEqual(['C', 'N']);
    expect(raw.attrs?.cellLengths[0]).toBe(10.5);
    expect(raw.attrs?.spaceGroup).toBe('P 1 21 1');
  });
});

describe('format detection & dispatcher integration', () => {
  it('maps all new extensions and sniffs text heads', () => {
    expect(scientificFormatFromName('seq.fasta')).toBe('fasta');
    expect(scientificFormatFromName('reads.fq')).toBe('fastq');
    expect(scientificFormatFromName('tree.nwk')).toBe('newick');
    expect(scientificFormatFromName('ir.jdx')).toBe('jcamp');
    expect(scientificFormatFromName('eeg.edf')).toBe('edf');
    expect(scientificFormatFromName('ann.gff3')).toBe('gff');
    expect(scientificFormatFromName('structure.cif')).toBe('cif');
    expect(detectScientificFormat(makeEdf([0, 0]))).toBe('edf');
    expect(detectScientificFormat(enc('>seq1\nACGT\n'))).toBe('fasta');
    expect(detectScientificFormat(enc('@r1\nACGT\n+\nIIII\n'))).toBe('fastq');
    expect(detectScientificFormat(enc('##JCAMP-DX=5.00\n##TITLE=X\n'))).toBe('jcamp');
    expect(detectScientificFormat(enc('##gff-version 3\n'))).toBe('gff');
    expect(detectScientificFormat(enc('((A:0.1,B:0.2)root:0.3);'))).toBe('newick');
  });

  it('routes new formats through loadScientificData', async () => {
    const file = (name: string, body: Uint8Array | string) =>
      new File([typeof body === 'string' ? body : body], name);
    const fasta = await loadScientificData(file('demo.fasta', '>s1\nACGT\n'));
    expect(fasta[0]?.source).toBe('demo.fasta');
    expect(fasta[0]?.data[0]).toBe(4);
    const edf = await loadScientificData(file('demo.edf', makeEdf([0, 1000])));
    expect(edf[0]?.unit).toBe('uV');
    const cif = await loadScientificData(file('demo.cif', 'data_X\nloop_\n_atom_site.Cartn_x\n_atom_site.Cartn_y\n_atom_site.Cartn_z\n1 2 3\n'));
    expect(Array.from(cif[0]!.data)).toEqual([1, 2, 3]);
  });
});
