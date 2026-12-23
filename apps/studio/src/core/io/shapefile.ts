// ==========================================================================
// Ergalics Studio — ESRI Shapefile (.shp) geometry reader
//
// Reads the 100-byte file header and Point / PolyLine / Polygon records
// (including M/Z variants) into numeric coordinate variables. An optional
// companion .dbf byte buffer can be supplied to attach attribute records.
// Zero dependencies.
// ==========================================================================

import type { RawVariable } from './types';
import { decodeUtf8 } from './text';

const SHAPE_TYPE: Record<number, string> = {
  0: 'Null',
  1: 'Point',
  3: 'PolyLine',
  5: 'Polygon',
  8: 'PointM',
  11: 'PointZ',
  13: 'PolyLineZ',
  15: 'PolygonZ',
  21: 'MultiPoint',
  28: 'MultiPointZ',
};

/** Parse dBASE III attribute records from a companion `.dbf` file. */
export function loadDbf(bytes: Uint8Array): Record<string, string | number>[] {
  if (bytes.length < 32) throw new Error('DBF file is too short');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const recordCount = dv.getUint32(4, true);
  const headerLen = dv.getUint16(8, true);
  const recordLen = dv.getUint16(10, true);
  const fields: { name: string; type: string; offset: number; length: number }[] = [];
  let pos = 32;
  while (pos + 32 <= headerLen && bytes[pos] !== 0x0d) {
    const name = decodeUtf8(bytes.subarray(pos, pos + 11)).replace(/\0.*$/, '').trim();
    const type = String.fromCharCode(bytes[pos + 11]!);
    const length = bytes[pos + 16]!;
    if (name && length > 0) fields.push({ name, type, offset: pos, length });
    pos += 32;
  }
  const out: Record<string, string | number>[] = [];
  for (let r = 0; r < recordCount && headerLen + r * recordLen + 1 <= bytes.length; r += 1) {
    if (bytes[headerLen + r * recordLen] === 0x2a) continue; // deleted record
    const row: Record<string, string | number> = {};
    let off = headerLen + r * recordLen + 1;
    for (const f of fields) {
      const cell = decodeUtf8(bytes.subarray(off, off + f.length)).trim();
      off += f.length;
      const numeric = f.type === 'N' || f.type === 'F';
      const n = numeric && cell !== '' ? Number(cell) : Number.NaN;
      row[f.name] = numeric && Number.isFinite(n) ? n : cell;
    }
    out.push(row);
  }
  return out;
}

/** Load point/polyline/polygon geometry from an ESRI `.shp` file. */
export function loadShapefile(bytes: Uint8Array, dbf?: Uint8Array): RawVariable[] {
  if (bytes.length < 100) throw new Error('Shapefile is too short');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fileCode = dv.getUint32(0, false);
  if (fileCode !== 9994) throw new Error('Invalid Shapefile: missing 9994 file code');
  const fileLengthWords = dv.getUint32(24, false);
  if (fileLengthWords * 2 > bytes.length) throw new Error('Truncated Shapefile');
  const shapeType = dv.getInt32(32, true);
  const bbox = [36, 44, 52, 60].map((o) => dv.getFloat64(o, true));

  const points: number[] = [];
  const partOffsets: number[] = [];
  const recordNumbers: number[] = [];
  const isPartShape = shapeType === 3 || shapeType === 5 || shapeType === 13
    || shapeType === 15 || shapeType === 21 || shapeType === 28;
  let offset = 100;

  while (offset + 8 <= bytes.length) {
    const recordNumber = dv.getInt32(offset, false);
    const contentWords = dv.getInt32(offset + 4, false);
    const body = offset + 8;
    const end = body + contentWords * 2;
    if (contentWords <= 0 || end > bytes.length) break;
    offset = end;

    const recType = dv.getInt32(body, true);
    if (recType === 0) continue; // Null shape
    if (isPartShape) {
      const numParts = dv.getInt32(body + 36, true);
      const numPoints = dv.getInt32(body + 40, true);
      const partsStart = body + 44;
      const ptsStart = partsStart + numParts * 4;
      if (ptsStart + numPoints * 16 > end) break;
      for (let p = 0; p < numParts; p += 1) {
        partOffsets.push(points.length / 2 + dv.getInt32(partsStart + p * 4, true));
      }
      for (let i = 0; i < numPoints; i += 1) {
        points.push(
          dv.getFloat64(ptsStart + i * 16, true),
          dv.getFloat64(ptsStart + i * 16 + 8, true),
        );
      }
    } else if (recType === 1 || recType === 8 || recType === 11) {
      points.push(dv.getFloat64(body + 4, true), dv.getFloat64(body + 12, true));
    } else {
      continue;
    }
    recordNumbers.push(recordNumber);
  }

  if (!recordNumbers.length) throw new Error('Shapefile contains no supported geometry records');
  const attrs: Record<string, unknown> = {
    format: 'ESRI Shapefile',
    shapeType: SHAPE_TYPE[shapeType] ?? `Unknown (${shapeType})`,
    shapeTypeCode: shapeType,
    recordCount: recordNumbers.length,
    bbox: { xmin: bbox[0], ymin: bbox[1], xmax: bbox[2], ymax: bbox[3] },
    recordNumbers,
  };
  if (dbf) attrs.attributes = loadDbf(dbf);

  const out: RawVariable[] = [{
    name: isPartShape ? 'vertices' : 'points',
    data: Float64Array.from(points),
    shape: [points.length / 2, 2],
    labels: ['vertex', 'coordinate'],
    attrs: { ...attrs, columns: ['x', 'y'] },
  }];
  if (isPartShape) {
    out.push({
      name: 'part_offsets',
      data: Float64Array.from(partOffsets),
      shape: [partOffsets.length],
      labels: ['part'],
      attrs: { format: 'ESRI Shapefile', description: 'zero-based vertex index where each part begins' },
    });
  }
  return out;
}
