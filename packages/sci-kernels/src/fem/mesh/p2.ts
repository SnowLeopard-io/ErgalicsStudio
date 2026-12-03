// ==========================================================================
// FEM core — quadratic (P2 / 6-node) triangle mesh overlay.
//
// A `P2Mesh` wraps a base P1 `PlanarMesh`: every element edge gains a
// mid-side node. Vertex indices are preserved (0..nV-1), mid-edge nodes are
// appended after the vertices. Dof numbering for a field is per node, so a
// scalar field has `vertexCount + edgeCount` dofs and a vector field twice
// that (interleaved ux, uy per node).
//
// Element connectivity lists vertices (a, b, c) and the mids (ab, bc, ca),
// following the standard P2 layout:
//   ab = mid(a, b), bc = mid(b, c), ca = mid(c, a).
// ==========================================================================

import { PlanarMesh, nodeCount, edgeKey, EdgeElement } from './types';

export interface P2Element {
  /** Corner vertices (indices into the shared node array). */
  a: number;
  b: number;
  c: number;
  /** Mid-edge nodes: ab, bc, ca. */
  ab: number;
  bc: number;
  ca: number;
  /** Physical tag inherited from the base element. */
  tag: number;
}

export interface P2Mesh {
  /** Base P1 mesh (vertices, boundary edges with tags). */
  base: PlanarMesh;
  /** All node coordinates: base vertices first, then mid-edge nodes. */
  nodes: Float64Array;
  /** Number of corner vertices (= nodeCount(base)); their indices are kept. */
  vertexCount: number;
  /** Mid-edge node index per undirected vertex-pair key `min_max`. */
  edgeMid: Map<string, number>;
  /** P2 connectivity, one entry per base element. */
  elements: P2Element[];
}

/** Total node count of a P2 mesh (vertices + edge mids). */
export function p2NodeCount(mesh: P2Mesh): number {
  return mesh.nodes.length >> 1;
}

/**
 * Build the quadratic overlay of a P1 mesh. Mid-edge nodes are created once
 * per unique edge and shared between adjacent elements (C0 continuity).
 * Coordinates are straight-edge midpoints — the boundary stays polygonal,
 * matching `PlanarDomain`'s polyline loops.
 */
export function toP2Mesh(base: PlanarMesh): P2Mesh {
  const nV = nodeCount(base);
  const coords: number[] = Array.from(base.nodes);
  const edgeMid = new Map<string, number>();
  const midOf = (p: number, q: number): number => {
    const key = edgeKey(p, q);
    let id = edgeMid.get(key);
    if (id === undefined) {
      id = coords.length >> 1;
      coords.push(0.5 * (base.nodes[p * 2]! + base.nodes[q * 2]!));
      coords.push(0.5 * (base.nodes[p * 2 + 1]! + base.nodes[q * 2 + 1]!));
      edgeMid.set(key, id);
    }
    return id;
  };
  const elements = base.elements.map((el) => ({
    a: el.a,
    b: el.b,
    c: el.c,
    ab: midOf(el.a, el.b),
    bc: midOf(el.b, el.c),
    ca: midOf(el.c, el.a),
    tag: el.tag,
  }));
  return { base, nodes: Float64Array.from(coords), vertexCount: nV, edgeMid, elements };
}

/**
 * All P2 node ids lying on boundary edges whose tag matches the selector
 * (a tag number list or `'all'`). Includes both corner vertices and edge
 * mids, so Dirichlet data applied to this list also constrains the quadratic
 * edge interpolation.
 */
export function p2NodesOnBoundary(mesh: P2Mesh, selector: 'all' | number[]): number[] {
  const wantAll = selector === 'all';
  const tags = new Set(selector as number[]);
  const nodes = new Set<number>();
  for (const e of mesh.base.boundaryEdges as EdgeElement[]) {
    if (!wantAll && !tags.has(e.tag)) continue;
    nodes.add(e.a);
    nodes.add(e.b);
    const mid = mesh.edgeMid.get(edgeKey(e.a, e.b));
    if (mid !== undefined) nodes.add(mid);
  }
  return [...nodes];
}

/** Interleaved dofs (ux, uy) of `nodes` for vector problems. */
export function p2DofsOfNodes(nodes: number[], components: 'x' | 'y' | 'xy'): number[] {
  const out: number[] = [];
  for (const n of nodes) {
    if (components === 'x' || components === 'xy') out.push(2 * n);
    if (components === 'y' || components === 'xy') out.push(2 * n + 1);
  }
  return out;
}
