import { describe, it, expect } from 'vitest';
import { zlibSync } from 'fflate';
import { parseDicom, SUPPORTED_TRANSFER_SYNTAXES } from '../../packages/plugins/src/builtin/med/imaging/imaging';
import {
  TS_DEFLATED, TS_RLE, TS_EXPLICIT,
  decodeRlePixelData, inflateDeflatedDataset, transferSyntaxName,
} from '../../packages/plugins/src/builtin/med/imaging/dicomTransfer';

function u16le(n: number): Uint8Array {
  return new Uint8Array([n & 0xff, (n >> 8) & 0xff]);
}
function u32le(n: number): Uint8Array {
  return new Uint8Array([n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff]);
}
function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function usElement(group: number, elem: number, value: number): Uint8Array {
  return concat(u16le(group), u16le(elem), new TextEncoder().encode('US'), u16le(2), u16le(value));
}
function obElement(group: number, elem: number, value: Uint8Array): Uint8Array {
  const len = value.length % 2 === 0 ? value.length : value.length + 1;
  const padded = new Uint8Array(len);
  padded.set(value);
  return concat(u16le(group), u16le(elem), new TextEncoder().encode('OB'), u16le(0), u32le(len), padded);
}
function part10(tsUid: string, dataset: Uint8Array): ArrayBuffer {
  const preamble = new Uint8Array(132);
  preamble.set(new TextEncoder().encode('DICM'), 128);
  const uid = new TextEncoder().encode(tsUid + '\0');
  const uidLen = uid.length % 2 === 0 ? uid.length : uid.length + 1;
  const uidPadded = new Uint8Array(uidLen);
  uidPadded.set(uid);
  const meta = concat(
    u16le(0x0002), u16le(0x0010), new TextEncoder().encode('UI'), u16le(uidLen), uidPadded,
  );
  const out = concat(preamble, meta, dataset);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}

/** PackBits-encode a byte plane into one RLE segment. */
function packBits(plane: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < plane.length) {
    let run = 1;
    while (i + run < plane.length && plane[i + run] === plane[i] && run < 128) run += 1;
    if (run >= 3) {
      out.push(257 - run, plane[i]!);
      i += run;
    } else {
      const start = i;
      i += 1;
      while (i < plane.length && i - start < 128) {
        let nextRun = 1;
        while (i + nextRun < plane.length && plane[i + nextRun] === plane[i] && nextRun < 3 && i - start + nextRun <= 128) nextRun += 1;
        if (nextRun >= 3) break;
        i += 1;
      }
      const count = i - start;
      out.push(count - 1, ...plane.subarray(start, i));
    }
  }
  return new Uint8Array(out);
}

function rleDataset(rows: number, columns: number, pixels: Uint8Array, bits: number): Uint8Array {
  const high = new Uint8Array(pixels.length / 2);
  const low = new Uint8Array(pixels.length / 2);
  for (let i = 0; i < high.length; i += 1) {
    high[i] = pixels[i * 2]!;
    low[i] = pixels[i * 2 + 1]!;
  }
  const seg0 = packBits(bits === 16 ? high : pixels);
  const seg1 = bits === 16 ? packBits(low) : new Uint8Array();
  const seg0Len = seg0.length % 2 === 0 ? seg0.length : seg0.length + 1;
  const seg0Padded = new Uint8Array(seg0Len);
  seg0Padded.set(seg0);
  const header = new Uint8Array(64);
  header.set(u32le(64), 0);
  if (bits === 16) header.set(u32le(64 + seg0Len), 4);
  const pixelData = concat(header, seg0Padded, bits === 16 ? seg1 : new Uint8Array());
  return concat(
    usElement(0x0028, 0x0002, 1),
    usElement(0x0028, 0x0010, rows),
    usElement(0x0028, 0x0011, columns),
    usElement(0x0028, 0x0100, bits),
    usElement(0x0028, 0x0103, 0),
    obElement(0x7fe0, 0x0010, pixelData),
  );
}

describe('DICOM transfer syntaxes (#8)', () => {
  it('publishes an auditable coverage list including Deflated and RLE', () => {
    expect(SUPPORTED_TRANSFER_SYNTAXES.map((s) => s.uid)).toEqual(
      expect.arrayContaining([TS_EXPLICIT, TS_DEFLATED, TS_RLE]),
    );
    expect(transferSyntaxName(TS_RLE)).toBe('RLE Lossless');
    expect(transferSyntaxName('1.2.840.10008.1.2.4.50')).toContain('1.2.840');
  });

  it('decodes Deflated Explicit VR LE datasets', () => {
    const rows = 2;
    const columns = 3;
    const pixels = new Uint8Array(rows * columns * 2);
    for (let i = 0; i < pixels.length; i += 1) pixels[i] = i * 13 + 1;
    const plain = concat(
      usElement(0x0028, 0x0002, 1),
      usElement(0x0028, 0x0010, rows),
      usElement(0x0028, 0x0011, columns),
      usElement(0x0028, 0x0100, 16),
      usElement(0x0028, 0x0103, 0),
      obElement(0x7fe0, 0x0010, pixels),
    );
    const compressed = zlibSync(plain);
    expect(inflateDeflatedDataset(compressed)).toEqual(plain);
    const parsed = parseDicom(part10(TS_DEFLATED, compressed));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.slice.transferSyntax).toBe(TS_DEFLATED);
      expect(Array.from(parsed.slice.pixelData)).toEqual(Array.from(pixels));
    }
  });

  it('decodes RLE Lossless 8- and 16-bit grayscale PackBits segments', () => {
    const pixels16 = new Uint8Array(24);
    for (let i = 0; i < pixels16.length; i += 1) pixels16[i] = (i % 5) * 40 + 3;
    const rle16 = rleDataset(3, 4, pixels16, 16);
    const parsed = parseDicom(part10(TS_RLE, rle16));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.slice.transferSyntax).toBe(TS_RLE);
      expect(Array.from(parsed.slice.pixelData)).toEqual(Array.from(pixels16));
    }

    const pixels8 = new Uint8Array([1, 1, 1, 1, 2, 3, 4, 5, 9, 9, 9, 9]);
    const header = new Uint8Array(64);
    header.set(u32le(64), 0);
    const seg = packBits(pixels8);
    const padded = new Uint8Array(seg.length % 2 === 0 ? seg.length : seg.length + 1);
    padded.set(seg);
    const plain8 = concat(
      usElement(0x0028, 0x0002, 1),
      usElement(0x0028, 0x0010, 3),
      usElement(0x0028, 0x0011, 4),
      usElement(0x0028, 0x0100, 8),
      usElement(0x0028, 0x0103, 0),
      obElement(0x7fe0, 0x0010, concat(header, padded)),
    );
    const parsed8 = parseDicom(part10(TS_RLE, plain8));
    expect(parsed8.ok).toBe(true);
    if (parsed8.ok) expect(Array.from(parsed8.slice.pixelData)).toEqual(Array.from(pixels8));
  });

  it('rejects malformed RLE / deflated streams explicitly', () => {
    expect(decodeRlePixelData(new Uint8Array(10), 2, 2, 8)).toBeNull();
    expect(inflateDeflatedDataset(new Uint8Array([0xff, 0xfe, 0xfd]))).toBeNull();
    const bad = parseDicom(part10(TS_DEFLATED, new Uint8Array([1, 2, 3])));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.reason).toBe('unsupported-transfer-syntax');
  });
});
