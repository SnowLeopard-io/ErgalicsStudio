// ==========================================================================
// Flow analysis and reproducible layout for the Sankey diagram (spec 016)
//
// The research upgrade turns the ribbon drawing into a checked flow model:
//   - node / edge data contract with an explicit issue log (negative flows,
//     self loops, duplicated edges, cycles, missing and unreadable cells);
//   - mass conservation `inflow = outflow ± ε` on every transshipment node,
//     with the rounding error of the drawn values bounded and reported;
//   - a deterministic layout: `default` (longest-path levels, magnitude order)
//     or `mincross` (seeded barycentre sweeps that minimise edge crossings),
//     fingerprinted so a figure can be traced back to its parameters.
//
// Pure TypeScript: no DOM, no Math.random() — the seed is the only entropy.
// ==========================================================================

import { dataFingerprint, isMissingToken, readNumericToken } from '../../shared/chartResearch';

export type SankeyLayout = 'default' | 'mincross';

export interface SankeyLink {
  source: string;
  target: string;
  /** Magnitude of the value as written in the source. */
  value: number;
  /** The source row carried a negative value; the sign is recorded, not drawn. */
  negative?: boolean;
}

export type SankeyIssueKind =
  | 'negative'
  | 'self-loop'
  | 'duplicate'
  | 'cycle'
  | 'invalid'
  | 'missing'
  | 'unit'
  | 'isolated'
  | 'capped';

export interface SankeyIssue {
  kind: SankeyIssueKind;
  count: number;
  /** Where the first occurrence sits, so the user can repair the file. */
  detail: string;
}

export interface SankeyData {
  nodes: string[];
  links: SankeyLink[];
  /** Nodes that are declared (or implied) but touched by no edge. */
  isolated: string[];
  issues: SankeyIssue[];
  /** True when at least one row carried an explicit value column. */
  hasValues: boolean;
}

export const MAX_SANKEY_NODES = 200;
export const MAX_SANKEY_LINKS = 500;

const SOURCE_HINTS = new Set(['source', 'from', 'src', 'start', '源', '起点', '来源']);
const TARGET_HINTS = new Set(['target', 'to', 'dst', 'sink', 'end', '目标', '终点', '去向']);
const VALUE_HINTS = new Set(['value', 'weight', 'flow', 'amount', '值', '流量', '数值']);

/** Column order resolved from a header row (or the positional default). */
export interface SankeyColumns {
  source: number;
  target: number;
  value: number;
  hasHeader: boolean;
}

function splitRow(line: string): string[] {
  if (line.includes(',') || line.includes('\t')) return line.split(/[,\t]/).map((cell) => cell.trim());
  return line.split(/\s+/).map((cell) => cell.trim());
}

/** Detect a header row and the columns it names; defaults to source,target,value. */
export function resolveSankeyColumns(rows: ReadonlyArray<readonly string[]>): SankeyColumns {
  const first = rows[0];
  const plain: SankeyColumns = { source: 0, target: 1, value: 2, hasHeader: false };
  if (!first || first.length < 2) return plain;
  const lower = first.map((cell) => cell.trim().toLowerCase());
  const source = lower.findIndex((cell) => SOURCE_HINTS.has(cell));
  const target = lower.findIndex((cell) => TARGET_HINTS.has(cell));
  const value = lower.findIndex((cell) => VALUE_HINTS.has(cell));
  if (source < 0 && target < 0 && value < 0) return plain;
  return {
    source: source >= 0 ? source : 0,
    target: target >= 0 ? target : 1,
    value: value >= 0 ? value : 2,
    hasHeader: true,
  };
}

/** Mutable per-kind tally that keeps the first detail string for each issue. */
class IssueLog {
  private readonly entries = new Map<SankeyIssueKind, { count: number; detail: string }>();

  add(kind: SankeyIssueKind, detail: string): void {
    const current = this.entries.get(kind);
    if (current) current.count += 1;
    else this.entries.set(kind, { count: 1, detail });
  }

  list(): SankeyIssue[] {
    return [...this.entries].map(([kind, entry]) => ({ kind, count: entry.count, detail: entry.detail }));
  }
}

interface RawLink {
  source: string;
  target: string;
  /** Magnitude used for drawing. */
  value: number;
  negative: boolean;
}

function collect(raw: readonly RawLink[], log: IssueLog): Pick<SankeyData, 'nodes' | 'links'> {
  const nodeSet = new Set<string>();
  const seen = new Set<string>();
  const links: SankeyLink[] = [];
  let capped = false;
  for (const link of raw) {
    const key = `${link.source}\u0000${link.target}`;
    if (seen.has(key)) log.add('duplicate', `${link.source} → ${link.target}`);
    seen.add(key);
    if (link.source === link.target) {
      log.add('self-loop', `${link.source} → ${link.target}`);
      continue;
    }
    if (link.negative) log.add('negative', `${link.source} → ${link.target} = ${link.value}`);
    if (links.length >= MAX_SANKEY_LINKS) {
      capped = true;
      continue;
    }
    links.push({
      source: link.source,
      target: link.target,
      value: link.value,
      ...(link.negative ? { negative: true } : {}),
    });
    nodeSet.add(link.source);
    nodeSet.add(link.target);
  }
  const allNodes = [...nodeSet];
  const nodes = allNodes.slice(0, MAX_SANKEY_NODES);
  const allowed = new Set(nodes);
  const kept = links.filter((link) => allowed.has(link.source) && allowed.has(link.target));
  if (capped || kept.length < links.length || nodes.length < allNodes.length) {
    log.add(
      'capped',
      `kept at most ${MAX_SANKEY_NODES} nodes and ${MAX_SANKEY_LINKS} edges (dropped ${allNodes.length - nodes.length} nodes, ${links.length - kept.length} edges)`,
    );
  }
  return { nodes, links: kept };
}

/**
 * Parse a Sankey source into a checked node/edge contract. Accepts the CSV
 * edge list (`source,target[,value]`, comma, tab or whitespace separated, with
 * an optional header) and the JSON form `{nodes, links}`. Every deviation from
 * the contract is reported instead of being silently repaired.
 */
export function parseSankeyData(text: string): SankeyData {
  const log = new IssueLog();
  const trimmed = text.trim();
  const isJson = trimmed.startsWith('{') || trimmed.startsWith('[');
  const json = isJson ? parseSankeyJson(trimmed, log) : null;
  const csv = json ? null : parseSankeyCsv(trimmed, log);
  const raw = json?.links ?? csv?.links ?? [];
  const hasValues = json?.hasValues ?? csv?.hasValues ?? false;
  const declared = json?.declared ?? [];
  const { nodes, links } = collect(raw, log);
  const touched = new Set(nodes);
  const isolated = declared.filter((id) => !touched.has(id));
  for (const id of isolated) log.add('isolated', id);
  return { nodes, links, isolated, issues: log.list(), hasValues };
}

function parseSankeyJson(
  text: string,
  log: IssueLog,
): { links: RawLink[]; declared: string[]; hasValues: boolean } | null {
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(text) as Record<string, unknown>;
  } catch {
    log.add('invalid', 'the JSON could not be parsed; falling back to the edge list');
    return null;
  }
  if (Array.isArray(obj)) {
    log.add('invalid', 'a bare JSON array was given; expected {nodes, links}');
    return null;
  }
  const rawNodes = (obj.nodes ?? obj.vertices ?? []) as Array<Record<string, unknown>>;
  const rawLinks = (obj.links ?? obj.edges ?? []) as Array<Record<string, unknown>>;
  const declared: string[] = [];
  for (const node of rawNodes) {
    const id = String(node.id ?? node.name ?? node.label ?? '').trim();
    if (id) declared.push(id);
  }
  const links: RawLink[] = [];
  let hasValues = false;
  for (const link of rawLinks) {
    const source = String(link.source ?? link.from ?? '').trim();
    const target = String(link.target ?? link.to ?? '').trim();
    if (!source || !target) {
      log.add('missing', 'a JSON link without source or target was skipped');
      continue;
    }
    const carriesValue = 'value' in link || 'weight' in link || 'flow' in link;
    if (!carriesValue) {
      log.add('unit', `${source} → ${target} has no value, counted as 1`);
      links.push({ source, target, value: 1, negative: false });
      continue;
    }
    const token = String(link.value ?? link.weight ?? link.flow ?? '');
    const value = readNumericToken(token);
    if (value === null) {
      log.add('invalid', `${source} → ${target}: value "${token}" is not a number`);
      continue;
    }
    hasValues = true;
    links.push({ source, target, value: Math.abs(value), negative: value < 0 });
  }
  return { links, declared, hasValues };
}

function parseSankeyCsv(text: string, log: IssueLog): { links: RawLink[]; hasValues: boolean } {
  const rows = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .map(splitRow);
  const columns = resolveSankeyColumns(rows);
  const links: RawLink[] = [];
  let hasValues = false;
  rows.forEach((cells, index) => {
    if (index === 0 && columns.hasHeader) return;
    const line = index + 1;
    const source = (cells[columns.source] ?? '').trim();
    const target = (cells[columns.target] ?? '').trim();
    if (!source || !target) {
      log.add('missing', `line ${line}: source or target is empty`);
      return;
    }
    const token = cells[columns.value];
    if (token === undefined || isMissingToken(token)) {
      // No value column: every edge counts as one unit of flow.
      log.add('unit', `line ${line}: no value, counted as 1`);
      links.push({ source, target, value: 1, negative: false });
      return;
    }
    const value = readNumericToken(token);
    if (value === null) {
      log.add('invalid', `line ${line}: value "${token}" is not a number`);
      return;
    }
    hasValues = true;
    links.push({ source, target, value: Math.abs(value), negative: value < 0 });
  });
  return { links, hasValues };
}

/**
 * Round to `decimals` places; the value the ribbon is actually sized by.
 * `decimals <= 0` means "do not round" — rounding flow values to integers
 * would destroy the conservation check rather than explain it.
 */
export function roundValue(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return Number.NaN;
  const d = Math.min(12, Math.max(0, Math.round(decimals)));
  if (d === 0) return value;
  const factor = 10 ** d;
  return Math.round(value * factor) / factor;
}

/** Worst-case rounding error one value can introduce: half a unit in the last place. */
export function roundingUnit(decimals: number): number {
  const d = Math.min(12, Math.max(0, Math.round(decimals)));
  return d === 0 ? 0 : 0.5 * 10 ** -d;
}

/** One edge as it reaches the drawing: what it is sized by and why not. */
export interface RenderedLink {
  source: string;
  target: string;
  /** Value before rounding, as written in the source. */
  raw: number;
  /** Rounded value actually drawn; 0 when the edge is not drawn. */
  value: number;
  drawn: boolean;
  note: '' | 'cycle' | 'negative';
}

export interface FlowNodeStats {
  id: string;
  level: number;
  order: number;
  inflow: number;
  outflow: number;
  /** Distinct incident edges (in + out). */
  edges: number;
  /** max(inflow, outflow) — the box is scaled by this. */
  scale: number;
}

export interface ConservationReport {
  status: 'PASS' | 'FAIL';
  /** Largest |inflow − outflow| over the transshipment nodes. */
  maxImbalance: number;
  worstNode: string | null;
  tolerance: number;
  rounding: number;
  /** Worst node's total absolute rounding delta — the slack rounding adds. */
  roundingBudget: number;
  /** Drawn volume: the sum of every ribbon. */
  totalFlow: number;
  sourceTotal: number;
  sinkTotal: number;
  /** |sourceTotal − sinkTotal| — a leak between the two sides of the graph. */
  sinkGap: number;
}

export interface SankeyAnalysis {
  nodes: FlowNodeStats[];
  links: RenderedLink[];
  conservation: ConservationReport;
  sources: string[];
  sinks: string[];
  isolated: string[];
  levelCount: number;
  cycleEdges: number;
}

export interface SankeyOptions {
  tolerance: number;
  rounding: number;
}

/**
 * Build the flow model: drop self loops, break cycles, assign longest-path
 * levels, then check mass conservation on the rounded values. A node that both
 * receives and sends flow is a transshipment node and must balance within
 * `tolerance` plus the rounding slack its own edges introduce.
 */
export function analyseSankey(data: SankeyData, options: SankeyOptions): SankeyAnalysis {
  const rounding = Math.min(12, Math.max(0, Math.round(options.rounding)));
  const tolerance = Number.isFinite(options.tolerance) && options.tolerance >= 0 ? options.tolerance : 0;
  const links: RenderedLink[] = data.links.map((link) => ({
    source: link.source,
    target: link.target,
    raw: link.value,
    value: roundValue(link.value, rounding),
    drawn: true,
    note: link.negative ? 'negative' : '',
  }));

  // Break cycles: a DFS back edge cannot be laid out left-to-right.
  const backEdges = new Set<number>();
  const adjacency = new Map<string, number[]>();
  data.nodes.forEach((id) => adjacency.set(id, []));
  links.forEach((link, index) => {
    adjacency.get(link.source)?.push(index);
  });
  const state = new Map<string, 0 | 1 | 2>();
  for (const root of data.nodes) {
    if (state.has(root)) continue;
    const stack: Array<{ id: string; next: number }> = [{ id: root, next: 0 }];
    state.set(root, 1);
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!;
      const edges = adjacency.get(frame.id) ?? [];
      if (frame.next >= edges.length) {
        state.set(frame.id, 2);
        stack.pop();
        continue;
      }
      const edgeIndex = edges[frame.next]!;
      frame.next += 1;
      const link = links[edgeIndex]!;
      if (state.get(link.target) === 1) {
        backEdges.add(edgeIndex);
        continue;
      }
      if (!state.has(link.target)) {
        state.set(link.target, 1);
        stack.push({ id: link.target, next: 0 });
      }
    }
  }
  for (const index of backEdges) {
    const link = links[index]!;
    link.drawn = false;
    link.value = 0;
    link.note = 'cycle';
  }
  const drawn = links.filter((link) => link.drawn);

  // Longest-path levels over the acyclic edges (Kahn order keeps it stable).
  const indegree = new Map<string, number>();
  const outgoing = new Map<string, number[]>();
  data.nodes.forEach((id) => {
    indegree.set(id, 0);
    outgoing.set(id, []);
  });
  drawn.forEach((link, index) => {
    outgoing.get(link.source)?.push(index);
    indegree.set(link.target, (indegree.get(link.target) ?? 0) + 1);
  });
  const level = new Map<string, number>();
  data.nodes.forEach((id) => level.set(id, 0));
  const queue = data.nodes.filter((id) => (indegree.get(id) ?? 0) === 0);
  let head = 0;
  while (head < queue.length) {
    const id = queue[head]!;
    head += 1;
    for (const index of outgoing.get(id) ?? []) {
      const link = drawn[index]!;
      level.set(link.target, Math.max(level.get(link.target) ?? 0, (level.get(id) ?? 0) + 1));
      const remaining = (indegree.get(link.target) ?? 1) - 1;
      indegree.set(link.target, remaining);
      if (remaining === 0) queue.push(link.target);
    }
  }

  // Node totals over the drawn (rounded) values.
  const stats = new Map<string, FlowNodeStats>();
  for (const id of data.nodes) {
    stats.set(id, { id, level: level.get(id) ?? 0, order: 0, inflow: 0, outflow: 0, edges: 0, scale: 0 });
  }
  for (const link of drawn) {
    const source = stats.get(link.source);
    const target = stats.get(link.target);
    if (source) {
      source.outflow += link.value;
      source.edges += 1;
    }
    if (target) {
      target.inflow += link.value;
      target.edges += 1;
    }
  }
  for (const node of stats.values()) node.scale = Math.max(node.inflow, node.outflow);

  const nodes = [...stats.values()].filter((node) => node.edges > 0);
  const sources = nodes.filter((node) => node.inflow === 0 && node.outflow > 0).map((node) => node.id);
  const sinks = nodes.filter((node) => node.outflow === 0 && node.inflow > 0).map((node) => node.id);
  const totalFlow = drawn.reduce((sum, link) => sum + link.value, 0);
  const sourceTotal = sources.reduce((sum, id) => sum + (stats.get(id)?.outflow ?? 0), 0);
  const sinkTotal = sinks.reduce((sum, id) => sum + (stats.get(id)?.inflow ?? 0), 0);

  // A node passes when the imbalance stays inside ε plus the worst-case
  // rounding error of its own values (0.5·10⁻ᵏ per incident edge).
  const unit = roundingUnit(rounding);
  let maxImbalance = 0;
  let worstNode: string | null = null;
  let roundingBudget = 0;
  let status: 'PASS' | 'FAIL' = 'PASS';
  for (const node of nodes) {
    roundingBudget = Math.max(roundingBudget, node.edges * unit);
    if (!(node.inflow > 0 && node.outflow > 0)) continue;
    const imbalance = Math.abs(node.inflow - node.outflow);
    if (imbalance > maxImbalance) {
      maxImbalance = imbalance;
      worstNode = node.id;
    }
    if (imbalance > tolerance + node.edges * unit + Number.EPSILON) status = 'FAIL';
  }

  let maxLevel = 0;
  for (const node of nodes) maxLevel = Math.max(maxLevel, node.level);

  return {
    nodes,
    links,
    conservation: {
      status,
      maxImbalance,
      worstNode,
      tolerance,
      rounding,
      roundingBudget,
      totalFlow,
      sourceTotal,
      sinkTotal,
      sinkGap: Math.abs(sourceTotal - sinkTotal),
    },
    sources,
    sinks,
    isolated: data.isolated,
    levelCount: nodes.length > 0 ? maxLevel + 1 : 0,
    cycleEdges: backEdges.size,
  };
}

// ---- layout ------------------------------------------------------------------

export const SANKEY_COLORS = ['#60a5fa', '#34d399', '#fbbf24', '#f472b6', '#a78bfa', '#22d3ee', '#fb7185', '#f59e0b'];

/** Layout runs in this frame; the canvas scales it to its own size. */
export const SANKEY_FRAME = { width: 800, height: 600 };

export interface SankeyBox extends FlowNodeStats {
  x: number;
  y: number;
  height: number;
}

export interface SankeyRibbon {
  index: number;
  source: string;
  target: string;
  value: number;
  color: string;
  /** Left (source) end: the top of the outgoing stack. */
  x0: number;
  y0: number;
  /** Right (target) end: the top of the incoming stack. */
  x1: number;
  y1: number;
  thickness0: number;
  thickness1: number;
}

export interface SankeyLayoutResult {
  boxes: SankeyBox[];
  ribbons: SankeyRibbon[];
  crossings: number;
  levelCount: number;
  fingerprint: string;
}

export interface LayoutOptions {
  layout: SankeyLayout;
  seed: number;
  width: number;
  height: number;
  nodeWidth: number;
  gap: number;
  padding: number;
  /** Random source for the mincross tie-breaks (seeded by the caller). */
  rng: () => number;
}

/** Inversion count between two adjacent layers: the classic crossing metric. */
export function countCrossings(pairs: ReadonlyArray<readonly [number, number]>): number {
  const sorted = [...pairs].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let crossings = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    for (let j = i + 1; j < sorted.length; j += 1) {
      if (sorted[i]![1] > sorted[j]![1]) crossings += 1;
    }
  }
  return crossings;
}

/** Crossings between every pair of adjacent layers for a given ordering. */
export function totalCrossings(analysis: SankeyAnalysis, order: ReadonlyMap<string, number>): number {
  const byId = new Map(analysis.nodes.map((node) => [node.id, node]));
  const byLevel = new Map<number, Array<[number, number]>>();
  for (const link of analysis.links) {
    if (!link.drawn) continue;
    const from = byId.get(link.source);
    const to = byId.get(link.target);
    if (!from || !to || to.level !== from.level + 1) continue;
    const list = byLevel.get(from.level) ?? [];
    list.push([order.get(link.source) ?? 0, order.get(link.target) ?? 0]);
    byLevel.set(from.level, list);
  }
  let total = 0;
  for (const list of byLevel.values()) total += countCrossings(list);
  return total;
}

/** One barycentre sweep; ties fall back to a seeded per-node jitter. */
function sweep(
  analysis: SankeyAnalysis,
  layers: string[][],
  order: Map<string, number>,
  direction: 1 | -1,
  rng: () => number,
): void {
  const links = analysis.links.filter((link) => link.drawn);
  const first = direction === 1 ? 1 : layers.length - 2;
  const last = direction === 1 ? layers.length : -1;
  for (let l = first; l !== last; l += direction) {
    const layer = layers[l];
    const neighbour = layers[l - direction];
    if (!layer || !neighbour) continue;
    const inLayer = new Set(layer);
    const weight = new Map<string, { sum: number; mass: number }>();
    for (const link of links) {
      const from = direction === 1 ? link.source : link.target;
      const to = direction === 1 ? link.target : link.source;
      if (!inLayer.has(to)) continue;
      const position = order.get(from);
      if (position === undefined) continue;
      const mass = link.value || Number.EPSILON;
      const entry = weight.get(to) ?? { sum: 0, mass: 0 };
      entry.sum += position * mass;
      entry.mass += mass;
      weight.set(to, entry);
    }
    const jitter = new Map(layer.map((id) => [id, rng()]));
    layer.sort((a, b) => {
      const entryA = weight.get(a);
      const entryB = weight.get(b);
      const ca = entryA && entryA.mass > 0 ? entryA.sum / entryA.mass : Number.POSITIVE_INFINITY;
      const cb = entryB && entryB.mass > 0 ? entryB.sum / entryB.mass : Number.POSITIVE_INFINITY;
      if (ca !== cb) return ca - cb;
      return (jitter.get(a) ?? 0) - (jitter.get(b) ?? 0);
    });
    layer.forEach((id, index) => order.set(id, index));
  }
}

/**
 * Place the boxes and stack the ribbons. `default` orders each layer by
 * magnitude, `mincross` runs seeded barycentre sweeps and keeps the ordering
 * with the fewest crossings (ties fall back to `default`).
 */
export function layoutSankey(analysis: SankeyAnalysis, options: LayoutOptions): SankeyLayoutResult {
  const { layout, seed, width, height, nodeWidth, gap, padding, rng } = options;
  const byId = new Map(analysis.nodes.map((node) => [node.id, node]));
  let maxLevel = 0;
  for (const node of analysis.nodes) maxLevel = Math.max(maxLevel, node.level);
  const layers: string[][] = Array.from({ length: analysis.nodes.length > 0 ? maxLevel + 1 : 0 }, () => []);
  for (const node of analysis.nodes) layers[node.level]!.push(node.id);

  const order = new Map<string, number>();
  const applyDefault = (target: string[][]): void => {
    target.forEach((layer) => {
      layer.sort((a, b) => {
        const na = byId.get(a)!;
        const nb = byId.get(b)!;
        return nb.scale - na.scale || (na.id < nb.id ? -1 : na.id > nb.id ? 1 : 0);
      });
      layer.forEach((id, index) => order.set(id, index));
    });
  };
  applyDefault(layers);
  let best = totalCrossings(analysis, order);
  if (layout === 'mincross') {
    let bestOrder = new Map(order);
    for (let index = 0; index < 4; index += 1) {
      sweep(analysis, layers, order, index % 2 === 0 ? 1 : -1, rng);
      const crossings = totalCrossings(analysis, order);
      if (crossings < best) {
        best = crossings;
        bestOrder = new Map(order);
      }
    }
    layers.forEach((layer) => {
      layer.sort((a, b) => (bestOrder.get(a) ?? 0) - (bestOrder.get(b) ?? 0));
    });
    layers.forEach((layer) => layer.forEach((id, index) => order.set(id, index)));
  }

  // One scale for the whole diagram (d3-sankey's `ky`, tightened so that a
  // layer with large gaps still fits): a ribbon is therefore exactly
  // `value × ky` thick at both ends, which is the invariant a Sankey claims.
  const usable = Math.max(0, height - padding * 2);
  const columnStep = layers.length > 1 ? (width - padding * 2 - nodeWidth) / (layers.length - 1) : 0;
  let ky = Number.POSITIVE_INFINITY;
  for (const layer of layers) {
    const total = layer.reduce((sum, id) => sum + byId.get(id)!.scale, 0);
    const gaps = Math.max(0, layer.length - 1) * gap;
    if (total > 0) ky = Math.min(ky, Math.max(0, usable - gaps) / total);
  }
  if (!Number.isFinite(ky)) ky = 0;
  const boxes: SankeyBox[] = [];
  layers.forEach((layer, l) => {
    const total = layer.reduce((sum, id) => sum + byId.get(id)!.scale, 0);
    const gaps = Math.max(0, layer.length - 1) * gap;
    const extent = total * ky + gaps;
    let y = padding + Math.max(0, (usable - extent) / 2);
    for (const id of layer) {
      const node = byId.get(id)!;
      const boxHeight = Math.max(2, node.scale * ky);
      boxes.push({
        ...node,
        order: order.get(id) ?? 0,
        x: padding + l * columnStep,
        y,
        height: boxHeight,
      });
      y += boxHeight + gap;
    }
  });

  // Ribbons stack in a deterministic order so a rerun is coordinate-identical.
  const boxById = new Map(boxes.map((box) => [box.id, box]));
  const sourceCursor = new Map<string, number>();
  const targetCursor = new Map<string, number>();
  for (const box of boxes) {
    sourceCursor.set(box.id, box.y);
    targetCursor.set(box.id, box.y);
  }
  const ribbons: SankeyRibbon[] = [];
  const ordered = analysis.links
    .map((link, index) => ({ link, index }))
    .filter((entry) => entry.link.drawn && entry.link.value > 0)
    .sort((a, b) => {
      const sa = boxById.get(a.link.source)?.order ?? 0;
      const sb = boxById.get(b.link.source)?.order ?? 0;
      const ta = boxById.get(a.link.target)?.order ?? 0;
      const tb = boxById.get(b.link.target)?.order ?? 0;
      return sa - sb || ta - tb || a.index - b.index;
    });
  for (const { link, index } of ordered) {
    const source = boxById.get(link.source);
    const target = boxById.get(link.target);
    if (!source || !target) continue;
    const thickness = link.value * ky;
    const thickness0 = Math.min(thickness, source.height);
    const thickness1 = Math.min(thickness, target.height);
    const y0 = sourceCursor.get(source.id) ?? source.y;
    const y1 = targetCursor.get(target.id) ?? target.y;
    sourceCursor.set(source.id, y0 + thickness0);
    targetCursor.set(target.id, y1 + thickness1);
    ribbons.push({
      index,
      source: source.id,
      target: target.id,
      value: link.value,
      color: SANKEY_COLORS[index % SANKEY_COLORS.length]!,
      x0: source.x + nodeWidth,
      y0,
      x1: target.x,
      y1,
      thickness0,
      thickness1,
    });
  }

  return {
    boxes,
    ribbons,
    crossings: best,
    levelCount: layers.length,
    fingerprint: layoutFingerprint(boxes, seed, layout),
  };
}

/** Cubic ribbon boundary sampled into points (used by the vector export). */
export function ribbonBoundary(
  ribbon: SankeyRibbon,
  steps = 12,
): { top: Array<{ x: number; y: number }>; bottom: Array<{ x: number; y: number }> } {
  const top: Array<{ x: number; y: number }> = [];
  const bottom: Array<{ x: number; y: number }> = [];
  const control = (ribbon.x0 + ribbon.x1) / 2;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const x = bezier(ribbon.x0, control, control, ribbon.x1, t);
    top.push({ x, y: bezier(ribbon.y0, ribbon.y0, ribbon.y1, ribbon.y1, t) });
    bottom.push({
      x,
      y: bezier(
        ribbon.y0 + ribbon.thickness0,
        ribbon.y0 + ribbon.thickness0,
        ribbon.y1 + ribbon.thickness1,
        ribbon.y1 + ribbon.thickness1,
        t,
      ),
    });
  }
  return { top, bottom };
}

function bezier(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

/** Hash of the rounded box geometry + the parameters that produced it. */
export function layoutFingerprint(boxes: readonly SankeyBox[], seed: number, layout: SankeyLayout): string {
  const geometry = boxes
    .map((box) => `${box.id}@${box.x.toFixed(3)},${box.y.toFixed(3)},${box.height.toFixed(3)},${box.order}`)
    .join(';');
  return dataFingerprint(`${layout}|${seed}|${geometry}`);
}
