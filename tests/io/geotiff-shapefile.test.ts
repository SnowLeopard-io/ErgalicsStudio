import { describe, it, expect } from 'vitest';
import { zlibSync } from 'fflate';
import { loadGeoTiff } from '@/core/io/geotiff';
import { loadShapefile, loadDbf } from '@/core/io/shapefile';
import { loadScientificData } from '@/core/io/scientific';
import { detectScientificFormat, scientificFormatFromName } from '@/core/fileFormat';

interface TiffOptions {
  width: number;
  height: number;
  samples: number;
  bits: number;
  sampleFormat: number;
  compression?: number;
  pixelData: Uint8Array;
  geo?: boolean;
}

/** Build a minimal little-endian strip-based TIFF/GeoTIFF fixture. */
function makeTiff(opts: TiffOptions): Uint8Array {
  const tags: { tag: number; type: number; values: number[] }[] = [
    { tag: 256, type: 4, values: [opts.width] },
    { tag: 257, type: 4, values: [opts.height] },
    { tag: 258, type: 3, values: Array(opts.samples).fill(opts.bits) },
    { tag: 259, type: 3, values: [opts.compression ?? 1] },
    { tag: 273, type: 4, values: [0] }, // patched below
    { tag: 277, type: 3, values: [opts.samples] },
    { tag: 278, type: 4, values: [opts.height] },
    { tag: 279, type: 4, values: [opts.pixelData.length] },
    { tag: 284, type: 3, values: [1] },
    { tag: 339, type: 3, values: Array(opts.samples).fill(opts.sampleFormat) },
  ];
  if (opts.geo) {
    tags.push(
      { tag: 33550, type: 12, values: [10, 10, 0] },
      { tag: 33922, type: 12, values: [0, 0, 0, 500000, 4500000, 0] },
      // GeoKeyDirectory: version, revision, minor, count=2, then two keys.
      { tag: 34735, type: 3, values: [1, 1, 0, 2, 1024, 0, 1, 1, 3072, 0, 1, 32632] },
      { tag: 34737, type: 2, values: [...'WGS 84 / UTM zone 32N|'].map((c) => c.charCodeAt(0)) },
    );
  }
  const typeSize: Record<number, number> = { 2: 1, 3: 2, 4: 4, 12: 8 };
  const extraBytes = tags.reduce((n, t) => {
    const size = typeSize[t.type]! * t.values.length;
    return n + (size > 4 ? size : 0);
  }, 0);
  const dataStart = 8 + 2 + tags.length * 12 + 4;
  tags.find((t) => t.tag === 273)!.values = [dataStart];
  const bytes = new Uint8Array(dataStart + opts.pixelData.length + extraBytes);
  const dv = new DataView(bytes.buffer);
  bytes.set([0x49, 0x49], 0);
  dv.setUint16(2, 42, true);
  dv.setUint32(4, 8, true);
  dv.setUint16(8, tags.length, true);

  let valueCursor = dataStart + opts.pixelData.length;
  tags.forEach((entry, i) => {
    const pos = 10 + i * 12;
    dv.setUint16(pos, entry.tag, true);
    dv.setUint16(pos + 2, entry.type, true);
    dv.setUint32(pos + 4, entry.values.length, true);
    const size = typeSize[entry.type]! * entry.values.length;
    const buf = new Uint8Array(size);
    const bv = new DataView(buf.buffer);
    entry.values.forEach((v, j) => {
      if (entry.type === 2) buf[j] = v;
      else if (entry.type === 3) bv.setUint16(j * 2, v, true);
      else if (entry.type === 4) bv.setUint32(j * 4, v, true);
      else bv.setFloat64(j * 8, v, true);
    });
    if (size <= 4) {
      bytes.set(buf, pos + 8);
    } else {
      dv.setUint32(pos + 8, valueCursor, true);
      bytes.set(buf, valueCursor);
      valueCursor += size;
    }
  });
  bytes.set(opts.pixelData, dataStart);
  return bytes;
}

function makeShp(shapes: Uint8Array[], shapeType: number): Uint8Array {
  const bodyLen = shapes.reduce((n, s) => n + 8 + s.length, 0);
  const bytes = new Uint8Array(100 + bodyLen);
  const dv = new DataView(bytes.buffer);
  dv.setUint32(0, 9994, false);
  dv.setUint32(24, bytes.length / 2, false);
  dv.setInt32(28, 1000, true);
  dv.setInt32(32, shapeType, true);
  dv.setFloat64(36, -10, true);
  dv.setFloat64(44, -20, true);
  dv.setFloat64(52, 30, true);
  dv.setFloat64(60, 40, true);
  let off = 100;
  shapes.forEach((s, i) => {
    dv.setInt32(off, i + 1, false);
    dv.setInt32(off + 4, s.length / 2, false);
    bytes.set(s, off + 8);
    off += 8 + s.length;
  });
  return bytes;
}

function pointRecord(x: number, y: number): Uint8Array {
  const out = new Uint8Array(20);
  const dv = new DataView(out.buffer);
  dv.setInt32(0, 1, true);
  dv.setFloat64(4, x, true);
  dv.setFloat64(12, y, true);
  return out;
}

function polyLineRecord(parts: number[][][]): Uint8Array {
  const numPoints = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(44 + parts.length * 4 + numPoints * 16);
  const dv = new DataView(out.buffer);
  dv.setInt32(0, 3, true);
  dv.setFloat64(4, -10, true);
  dv.setFloat64(12, -20, true);
  dv.setFloat64(20, 30, true);
  dv.setFloat64(28, 40, true);
  dv.setInt32(36, parts.length, true);
  dv.setInt32(40, numPoints, true);
  let pIdx = 0;
  parts.forEach((part, i) => {
    dv.setInt32(44 + i * 4, pIdx, true);
    part.forEach(([x, y]) => {
      const o = 44 + parts.length * 4 + pIdx * 16;
      dv.setFloat64(o, x, true);
      dv.setFloat64(o + 8, y, true);
      pIdx += 1;
    });
  });
  return out;
}

describe('GeoTIFF and Shapefile readers', () => {
  it('reads float32 GeoTIFF bands with CRS and geotransform metadata', async () => {
    const floats = new Float32Array([1.5, 2.5, 3.5, 4.5]);
    const tiff = makeTiff({
      width: 2, height: 2, samples: 1, bits: 32, sampleFormat: 3,
      pixelData: new Uint8Array(floats.buffer), geo: true,
    });
    const vars = await loadGeoTiff(tiff);
    expect(vars).toHaveLength(1);
    expect(vars[0]?.name).toBe('band_0');
    expect(vars[0]?.shape).toEqual([2, 2]);
    expect(Array.from(vars[0]!.data)).toEqual([1.5, 2.5, 3.5, 4.5]);
    expect(vars[0]?.unit).toBe('m');
    expect(vars[0]?.attrs?.origin).toEqual([500000, 4500000]);
    expect(vars[0]?.attrs?.crs).toBe(32632);
    expect(detectScientificFormat(tiff)).toBe('geotiff');
  });

  it('decodes multi-band PackBits and Deflate compressed strips', async () => {
    // Chunky 2x2 RGB-less 2-band pixels: [1,5, 2,6, 3,7, 4,8]
    const raw = new Uint8Array([1, 5, 2, 6, 3, 7, 4, 8]);
    const packBits = new Uint8Array([7, ...raw]); // one literal run of 8 bytes
    const a = await loadGeoTiff(makeTiff({
      width: 2, height: 2, samples: 2, bits: 8, sampleFormat: 1,
      compression: 32773, pixelData: packBits,
    }));
    expect(a.map((v) => v.name)).toEqual(['band_0', 'band_1']);
    expect(Array.from(a[0]!.data)).toEqual([1, 2, 3, 4]);
    expect(Array.from(a[1]!.data)).toEqual([5, 6, 7, 8]);

    const b = await loadGeoTiff(makeTiff({
      width: 2, height: 2, samples: 1, bits: 8, sampleFormat: 1,
      compression: 8, pixelData: zlibSync(raw),
    }));
    expect(Array.from(b[0]!.data)).toEqual([1, 5, 2, 6]);
  });

  it('reads Shapefile points, polylines and companion DBF attributes', () => {
    const shp = makeShp([
      pointRecord(1, 2),
      pointRecord(3, 4),
    ], 1);
    const points = loadShapefile(shp);
    expect(points[0]?.name).toBe('points');
    expect(points[0]?.shape).toEqual([2, 2]);
    expect(Array.from(points[0]!.data)).toEqual([1, 2, 3, 4]);
    expect(points[0]?.attrs?.shapeType).toBe('Point');
    expect(points[0]?.attrs?.recordNumbers).toEqual([1, 2]);
    expect(detectScientificFormat(shp)).toBe('shapefile');

    const poly = makeShp([polyLineRecord([[[0, 0], [1, 1]], [[2, 2], [3, 3]]])], 3);
    const lineVars = loadShapefile(poly);
    expect(lineVars[0]?.name).toBe('vertices');
    expect(lineVars[0]?.shape).toEqual([4, 2]);
    expect(Array.from(lineVars[1]!.data)).toEqual([0, 2]);
    expect(lineVars[0]?.attrs?.shapeType).toBe('PolyLine');

    const dbf = new Uint8Array(32 + 32 + 1 + 12 + 1);
    const dv = new DataView(dbf.buffer);
    dv.setUint32(4, 1, true);
    dv.setUint16(8, 65, true);
    dv.setUint16(10, 13, true);
    dbf.set([0x49, 0x44, 0, 0, 0, 0, 0, 0, 0, 0, 0], 32); // "ID"
    dbf[43] = 0x4e; // 'N'
    dbf[48] = 4;
    dbf[65] = 0x0d;
    dbf.set([0x20, 0x20, 0x20, 0x37], 66); // 7
    const attrs = loadDbf(dbf);
    expect(attrs).toEqual([{ ID: 7 }]);
    expect(loadShapefile(shp, dbf)[0]?.attrs?.attributes).toEqual([{ ID: 7 }]);
  });

  it('routes GeoTIFF and Shapefile through loadScientificData', async () => {
    expect(scientificFormatFromName('dem.tif')).toBe('geotiff');
    expect(scientificFormatFromName('rivers.shp')).toBe('shapefile');
    const tiff = await loadScientificData(new File([
      makeTiff({ width: 2, height: 2, samples: 1, bits: 8, sampleFormat: 1, pixelData: new Uint8Array([9, 8, 7, 6]) }),
    ], 'dem.tif'));
    expect(tiff[0]?.data[0]).toBe(9);
    expect(tiff[0]?.source).toBe('dem.tif');
    const shp = await loadScientificData(new File([
      makeShp([pointRecord(5, 6)], 1),
    ], 'sites.shp'));
    expect(Array.from(shp[0]!.data)).toEqual([5, 6]);
  });
});
