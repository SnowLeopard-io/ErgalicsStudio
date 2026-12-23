// ==========================================================================
// Ergalics Studio — STL (ASCII & binary) triangle mesh reader
//
// Produces one [F, 3, 3] triangle-vertex variable and one [F, 3] face-normal
// variable. Zero dependencies; binary STL is recognized by its exact size
// (80-byte header + 4-byte facet count + 50 bytes per facet).
// ==========================================================================

import type { RawVariable } from './types';
import { decodeUtf8, stripBOM } from './text';

function parseAsciiStl(text: string): { normals: number[]; triangles: number[] } {
  const normals: number[] = [];
  const triangles: number[] = [];
  let facetNormal: number[] | null = null;
  let vertices: number[] = [];
  let inLoop = false;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const lower = line.toLowerCase();
    if (lower.startsWith('facet normal ')) {
      facetNormal = line.split(/\s+/).slice(2, 5).map(Number);
      vertices = [];
      inLoop = false;
    } else if (lower === 'outer loop') {
      inLoop = true;
    } else if (inLoop && lower.startsWith('vertex ')) {
      const xyz = line.split(/\s+/).slice(1, 4).map(Number);
      if (xyz.length === 3 && xyz.every(Number.isFinite)) vertices.push(...xyz);
    } else if (lower === 'endloop') {
      inLoop = false;
    } else if (lower === 'endfacet') {
      if (facetNormal && facetNormal.length === 3 && facetNormal.every(Number.isFinite)
        && vertices.length === 9) {
        normals.push(...facetNormal);
        triangles.push(...vertices);
      }
      facetNormal = null;
      vertices = [];
    }
  }
  return { normals, triangles };
}

/** Load an ASCII or binary STL mesh into float64 variables. */
export function loadStl(bytes: Uint8Array): RawVariable[] {
  if (bytes.length < 15) throw new Error('STL file is too short');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerStr = stripBOM(decodeUtf8(bytes.subarray(0, Math.min(84, bytes.length))));
  const declaredFacets = view.getUint32(80, true);
  const isBinary = bytes.length >= 84 && declaredFacets > 0
    && 84 + declaredFacets * 50 === bytes.length;

  const normals: number[] = [];
  const triangles: number[] = [];
  let header: string | undefined;

  if (isBinary) {
    header = decodeUtf8(bytes.subarray(0, 80)).replace(/\0+$/g, '').trim();
    for (let f = 0; f < declaredFacets; f += 1) {
      const off = 84 + f * 50;
      for (let i = 0; i < 3; i += 1) normals.push(view.getFloat32(off + i * 4, true));
      for (let v = 0; v < 3; v += 1) {
        const vo = off + 12 + v * 12;
        for (let i = 0; i < 3; i += 1) triangles.push(view.getFloat32(vo + i * 4, true));
      }
    }
  } else {
    if (!/^\s*solid\b/i.test(headerStr)) {
      throw new Error('Invalid STL: neither valid binary facet table nor ASCII solid');
    }
    const parsed = parseAsciiStl(stripBOM(decodeUtf8(bytes)));
    normals.push(...parsed.normals);
    triangles.push(...parsed.triangles);
    header = headerStr.split(/\r?\n/)[0]?.trim();
  }

  const facetCount = normals.length / 3;
  if (!facetCount) throw new Error('STL file contains no facets');
  return [
    {
      name: 'triangles',
      data: Float64Array.from(triangles),
      shape: [facetCount, 3, 3],
      labels: ['facet', 'vertex', 'coordinate'],
      attrs: {
        format: isBinary ? 'STL (binary)' : 'STL (ASCII)',
        facetCount,
        header,
        columns: ['x', 'y', 'z'],
      },
    },
    {
      name: 'face_normals',
      data: Float64Array.from(normals),
      shape: [facetCount, 3],
      labels: ['facet', 'coordinate'],
      attrs: { format: isBinary ? 'STL (binary)' : 'STL (ASCII)', facetCount },
    },
  ];
}
