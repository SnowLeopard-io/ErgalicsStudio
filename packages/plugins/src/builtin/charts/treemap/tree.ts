// ==========================================================================
// Hierarchy, layout and conservation for the treemap (spec 020)
//
// Declares the hierarchy (a slash path, level columns or the legacy
// label,parent pairs) and the layout (squarify, binary, slice-and-dice),
// rejects cycles and dangling parents with a census, and checks that every
// parent's rectangle is exactly the union of its children's — the area
// conservation the spec asks for — while each tile's share matches its value.
//
// Pure TypeScript: no DOM, no randomness.
// ==========================================================================

import { dataFingerprint } from '../../shared/chartResearch';

export type TreemapLayout = 'squarify' | 'binary' | 'slice-dice';

export interface TreeNode {
  id: string;
  name: string;
  /** Slash-joined path from the root (unique per node). */
  path: string;
  depth: number;
  /** Value of the rows that end at this node. */
  own: number;
  /** own + the children's totals. */
  value: number;
  children: TreeNode[];
  /** Source line of the first row that created the node. */
  row: number;
}

export type TreeIssueKind = 'zero' | 'negative' | 'missing-parent' | 'cycle' | 'multi-parent' | 'capped';

export interface TreeIssue {
  kind: TreeIssueKind;
  count: number;
  detail: string;
}

export interface TreeBuild {
  root: TreeNode;
  issues: TreeIssue[];
  nodes: number;
  leaves: number;
  /** Parents that were created from a path/edge but never declared by a row. */
  missingNodes: number;
  cycles: number;
  /** Rows dropped (zero, negative, cyclic or over the cap). */
  dropped: number;
  /** Sum of the values that made it into the tree. */
  keptValue: number;
  maxDepth: number;
}

export interface TreeRow {
  /** Path from the root to the leaf, outermost first. */
  path: string[];
  value: number;
  /** 1-based source line. */
  row: number;
  /**
   * A row that only declares a group (its name appears as another row's
   * parent). Such a row usually carries size 0 and must not be reported as a
   * zero value — the schema template for the hierarchy format emits exactly
   * that shape.
   */
  declaration?: boolean;
}

export const MAX_TREE_NODES = 4_000;

class IssueLog {
  private readonly entries = new Map<TreeIssueKind, { count: number; detail: string }>();

  add(kind: TreeIssueKind, detail: string): void {
    const current = this.entries.get(kind);
    if (current) current.count += 1;
    else this.entries.set(kind, { count: 1, detail });
  }

  list(): TreeIssue[] {
    return [...this.entries].map(([kind, entry]) => ({ kind, count: entry.count, detail: entry.detail }));
  }
}

function emptyRoot(): TreeNode {
  return { id: '', name: 'root', path: '', depth: 0, own: 0, value: 0, children: [], row: 0 };
}

/**
 * Build the tree from complete paths. A path segment that no row declares is
 * created as an implicit node and counted in `missingNodes`; repeated paths
 * accumulate; zero and negative values are dropped with a census.
 */
export function buildTree(rows: readonly TreeRow[], options: { maxNodes?: number } = {}): TreeBuild {
  const maxNodes = options.maxNodes ?? MAX_TREE_NODES;
  const log = new IssueLog();
  const root = emptyRoot();
  const byPath = new Map<string, TreeNode>();
  const declared = new Set<string>();
  let nodes = 1;
  let dropped = 0;
  let keptValue = 0;

  for (const row of rows) {
    const value = row.value;
    if (row.declaration && !(value > 0)) {
      // A group declaration: no value to add, no issue to report.
    } else if (!Number.isFinite(value) || value === 0) {
      log.add('zero', `line ${row.row}: value ${value}`);
      dropped += 1;
      continue;
    } else if (value < 0) {
      log.add('negative', `line ${row.row}: value ${value}`);
      dropped += 1;
      continue;
    }
    const segments = row.path.map((segment) => segment.trim()).filter((segment) => segment !== '');
    if (segments.length === 0) {
      log.add('missing-parent', `line ${row.row}: empty path`);
      dropped += 1;
      continue;
    }
    let parent = root;
    let path = '';
    let complete = true;
    for (let depth = 0; depth < segments.length; depth += 1) {
      const segment = segments[depth]!;
      path = path === '' ? segment : `${path}/${segment}`;
      let node = byPath.get(path);
      if (!node) {
        if (nodes >= maxNodes) {
          log.add('capped', `more than ${maxNodes} nodes`);
          complete = false;
          break;
        }
        node = {
          id: path,
          name: segment,
          path,
          depth: depth + 1,
          own: 0,
          value: 0,
          children: [],
          row: row.row,
        };
        byPath.set(path, node);
        parent.children.push(node);
        nodes += 1;
      }
      parent = node;
    }
    if (!complete) {
      dropped += 1;
      continue;
    }
    parent.own += value;
    declared.add(parent.path);
    keptValue += value;
  }

  const rollup = (node: TreeNode): number => {
    let sum = node.own;
    for (const child of node.children) sum += rollup(child);
    node.value = sum;
    return sum;
  };
  rollup(root);

  let leaves = 0;
  let maxDepth = 0;
  let missingNodes = 0;
  const walk = (node: TreeNode): void => {
    if (node.children.length === 0) leaves += 1;
    if (!declared.has(node.path)) missingNodes += 1;
    maxDepth = Math.max(maxDepth, node.depth);
    for (const child of node.children) walk(child);
  };
  for (const child of root.children) walk(child);

  return { root, issues: log.list(), nodes: nodes - 1, leaves, missingNodes, cycles: 0, dropped, keptValue, maxDepth };
}

/**
 * Resolve legacy `label,parent` rows into paths. A parent chain that closes on
 * itself is broken at the repeated node and counted; a parent that no row
 * declares stays an implicit node (the path builder counts it).
 */
export function resolveParentChains(
  rows: ReadonlyArray<{ name: string; parent: string; value: number; row: number; declaration?: boolean }>,
): { paths: TreeRow[]; cycles: number; missingParents: number } {
  const parentOf = new Map<string, string>();
  const names = new Set<string>();
  for (const row of rows) {
    names.add(row.name);
    if (row.parent && row.parent !== row.name) parentOf.set(row.name, row.parent);
  }
  const paths: TreeRow[] = [];
  let cycles = 0;
  let missingParents = 0;
  const missingSeen = new Set<string>();
  for (const row of rows) {
    const chain: string[] = [];
    const seen = new Set<string>();
    let current = row.name;
    let cyclic = false;
    while (current) {
      if (seen.has(current)) {
        cyclic = true;
        break;
      }
      seen.add(current);
      chain.unshift(current);
      const parent = parentOf.get(current);
      if (!parent) break;
      if (!names.has(parent) && !missingSeen.has(parent)) {
        missingParents += 1;
        missingSeen.add(parent);
      }
      current = parent;
    }
    if (cyclic) {
      cycles += 1;
      continue;
    }
    paths.push({
      path: chain,
      value: row.value,
      row: row.row,
      ...(row.declaration ? { declaration: true } : {}),
    });
  }
  return { paths, cycles, missingParents };
}

// ---- layout --------------------------------------------------------------------

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Tile extends Rect {
  node: TreeNode;
  area: number;
  /** Share of the root value. */
  valueShare: number;
  /** Share of the chart area. */
  areaShare: number;
}

export interface LayoutResult {
  tiles: Tile[];
  /** Rectangles of every internal node (for the conservation check and the frames). */
  frames: Array<Rect & { node: TreeNode }>;
  /** Largest |Σ child areas − parent area| / parent area. */
  maxAreaError: number;
  conserved: boolean;
  depth: number;
  /** Leaves excluded because their share fell below the minimum. */
  belowMinShare: number;
  excludedValue: number;
  fingerprint: string;
}

export interface LayoutOptions {
  width: number;
  height: number;
  layout: TreemapLayout;
  /** Leaves whose value share is below this are not drawn (0 keeps all). */
  minShare?: number;
}

/** One child's rectangle inside its parent. */
interface Placement {
  node: TreeNode;
  rect: Rect;
}

/** Worst aspect ratio of a row of areas laid along `side`. */
function worstRatio(areas: readonly number[], total: number, side: number): number {
  if (areas.length === 0 || side <= 0 || total <= 0) return Number.POSITIVE_INFINITY;
  let worst = 0;
  const side2 = side * side;
  for (const area of areas) {
    if (area <= 0) continue;
    const ratio = Math.max((side2 * area) / (total * total), (total * total) / (side2 * area));
    if (ratio > worst) worst = ratio;
  }
  return worst;
}

/** Squarified treemap (Bruls, Huizing & van Wijk 2000). */
function placeSquarify(children: readonly TreeNode[], rect: Rect, scale: number): Placement[] {
  const items = [...children].filter((child) => child.value > 0).sort((a, b) => b.value - a.value);
  const areas = items.map((child) => child.value * scale);
  const placements: Placement[] = [];
  let index = 0;
  let current: Rect = { ...rect };
  while (index < areas.length) {
    const side = Math.min(current.w, current.h);
    const row: number[] = [areas[index]!];
    const nodes: TreeNode[] = [items[index]!];
    let total = row[0]!;
    index += 1;
    while (index < areas.length) {
      const candidate = areas[index]!;
      const withNext = worstRatio([...row, candidate], total + candidate, side);
      const without = worstRatio(row, total, side);
      if (withNext <= without) {
        row.push(candidate);
        nodes.push(items[index]!);
        total += candidate;
        index += 1;
      } else break;
    }
    // Lay the row out as a strip along the shorter side of the current rect.
    if (current.w >= current.h) {
      const thickness = current.h > 0 ? total / current.h : 0;
      let y = current.y;
      for (let i = 0; i < row.length; i += 1) {
        const height = thickness > 0 ? row[i]! / thickness : 0;
        placements.push({ node: nodes[i]!, rect: { x: current.x, y, w: thickness, h: height } });
        y += height;
      }
      current = { x: current.x + thickness, y: current.y, w: Math.max(0, current.w - thickness), h: current.h };
    } else {
      const thickness = current.w > 0 ? total / current.w : 0;
      let x = current.x;
      for (let i = 0; i < row.length; i += 1) {
        const width = thickness > 0 ? row[i]! / thickness : 0;
        placements.push({ node: nodes[i]!, rect: { x, y: current.y, w: width, h: thickness } });
        x += width;
      }
      current = { x: current.x, y: current.y + thickness, w: current.w, h: Math.max(0, current.h - thickness) };
    }
  }
  return placements;
}

/** Binary split: halve the children by weight, then split the rect in two. */
function placeBinary(children: readonly TreeNode[], rect: Rect, scale: number): Placement[] {
  const items = [...children].filter((child) => child.value > 0).sort((a, b) => b.value - a.value);
  if (items.length === 0) return [];
  if (items.length === 1) return [{ node: items[0]!, rect }];
  const total = items.reduce((sum, child) => sum + child.value, 0);
  let split = 0;
  let firstSum = items[0]!.value;
  while (split < items.length - 1 && firstSum < total / 2) {
    split += 1;
    firstSum += items[split]?.value ?? 0;
  }
  const first = items.slice(0, split + 1);
  const second = items.slice(split + 1);
  const firstWeight = first.reduce((sum, child) => sum + child.value, 0);
  const ratio = total > 0 ? firstWeight / total : 0.5;
  const rects = splitRect(rect, ratio);
  return [...placeBinary(first, rects[0], scale), ...placeBinary(second, rects[1], scale)];
}

/** Split a rect into two along its longer side, by `ratio`. */
function splitRect(rect: Rect, ratio: number): [Rect, Rect] {
  if (rect.w >= rect.h) {
    const w = rect.w * ratio;
    return [
      { x: rect.x, y: rect.y, w, h: rect.h },
      { x: rect.x + w, y: rect.y, w: Math.max(0, rect.w - w), h: rect.h },
    ];
  }
  const h = rect.h * ratio;
  return [
    { x: rect.x, y: rect.y, w: rect.w, h },
    { x: rect.x, y: rect.y + h, w: rect.w, h: Math.max(0, rect.h - h) },
  ];
}

/** Slice-and-dice: split the longer side, one strip per child. */
function placeSliceDice(children: readonly TreeNode[], rect: Rect): Placement[] {
  const items = [...children].filter((child) => child.value > 0);
  const total = items.reduce((sum, child) => sum + child.value, 0);
  if (items.length === 0 || total <= 0) return [];
  const placements: Placement[] = [];
  const horizontal = rect.w >= rect.h;
  let offset = 0;
  for (const child of items) {
    const fraction = child.value / total;
    if (horizontal) {
      const w = rect.w * fraction;
      placements.push({ node: child, rect: { x: rect.x + offset, y: rect.y, w, h: rect.h } });
      offset += w;
    } else {
      const h = rect.h * fraction;
      placements.push({ node: child, rect: { x: rect.x, y: rect.y + offset, w: rect.w, h } });
      offset += h;
    }
  }
  return placements;
}

/**
 * Lay the tree out and check the areas. Each internal node's rectangle is split
 * among its children by value, so a parent's area equals the sum of its
 * children's to floating-point precision; leaves below `minShare` are skipped
 * and counted rather than silently distorting the shares.
 */
export function layoutTreemap(root: TreeNode, options: LayoutOptions): LayoutResult {
  const { width, height, layout, minShare = 0 } = options;
  const tiles: Tile[] = [];
  const frames: Array<Rect & { node: TreeNode }> = [];
  let belowMinShare = 0;
  let excludedValue = 0;
  let maxAreaError = 0;

  const tileOf = (node: TreeNode, rect: Rect): Tile => {
    const area = Math.max(0, rect.w) * Math.max(0, rect.h);
    return { node, ...rect, area, valueShare: 0, areaShare: 0 };
  };

  const visit = (node: TreeNode, rect: Rect): void => {
    if (node.children.length === 0) return;
    const kept: TreeNode[] = [];
    for (const child of node.children) {
      const share = root.value > 0 ? child.value / root.value : 0;
      if (minShare > 0 && child.children.length === 0 && share < minShare) {
        belowMinShare += 1;
        excludedValue += child.value;
        continue;
      }
      kept.push(child);
    }
    if (kept.length === 0) return;
    // The drawn children fill their parent exactly, so the scale is local: an
    // excluded leaf leaves no gap behind it.
    const keptValue = kept.reduce((sum, child) => sum + child.value, 0);
    const parentArea = Math.max(0, rect.w) * Math.max(0, rect.h);
    const localScale = keptValue > 0 ? parentArea / keptValue : 0;
    const placements =
      layout === 'squarify'
        ? placeSquarify(kept, rect, localScale)
        : layout === 'binary'
          ? placeBinary(kept, rect, localScale)
          : placeSliceDice(kept, rect);
    const childArea = placements.reduce(
      (sum, placement) => sum + Math.max(0, placement.rect.w) * Math.max(0, placement.rect.h),
      0,
    );
    if (parentArea > 0) maxAreaError = Math.max(maxAreaError, Math.abs(childArea - parentArea) / parentArea);
    frames.push({ ...rect, node });
    for (const placement of placements) {
      if (placement.node.children.length > 0) visit(placement.node, placement.rect);
      else tiles.push(tileOf(placement.node, placement.rect));
    }
  };

  visit(root, { x: 0, y: 0, w: width, h: height });

  // Shares are taken against the drawn set, so they stay comparable when
  // leaves were skipped; `excludedValue` reports what that set left out.
  let drawnValue = 0;
  let drawnArea = 0;
  for (const tile of tiles) {
    drawnValue += tile.node.value;
    drawnArea += tile.area;
  }
  for (const tile of tiles) {
    tile.valueShare = drawnValue > 0 ? tile.node.value / drawnValue : 0;
    tile.areaShare = drawnArea > 0 ? tile.area / drawnArea : 0;
  }

  return {
    tiles,
    frames,
    maxAreaError,
    conserved: maxAreaError <= 1e-9,
    depth: depthOf(root),
    belowMinShare,
    excludedValue,
    fingerprint: treeFingerprint(root, layout),
  };
}

function depthOf(node: TreeNode): number {
  let depth = 0;
  for (const child of node.children) depth = Math.max(depth, depthOf(child));
  return node.children.length === 0 ? node.depth : depth;
}

/** Hash of the hierarchy, the values and the layout kind. */
export function treeFingerprint(root: TreeNode, layout: TreemapLayout): string {
  const parts: string[] = [layout];
  let budget = 2048;
  const walk = (node: TreeNode): void => {
    if (budget <= 0) return;
    parts.push(`${node.path}:${node.value.toFixed(6)}`);
    budget -= 1;
    for (const child of node.children) walk(child);
  };
  walk(root);
  return dataFingerprint(parts.join(';'));
}

/** Flatten the tree into rows for the CSV export. */
export function flattenedTree(root: TreeNode): Array<{ node: TreeNode; parent: string }> {
  const rows: Array<{ node: TreeNode; parent: string }> = [];
  const walk = (node: TreeNode, parent: string): void => {
    for (const child of node.children) {
      rows.push({ node: child, parent });
      walk(child, child.path);
    }
  };
  walk(root, '');
  return rows;
}
