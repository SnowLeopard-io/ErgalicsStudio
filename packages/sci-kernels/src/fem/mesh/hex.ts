// ==========================================================================
// FEM core — structured Hex8 (trilinear brick) mesh data model and generator.
//
// Node ordering follows the standard isoparametric hexahedron:
//   bottom face (ζ = −1): 0,1,2,3  (CCW)
//   top face    (ζ = +1): 4,5,6,7  (0↔4, 1↔5, ...)
// with the local. This ordering is assumed by the shape functions in
// physics/elasticity3d.ts.
//
// A `HexMesh` stores:
//   - nodes: flat [x0,y0,z0, x1,y1,z1, ...]
//   - nodeTags: per-node physical tag
//   - elements: Hex8 bricks with a material tag
//   - boundaryFaces: outward quadrilateral faces with a physical-group tag
// ==========================================================================

export interface Hex8Element {
  /** Node indices in local order 0..7. */
  nodes: [number, number, number, number, number, number, number, number];
  /** Material / sub-domain tag. */
  tag: number;
}

export interface QuadFace {
  nodes: [number, number, number, number];
  /** Physical-group tag (boundary-condition selector). */
  tag: number;
}

export interface HexMesh {
  /** Flat coordinates [x0,y0,z0, x1,y1,z1, ...], length 3·nodeCount. */
  nodes: Float64Array;
  nodeTags: Int32Array;
  elements: Hex8Element[];
  boundaryFaces: QuadFace[];
}

export function hexNodeCount(mesh: HexMesh): number {
  return mesh.nodes.length / 3;
}

export function hexNodeX(mesh: HexMesh, i: number): number {
  return mesh.nodes[i * 3]!;
}
export function hexNodeY(mesh: HexMesh, i: number): number {
  return mesh.nodes[i * 3 + 1]!;
}
export function hexNodeZ(mesh: HexMesh, i: number): number {
  return mesh.nodes[i * 3 + 2]!;
}

/**
 * Structured brick mesh over [0,w] × [0,h] × [0,d] with nx × ny × nz cells.
 * Boundary face tags: 1 x=0, 2 x=w, 3 y=0, 4 y=h, 5 z=0, 6 z=d.
 */
export function rectHexMesh(w: number, h: number, d: number, nx: number, ny: number, nz: number): HexMesh {
  if (nx < 1 || ny < 1 || nz < 1) throw new Error('fem: rectHexMesh needs at least one cell per axis');
  const coords: number[] = [];
  const nodeId = (i: number, j: number, k: number): number => (k * (ny + 1) + j) * (nx + 1) + i;
  for (let k = 0; k <= nz; k += 1) {
    for (let j = 0; j <= ny; j += 1) {
      for (let i = 0; i <= nx; i += 1) {
        coords.push((w * i) / nx, (h * j) / ny, (d * k) / nz);
      }
    }
  }
  const elements: Hex8Element[] = [];
  for (let k = 0; k < nz; k += 1) {
    for (let j = 0; j < ny; j += 1) {
      for (let i = 0; i < nx; i += 1) {
        const n0 = nodeId(i, j, k);
        const n1 = nodeId(i + 1, j, k);
        const n2 = nodeId(i + 1, j + 1, k);
        const n3 = nodeId(i, j + 1, k);
        const n4 = nodeId(i, j, k + 1);
        const n5 = nodeId(i + 1, j, k + 1);
        const n6 = nodeId(i + 1, j + 1, k + 1);
        const n7 = nodeId(i, j + 1, k + 1);
        elements.push({ nodes: [n0, n1, n2, n3, n4, n5, n6, n7], tag: 0 });
      }
    }
  }
  const nodeCount = (nx + 1) * (ny + 1) * (nz + 1);
  const mesh: HexMesh = {
    nodes: Float64Array.from(coords),
    nodeTags: new Int32Array(nodeCount),
    elements,
    boundaryFaces: [],
  };
  mesh.boundaryFaces = buildBoundaryFaces(mesh);
  return mesh;
}

/** Outward boundary quads with the rectHexMesh tag convention. */
function buildBoundaryFaces(mesh: HexMesh): QuadFace[] {
  const faces: QuadFace[] = [];
  const nodes = mesh.nodes;
  // Only the six outer planes of a structured mesh carry boundary faces; for a
  // general mesh, faces appearing exactly once are boundary faces. We use the
  // face-count approach so the helper also works for any conforming Hex8 mesh.
  const count = new Map<string, number>();
  const keyOf = (quad: [number, number, number, number]): string => {
    const sorted = [...quad].sort((a, b) => a - b);
    return sorted.join('_');
  };
  const faceDefs: Array<[number, number, number, number]> = [
    [0, 1, 2, 3], // bottom (ζ = −1)
    [4, 5, 6, 7], // top (ζ = +1)
    [0, 1, 5, 4], // y = −1
    [1, 2, 6, 5], // x = +1
    [2, 3, 7, 6], // y = +1
    [3, 0, 4, 7], // x = −1
  ];
  for (const el of mesh.elements) {
    for (const def of faceDefs) {
      const quad: [number, number, number, number] = [el.nodes[def[0]]!, el.nodes[def[1]]!, el.nodes[def[2]]!, el.nodes[def[3]]!];
      const key = keyOf(quad);
      count.set(key, (count.get(key) ?? 0) + 1);
    }
  }
  const eps = 1e-9;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < hexNodeCount(mesh); i += 1) {
    const x = nodes[i * 3]!, y = nodes[i * 3 + 1]!, z = nodes[i * 3 + 2]!;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
  for (const el of mesh.elements) {
    for (const def of faceDefs) {
      const quad: [number, number, number, number] = [el.nodes[def[0]]!, el.nodes[def[1]]!, el.nodes[def[2]]!, el.nodes[def[3]]!];
      if ((count.get(keyOf(quad)) ?? 0) !== 1) continue;
      // Tag by the constant coordinate of the face.
      const xs = quad.map((n) => nodes[n * 3]!);
      const ys = quad.map((n) => nodes[n * 3 + 1]!);
      const zs = quad.map((n) => nodes[n * 3 + 2]!);
      let tag = 0;
      if (xs.every((v) => Math.abs(v - minX) < eps)) tag = 1;
      else if (xs.every((v) => Math.abs(v - maxX) < eps)) tag = 2;
      else if (ys.every((v) => Math.abs(v - minY) < eps)) tag = 3;
      else if (ys.every((v) => Math.abs(v - maxY) < eps)) tag = 4;
      else if (zs.every((v) => Math.abs(v - minZ) < eps)) tag = 5;
      else if (zs.every((v) => Math.abs(v - maxZ) < eps)) tag = 6;
      faces.push({ nodes: quad, tag });
    }
  }
  return faces;
}

/** Nodes whose coordinates satisfy a predicate. */
export function selectHexNodes(mesh: HexMesh, predicate: (x: number, y: number, z: number) => boolean): number[] {
  const out: number[] = [];
  for (let i = 0; i < hexNodeCount(mesh); i += 1) {
    if (predicate(hexNodeX(mesh, i), hexNodeY(mesh, i), hexNodeZ(mesh, i))) out.push(i);
  }
  return out;
}
