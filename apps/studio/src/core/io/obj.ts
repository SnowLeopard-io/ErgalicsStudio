// ==========================================================================
// Ergalics Studio — Wavefront OBJ geometry reader
//
// Reads `v`, `vn`, `f` records (including negative/relative indices and
// n-gon fan triangulation) into numeric vertex, normal and face-index
// variables. Material/color statements are ignored. Zero dependencies.
// ==========================================================================

import type { RawVariable } from './types';
import { decodeUtf8, stripBOM } from './text';

function resolveIndex(token: string, count: number): number {
  const idx = Number(token.split('/')[0]);
  if (!Number.isInteger(idx) || idx === 0) return -1;
  const zeroBased = idx > 0 ? idx - 1 : count + idx;
  return zeroBased >= 0 && zeroBased < count ? zeroBased : -1;
}

/** Load vertices, normals and triangulated faces from a Wavefront OBJ file. */
export function loadObj(bytes: Uint8Array): RawVariable[] {
  const text = stripBOM(decodeUtf8(bytes));
  const vertices: number[] = [];
  const normals: number[] = [];
  const faces: number[] = [];
  let name = '';

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    switch (parts[0]) {
      case 'o':
      case 'g':
        if (!name && parts[1]) name = parts[1];
        break;
      case 'v': {
        const xyz = parts.slice(1, 4).map(Number);
        if (xyz.length === 3 && xyz.every(Number.isFinite)) vertices.push(...xyz);
        break;
      }
      case 'vn': {
        const xyz = parts.slice(1, 4).map(Number);
        if (xyz.length === 3 && xyz.every(Number.isFinite)) normals.push(...xyz);
        break;
      }
      case 'f': {
        const tokens = parts.slice(1);
        const count = vertices.length / 3;
        const first = resolveIndex(tokens[0] ?? '', count);
        for (let i = 1; i + 1 < tokens.length; i += 1) {
          const a = resolveIndex(tokens[i] ?? '', count);
          const b = resolveIndex(tokens[i + 1] ?? '', count);
          if (first >= 0 && a >= 0 && b >= 0) faces.push(first, a, b);
        }
        break;
      }
      default:
        break;
    }
  }

  const vertexCount = vertices.length / 3;
  if (!vertexCount) throw new Error('OBJ file contains no vertices');
  const out: RawVariable[] = [{
    name: 'vertices',
    data: Float64Array.from(vertices),
    shape: [vertexCount, 3],
    labels: ['vertex', 'coordinate'],
    attrs: { format: 'Wavefront OBJ', objectName: name || undefined, vertexCount, columns: ['x', 'y', 'z'] },
  }];
  if (normals.length) {
    out.push({
      name: 'normals',
      data: Float64Array.from(normals),
      shape: [normals.length / 3, 3],
      labels: ['normal', 'coordinate'],
      attrs: { format: 'Wavefront OBJ' },
    });
  }
  if (faces.length) {
    out.push({
      name: 'faces',
      data: Float64Array.from(faces),
      shape: [faces.length / 3, 3],
      labels: ['face', 'corner'],
      attrs: { format: 'Wavefront OBJ', faceIndexBase: 0, faceCount: faces.length / 3 },
    });
  }
  return out;
}
