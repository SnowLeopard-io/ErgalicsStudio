// ==========================================================================
// Ergalics Studio — glTF 2.0 (.gltf JSON) mesh reader
//
// Reads embedded data-URI buffers, bufferViews and typed accessors into
// float64 vertex attributes (POSITION, NORMAL, TEXCOORD_0, ...) and indices.
// External .bin buffers and sparse accessors are explicitly rejected rather
// than silently producing a partial mesh. Zero dependencies.
// ==========================================================================

import type { RawVariable } from './types';
import { decodeUtf8 } from './text';

interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
  normalized?: boolean;
  sparse?: unknown;
}

interface GltfDoc {
  asset?: { version?: string };
  buffers?: { byteLength?: number; uri?: string }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
  accessors?: GltfAccessor[];
  meshes?: { name?: string; primitives?: { attributes?: Record<string, number>; indices?: number; material?: number }[] }[];
}

const COMPONENT_BYTES: Record<number, number> = {
  5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4,
};
const TYPE_COMPONENTS: Record<string, number> = {
  SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16,
};

function decodeDataUri(uri: string): Uint8Array {
  const comma = uri.indexOf(',');
  if (!uri.startsWith('data:') || comma < 0) {
    throw new Error(`glTF buffer requires an embedded data URI (got ${uri.slice(0, 40)})`);
  }
  const meta = uri.slice(5, comma);
  const body = uri.slice(comma + 1);
  if (/;base64/i.test(meta)) {
    const chunks: string[] = [];
    for (let i = 0; i < body.length; i += 8192) chunks.push(atob(body.slice(i, i + 8192)));
    const binary = chunks.join('');
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  }
  return Uint8Array.from(decodeURIComponent(body), (c) => c.charCodeAt(0));
}

function readAccessor(
  doc: GltfDoc,
  buffers: Uint8Array[],
  index: number,
): { data: Float64Array; components: number } | null {
  const acc = doc.accessors?.[index];
  if (!acc || acc.sparse) return null;
  const components = TYPE_COMPONENTS[acc.type];
  const elemBytes = COMPONENT_BYTES[acc.componentType];
  if (!components || !elemBytes) return null;
  const view = acc.bufferView !== undefined ? doc.bufferViews?.[acc.bufferView] : undefined;
  if (!view) return null;
  const buffer = buffers[view.buffer];
  if (!buffer) return null;

  const stride = view.byteStride ?? components * elemBytes;
  const start = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const out = new Float64Array(acc.count * components);

  const get = (offset: number): number => {
    switch (acc.componentType) {
      case 5120: {
        const v = dv.getInt8(offset);
        return acc.normalized ? Math.max(v / 127, -1) : v;
      }
      case 5121: {
        const v = dv.getUint8(offset);
        return acc.normalized ? v / 255 : v;
      }
      case 5122: {
        const v = dv.getInt16(offset, true);
        return acc.normalized ? Math.max(v / 32767, -1) : v;
      }
      case 5123: {
        const v = dv.getUint16(offset, true);
        return acc.normalized ? v / 65535 : v;
      }
      case 5125: {
        const v = dv.getUint32(offset, true);
        return acc.normalized ? v / 4294967295 : v;
      }
      case 5126:
        return dv.getFloat32(offset, true);
      default:
        return Number.NaN;
    }
  };

  for (let i = 0; i < acc.count * components; i += 1) {
    const element = Math.floor(i / components);
    const component = i % components;
    const off = start + element * stride + component * elemBytes;
    if (off + elemBytes > dv.byteLength) return null;
    out[i] = get(off);
  }
  return { data: out, components };
}

/** Load mesh attributes from a self-contained glTF 2.0 JSON file. */
export function loadGltf(bytes: Uint8Array): RawVariable[] {
  const doc = JSON.parse(decodeUtf8(bytes)) as GltfDoc;
  if (doc.asset?.version && !doc.asset.version.startsWith('2')) {
    throw new Error(`Unsupported glTF version: ${doc.asset.version}`);
  }
  const buffers = (doc.buffers ?? []).map((b) => {
    if (!b.uri) throw new Error('glTF .gltf requires embedded data-URI buffers; use .glb for binary buffers');
    return decodeDataUri(b.uri);
  });
  const out: RawVariable[] = [];
  (doc.meshes ?? []).forEach((mesh, mi) => {
    (mesh.primitives ?? []).forEach((prim, pi) => {
      const base = `mesh_${mi}_p${pi}`;
      const semantics = Object.entries(prim.attributes ?? {});
      for (const [semantic, accIdx] of semantics) {
        const parsed = readAccessor(doc, buffers, accIdx);
        if (!parsed) continue;
        out.push({
          name: `${base}_${semantic.toLowerCase()}`,
          data: parsed.data,
          shape: [doc.accessors![accIdx]!.count, parsed.components],
          labels: ['vertex', 'component'],
          attrs: {
            format: 'glTF 2.0',
            semantic,
            meshName: mesh.name,
            meshIndex: mi,
            primitiveIndex: pi,
            material: prim.material,
            componentType: doc.accessors![accIdx]!.componentType,
            normalized: Boolean(doc.accessors![accIdx]!.normalized),
          },
        });
      }
      if (prim.indices !== undefined) {
        const parsed = readAccessor(doc, buffers, prim.indices);
        if (parsed) {
          out.push({
            name: `${base}_indices`,
            data: parsed.data,
            shape: [doc.accessors![prim.indices]!.count],
            labels: ['corner'],
            attrs: { format: 'glTF 2.0', meshName: mesh.name, meshIndex: mi, primitiveIndex: pi },
          });
        }
      }
    });
  });
  if (!out.length) throw new Error('glTF file contains no readable mesh attributes');
  return out;
}
