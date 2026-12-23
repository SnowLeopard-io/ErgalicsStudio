// ==========================================================================
// Ergalics Studio — LAS 1.2 / 1.4 LiDAR point-cloud reader
//
// Reads the public header block, VLR directory and point records (formats
// 0–3 and 6–8) into georeferenced XYZ points plus intensity and
// classification channels. Zero dependencies.
// ==========================================================================

import type { RawVariable } from './types';
import { decodeUtf8 } from './text';

/** Point-record byte lengths keyed by LAS point data record format. */
const RECORD_BYTES: Record<number, number> = {
  0: 20, 1: 28, 2: 26, 3: 34, 6: 30, 7: 36, 8: 38,
};

/** Load georeferenced points and attributes from a LAS 1.2/1.4 file. */
export function loadLas(bytes: Uint8Array): RawVariable[] {
  if (bytes.length < 227 || decodeUtf8(bytes.subarray(0, 4)) !== 'LASF') {
    throw new Error('Invalid LAS file: missing LASF header');
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = `${dv.getUint8(24)}.${dv.getUint8(25)}`;
  const headerSize = dv.getUint16(94, true);
  const pointOffset = dv.getUint32(96, true);
  const vlrCount = dv.getUint32(100, true);
  const pointFormat = dv.getUint8(104);
  const recordLen = dv.getUint16(105, true);
  const legacyPoints = dv.getUint32(107, true);
  const scale = [dv.getFloat64(131, true), dv.getFloat64(139, true), dv.getFloat64(147, true)];
  const offset = [dv.getFloat64(155, true), dv.getFloat64(163, true), dv.getFloat64(171, true)];
  const expectedLen = RECORD_BYTES[pointFormat];
  if (!expectedLen || recordLen < expectedLen || pointOffset + recordLen > bytes.length) {
    throw new Error(`Unsupported LAS point format ${pointFormat} (record length ${recordLen})`);
  }

  const vlrs: { userId: string; recordId: number; length: number }[] = [];
  let vlrPos = headerSize;
  for (let i = 0; i < vlrCount && vlrPos + 54 <= bytes.length; i += 1) {
    const userId = decodeUtf8(bytes.subarray(vlrPos + 2, vlrPos + 18)).replace(/\0+$/g, '');
    vlrs.push({
      userId,
      recordId: dv.getUint16(vlrPos + 18, true),
      length: dv.getUint16(vlrPos + 20, true),
    });
    vlrPos += 54 + dv.getUint16(vlrPos + 20, true);
  }

  const declared = version.startsWith('1.4') ? Number(dv.getBigUint64(247, true)) : legacyPoints;
  const maxPoints = Math.max(0, Math.floor((bytes.length - pointOffset) / recordLen));
  const count = Math.min(declared || maxPoints, maxPoints);
  if (!count) throw new Error('LAS file contains no point records');

  const points = new Float64Array(count * 3);
  const intensity = new Float64Array(count);
  const classification = new Float64Array(count);
  const hasRgb = pointFormat === 2 || pointFormat === 3 || pointFormat === 7 || pointFormat === 8;
  const rgb = hasRgb ? new Float64Array(count * 3) : null;

  for (let i = 0; i < count; i += 1) {
    const p = pointOffset + i * recordLen;
    const x = dv.getInt32(p, true);
    const y = dv.getInt32(p + 4, true);
    const z = dv.getInt32(p + 8, true);
    points[i * 3] = x * scale[0]! + offset[0]!;
    points[i * 3 + 1] = y * scale[1]! + offset[1]!;
    points[i * 3 + 2] = z * scale[2]! + offset[2]!;
    intensity[i] = dv.getUint16(p + 12, true);
    classification[i] = pointFormat >= 6
      ? dv.getUint8(p + 16) & 0x1f
      : dv.getUint8(p + 15);
    if (rgb) {
      const rgbOff = pointFormat >= 6 ? p + 30 : p + 20;
      rgb[i * 3] = dv.getUint16(rgbOff, true);
      rgb[i * 3 + 1] = dv.getUint16(rgbOff + 2, true);
      rgb[i * 3 + 2] = dv.getUint16(rgbOff + 4, true);
    }
  }

  const attrs = {
    format: `LAS ${version}`,
    pointFormat,
    pointCount: count,
    scale,
    offset,
    vlrs,
    columns: ['x', 'y', 'z'],
  };
  const out: RawVariable[] = [{
    name: 'points',
    data: points,
    shape: [count, 3],
    labels: ['point', 'coordinate'],
    unit: 'm',
    attrs,
  }];
  out.push({
    name: 'intensity',
    data: intensity,
    shape: [count],
    labels: ['point'],
    attrs: { format: `LAS ${version}`, pointCount: count },
  });
  out.push({
    name: 'classification',
    data: classification,
    shape: [count],
    labels: ['point'],
    attrs: { format: `LAS ${version}`, pointCount: count },
  });
  if (rgb) {
    out.push({
      name: 'rgb',
      data: rgb,
      shape: [count, 3],
      labels: ['point', 'channel'],
      attrs: { format: `LAS ${version}`, pointCount: count, columns: ['red', 'green', 'blue'] },
    });
  }
  return out;
}
