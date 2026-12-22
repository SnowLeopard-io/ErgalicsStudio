import { describe, it, expect } from 'vitest';
import { zlibSync } from 'fflate';
import { loadMzml } from '@/core/io/mzml';
import { detectScientificFormat, scientificFormatFromName } from '@/core/fileFormat';

function b64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function float64Bytes(values: number[]): Uint8Array {
  const buf = new ArrayBuffer(values.length * 8);
  const view = new DataView(buf);
  values.forEach((v, i) => view.setFloat64(i * 8, v, true));
  return new Uint8Array(buf);
}

function float32Bytes(values: number[]): Uint8Array {
  const buf = new ArrayBuffer(values.length * 4);
  const view = new DataView(buf);
  values.forEach((v, i) => view.setFloat32(i * 4, v, true));
  return new Uint8Array(buf);
}

function binaryArray(accession: string, name: string, precision: '64' | '32', bytes: Uint8Array, compressed: boolean): string {
  const precisionCv = precision === '64' ? 'MS:1000523' : 'MS:1000521';
  const compressionCv = compressed ? 'MS:1000574' : 'MS:1000576';
  const payload = compressed ? zlibSync(bytes) : bytes;
  return `<binaryDataArray><cvParam accession="${accession}" name="${name}"/>` +
    `<cvParam accession="${precisionCv}" name="${precision === '64' ? '64-bit float' : '32-bit float'}"/>` +
    `<cvParam accession="${compressionCv}" name="${compressed ? 'zlib compression' : 'no compression'}"/>` +
    `<binary>${b64(payload)}</binary></binaryDataArray>`;
}

function mzmlDoc(compressed: boolean): string {
  const mz = float64Bytes([100.5, 200.25, 300.75]);
  const inten = compressed ? float32Bytes([10, 20, 30]) : float64Bytes([10, 20, 30]);
  return `<?xml version="1.0" encoding="UTF-8"?>` +
    `<mzML xmlns="http://psi.hupo.org/ms/mzml"><run>` +
    `<spectrum id="controllerType=0 controllerNumber=1 scan=1">` +
    `<cvParam accession="MS:1000511" name="ms level" value="1"/>` +
    `<cvParam accession="MS:1000016" name="scan start time" value="12.5" unitName="minute"/>` +
    `<cvParam accession="MS:1000130" name="positive scan"/>` +
    `<binaryDataArrayList count="2">` +
    binaryArray('MS:1000514', 'm/z array', '64', mz, false) +
    binaryArray('MS:1000515', 'intensity array', compressed ? '32' : '64', inten, compressed) +
    `</binaryDataArrayList></spectrum></run></mzML>`;
}

function toBuffer(text: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(text);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

describe('mzML reader', () => {
  it('detects mzML by extension and by XML head', () => {
    expect(scientificFormatFromName('run.MZML')).toBe('mzml');
    expect(detectScientificFormat(new TextEncoder().encode(mzmlDoc(false)))).toBe('mzml');
  });

  it('decodes uncompressed 64-bit m/z + intensity into a [N,2] variable', async () => {
    const vars = await loadMzml(toBuffer(mzmlDoc(false)));
    expect(vars).toHaveLength(1);
    const v = vars[0]!;
    expect(v.name).toContain('scan=1');
    expect(v.shape).toEqual([3, 2]);
    expect(v.labels).toEqual(['m/z', 'intensity']);
    expect(Array.from(v.data)).toEqual([100.5, 10, 200.25, 20, 300.75, 30]);
    expect(v.attrs?.msLevel).toBe(1);
    expect(v.attrs?.retentionTime).toBe(12.5);
    expect(v.attrs?.polarity).toBe('positive');
  });

  it('inflates zlib-compressed 32-bit intensity arrays', async () => {
    const vars = await loadMzml(toBuffer(mzmlDoc(true)));
    const v = vars[0]!;
    expect(Array.from(v.data)).toEqual([100.5, 10, 200.25, 20, 300.75, 30]);
  });

  it('parses a chromatogram into (time, intensity) columns', async () => {
    const time = float64Bytes([1, 2, 3]);
    const inten = float64Bytes([5, 6, 7]);
    const doc = `<mzML><run><chromatogram id="TIC">` +
      `<binaryDataArrayList count="2">` +
      binaryArray('MS:1000529', 'time array', '64', time, false) +
      binaryArray('MS:1000515', 'intensity array', '64', inten, false) +
      `</binaryDataArrayList></chromatogram></run></mzML>`;
    const vars = await loadMzml(toBuffer(doc));
    expect(vars[0]!.labels).toEqual(['time', 'intensity']);
    expect(vars[0]!.unit).toBe('s');
    expect(Array.from(vars[0]!.data)).toEqual([1, 5, 2, 6, 3, 7]);
  });

  it('rejects documents without an mzML root', async () => {
    await expect(loadMzml(toBuffer('<html><body>not mzml</body></html>'))).rejects.toThrow(/mzML/);
  });
});
