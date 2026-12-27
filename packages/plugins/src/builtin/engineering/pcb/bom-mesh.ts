import { Color } from 'three';
import type { BomMesh } from './types';

// EasyEDA embeds diffuse materials in the OBJ itself. Index by both position
// and material so that adjacent faces can share a point but not its colour.
export function readBomMesh(uuid: string, source: string, maxFaces: number): BomMesh {
  const vertices: number[] = [];
  const position: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const materials = new Map<string, Color>();
  const groups = new Map<string, Map<number, number>>();
  let definition = '';
  let material = '';
  let group = new Map<number, number>();
  const fallback = new Color(0x88929b);
  if (source.length > 8 * 1024 * 1024) throw new Error('Embedded OBJ is too large.');
  for (const line of source.split('\n')) {
    const [op, ...fields] = line.trim().split(/\s+/);
    if (op === 'newmtl') definition = fields.join(' ');
    if (op === 'usemtl') {
      material = fields.join(' ');
      group = groups.get(material) ?? new Map();
      groups.set(material, group);
    }
    if (op === 'v' || op === 'Kd') {
      const xyz = fields.slice(0, 3).map(Number);
      if (xyz.length !== 3 || !xyz.every((n) => Number.isFinite(n) && Math.abs(n) <= 10_000)) {
        throw new Error('Invalid embedded OBJ coordinate.');
      }
      if (op === 'v') {
        if (vertices.length >= 900_000) throw new Error('Embedded OBJ vertex limit exceeded.');
        vertices.push(...xyz);
      } else {
        materials.set(definition, new Color(xyz[0]!, xyz[1]!, xyz[2]!).convertSRGBToLinear());
      }
    }
    if (op !== 'f') continue;
    if (fields.length < 3 || index.length / 3 + fields.length - 2 > maxFaces) {
      throw new Error('Invalid or oversized embedded OBJ face list.');
    }
    const polygon = fields.map((field) => {
      const id = Number(field.split('/', 1)[0]);
      const offset = id < 0 ? vertices.length + id * 3 : (id - 1) * 3;
      if (!Number.isInteger(id) || offset < 0 || offset >= vertices.length) throw new Error('Invalid OBJ index.');
      const existing = group.get(offset);
      if (existing !== undefined) return existing;
      const next = position.length / 3;
      group.set(offset, next);
      position.push(vertices[offset]!, vertices[offset + 1]!, vertices[offset + 2]!);
      const diffuse = materials.get(material) ?? fallback;
      color.push(diffuse.r, diffuse.g, diffuse.b);
      return next;
    });
    for (let i = 2; i < polygon.length; i++) index.push(polygon[0]!, polygon[i - 1]!, polygon[i]!);
  }
  if (!index.length) throw new Error('Empty embedded OBJ.');
  return { uuid, position: new Float32Array(position), color: new Float32Array(color), index: new Uint32Array(index) };
}
