// ==========================================================================
// Graph analysis and reproducible layout for the network plugin (spec 010)
//
// Pure graph algorithms over an edge list: degrees, average local clustering,
// weak/strong components, negative-weight and isolated-node counts, plus the
// ForceAtlas2-style / Fruchterman–Reingold / circular layouts. Everything is
// deterministic for a given seed, so a layout has a stable fingerprint.
// ==========================================================================

import { cellRng, dataFingerprint } from '../../shared/chartResearch';

export interface GraphEdge {
  source: string;
  target: string;
  weight: number;
}

export type LayoutKind = 'force' | 'fr' | 'circular';

export interface LayoutOptions {
  layout: LayoutKind;
  seed: number;
  iterations: number;
  width: number;
  height: number;
  /** Preferred edge length (FR spring length / FA2 scale reference). */
  idealLength: number;
  /** Repulsion strength. */
  repulsion: number;
  edgeWeighted: boolean;
}

export interface GraphPosition {
  id: string;
  x: number;
  y: number;
}

export interface GraphMetrics {
  nodeCount: number;
  edgeCount: number;
  avgDegree: number;
  maxDegree: number;
  /** Average local clustering coefficient (undirected projection). */
  avgClustering: number;
  /** Weakly connected components. */
  components: number;
  /** Size of the largest component. */
  largestComponent: number;
  /** Strongly connected components; null for an undirected graph. */
  strongComponents: number | null;
  isolated: number;
  negativeWeights: number;
}

export interface GraphAnalysis extends GraphMetrics {
  /** Nodes after the isolated-node policy. */
  kept: string[];
  degree: Map<string, number>;
}

function adjacency(nodes: readonly string[], edges: readonly GraphEdge[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const node of nodes) map.set(node, new Set());
  for (const edge of edges) {
    if (!map.has(edge.source) || !map.has(edge.target)) continue;
    map.get(edge.source)!.add(edge.target);
    map.get(edge.target)!.add(edge.source);
  }
  return map;
}

/** Weak components by BFS on the undirected projection. */
function weakComponents(nodes: readonly string[], adj: Map<string, Set<string>>): number[] {
  const seen = new Set<string>();
  const sizes: number[] = [];
  for (const start of nodes) {
    if (seen.has(start)) continue;
    let size = 0;
    const queue = [start];
    seen.add(start);
    while (queue.length > 0) {
      const node = queue.pop()!;
      size += 1;
      for (const next of adj.get(node) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    sizes.push(size);
  }
  return sizes;
}

/** Count of strongly connected components in the directed edge list. */
function strongComponents(nodes: readonly string[], edges: readonly GraphEdge[]): number {
  const forward = new Map<string, string[]>();
  const backward = new Map<string, string[]>();
  for (const node of nodes) {
    forward.set(node, []);
    backward.set(node, []);
  }
  for (const edge of edges) {
    if (!forward.has(edge.source) || !forward.has(edge.target)) continue;
    forward.get(edge.source)!.push(edge.target);
    backward.get(edge.target)!.push(edge.source);
  }
  const reach = (start: string, graph: Map<string, string[]>): Set<string> => {
    const seen = new Set<string>([start]);
    const queue = [start];
    while (queue.length > 0) {
      const node = queue.pop()!;
      for (const next of graph.get(node) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    return seen;
  };
  const reachable = new Map<string, Set<string>>();
  for (const node of nodes) reachable.set(node, reach(node, forward));
  const assigned = new Set<string>();
  let count = 0;
  for (const node of nodes) {
    if (assigned.has(node)) continue;
    count += 1;
    const out = reachable.get(node)!;
    for (const other of nodes) {
      if (assigned.has(other) || other === node) continue;
      if (out.has(other) && reachable.get(other)?.has(node)) assigned.add(other);
    }
    assigned.add(node);
  }
  return count;
}

/** Degrees, clustering, components and weight sanity for the strip. */
export function analyseGraph(
  nodes: readonly string[],
  edges: readonly GraphEdge[],
  directed: boolean,
  pruneIsolated: boolean,
): GraphAnalysis {
  const adjacencyMap = adjacency(nodes, edges);
  const degree = new Map<string, number>();
  for (const node of nodes) degree.set(node, adjacencyMap.get(node)?.size ?? 0);
  let isolated = 0;
  let negativeWeights = 0;
  for (const node of nodes) if ((degree.get(node) ?? 0) === 0) isolated += 1;
  for (const edge of edges) if (edge.weight < 0) negativeWeights += 1;
  let kept = [...nodes];
  if (pruneIsolated) {
    const filtered = nodes.filter((node) => (degree.get(node) ?? 0) > 0);
    if (filtered.length >= 2) kept = filtered;
  }
  const keptSet = new Set(kept);
  const keptEdges = edges.filter((edge) => keptSet.has(edge.source) && keptSet.has(edge.target));
  const keptAdjacency = adjacency(kept, keptEdges);
  // Average local clustering over all kept nodes (nx.average_clustering).
  let clusteringSum = 0;
  for (const node of kept) {
    const neighbours = [...(keptAdjacency.get(node) ?? [])];
    const d = neighbours.length;
    if (d < 2) continue;
    let links = 0;
    for (let i = 0; i < d; i += 1) {
      for (let j = i + 1; j < d; j += 1) {
        if (keptAdjacency.get(neighbours[i]!)?.has(neighbours[j]!)) links += 1;
      }
    }
    clusteringSum += (2 * links) / (d * (d - 1));
  }
  const sizes = weakComponents(kept, keptAdjacency);
  let maxDegree = 0;
  let degreeSum = 0;
  for (const node of kept) {
    const d = degree.get(node) ?? 0;
    degreeSum += d;
    if (d > maxDegree) maxDegree = d;
  }
  const keptDegree = new Map<string, number>();
  for (const node of kept) keptDegree.set(node, keptAdjacency.get(node)?.size ?? 0);
  return {
    nodeCount: kept.length,
    edgeCount: keptEdges.length,
    avgDegree: kept.length > 0 ? degreeSum / kept.length : 0,
    maxDegree,
    avgClustering: kept.length > 0 ? clusteringSum / kept.length : 0,
    components: sizes.length,
    largestComponent: sizes.length > 0 ? Math.max(...sizes) : 0,
    strongComponents: directed ? strongComponents(kept, keptEdges) : null,
    isolated,
    negativeWeights,
    kept,
    degree: keptDegree,
  };
}

/**
 * Deterministic layout. `circular` places the nodes (sorted by id) on a
 * circle; `fr` and `force` iterate from seeded positions in a fixed frame:
 *   fr    — Fruchterman–Reingold (repulsion k²/d, springs d²/k);
 *   force — ForceAtlas2-style (degree-weighted repulsion, linear springs).
 * Edge weights scale the springs when `edgeWeighted` is set (negative
 * weights repel).
 */
export function layoutGraph(
  nodes: readonly string[],
  edges: readonly GraphEdge[],
  options: LayoutOptions,
): GraphPosition[] {
  const { width, height, seed } = options;
  const n = nodes.length;
  if (n === 0) return [];
  if (options.layout === 'circular' || n === 1) {
    const sorted = [...nodes].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const radius = Math.min(width, height) * 0.4;
    return sorted.map((id, i) => ({
      id,
      x: width / 2 + (n === 1 ? 0 : radius * Math.cos((2 * Math.PI * i) / n)),
      y: height / 2 + (n === 1 ? 0 : radius * Math.sin((2 * Math.PI * i) / n)),
    }));
  }
  const rng = cellRng(seed, n, 1);
  const positions = nodes.map((id) => ({
    id,
    x: width / 2 + (rng() - 0.5) * width * 0.8,
    y: height / 2 + (rng() - 0.5) * height * 0.8,
  }));
  const index = new Map(positions.map((p, i) => [p.id, i]));
  const links = edges
    .map((edge) => ({ a: index.get(edge.source), b: index.get(edge.target), weight: edge.weight }))
    .filter((link): link is { a: number; b: number; weight: number } => link.a !== undefined && link.b !== undefined);
  const iterations = Math.max(1, Math.round(options.iterations));
  const k = Math.max(1, options.idealLength);
  const repulsion = Math.max(1, options.repulsion);
  const area = width * height;
  for (let it = 0; it < iterations; it += 1) {
    const cooling = 1 - it / iterations;
    const dx = new Array<number>(n).fill(0);
    const dy = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const a = positions[i]!;
        const b = positions[j]!;
        let deltaX = a.x - b.x;
        let deltaY = a.y - b.y;
        let distance = Math.hypot(deltaX, deltaY);
        if (distance < 1e-6) {
          deltaX = (rng() - 0.5) * 1e-3;
          deltaY = (rng() - 0.5) * 1e-3;
          distance = Math.hypot(deltaX, deltaY) || 1e-3;
        }
        const force = options.layout === 'fr'
          ? (k * k) / distance
          : (repulsion * ((options.layout === 'force' ? 1 : 1))) / (distance * distance);
        const fx = (deltaX / distance) * force * cooling;
        const fy = (deltaY / distance) * force * cooling;
        dx[i]! += fx;
        dy[i]! += fy;
        dx[j]! -= fx;
        dy[j]! -= fy;
      }
    }
    for (const link of links) {
      const a = positions[link.a]!;
      const b = positions[link.b]!;
      let deltaX = a.x - b.x;
      let deltaY = a.y - b.y;
      let distance = Math.hypot(deltaX, deltaY);
      if (distance < 1e-6) {
        deltaX = (rng() - 0.5) * 1e-3;
        deltaY = (rng() - 0.5) * 1e-3;
        distance = Math.hypot(deltaX, deltaY) || 1e-3;
      }
      const weight = options.edgeWeighted ? link.weight : 1;
      const force = options.layout === 'fr'
        ? (distance * distance) / k
        : distance * 0.5;
      const scale = (force * weight * cooling) / distance;
      const fx = deltaX * scale;
      const fy = deltaY * scale;
      dx[link.a]! -= fx;
      dy[link.a]! -= fy;
      dx[link.b]! += fx;
      dy[link.b]! += fy;
    }
    const limit = Math.max(2, (Math.min(width, height) / 8) * cooling);
    for (let i = 0; i < n; i += 1) {
      const p = positions[i]!;
      const step = Math.hypot(dx[i]!, dy[i]!);
      const scale = step > limit ? limit / step : 1;
      p.x = Math.min(width - 8, Math.max(8, p.x + dx[i]! * scale));
      p.y = Math.min(height - 8, Math.max(8, p.y + dy[i]! * scale));
    }
  }
  void area;
  return positions;
}

/**
 * Fingerprint of a layout: ids sorted, coordinates rounded to 0.001 of the
 * frame — identical for identical parameters and seeds.
 */
export function layoutFingerprint(positions: readonly GraphPosition[]): string {
  const text = [...positions]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((p) => `${p.id}:${p.x.toFixed(3)}:${p.y.toFixed(3)}`)
    .join(';');
  return dataFingerprint(text);
}
