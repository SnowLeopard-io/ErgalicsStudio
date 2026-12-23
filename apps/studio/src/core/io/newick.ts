// ==========================================================================
// Ergalics Studio — Newick phylogenetic tree reader
//
// Recursive-descent parser for Newick / New Hampshire trees. Emits an edge
// table [parentIndex, childIndex, branchLength] plus tree metadata, so
// phylogenetic trees enter the same numeric pipeline as other scientific data.
// ==========================================================================

import type { RawVariable } from './types';
import { decodeUtf8 } from './text';

interface TreeNode {
  id: number;
  label: string;
  length: number;
  children: TreeNode[];
}

function parseLabel(text: string, pos: number): { label: string; pos: number } {
  if (text[pos] === "'") {
    let out = '';
    let i = pos + 1;
    while (i < text.length) {
      if (text[i] === "'") {
        if (text[i + 1] === "'") { out += "'"; i += 2; continue; }
        return { label: out, pos: i + 1 };
      }
      out += text[i];
      i += 1;
    }
    throw new Error('unterminated quoted Newick label');
  }
  const start = pos;
  while (pos < text.length && !'(),:;[]'.includes(text[pos]!)) pos += 1;
  return { label: text.slice(start, pos).trim(), pos };
}

function skipComments(text: string, pos: number): number {
  while (pos < text.length && /\s/.test(text[pos]!)) pos += 1;
  if (text[pos] === '[') {
    const end = text.indexOf(']', pos);
    if (end < 0) throw new Error('unterminated Newick comment');
    return skipComments(text, end + 1);
  }
  return pos;
}

/** Parse a Newick string into an indexed node list and root id. */
export function parseNewick(source: string): { nodes: TreeNode[]; root: TreeNode } {
  const text = source.replace(/\[[^\]]*\]/g, '').trim();
  const nodes: TreeNode[] = [];
  let cursor = 0;

  const parseNode = (): TreeNode => {
    cursor = skipComments(text, cursor);
    const node: TreeNode = { id: nodes.length, label: '', length: Number.NaN, children: [] };
    nodes.push(node);
    if (text[cursor] === '(') {
      cursor += 1;
      while (true) {
        node.children.push(parseNode());
        cursor = skipComments(text, cursor);
        if (text[cursor] === ',') { cursor += 1; continue; }
        if (text[cursor] === ')') { cursor += 1; break; }
        throw new Error(`expected ',' or ')' at offset ${cursor}`);
      }
    }
    cursor = skipComments(text, cursor);
    if (text[cursor] !== undefined && !'(),:;'.includes(text[cursor]!)) {
      const parsed = parseLabel(text, cursor);
      node.label = parsed.label;
      cursor = parsed.pos;
    }
    cursor = skipComments(text, cursor);
    if (text[cursor] === ':') {
      cursor += 1;
      const start = cursor;
      while (cursor < text.length && !'[(),:;]'.includes(text[cursor]!)) cursor += 1;
      const raw = text.slice(start, cursor).trim();
      const len = Number(raw);
      if (!raw || !Number.isFinite(len)) throw new Error(`invalid Newick branch length "${raw}"`);
      node.length = len;
      cursor = skipComments(text, cursor);
    }
    return node;
  };

  const root = parseNode();
  cursor = skipComments(text, cursor);
  if (cursor < text.length && text[cursor] !== ';') {
    throw new Error(`unexpected trailing Newick text at offset ${cursor}`);
  }
  return { nodes, root };
}

/** Load a Newick tree as an edge table with branch lengths and topology stats. */
export function loadNewick(bytes: Uint8Array): RawVariable[] {
  const text = decodeUtf8(bytes).trim();
  if (!text) throw new Error('empty Newick file');
  const { nodes, root } = parseNewick(text);
  const edgeCount = nodes.length - 1;
  const data = new Float64Array(edgeCount * 3);
  const leafNames: string[] = [];
  const internalNames: string[] = [];
  let maxDepth = 0;
  let treeHeight = 0;
  let row = 0;

  const visit = (node: TreeNode, parent: number, depth: number, dist: number): void => {
    if (node.children.length === 0) {
      leafNames.push(node.label);
      maxDepth = Math.max(maxDepth, depth);
      treeHeight = Math.max(treeHeight, dist + (Number.isFinite(node.length) ? node.length : 0));
    } else {
      internalNames.push(node.label);
    }
    if (parent >= 0) {
      data[row] = parent;
      data[row + 1] = node.id;
      data[row + 2] = Number.isFinite(node.length) ? node.length : Number.NaN;
      row += 1;
    }
    const nextDist = dist + (Number.isFinite(node.length) ? node.length : 0);
    for (const child of node.children) visit(child, node.id, depth + 1, nextDist);
  };
  visit(root, -1, 0, 0);

  return [{
    name: 'newick_edges',
    data,
    shape: [edgeCount, 3],
    labels: ['edge', 'endpoint'],
    unit: null,
    attrs: {
      format: 'Newick',
      columns: ['parent', 'child', 'branchLength'],
      rootLabel: root.label,
      leafNames,
      internalNames,
      leafCount: leafNames.length,
      nodeCount: nodes.length,
      maxDepth,
      treeHeight,
    },
  }];
}
