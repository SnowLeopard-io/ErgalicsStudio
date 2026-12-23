// ==========================================================================
// Ergalics Studio — GeoTIFF / TIFF raster reader
//
// Reads TIFF IFDs (strip-based, chunky or planar) with None / LZW / Deflate /
// PackBits compression, 8/16/32/64-bit integer and IEEE float samples, plus
// GeoTIFF geo-referencing tags (model pixel scale, tiepoint, transformation,
// GeoKeys and CRS ASCII). Zero dependencies aside from the existing `fflate`
// used for compressed strips.
// ==========================================================================

import type { RawVariable } from './types';
import { decodeUtf8 } from './text';

interface IfdEntry {
  type: number;
  count: number;
  fieldOffset: number;
}

type Ifd = Map<number, IfdEntry>;

const TYPE_SIZE: Record<number, number> = {
  1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 1, 9: 2, 10: 4,
  11: 4, 12: 8, 13: 4, 16: 8, 17: 8, 18: 8,
};

function readNumber(dv: DataView, pos: number, type: number, le: boolean): number {
  switch (type) {
    case 1: return dv.getUint8(pos);
    case 3: return dv.getUint16(pos, le);
    case 4: return dv.getUint32(pos, le);
    case 6: return dv.getInt8(pos);
    case 8: return dv.getInt8(pos);
    case 9: return dv.getInt16(pos, le);
    case 11: return dv.getFloat32(pos, le);
    case 12: return dv.getFloat64(pos, le);
    case 16: return Number(dv.getBigUint64(pos, le));
    case 17: return Number(dv.getBigInt64(pos, le));
    case 5: return dv.getUint32(pos, le) / dv.getUint32(pos + 4, le);
    case 10: return dv.getInt32(pos, le) / dv.getInt32(pos + 4, le);
    default: return Number.NaN;
  }
}

function entryValues(dv: DataView, entry: IfdEntry | undefined, le: boolean): number[] {
  if (!entry) return [];
  const size = TYPE_SIZE[entry.type];
  if (!size) return [];
  const total = size * entry.count;
  const base = total <= 4 ? entry.fieldOffset : dv.getUint32(entry.fieldOffset, le);
  if (base + total > dv.byteLength) return [];
  const out: number[] = [];
  for (let i = 0; i < entry.count; i += 1) out.push(readNumber(dv, base + i * size, entry.type, le));
  return out;
}

function entryAscii(dv: DataView, entry: IfdEntry | undefined, le: boolean): string {
  if (!entry || entry.type !== 2) return '';
  const base = entry.count <= 4 ? entry.fieldOffset : dv.getUint32(entry.fieldOffset, le);
  if (base + entry.count > dv.byteLength) return '';
  return decodeUtf8(new Uint8Array(dv.buffer, dv.byteOffset + base, Math.max(0, entry.count - 1)));
}

function readIfd(dv: DataView, offset: number, le: boolean): { entries: Ifd; next: number } {
  if (offset + 2 > dv.byteLength) return { entries: new Map(), next: 0 };
  const count = dv.getUint16(offset, le);
  const entries: Ifd = new Map();
  for (let i = 0; i < count; i += 1) {
    const pos = offset + 2 + i * 12;
    if (pos + 12 > dv.byteLength) break;
    entries.set(dv.getUint16(pos, le), {
      type: dv.getUint16(pos + 2, le),
      count: dv.getUint32(pos + 4, le),
      fieldOffset: pos + 8,
    });
  }
  const nextPos = offset + 2 + count * 12;
  return { entries, next: nextPos + 4 <= dv.byteLength ? dv.getUint32(nextPos, le) : 0 };
}

/** TIFF LZW uses MSB-first variable-width codes (9 → 12 bits). */
function decodeLzw(input: Uint8Array): Uint8Array {
  const dict: number[][] = Array.from({ length: 256 }, (_, i) => [i]);
  dict.push([], []); // 256 = Clear, 257 = EOI
  let bitPos = 0;
  let codeSize = 9;
  let prev: number[] | null = null;
  const out: number[] = [];
  const readCode = (): number => {
    if (bitPos + codeSize > input.length * 8) return 257;
    let code = 0;
    for (let b = 0; b < codeSize; b += 1) {
      const p = bitPos + b;
      code = (code << 1) | ((input[p >> 3]! >> (7 - (p & 7))) & 1);
    }
    bitPos += codeSize;
    return code;
  };
  for (;;) {
    const code = readCode();
    if (code === 256) { dict.length = 258; codeSize = 9; prev = null; continue; }
    if (code === 257) break;
    let entry: number[];
    if (code < dict.length) entry = dict[code]!;
    else if (prev && code === dict.length) entry = [...prev, prev[0]!];
    else throw new Error('Invalid TIFF LZW code');
    for (const b of entry) out.push(b);
    if (prev) {
      dict.push([...prev, entry[0]!]);
      if (dict.length === (1 << codeSize) && codeSize < 12) codeSize += 1;
    }
    prev = entry;
  }
  return Uint8Array.from(out);
}

function decodePackBits(input: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < input.length) {
    const n = input[i++]!;
    if (n <= 127) {
      const len = n + 1;
      for (let j = 0; j < len && i < input.length; j += 1) out.push(input[i++]!);
    } else if (n >= 129) {
      const len = 257 - n;
      const v = input[i++]!;
      for (let j = 0; j < len; j += 1) out.push(v);
    }
  }
  return Uint8Array.from(out);
}

async function decompressStrip(compression: number, raw: Uint8Array): Promise<Uint8Array> {
  if (compression === 1 || compression === 0) return raw;
  if (compression === 5) return decodeLzw(raw);
  if (compression === 32773) return decodePackBits(raw);
  if (compression === 8 || compression === 32946) {
    const { unzlibSync, inflateSync } = await import('fflate');
    try { return unzlibSync(raw); } catch { return inflateSync(raw); }
  }
  throw new Error(`Unsupported TIFF compression: ${compression}`);
}

function readSample(dv: DataView, pos: number, bits: number, format: number, le: boolean): number {
  switch (bits) {
    case 8: return format === 2 ? dv.getInt8(pos) : dv.getUint8(pos);
    case 16: return format === 2 ? dv.getInt16(pos, le) : dv.getUint16(pos, le);
    case 32: return format === 3 ? dv.getFloat32(pos, le)
      : format === 2 ? dv.getInt32(pos, le) : dv.getUint32(pos, le);
    case 64: return format === 3 ? dv.getFloat64(pos, le)
      : format === 2 ? Number(dv.getBigInt64(pos, le)) : Number(dv.getBigUint64(pos, le));
    default: throw new Error(`Unsupported TIFF sample bit depth: ${bits}`);
  }
}

function parseGeoKeys(directory: number[], doubles: number[], ascii: string): Record<number, number | string> {
  const count = directory[3] ?? 0;
  const keys: Record<number, number | string> = {};
  for (let i = 0; i < count; i += 1) {
    const key = directory[4 + i * 4];
    const loc = directory[5 + i * 4];
    const n = directory[6 + i * 4] ?? 0;
    const val = directory[7 + i * 4];
    if (key === undefined) break;
    if (loc === 0) keys[key] = val ?? 0;
    else if (loc === 34736) keys[key] = doubles[val ?? 0] ?? val ?? 0;
    else if (loc === 34737) keys[key] = ascii.slice(val ?? 0, (val ?? 0) + n).replace(/\|+$/, '');
  }
  return keys;
}

/** Load GeoTIFF / TIFF raster bands into float64 [height, width] variables. */
export async function loadGeoTiff(bytes: Uint8Array): Promise<RawVariable[]> {
  if (bytes.length < 8) throw new Error('TIFF file is too short');
  const order = decodeUtf8(bytes.subarray(0, 2));
  if (order !== 'II' && order !== 'MM') throw new Error('Invalid TIFF: missing byte-order mark');
  const le = order === 'II';
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint16(2, le) !== 42) throw new Error('Invalid TIFF: missing magic 42');

  const out: RawVariable[] = [];
  let ifdOffset = dv.getUint32(4, le);
  let ifdIndex = 0;

  while (ifdOffset && ifdOffset + 2 <= dv.byteLength && ifdIndex < 16) {
    const { entries, next } = readIfd(dv, ifdOffset, le);
    ifdOffset = next;
    const get = (tag: number) => entryValues(dv, entries.get(tag), le);
    const width = get(256)[0];
    const height = get(257)[0];
    if (!width || !height || width > 65536 || height > 65536) {
      ifdIndex += 1;
      continue;
    }
    const bitsList = get(258);
    const bits = bitsList[0] ?? 8;
    const samples = get(277)[0] ?? 1;
    const compression = get(259)[0] ?? 1;
    const planar = get(284)[0] ?? 1;
    const rowsPerStrip = Math.min(height, get(278)[0] ?? height);
    const formats = get(339);
    const stripOffsets = get(273);
    const stripByteCounts = get(279);
    if (!stripOffsets.length || !stripByteCounts.length) {
      throw new Error('Tiled GeoTIFF is not supported; expected strip-based layout');
    }
    if (planar !== 1 && planar !== 2) throw new Error(`Unsupported TIFF planar configuration: ${planar}`);
    if (bitsList.length > 1 && bitsList.some((b) => b !== bits)) {
      throw new Error('Heterogeneous TIFF sample bit depths are not supported');
    }
    const bytesPerSample = bits / 8;
    if (!Number.isInteger(bytesPerSample)) throw new Error(`Unsupported TIFF bit depth: ${bits}`);

    const geoKeys = parseGeoKeys(get(34735), get(34736), entryAscii(dv, entries.get(34737), le));
    const pixelScale = get(33550);
    const tiepoint = get(33922);
    const modelTransformation = get(34264);
    const noData = entryAscii(dv, entries.get(42113), le).trim();
    const pixelScaleValid = pixelScale.length >= 2 && pixelScale[0]! > 0 && pixelScale[1]! > 0;
    const origin = pixelScaleValid && tiepoint.length >= 6
      ? [tiepoint[3]! - tiepoint[0]! * pixelScale[0]!, tiepoint[4]! + tiepoint[1]! * pixelScale[1]!]
      : undefined;
    const modelType = geoKeys[1024];
    const unit = modelType === 2 ? 'deg' : modelType === 1 ? 'm' : undefined;
    const crs = geoKeys[3072] ?? geoKeys[3076] ?? geoKeys[32767];

    const stripsPerSample = Math.ceil(height / rowsPerStrip);
    const expectedStrips = stripsPerSample * (planar === 2 ? samples : 1);
    const bands = Array.from({ length: samples }, () => new Float64Array(width * height));

    for (let s = 0; s < Math.min(expectedStrips, stripOffsets.length); s += 1) {
      const off = stripOffsets[s]!;
      const len = stripByteCounts[s]!;
      if (off + len > dv.byteLength) continue;
      const raw = bytes.subarray(off, off + len);
      const decoded = await decompressStrip(compression, raw);
      const stripDv = new DataView(decoded.buffer, decoded.byteOffset, decoded.byteLength);
      const pixels = Math.floor(decoded.byteLength / (bytesPerSample * (planar === 1 ? samples : 1)));
      const rowStart = (s % stripsPerSample) * rowsPerStrip;
      if (rowStart >= height) continue;
      const rows = Math.min(rowsPerStrip, height - rowStart);
      const band = planar === 2 ? Math.floor(s / stripsPerSample) : 0;
      const samplesPerPixel = planar === 1 ? samples : 1;

      for (let p = 0; p < pixels; p += 1) {
        const row = rowStart + Math.floor(p / width);
        if (row >= rowStart + rows) break;
        const col = p % width;
        for (let b = 0; b < samplesPerPixel; b += 1) {
          const targetBand = planar === 1 ? b : band;
          const fmt = formats[targetBand] ?? formats[0] ?? 1;
          const value = readSample(
            stripDv, (p * samplesPerPixel + b) * bytesPerSample, bits, fmt, le,
          );
          bands[targetBand]![row * width + col] = value;
        }
      }
    }

    for (let b = 0; b < samples; b += 1) {
      const name = ifdIndex === 0 ? `band_${b}` : `ifd_${ifdIndex}_band_${b}`;
      out.push({
        name,
        data: bands[b]!,
        shape: [height, width],
        labels: ['row', 'column'],
        unit,
        attrs: {
          format: 'GeoTIFF',
          ifdIndex,
          bandIndex: b,
          bandCount: samples,
          width,
          height,
          bitsPerSample: bits,
          sampleFormat: formats[b] ?? formats[0] ?? 1,
          compression,
          pixelScale: pixelScaleValid ? pixelScale.slice(0, 3) : undefined,
          tiepoint: tiepoint.length >= 6 ? tiepoint.slice(0, 6) : undefined,
          modelTransformation: modelTransformation.length === 16 ? modelTransformation : undefined,
          origin,
          geoKeys,
          crs,
          noData: noData || undefined,
        },
      });
    }
    ifdIndex += 1;
  }
  if (!out.length) throw new Error('TIFF file contains no readable raster IFD');
  return out;
}
