import { describe, it, expect } from 'vitest';
import { loadStl } from '@/core/io/stl';
import { loadObj } from '@/core/io/obj';
import { loadGltf } from '@/core/io/gltf';
import { loadLas } from '@/core/io/las';
import { loadScientificData } from '@/core/io/scientific';
import { detectScientificFormat, scientificFormatFromName } from '@/core/fileFormat';

const enc = (s: string) => new TextEncoder().encode(s);

function asciiStl(): string {
  return [
    'solid demo',
    '  facet normal 0 0 1',
    '    outer loop',
    '      vertex 0 0 0',
    '      vertex 1 0 0',
    '      vertex 0 1 0',
    '    endloop',
    '  endfacet',
    'endsolid demo',
  ].join('\n');
}

function binaryStl(): Uint8Array {
  const bytes = new Uint8Array(84 + 50);
  const text = enc('binary demo');
  bytes.set(text, 0);
  const dv = new DataView(bytes.buffer);
  dv.setUint32(80, 1, true);
  const off = 84;
  dv.setFloat32(off, 0, true);
  dv.setFloat32(off + 4, 0, true);
  dv.setFloat32(off + 8, 1, true);
  const verts = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  verts.forEach((v, i) => dv.setFloat32(off + 12 + i * 4, v, true));
  return bytes;
}

function gltfDoc(): Uint8Array {
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const idx = new Uint16Array([0, 1, 2]);
  const bin = new Uint8Array(pos.byteLength + idx.byteLength);
  bin.set(new Uint8Array(pos.buffer), 0);
  bin.set(new Uint8Array(idx.buffer), pos.byteLength);
  const b64 = btoa(String.fromCharCode(...bin));
  const doc = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: bin.length, uri: `data:application/octet-stream;base64,${b64}` }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pos.byteLength },
      { buffer: 0, byteOffset: pos.byteLength, byteLength: idx.byteLength },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    meshes: [{ name: 'tri', primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
  };
  return enc(JSON.stringify(doc));
}

function lasHeader(version: '1.2' | '1.4', pointFormat: number, recordLen: number): Uint8Array {
  const headerSize = version === '1.4' ? 375 : 227;
  const bytes = new Uint8Array(headerSize);
  bytes.set(enc('LASF'), 0);
  const dv = new DataView(bytes.buffer);
  dv.setUint8(24, Number(version[0]));
  dv.setUint8(25, Number(version[2]));
  dv.setUint16(94, headerSize, true);
  dv.setUint32(96, headerSize, true);
  dv.setUint32(100, 0, true);
  dv.setUint8(104, pointFormat);
  dv.setUint16(105, recordLen, true);
  dv.setUint32(107, 1, true);
  [0.01, 0.01, 0.01].forEach((s, i) => dv.setFloat64(131 + i * 8, s, true));
  [1000, 2000, 3000].forEach((o, i) => dv.setFloat64(155 + i * 8, o, true));
  if (version === '1.4') dv.setBigUint64(247, 1n, true);
  return bytes;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

describe('geometry & LiDAR scientific readers', () => {
  it('parses ASCII and binary STL facets', () => {
    const a = loadStl(enc(asciiStl()));
    expect(a[0]?.shape).toEqual([1, 3, 3]);
    expect(Array.from(a[0]!.data)).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    expect(a[1]?.shape).toEqual([1, 3]);
    expect(a[0]?.attrs?.format).toBe('STL (ASCII)');

    const b = loadStl(binaryStl());
    expect(b[0]?.shape).toEqual([1, 3, 3]);
    expect(Array.from(b[0]!.data)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(Array.from(b[1]!.data)).toEqual([0, 0, 1]);
    expect(b[0]?.attrs?.format).toBe('STL (binary)');
    expect(b[0]?.attrs?.header).toBe('binary demo');
  });

  it('parses OBJ vertices, normals and triangulated faces with negative indices', () => {
    const obj = [
      'o quad',
      'v 0 0 0',
      'v 1 0 0',
      'v 1 1 0',
      'v 0 1 0',
      'vn 0 0 1',
      'f 1/1/1 2//1 3//1 4//1',
      'f -4 -3 -2',
    ].join('\n');
    const vars = loadObj(enc(obj));
    expect(vars.map((v) => v.name)).toEqual(['vertices', 'normals', 'faces']);
    expect(vars[0]?.shape).toEqual([4, 3]);
    expect(vars[1]?.shape).toEqual([1, 3]);
    expect(vars[2]?.shape).toEqual([3, 3]);
    expect(Array.from(vars[2]!.data)).toEqual([0, 1, 2, 0, 2, 3, 0, 1, 2]);
    expect(vars[0]?.attrs?.objectName).toBe('quad');
  });

  it('reads glTF embedded buffers and typed accessors', () => {
    const vars = loadGltf(gltfDoc());
    expect(vars.map((v) => v.name)).toEqual(['mesh_0_p0_position', 'mesh_0_p0_indices']);
    expect(vars[0]?.shape).toEqual([3, 3]);
    expect(Array.from(vars[0]!.data.slice(3, 6))).toEqual([1, 0, 0]);
    expect(Array.from(vars[1]!.data)).toEqual([0, 1, 2]);
    expect(vars[0]?.attrs?.meshName).toBe('tri');
  });

  it('decodes LAS 1.2 and 1.4 georeferenced point records', () => {
    const p12 = new Uint8Array(20);
    const dv12 = new DataView(p12.buffer);
    dv12.setInt32(0, 100, true);
    dv12.setInt32(4, 200, true);
    dv12.setInt32(8, 300, true);
    dv12.setUint16(12, 1234, true);
    dv12.setUint8(15, 2); // classification
    const vars12 = loadLas(concat(lasHeader('1.2', 0, 20), p12));
    expect(vars12[0]?.name).toBe('points');
    expect(vars12[0]?.unit).toBe('m');
    expect(Array.from(vars12[0]!.data)).toEqual([1001, 2002, 3003]);
    expect(vars12[1]?.data[0]).toBe(1234);
    expect(vars12[2]?.data[0]).toBe(2);

    // LAS 1.4 format 6: classification occupies the low 5 bits of byte 16.
    const p14 = new Uint8Array(30);
    const dv14 = new DataView(p14.buffer);
    dv14.setInt32(0, 50, true);
    dv14.setInt32(4, 60, true);
    dv14.setInt32(8, 70, true);
    dv14.setUint8(16, 0xe5); // 0xe5 & 0x1f === 5
    const vars14 = loadLas(concat(lasHeader('1.4', 6, 30), p14));
    expect(Array.from(vars14[0]!.data)).toEqual([1000.5, 2000.6, 3000.7]);
    expect(vars14[2]?.data[0]).toBe(5);
    expect(vars14[0]?.attrs?.pointFormat).toBe(6);
  });

  it('detects and routes all four formats through the dispatcher', async () => {
    expect(scientificFormatFromName('mesh.stl')).toBe('stl');
    expect(scientificFormatFromName('mesh.obj')).toBe('obj');
    expect(scientificFormatFromName('scene.gltf')).toBe('gltf');
    expect(scientificFormatFromName('lidar.las')).toBe('las');
    expect(detectScientificFormat(enc(asciiStl()))).toBe('stl');
    expect(detectScientificFormat(enc('v 0 0 0\nf 1 2 3\n'))).toBe('obj');
    expect(detectScientificFormat(gltfDoc())).toBe('gltf');
    expect(detectScientificFormat(lasHeader('1.2', 0, 20))).toBe('las');

    const file = (name: string, body: Uint8Array | string) =>
      new File([body], name);
    const stl = await loadScientificData(file('a.stl', binaryStl()));
    expect(stl[0]?.source).toBe('a.stl');
    expect(stl[0]?.attrs?.facetCount).toBe(1);
    const obj = await loadScientificData(file('a.obj', 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'));
    expect(obj[1]?.shape).toEqual([1, 3]);
    const gltf = await loadScientificData(file('a.gltf', gltfDoc()));
    expect(gltf[0]?.shape).toEqual([3, 3]);
    const las = await loadScientificData(file('a.las', concat(lasHeader('1.2', 0, 20), new Uint8Array(20))));
    expect(las[0]?.shape).toEqual([1, 3]);
  });
});
