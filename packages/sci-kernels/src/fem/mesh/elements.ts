// ==========================================================================
// FEM core — unified 3-D solid element types (Tet4 / Tet10 / Hex8 / Hex20).
//
// This module owns the *generic* high-order solid mesh model. The legacy
// `mesh/hex.ts` module keeps its own `HexMesh` type untouched; the helpers
// below convert between the two worlds so the existing Hex8 solver and the
// new quadratic stack can share the same mesh.
//
// Node ordering conventions (normative — the shape functions in
// `mesh/quadratic3d.ts` rely on them)
// ---------------------------------------------------------------------------
// Tet4 (4 nodes) — corners only:
//   0,1,2 = v0,v1,v2 (counter-clockwise seen from outside the element),
//   3      = v3, the corner opposite the v0–v1–v2 face.
//   The reference tetrahedron is v0 = (0,0,0), v1 = (1,0,0), v2 = (0,1,0),
//   v3 = (0,0,1), so a positive-volume element has a positive Jacobian.
//
// Tet10 (10 nodes) — 4 corners + 6 edge mid-points:
//   0..3  corners, in the Tet4 order above;
//   4..9  edge mid-points, in this fixed order:
//         4 = (0,1)   5 = (1,2)   6 = (2,0)
//         7 = (0,3)   8 = (1,3)   9 = (2,3)
//
// Hex8 (8 nodes) — trilinear brick (same ordering as `mesh/hex.ts`):
//   0..3  bottom face (ζ = −1), counter-clockwise seen from +ζ;
//   4..7  top face (ζ = +1), with 0↔4, 1↔5, 2↔6, 3↔7.
//
// Hex20 (20 nodes) — 8 corners + 12 edge mid-points:
//   0..7   corners, in the Hex8 order above;
//   8..19  edge mid-points, in this fixed order:
//          8 = (0,1)   9 = (1,2)  10 = (2,3)  11 = (3,0)
//         12 = (4,5)  13 = (5,6)  14 = (6,7)  15 = (7,4)
//         16 = (0,4)  17 = (1,5)  18 = (2,6)  19 = (3,7)
//
// A `SolidMesh` stores:
//   - nodes:      flat [x0,y0,z0, x1,y1,z1, ...]
//   - nodeTags:   per-node physical tag
//   - elements:   local connectivity (global node indices) + material tag
//   - boundaryFaces: optional outward faces (3 nodes for tetrahedra,
//     4 nodes for hexahedra) with a physical-group tag
//
// Degree of freedom numbering is 3·node + component, i.e. *every* node of
// the mesh owns three DOFs — including the edge mid-points of the quadratic
// elements, which share their DOFs with the neighbouring elements through
// the global node numbering.
// ==========================================================================

import { HexMesh } from './hex';

/** Discriminant of the 3-D solid element family. */
export type SolidElementKind = 'tet4' | 'tet10' | 'hex8' | 'hex20';

/** Local connectivity of one solid element (global node indices). */
export interface SolidElement {
  /** Global node indices in the local order documented above. */
  nodes: number[];
  /** Material / sub-domain tag. */
  tag: number;
}

/** Local connectivity of one tetrahedron (exactly four entries). */
export interface Tet4Element extends SolidElement {
  nodes: number[];
}

/** Local connectivity of one quadratic tetrahedron (exactly ten entries). */
export interface Tet10Element extends SolidElement {
  nodes: number[];
}

/** Local connectivity of one hexahedron (exactly eight entries). */
export interface SolidHex8Element extends SolidElement {
  nodes: number[];
}

/** Local connectivity of one quadratic hexahedron (exactly twenty entries). */
export interface Hex20Element extends SolidElement {
  nodes: number[];
}

/** Outward boundary face of a solid mesh. */
export interface SolidFace {
  /** Global node indices: 3 for tetrahedra, 4 for hexahedra. */
  nodes: number[];
  /** Physical-group tag (boundary-condition selector). */
  tag: number;
}

/** Fields shared by every solid-mesh flavour. */
export interface SolidMeshBase {
  /** Flat coordinates [x0,y0,z0, x1,y1,z1, ...], length 3·nodeCount. */
  nodes: Float64Array;
  /** Per-node physical tag. */
  nodeTags: Int32Array;
  /** Elements with their local connectivity. */
  elements: SolidElement[];
  /** Optional outward boundary faces. */
  boundaryFaces?: SolidFace[];
}

/** Linear tetrahedral mesh. */
export interface Tet4Mesh extends SolidMeshBase {
  kind: 'tet4';
  elements: Tet4Element[];
}

/** Quadratic (10-node) tetrahedral mesh. */
export interface Tet10Mesh extends SolidMeshBase {
  kind: 'tet10';
  elements: Tet10Element[];
}

/** Linear hexahedral mesh. */
export interface Hex8Mesh extends SolidMeshBase {
  kind: 'hex8';
  elements: SolidHex8Element[];
}

/** Quadratic (20-node) hexahedral mesh. */
export interface Hex20Mesh extends SolidMeshBase {
  kind: 'hex20';
  elements: Hex20Element[];
}

/** Discriminated union of the supported 3-D solid meshes. */
export type SolidMesh = Tet4Mesh | Tet10Mesh | Hex8Mesh | Hex20Mesh;

/** Edge pairs of the Hex20 local numbering (indices into the 20 local nodes). */
export const HEX20_EDGE_PAIRS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 0],
  [4, 5], [5, 6], [6, 7], [7, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

/** Edge pairs of the Tet10 local numbering (indices into the 10 local nodes). */
export const TET10_EDGE_PAIRS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 0],
  [0, 3], [1, 3], [2, 3],
];

/** Total number of local nodes of an element type. */
export function elementNodeCountFor(kind: SolidElementKind): number {
  switch (kind) {
    case 'tet4': return 4;
    case 'tet10': return 10;
    case 'hex8': return 8;
    case 'hex20': return 20;
    default: throw new Error(`fem: unknown solid element kind "${kind}"`);
  }
}

/** Number of corner (vertex) nodes of an element type. */
export function elementCornerCountFor(kind: SolidElementKind): number {
  switch (kind) {
    case 'tet4': return 4;
    case 'tet10': return 4;
    case 'hex8': return 8;
    case 'hex20': return 8;
    default: throw new Error(`fem: unknown solid element kind "${kind}"`);
  }
}

/** Polynomial order of an element type. */
export function elementOrderFor(kind: SolidElementKind): 1 | 2 {
  return kind === 'tet10' || kind === 'hex20' ? 2 : 1;
}

/** Number of nodes of a solid mesh (coordinates are stored three per node). */
export function solidNodeCount(mesh: SolidMeshBase): number {
  return Math.floor(mesh.nodes.length / 3);
}

/** Number of elements of a solid mesh. */
export function solidElementCount(mesh: SolidMeshBase): number {
  return mesh.elements.length;
}

/** Total number of displacement DOFs (3 per node). */
export function solidDofCount(mesh: SolidMeshBase): number {
  return 3 * solidNodeCount(mesh);
}

/** X coordinate of node `i`. */
export function solidNodeX(mesh: SolidMeshBase, i: number): number {
  return mesh.nodes[i * 3]!;
}

/** Y coordinate of node `i`. */
export function solidNodeY(mesh: SolidMeshBase, i: number): number {
  return mesh.nodes[i * 3 + 1]!;
}

/** Z coordinate of node `i`. */
export function solidNodeZ(mesh: SolidMeshBase, i: number): number {
  return mesh.nodes[i * 3 + 2]!;
}

/** Undirected edge key used to share edge mid-nodes between elements. */
function edgeKey(a: number, b: number): string {
  return a < b ? `${a}_${b}` : `${b}_${a}`;
}

/**
 * Upgrade a legacy Hex8 mesh to a quadratic Hex20 mesh.
 *
 * The eight corner nodes keep their indices (0…n−1); the twelve edge
 * mid-points are appended afterwards. Mid-points are *shared* between the
 * elements that touch the same edge (C0 continuity), which is what makes the
 * quadratic mesh conforming. Their coordinates are the linear mid-point of
 * the edge end points.
 */
export function toHex20Mesh(hex8: HexMesh): SolidMesh {
  const corners = hex8.nodes.length / 3;
  const coords: number[] = Array.from(hex8.nodes);
  const midOf = new Map<string, number>();
  const midNode = (a: number, b: number): number => {
    const key = edgeKey(a, b);
    const existing = midOf.get(key);
    if (existing !== undefined) return existing;
    const id = coords.length / 3;
    coords.push(
      0.5 * (hex8.nodes[a * 3]! + hex8.nodes[b * 3]!),
      0.5 * (hex8.nodes[a * 3 + 1]! + hex8.nodes[b * 3 + 1]!),
      0.5 * (hex8.nodes[a * 3 + 2]! + hex8.nodes[b * 3 + 2]!),
    );
    midOf.set(key, id);
    return id;
  };

  const elements: Hex20Element[] = [];
  for (const el of hex8.elements) {
    const nodes: number[] = [];
    for (const n of el.nodes) nodes.push(n);
    for (const [a, b] of HEX20_EDGE_PAIRS) nodes.push(midNode(el.nodes[a]!, el.nodes[b]!));
    elements.push({ nodes, tag: el.tag });
  }

  const nodeTags = new Int32Array(coords.length / 3);
  for (let i = 0; i < corners; i += 1) nodeTags[i] = hex8.nodeTags[i] ?? 0;
  // Mid-side nodes inherit the tag of their first end point.
  for (const el of elements) {
    for (let e = 0; e < HEX20_EDGE_PAIRS.length; e += 1) {
      const mid = el.nodes[8 + e]!;
      const a = el.nodes[HEX20_EDGE_PAIRS[e]![0]]!;
      nodeTags[mid] = nodeTags[a] ?? 0;
    }
  }

  const mesh: Hex20Mesh = {
    kind: 'hex20',
    nodes: Float64Array.from(coords),
    nodeTags,
    elements,
  };
  if (hex8.boundaryFaces && hex8.boundaryFaces.length > 0) {
    mesh.boundaryFaces = hex8.boundaryFaces.map((f) => ({ nodes: [...f.nodes], tag: f.tag }));
  }
  return mesh;
}

/**
 * Split every hexahedron of a legacy Hex8 mesh into six tetrahedra sharing
 * the 0–6 diagonal (the same decomposition used by the studio example
 * generator). The original node numbering is preserved; every element keeps
 * the tag of its parent hexahedron.
 */
export function tetMeshFromHex8(hex8: HexMesh): SolidMesh {
  const elements: Tet4Element[] = [];
  for (const el of hex8.elements) {
    const v = el.nodes;
    const tets: Array<[number, number, number, number]> = [
      [v[0]!, v[1]!, v[2]!, v[6]!],
      [v[0]!, v[2]!, v[3]!, v[6]!],
      [v[0]!, v[3]!, v[7]!, v[6]!],
      [v[0]!, v[7]!, v[4]!, v[6]!],
      [v[0]!, v[4]!, v[5]!, v[6]!],
      [v[0]!, v[5]!, v[1]!, v[6]!],
    ];
    for (const t of tets) elements.push({ nodes: [...t], tag: el.tag });
  }
  const mesh: Tet4Mesh = {
    kind: 'tet4',
    nodes: Float64Array.from(hex8.nodes),
    nodeTags: Int32Array.from(hex8.nodeTags),
    elements,
  };
  if (hex8.boundaryFaces && hex8.boundaryFaces.length > 0) {
    mesh.boundaryFaces = hex8.boundaryFaces.map((f) => ({ nodes: [...f.nodes], tag: f.tag }));
  }
  return mesh;
}

/**
 * Upgrade a linear tetrahedral mesh to a quadratic Tet10 mesh. Corner nodes
 * keep their indices; the six edge mid-points are appended and shared
 * between the elements that touch the same edge.
 */
export function toTet10FromTet4(tet4: SolidMesh): SolidMesh {
  if (tet4.kind !== 'tet4') throw new Error('fem: toTet10FromTet4 expects a tet4 mesh');
  const corners = tet4.nodes.length / 3;
  const coords: number[] = Array.from(tet4.nodes);
  const midOf = new Map<string, number>();
  const midNode = (a: number, b: number): number => {
    const key = edgeKey(a, b);
    const existing = midOf.get(key);
    if (existing !== undefined) return existing;
    const id = coords.length / 3;
    coords.push(
      0.5 * (tet4.nodes[a * 3]! + tet4.nodes[b * 3]!),
      0.5 * (tet4.nodes[a * 3 + 1]! + tet4.nodes[b * 3 + 1]!),
      0.5 * (tet4.nodes[a * 3 + 2]! + tet4.nodes[b * 3 + 2]!),
    );
    midOf.set(key, id);
    return id;
  };

  const elements: Tet10Element[] = [];
  for (const el of tet4.elements) {
    const nodes: number[] = [];
    for (const n of el.nodes) nodes.push(n);
    for (const [a, b] of TET10_EDGE_PAIRS) nodes.push(midNode(el.nodes[a]!, el.nodes[b]!));
    elements.push({ nodes, tag: el.tag });
  }

  const nodeTags = new Int32Array(coords.length / 3);
  for (let i = 0; i < corners; i += 1) nodeTags[i] = tet4.nodeTags[i] ?? 0;
  for (const el of elements) {
    for (let e = 0; e < TET10_EDGE_PAIRS.length; e += 1) {
      const mid = el.nodes[4 + e]!;
      const a = el.nodes[TET10_EDGE_PAIRS[e]![0]]!;
      nodeTags[mid] = nodeTags[a] ?? 0;
    }
  }

  const mesh: Tet10Mesh = {
    kind: 'tet10',
    nodes: Float64Array.from(coords),
    nodeTags,
    elements,
  };
  if (tet4.boundaryFaces && tet4.boundaryFaces.length > 0) {
    mesh.boundaryFaces = tet4.boundaryFaces.map((f) => ({ nodes: [...f.nodes], tag: f.tag }));
  }
  return mesh;
}

/**
 * Convert a `hex8` solid mesh back into the legacy `HexMesh` record so the
 * existing Hex8 solver can be reused on the same mesh.
 */
export function solidMeshToHex8(mesh: SolidMesh): HexMesh {
  if (mesh.kind !== 'hex8') throw new Error('fem: solidMeshToHex8 expects a hex8 mesh');
  return {
    nodes: mesh.nodes,
    nodeTags: mesh.nodeTags,
    elements: mesh.elements.map((el) => ({
      nodes: [
        el.nodes[0]!, el.nodes[1]!, el.nodes[2]!, el.nodes[3]!,
        el.nodes[4]!, el.nodes[5]!, el.nodes[6]!, el.nodes[7]!,
      ],
      tag: el.tag,
    })),
    boundaryFaces: (mesh.boundaryFaces ?? []).map((f) => ({
      nodes: [f.nodes[0]!, f.nodes[1]!, f.nodes[2]!, f.nodes[3]!] as [number, number, number, number],
      tag: f.tag,
    })),
  };
}

/**
 * Build a `hex8` solid mesh from a legacy `HexMesh` (inverse of
 * `solidMeshToHex8`).
 */
export function hexMeshToSolid(hex8: HexMesh): SolidMesh {
  const mesh: Hex8Mesh = {
    kind: 'hex8',
    nodes: hex8.nodes,
    nodeTags: hex8.nodeTags,
    elements: hex8.elements.map((el) => ({ nodes: [...el.nodes], tag: el.tag })),
  };
  if (hex8.boundaryFaces.length > 0) {
    mesh.boundaryFaces = hex8.boundaryFaces.map((f) => ({ nodes: [...f.nodes], tag: f.tag }));
  }
  return mesh;
}
