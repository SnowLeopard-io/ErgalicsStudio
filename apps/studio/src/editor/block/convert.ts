// ==========================================================================
// Ergalics Studio — Blockly JSON ⇄ IR converter (block mode)
//
// The pure, testable heart of the block⇄IR bridge. It operates on plain
// Blockly serialization JSON (not live Block objects) so it can run in Node
// and round-trips without a DOM. The browser engine (engine.ts) is a thin
// wrapper: it saves a workspace to JSON, converts here, and loads back.
//
// block → IR uses `blockJSONToIR` / `workspaceJSONToIR`;
// IR → block uses `irToBlockJSON` / `irToWorkspaceJSON`.
// ==========================================================================

import { makeProgram, type BinaryOperator, type IRNode, type IRProgram, type SourceLang } from '../ir/types';
import { codegen } from '../codegen';
import { BLOCK_DEFS } from './blocks';

// ---- Blockly JSON shapes (loosely typed — Blockly's serializer is untyped) ----

export interface BlockJSON {
  type?: string;
  id?: string;
  x?: number;
  y?: number;
  fields?: Record<string, unknown>;
  inputs?: Record<string, { block?: BlockJSON; shadow?: BlockJSON }>;
  next?: { block?: BlockJSON };
}

export interface WorkspaceJSON {
  blocks?: { languageVersion?: number; blocks?: BlockJSON[] };
}

// ---- helpers ----

function fieldStr(b: BlockJSON, name: string): string {
  return String(b.fields?.[name] ?? '');
}

/** Numeric field with a fallback for legacy workspaces that predate it. */
function fieldNum(b: BlockJSON, name: string, fallback: number): number {
  const raw = Number(b.fields?.[name]);
  return Number.isFinite(raw) ? raw : fallback;
}

function stringNode(value: string): IRNode {
  return { kind: 'String', value };
}

function numberNode(value: number): IRNode {
  return { kind: 'Number', value };
}

function inputBlock(b: BlockJSON, name: string): BlockJSON | undefined {
  const input = b.inputs?.[name];
  // A connected block takes precedence; fall back to the shadow (default)
  // block so unconfigured inputs still round-trip with their default value.
  return input?.block ?? input?.shadow;
}

function requireIR(node: BlockJSON | undefined, what: string): IRNode {
  if (!node) throw new Error(`block is missing input "${what}"`);
  return blockJSONToIR(node);
}

/** Walk a `next` chain into an IR statement list. */
function chainToIR(first: BlockJSON | undefined): IRNode[] {
  const out: IRNode[] = [];
  let cur = first;
  while (cur) {
    out.push(blockJSONToIR(cur));
    cur = cur.next?.block;
  }
  return out;
}

/** Split a `x, y, z` parameter/argument field into trimmed names. */
function splitParamNames(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

// ---- block JSON → IR ----

export function blockJSONToIR(b: BlockJSON): IRNode {
  const type = b.type ?? '';
  switch (type) {
    // literals
    case 'studio_number':
      return { kind: 'Number', value: Number(b.fields?.['NUM'] ?? 0) };
    case 'studio_string':
      return { kind: 'String', value: fieldStr(b, 'STR') };
    case 'studio_boolean':
      return { kind: 'Boolean', value: fieldStr(b, 'BOOL') === 'true' };
    case 'studio_null':
      return { kind: 'Null' };
    // variables
    case 'studio_var':
      return { kind: 'VarRef', name: fieldStr(b, 'NAME') };
    case 'studio_var_assign':
      return { kind: 'VarAssign', name: fieldStr(b, 'NAME'), value: requireIR(inputBlock(b, 'VALUE'), 'VALUE'), declare: true };
    // data sources
    case 'studio_load_csv':
      return { kind: 'LoadCSV', path: fieldStr(b, 'PATH') };
    case 'studio_load_xyz':
      return { kind: 'LoadXYZ', path: fieldStr(b, 'PATH') };
    case 'studio_random': {
      const count = requireIR(inputBlock(b, 'COUNT'), 'COUNT');
      const seedBlock = inputBlock(b, 'SEED');
      return { kind: 'Random', count, ...(seedBlock ? { seed: blockJSONToIR(seedBlock) } : {}) };
    }
    case 'studio_range': {
      const start = requireIR(inputBlock(b, 'START'), 'START');
      const stop = requireIR(inputBlock(b, 'STOP'), 'STOP');
      const stepBlock = inputBlock(b, 'STEP');
      return { kind: 'Range', start, stop, ...(stepBlock ? { step: blockJSONToIR(stepBlock) } : {}) };
    }
    case 'studio_list': {
      const items = fieldStr(b, 'VALUES')
        .split(/[\s,]+/)
        .filter((s) => s.length > 0)
        // Skip tokens that do not parse to a number: `Number('abc')` would
        // otherwise produce a NaN literal, which IR validation rejects.
        .filter((s) => Number.isFinite(Number(s)))
        .map((s) => ({ kind: 'Number', value: Number(s) } as IRNode));
      return { kind: 'List', items };
    }
    case 'studio_list_index':
      return { kind: 'ListIndex', list: requireIR(inputBlock(b, 'LIST'), 'LIST'), index: requireIR(inputBlock(b, 'INDEX'), 'INDEX') };
    // operators
    case 'studio_math_op':
    case 'studio_compare':
    case 'studio_logic_op': {
      const op = fieldStr(b, 'OP') as BinaryOperator;
      return {
        kind: 'BinaryOp',
        op,
        left: requireIR(inputBlock(b, 'A'), 'A'),
        right: requireIR(inputBlock(b, 'B'), 'B'),
      };
    }
    case 'studio_unary': {
      const op = fieldStr(b, 'OP') === 'not' ? 'not' : '-';
      return { kind: 'UnaryOp', op, operand: requireIR(inputBlock(b, 'A'), 'A') };
    }
    // transforms
    case 'studio_normalize':
      return {
        kind: 'Normalize',
        data: requireIR(inputBlock(b, 'DATA'), 'DATA'),
        column: fieldStr(b, 'COLUMN'),
        mode: fieldStr(b, 'MODE') === 'zscore' ? 'zscore' : 'minmax',
      };
    case 'studio_sort':
      return {
        kind: 'Sort',
        data: requireIR(inputBlock(b, 'DATA'), 'DATA'),
        column: fieldStr(b, 'COLUMN'),
        direction: fieldStr(b, 'DIR') === 'desc' ? 'desc' : 'asc',
      };
    case 'studio_select': {
      const columns = fieldStr(b, 'COLUMNS')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      return { kind: 'Select', data: requireIR(inputBlock(b, 'DATA'), 'DATA'), columns };
    }
    case 'studio_filter':
      return {
        kind: 'Filter',
        data: requireIR(inputBlock(b, 'DATA'), 'DATA'),
        column: fieldStr(b, 'COLUMN'),
        op: fieldStr(b, 'OP') as BinaryOperator,
        value: requireIR(inputBlock(b, 'VALUE'), 'VALUE'),
      };
    case 'studio_add_column':
      return {
        kind: 'AddColumn',
        data: requireIR(inputBlock(b, 'DATA'), 'DATA'),
        name: fieldStr(b, 'NAME'),
        values: requireIR(inputBlock(b, 'VALUES'), 'VALUES'),
      };
    // statistics
    case 'studio_summary':
      return { kind: 'Summary', data: requireIR(inputBlock(b, 'DATA'), 'DATA'), column: fieldStr(b, 'COLUMN') };
    case 'studio_histogram':
      return {
        kind: 'Histogram',
        data: requireIR(inputBlock(b, 'DATA'), 'DATA'),
        column: fieldStr(b, 'COLUMN'),
        bins: requireIR(inputBlock(b, 'BINS'), 'BINS'),
      };
    case 'studio_tukey':
      return {
        kind: 'StudioCall',
        method: 'tukeyHSD',
        args: [
          requireIR(inputBlock(b, 'DATA'), 'DATA'),
          stringNode(fieldStr(b, 'VALUE')),
          stringNode(fieldStr(b, 'GROUP')),
          numberNode(fieldNum(b, 'ALPHA', 0.05)),
        ],
      };
    case 'studio_dunnett':
      return {
        kind: 'StudioCall',
        method: 'dunnettTest',
        args: [
          requireIR(inputBlock(b, 'DATA'), 'DATA'),
          stringNode(fieldStr(b, 'VALUE')),
          stringNode(fieldStr(b, 'GROUP')),
          stringNode(fieldStr(b, 'CONTROL')),
          numberNode(fieldNum(b, 'ALPHA', 0.05)),
        ],
      };
    case 'studio_kruskal':
      return {
        kind: 'StudioCall',
        method: 'kruskalWallis',
        args: [
          requireIR(inputBlock(b, 'DATA'), 'DATA'),
          stringNode(fieldStr(b, 'VALUE')),
          stringNode(fieldStr(b, 'GROUP')),
          stringNode(fieldStr(b, 'CORRECTION') || 'bonferroni'),
          numberNode(fieldNum(b, 'ALPHA', 0.05)),
        ],
      };
    case 'studio_nonlinear':
      return {
        kind: 'StudioCall',
        method: 'nonlinearFit',
        args: [
          requireIR(inputBlock(b, 'DATA'), 'DATA'),
          stringNode(fieldStr(b, 'X')),
          stringNode(fieldStr(b, 'Y')),
          stringNode(fieldStr(b, 'MODEL') || 'michaelis-menten'),
        ],
      };
    case 'studio_kaplan_meier':
      return {
        kind: 'StudioCall',
        method: 'kaplanMeier',
        args: [
          requireIR(inputBlock(b, 'DATA'), 'DATA'),
          stringNode(fieldStr(b, 'TIME')),
          stringNode(fieldStr(b, 'EVENT')),
          stringNode(fieldStr(b, 'GROUP')),
        ],
      };
    case 'studio_log_rank':
      return {
        kind: 'StudioCall',
        method: 'logRank',
        args: [
          requireIR(inputBlock(b, 'DATA'), 'DATA'),
          stringNode(fieldStr(b, 'TIME')),
          stringNode(fieldStr(b, 'EVENT')),
          stringNode(fieldStr(b, 'GROUP')),
        ],
      };
    case 'studio_cronbach':
      return {
        kind: 'StudioCall',
        method: 'cronbachAlpha',
        args: [requireIR(inputBlock(b, 'DATA'), 'DATA'), stringNode(fieldStr(b, 'ITEMS'))],
      };
    case 'studio_kmo':
      return {
        kind: 'StudioCall',
        method: 'kmoTest',
        args: [requireIR(inputBlock(b, 'DATA'), 'DATA'), stringNode(fieldStr(b, 'ITEMS'))],
      };
    case 'studio_bartlett':
      return {
        kind: 'StudioCall',
        method: 'bartlettTest',
        args: [requireIR(inputBlock(b, 'DATA'), 'DATA'), stringNode(fieldStr(b, 'ITEMS'))],
      };
    case 'studio_pivot_longer':
      return {
        kind: 'StudioCall',
        method: 'pivotLonger',
        args: [
          requireIR(inputBlock(b, 'DATA'), 'DATA'),
          stringNode(fieldStr(b, 'IDS')),
          stringNode(fieldStr(b, 'MEASURES')),
          stringNode(fieldStr(b, 'NAMES_TO') || 'variable'),
          stringNode(fieldStr(b, 'VALUES_TO') || 'value'),
        ],
      };
    case 'studio_pivot_wider':
      return {
        kind: 'StudioCall',
        method: 'pivotWider',
        args: [
          requireIR(inputBlock(b, 'DATA'), 'DATA'),
          stringNode(fieldStr(b, 'IDS')),
          stringNode(fieldStr(b, 'NAMES_FROM')),
          stringNode(fieldStr(b, 'VALUES_FROM')),
          stringNode(fieldStr(b, 'PREFIX')),
        ],
      };
    // visualization
    case 'studio_plot_scatter': {
      const color = fieldStr(b, 'COLOR');
      return {
        kind: 'PlotScatter',
        data: requireIR(inputBlock(b, 'DATA'), 'DATA'),
        x: fieldStr(b, 'X'),
        y: fieldStr(b, 'Y'),
        ...(color ? { color } : {}),
      };
    }
    case 'studio_plot_histogram':
      return { kind: 'PlotHistogram', data: requireIR(inputBlock(b, 'DATA'), 'DATA'), column: fieldStr(b, 'COLUMN') };
    case 'studio_plot_pointcloud':
      return {
        kind: 'PlotPointCloud',
        data: requireIR(inputBlock(b, 'DATA'), 'DATA'),
        x: fieldStr(b, 'X'),
        y: fieldStr(b, 'Y'),
        z: fieldStr(b, 'Z'),
      };
    case 'studio_line':
      return {
        kind: 'PlotLine',
        data: requireIR(inputBlock(b, 'DATA'), 'DATA'),
        x: fieldStr(b, 'X'),
        y: fieldStr(b, 'Y'),
      };
    // control
    case 'studio_repeat':
      return { kind: 'Repeat', count: requireIR(inputBlock(b, 'COUNT'), 'COUNT'), body: chainToIR(inputBlock(b, 'DO')) };
    case 'studio_while':
      return { kind: 'While', cond: requireIR(inputBlock(b, 'COND'), 'COND'), body: chainToIR(inputBlock(b, 'DO')) };
    case 'studio_for_each':
      return {
        kind: 'ForEach',
        varName: fieldStr(b, 'VAR'),
        iterable: requireIR(inputBlock(b, 'LIST'), 'LIST'),
        body: chainToIR(inputBlock(b, 'DO')),
      };
    case 'studio_if': {
      const cond = requireIR(inputBlock(b, 'COND'), 'COND');
      const body = chainToIR(inputBlock(b, 'DO'));
      const elseBody = chainToIR(inputBlock(b, 'ELSE'));
      return { kind: 'If', branches: [{ cond, body }], ...(elseBody.length > 0 ? { elseBody } : {}) };
    }
    case 'studio_break':
      return { kind: 'Break' };
    case 'studio_continue':
      return { kind: 'Continue' };
    case 'studio_function_def':
      return {
        kind: 'FuncDef',
        name: fieldStr(b, 'NAME'),
        params: splitParamNames(fieldStr(b, 'PARAMS')),
        body: chainToIR(inputBlock(b, 'DO')),
      };
    case 'studio_return': {
      const valueBlock = inputBlock(b, 'VALUE');
      return valueBlock ? { kind: 'Return', value: blockJSONToIR(valueBlock) } : { kind: 'Return' };
    }
    case 'studio_call': {
      // Arguments are a comma-separated list of variable names; each becomes a
      // VarRef, matching the `studio_var` value blocks users compose with.
      const args = splitParamNames(fieldStr(b, 'ARGS')).map((name): IRNode => ({ kind: 'VarRef', name }));
      return { kind: 'Call', callee: fieldStr(b, 'NAME'), args };
    }
    // host / raw
    case 'studio_print':
      return { kind: 'StudioCall', method: 'print', args: [requireIR(inputBlock(b, 'TEXT'), 'TEXT')] };
    case 'studio_raw': {
      const lang = fieldStr(b, 'LANG');
      return {
        kind: 'RawCode',
        // The lang is persisted in a LANG field; default to 'js' so older
        // workspaces (no LANG) still round-trip.
        lang: lang === 'python' || lang === 'r' ? lang : 'js',
        text: fieldStr(b, 'TEXT'),
      };
    }
    case 'studio_raw_value': {
      const lang = fieldStr(b, 'LANG');
      return {
        kind: 'RawExpr',
        // Mirror `studio_raw`: default to 'js' for legacy workspaces.
        lang: lang === 'python' || lang === 'r' ? lang : 'js',
        text: fieldStr(b, 'TEXT'),
      };
    }
    default:
      throw new Error(`unknown block type "${type}"`);
  }
}

/**
 * Convert a serialized Blockly workspace into an IR program.
 *
 * Execution is gated by the `studio_run` "运行时" hat block — the unique
 * entry point. Only blocks chained under a run hat become the program body;
 * any floating/orphan blocks are ignored, so broken code never runs.
 */
export function workspaceJSONToIR(ws: WorkspaceJSON): IRProgram {
  const chained: IRNode[] = [];
  for (const top of ws.blocks?.blocks ?? []) {
    if (top.type !== 'studio_run') continue; // ignore orphaned blocks
    chained.push(...chainToIR(top.next?.block));
  }
  // Function definitions are hoisted into program.functions (mirroring code
  // mode), so a function block may sit anywhere in the chain and calls still
  // resolve; the remaining nodes keep their authored order.
  const functions = chained.filter((n) => n.kind === 'FuncDef');
  const body = chained.filter((n) => n.kind !== 'FuncDef');
  return makeProgram(body, functions, 'js');
}

// ---- IR → block JSON ----

const COMPARISON_OPS = new Set(['==', '!=', '<', '<=', '>', '>=']);

function valueBlock(type: string, fields: Record<string, unknown>, inputs: Record<string, { block?: BlockJSON }> = {}): BlockJSON {
  return { type, fields, inputs };
}

function statementBlock(type: string, fields: Record<string, unknown>, inputs: Record<string, { block?: BlockJSON }> = {}): BlockJSON {
  return { type, fields, inputs };
}

/** Blockly blocks that can live in a statement stack (they declare a previous
 *  statement connection). Anything else is a value block: chaining it via
 *  `next` makes Blockly throw "missing a previous connection" on load. */
const STATEMENT_BLOCK_TYPES = new Set(
  BLOCK_DEFS.filter((d) => 'previousStatement' in d).map((d) => d.type),
);

function irChain(nodes: IRNode[]): BlockJSON | undefined {
  let head: BlockJSON | undefined;
  let tail: BlockJSON | undefined;
  for (const n of nodes) {
    let b = irToBlockJSON(n, 'statement');
    if (!b.type || !STATEMENT_BLOCK_TYPES.has(b.type)) {
      // e.g. a bare `x` expression statement parses to VarRef, which maps to
      // the value block `studio_var`. Degrade it to a raw statement so the
      // serialized chain stays valid.
      b = rawFallback(n, 'statement');
    }
    if (!head) head = b;
    else tail!.next = { block: b };
    tail = b;
  }
  return head;
}

function stmtInput(nodes: IRNode[]): { block?: BlockJSON } {
  const head = irChain(nodes);
  return head ? { block: head } : {};
}

// ---- StudioCall → block (round-trip for the advanced statistics calls) ----

function nodeString(node: IRNode | undefined): string | null {
  return node?.kind === 'String' ? node.value : null;
}

function nodeNumber(node: IRNode | undefined): number | null {
  return node?.kind === 'Number' ? node.value : null;
}

/** A string argument or a list of strings, flattened back into a comma list. */
function nodeStringList(node: IRNode | undefined): string | null {
  if (!node) return '';
  if (node.kind === 'String') return node.value;
  if (node.kind === 'List' && node.items.every((item) => item.kind === 'String')) {
    return node.items.map((item) => (item.kind === 'String' ? item.value : '')).join(',');
  }
  return null;
}

/**
 * Map a `studio.*` call created in Code mode back onto its Blockly block.
 * Only the advanced statistics/reshaping calls added alongside the blocks are
 * covered; anything else keeps degrading to a raw block.
 */
function studioCallToBlock(node: Extract<IRNode, { kind: 'StudioCall' }>): BlockJSON | null {
  const [data, ...rest] = node.args;
  if (!data) return null;
  const arg = (i: number): IRNode | undefined => rest[i];
  const dataInput = { DATA: { block: irToBlockJSON(data, 'value') } };

  switch (node.method) {
    case 'tukeyHSD': {
      const value = nodeString(arg(0));
      const group = nodeString(arg(1));
      const alpha = nodeNumber(arg(2));
      if (value === null || group === null || alpha === null) return null;
      return valueBlock('studio_tukey', { VALUE: value, GROUP: group, ALPHA: alpha }, dataInput);
    }
    case 'dunnettTest': {
      const value = nodeString(arg(0));
      const group = nodeString(arg(1));
      const control = nodeString(arg(2));
      const alpha = nodeNumber(arg(3));
      if (value === null || group === null || control === null || alpha === null) return null;
      return valueBlock(
        'studio_dunnett',
        { VALUE: value, GROUP: group, CONTROL: control, ALPHA: alpha },
        dataInput,
      );
    }
    case 'kruskalWallis': {
      const value = nodeString(arg(0));
      const group = nodeString(arg(1));
      const correction = nodeString(arg(2));
      const alpha = nodeNumber(arg(3));
      if (value === null || group === null || correction === null || alpha === null) return null;
      if (correction !== 'bonferroni' && correction !== 'holm' && correction !== 'bh' && correction !== 'by') return null;
      return valueBlock(
        'studio_kruskal',
        { VALUE: value, GROUP: group, CORRECTION: correction, ALPHA: alpha },
        dataInput,
      );
    }
    case 'nonlinearFit': {
      const x = nodeString(arg(0));
      const y = nodeString(arg(1));
      const model = nodeString(arg(2));
      if (x === null || y === null || model === null) return null;
      return valueBlock('studio_nonlinear', { X: x, Y: y, MODEL: model }, dataInput);
    }
    case 'kaplanMeier': {
      const time = nodeString(arg(0));
      const event = nodeString(arg(1));
      const group = nodeStringList(arg(2));
      if (time === null || event === null || group === null) return null;
      return valueBlock(
        'studio_kaplan_meier',
        { TIME: time, EVENT: event, GROUP: group },
        dataInput,
      );
    }
    case 'logRank': {
      const time = nodeString(arg(0));
      const event = nodeString(arg(1));
      const group = nodeString(arg(2));
      if (time === null || event === null || group === null) return null;
      return valueBlock('studio_log_rank', { TIME: time, EVENT: event, GROUP: group }, dataInput);
    }
    case 'cronbachAlpha': {
      const items = nodeStringList(arg(0));
      if (items === null) return null;
      return valueBlock('studio_cronbach', { ITEMS: items }, dataInput);
    }
    case 'kmoTest': {
      const items = nodeStringList(arg(0));
      if (items === null) return null;
      return valueBlock('studio_kmo', { ITEMS: items }, dataInput);
    }
    case 'bartlettTest': {
      const items = nodeStringList(arg(0));
      if (items === null) return null;
      return valueBlock('studio_bartlett', { ITEMS: items }, dataInput);
    }
    case 'pivotLonger': {
      const ids = nodeStringList(arg(0));
      const measures = nodeStringList(arg(1));
      const namesTo = arg(2) ? nodeString(arg(2)) : 'variable';
      const valuesTo = arg(3) ? nodeString(arg(3)) : 'value';
      if (ids === null || measures === null || namesTo === null || valuesTo === null) return null;
      return valueBlock(
        'studio_pivot_longer',
        { IDS: ids, MEASURES: measures, NAMES_TO: namesTo, VALUES_TO: valuesTo },
        dataInput,
      );
    }
    case 'pivotWider': {
      const ids = nodeStringList(arg(0));
      const namesFrom = nodeString(arg(1));
      const valuesFrom = nodeString(arg(2));
      const prefix = arg(3) ? nodeString(arg(3)) : '';
      if (ids === null || namesFrom === null || valuesFrom === null || prefix === null) return null;
      return valueBlock(
        'studio_pivot_wider',
        { IDS: ids, NAMES_FROM: namesFrom, VALUES_FROM: valuesFrom, PREFIX: prefix },
        dataInput,
      );
    }
    default:
      return null;
  }
}

export function irToBlockJSON(node: IRNode, ctx: 'value' | 'statement' = 'statement'): BlockJSON {
  switch (node.kind) {
    case 'Number':
      return valueBlock('studio_number', { NUM: node.value });
    case 'String':
      return valueBlock('studio_string', { STR: node.value });
    case 'Boolean':
      return valueBlock('studio_boolean', { BOOL: node.value ? 'true' : 'false' });
    case 'Null':
      return valueBlock('studio_null', {});
    case 'VarRef':
      return valueBlock('studio_var', { NAME: node.name });
    case 'LoadCSV':
      return valueBlock('studio_load_csv', { PATH: node.path });
    case 'LoadXYZ':
      return valueBlock('studio_load_xyz', { PATH: node.path });
    case 'Random':
      return valueBlock('studio_random', {}, {
        COUNT: { block: irToBlockJSON(node.count, 'value') },
        ...(node.seed ? { SEED: { block: irToBlockJSON(node.seed, 'value') } } : {}),
      });
    case 'Range':
      return valueBlock('studio_range', {}, {
        START: { block: irToBlockJSON(node.start, 'value') },
        STOP: { block: irToBlockJSON(node.stop, 'value') },
        ...(node.step ? { STEP: { block: irToBlockJSON(node.step, 'value') } } : {}),
      });
    case 'List':
      // The block only expresses numeric lists; a non-Number item would be
      // silently rewritten to `0`, so degrade the whole list to raw code.
      if (node.items.every((i) => i.kind === 'Number')) {
        return valueBlock('studio_list', {
          VALUES: node.items.map((i) => (i.kind === 'Number' ? String(i.value) : '0')).join(','),
        });
      }
      return rawFallback(node, ctx);
    case 'ListIndex':
      return valueBlock('studio_list_index', {}, {
        LIST: { block: irToBlockJSON(node.list, 'value') },
        INDEX: { block: irToBlockJSON(node.index, 'value') },
      });
    case 'BinaryOp': {
      // `//` (integer division) and `**` (power) are part of the math
      // dropdown, alongside + - * / %.
      const type =
        node.op === 'and' || node.op === 'or'
          ? 'studio_logic_op'
          : COMPARISON_OPS.has(node.op)
            ? 'studio_compare'
            : 'studio_math_op';
      return valueBlock(type, { OP: node.op }, {
        A: { block: irToBlockJSON(node.left, 'value') },
        B: { block: irToBlockJSON(node.right, 'value') },
      });
    }
    case 'UnaryOp':
      return valueBlock('studio_unary', { OP: node.op }, {
        A: { block: irToBlockJSON(node.operand, 'value') },
      });
    case 'Normalize':
      return valueBlock('studio_normalize', { COLUMN: node.column, MODE: node.mode }, {
        DATA: { block: irToBlockJSON(node.data, 'value') },
      });
    case 'Sort':
      return valueBlock('studio_sort', { COLUMN: node.column, DIR: node.direction }, {
        DATA: { block: irToBlockJSON(node.data, 'value') },
      });
    case 'Select':
      return valueBlock('studio_select', { COLUMNS: node.columns.join(',') }, {
        DATA: { block: irToBlockJSON(node.data, 'value') },
      });
    case 'Filter':
      return valueBlock('studio_filter', { COLUMN: node.column, OP: node.op }, {
        DATA: { block: irToBlockJSON(node.data, 'value') },
        VALUE: { block: irToBlockJSON(node.value, 'value') },
      });
    case 'AddColumn':
      return valueBlock('studio_add_column', { NAME: node.name }, {
        DATA: { block: irToBlockJSON(node.data, 'value') },
        VALUES: { block: irToBlockJSON(node.values, 'value') },
      });
    case 'Summary':
      return valueBlock('studio_summary', { COLUMN: node.column }, {
        DATA: { block: irToBlockJSON(node.data, 'value') },
      });
    case 'Histogram':
      return valueBlock('studio_histogram', { COLUMN: node.column }, {
        DATA: { block: irToBlockJSON(node.data, 'value') },
        BINS: { block: irToBlockJSON(node.bins, 'value') },
      });
    case 'VarAssign':
      // The block always declares a fresh variable; a bare assignment
      // (`declare: false`) would silently become a redeclaration, so degrade.
      if (!node.declare) return rawFallback(node, ctx);
      return statementBlock('studio_var_assign', { NAME: node.name }, {
        VALUE: { block: irToBlockJSON(node.value, 'value') },
      });
    case 'PlotScatter':
      return statementBlock('studio_plot_scatter', { X: node.x, Y: node.y, COLOR: node.color ?? '' }, {
        DATA: { block: irToBlockJSON(node.data, 'value') },
      });
    case 'PlotHistogram':
      return statementBlock('studio_plot_histogram', { COLUMN: node.column }, {
        DATA: { block: irToBlockJSON(node.data, 'value') },
      });
    case 'PlotPointCloud':
      return statementBlock('studio_plot_pointcloud', { X: node.x, Y: node.y, Z: node.z }, {
        DATA: { block: irToBlockJSON(node.data, 'value') },
      });
    case 'PlotLine':
      return statementBlock('studio_line', { X: node.x, Y: node.y }, {
        DATA: { block: irToBlockJSON(node.data, 'value') },
      });
    case 'Repeat':
      return statementBlock('studio_repeat', {}, {
        COUNT: { block: irToBlockJSON(node.count, 'value') },
        DO: stmtInput(node.body),
      });
    case 'While':
      return statementBlock('studio_while', {}, {
        COND: { block: irToBlockJSON(node.cond, 'value') },
        DO: stmtInput(node.body),
      });
    case 'ForEach':
      return statementBlock('studio_for_each', { VAR: node.varName }, {
        LIST: { block: irToBlockJSON(node.iterable, 'value') },
        DO: stmtInput(node.body),
      });
    case 'If': {
      // The `studio_if` block only models a single condition + else. An If with
      // multiple branches (elif) would silently drop branches, so degrade.
      if (node.branches.length !== 1) return rawFallback(node, ctx);
      const branch = node.branches[0];
      return statementBlock('studio_if', {}, {
        COND: { block: irToBlockJSON(branch!.cond, 'value') },
        DO: stmtInput(branch!.body),
        ...(node.elseBody ? { ELSE: stmtInput(node.elseBody) } : {}),
      });
    }
    case 'Break':
      return statementBlock('studio_break', {});
    case 'Continue':
      return statementBlock('studio_continue', {});
    case 'FuncDef':
      return statementBlock('studio_function_def', { NAME: node.name, PARAMS: node.params.join(',') }, {
        DO: stmtInput(node.body),
      });
    case 'Return':
      return statementBlock('studio_return', {}, {
        ...(node.value ? { VALUE: { block: irToBlockJSON(node.value, 'value') } } : {}),
      });
    case 'Call': {
      // Only calls whose arguments are plain variable references fit the
      // block's `name, a, b` field shape; richer argument expressions stay
      // editable as raw code.
      if (node.args.every((a) => a.kind === 'VarRef')) {
        const args = node.args.map((a) => (a.kind === 'VarRef' ? a.name : '')).join(',');
        return valueBlock('studio_call', { NAME: node.callee, ARGS: args });
      }
      return rawFallback(node, ctx);
    }
    case 'StudioCall': {
      const advanced = studioCallToBlock(node);
      if (advanced) return advanced;
      if (node.method === 'print' && node.args.length === 1) {
        return statementBlock('studio_print', {}, { TEXT: { block: irToBlockJSON(node.args[0]!, 'value') } });
      }
      return rawFallback(node, ctx);
    }
    case 'RawCode':
      return statementBlock('studio_raw', { LANG: node.lang, TEXT: node.text });
    case 'RawExpr':
      // An unexpressible *expression* must become a value block (with an
      // `output` connection) so it can legally sit inside a value input —
      // a statement `studio_raw` there triggers Blockly's "missing output
      // connection" warning on every workspace load.
      return valueBlock('studio_raw_value', { LANG: node.lang, TEXT: node.text });
    default:
      return rawFallback(node, ctx);
  }
}

/**
 * Language used by `rawFallback` for the workspace being generated right now.
 * Module-level because `irToBlockJSON` recurses through many call sites and
 * threading a language parameter through all of them is not worth the churn;
 * the UI generates one workspace at a time, and `irToWorkspaceJSON` (the only
 * entry point) sets it from the program's source language.
 */
let currentRawLang: SourceLang = 'js';

/** Degrade an IR node the blocks cannot express to a `studio_raw` block.
 *  The embedded text is generated in the *program's* language — a Python
 *  session used to show JS syntax like `(nums).length` here. */
function rawFallback(node: IRNode, ctx: 'value' | 'statement' = 'statement'): BlockJSON {
  let text: string;
  try {
    text = codegen(makeProgram([node], [], currentRawLang), currentRawLang);
  } catch (err) {
    // Some nodes (e.g. GpuRun) cannot be generated at all; keep the raw block
    // meaningful instead of letting the failure escape the workspace round-trip.
    text = `// cannot express as code: ${err instanceof Error ? err.message : String(err)}`;
  }
  if (ctx === 'value') {
    // An expression that can't be expressed needs a *value* block (with an
    // `output` connection) so it can legally sit in a value input — a statement
    // `studio_raw` there would trigger Blockly's "missing output connection"
    // warning on every load.
    return valueBlock('studio_raw_value', { LANG: currentRawLang, TEXT: text });
  }
  return statementBlock('studio_raw', { LANG: currentRawLang, TEXT: text });
}

/**
 * Serialize an IR program into a Blockly workspace JSON object.
 *
 * The whole body is wrapped under a single `studio_run` "运行时" hat block —
 * the unique entry point — so the workspace always renders a clear "start
 * here" block (even for an empty program).
 */
export function irToWorkspaceJSON(program: IRProgram): WorkspaceJSON {
  // Raw-code fallbacks must render in the program's dialect (see rawFallback).
  currentRawLang = program.sourceLang ?? 'js';
  const runBlock: BlockJSON = { type: 'studio_run' };
  // Functions cannot be expressed as blocks, so they degrade to raw blocks;
  // chain them before the body so they survive a workspace round-trip instead
  // of being silently dropped.
  const chain = irChain([...program.functions, ...program.body]);
  if (chain) runBlock.next = { block: chain };
  return { blocks: { languageVersion: 0, blocks: [runBlock] } };
}
