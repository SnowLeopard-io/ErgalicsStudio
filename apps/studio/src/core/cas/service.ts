// ==========================================================================
// CAS façade — validates requests, enforces size guards, and degrades
// symbolic failures to numeric samples instead of dead-ending the UI.
// ==========================================================================

import { astToSympy, evaluateAst, parseExpression, splitEquation, type ExprNode } from './ast';
import { CasPool, type CasPoolOptions } from './cas-client';
import type { CasOperation, CasRequest, CasResult } from './types';
import { latexToCasInput } from './latex';

export const CAS_MAX_INPUT_CHARS = 2_000;
export const CAS_MAX_OUTPUT_CHARS = 4_000;

export interface CasCallInput {
  op: CasOperation;
  expression: string;
  variable?: string;
  lower?: string;
  upper?: string;
  point?: string;
  order?: number;
  rhs?: string;
  /** Optional cancellation handle (Notebook stop button). */
  signal?: AbortSignal;
}

export interface CasOutcome extends CasResult {
  warnings: string[];
  /** Original request id, so a caller can cancel a specific run. */
  requestId?: number;
}

function parseBound(text: string | undefined): ExprNode | undefined {
  if (text === undefined || text.trim() === '') return undefined;
  return parseExpression(text);
}

/** Numeric fallback for an expression the symbolic engine cannot finish. */
export function numericSamples(expression: string, variable = 'x'): Array<{ x: number; y: number }> {
  const ast = parseExpression(expression);
  const out: Array<{ x: number; y: number }> = [];
  for (let i = -10; i <= 10; i += 1) {
    const x = i / 5;
    const y = evaluateAst(ast, { [variable]: x });
    if (Number.isFinite(y)) out.push({ x, y });
  }
  return out;
}

export class CasService {
  readonly pool: CasPool;

  constructor(options: CasPoolOptions = {}) {
    this.pool = new CasPool(options);
  }

  /** Prepare a request from calculator / LaTeX syntax without evaluating it. */
  buildRequest(input: CasCallInput): Omit<CasRequest, 'id'> {
    if (typeof input.expression !== 'string' || input.expression.trim() === '') {
      throw new Error('expression is required');
    }
    if (input.expression.length > CAS_MAX_INPUT_CHARS) {
      throw new Error(`expression exceeds ${CAS_MAX_INPUT_CHARS} characters`);
    }
    const equation = input.op === 'solve' ? splitEquation(input.expression) : null;
    const expr = equation?.lhs ?? input.expression;
    const ast = parseExpression(expr);
    const request: Omit<CasRequest, 'id'> = {
      op: input.op,
      expression: input.expression,
      ast,
      variable: input.variable ?? 'x',
      maxOutputChars: CAS_MAX_OUTPUT_CHARS,
    };
    if (equation) {
      request.rhs = equation.rhs;
      request.rhsAst = parseExpression(equation.rhs);
    }
    if (input.lower !== undefined) { request.lower = input.lower; request.lowerAst = parseBound(input.lower); }
    if (input.upper !== undefined) { request.upper = input.upper; request.upperAst = parseBound(input.upper); }
    if (input.point !== undefined) { request.point = input.point; request.pointAst = parseBound(input.point); }
    if (input.order !== undefined) request.order = input.order;
    return request;
  }

  /** Symbolic call with size/time guards and numeric degradation. */
  async run(input: CasCallInput): Promise<CasOutcome> {
    const started = Date.now();
    const request = this.buildRequest(input);
    let result: CasResult;
    try {
      result = await this.pool.submit(request, (id) => {
        if (!input.signal) return;
        if (input.signal.aborted) { this.pool.cancel(id); return; }
        input.signal.addEventListener('abort', () => this.pool.cancel(id), { once: true });
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false, error: message, degraded: true,
        samples: numericSamples(request.ast ? astToSympy(request.ast) : input.expression, request.variable),
        warnings: [`Symbolic engine unavailable (${message}); showing numeric samples.`],
        durationMs: Date.now() - started,
      };
    }
    if (!result.ok) {
      try {
        return {
          ok: true, degraded: true, expression: '', latex: '',
          samples: numericSamples(input.op === 'solve' ? splitEquation(input.expression).lhs : input.expression, request.variable),
          warnings: [`Symbolic result exceeded a guard (${result.error ?? 'unknown'}); showing numeric samples.`],
          durationMs: result.durationMs,
        };
      } catch {
        return { ...result, warnings: [result.error ?? 'symbolic call failed'] };
      }
    }
    const warnings: string[] = [];
    const text = (result.expression ?? '') + (result.latex ?? '');
    if (text.length > CAS_MAX_OUTPUT_CHARS) warnings.push('Output truncated to the size limit.');
    return { ...result, ok: true, warnings, durationMs: result.durationMs };
  }

  // L1
  simplify(expression: string): Promise<CasOutcome> { return this.run({ op: 'simplify', expression }); }
  expand(expression: string): Promise<CasOutcome> { return this.run({ op: 'expand', expression }); }
  factor(expression: string): Promise<CasOutcome> { return this.run({ op: 'factor', expression }); }
  diff(expression: string, variable = 'x'): Promise<CasOutcome> { return this.run({ op: 'diff', expression, variable }); }
  integrate(expression: string, variable = 'x', lower?: string, upper?: string): Promise<CasOutcome> {
    return this.run({ op: 'integrate', expression, variable, lower, upper });
  }
  // L2
  solve(expression: string, variable = 'x'): Promise<CasOutcome> { return this.run({ op: 'solve', expression, variable }); }
  series(expression: string, variable = 'x', order = 6): Promise<CasOutcome> {
    return this.run({ op: 'series', expression, variable, order });
  }
  limit(expression: string, variable = 'x', point = '0'): Promise<CasOutcome> {
    return this.run({ op: 'limit', expression, variable, point });
  }
  toLatex(expression: string): Promise<CasOutcome> { return this.run({ op: 'toLatex', expression }); }

  dispose(): void { this.pool.dispose(); }
}

let singleton: CasService | null = null;

/** Session-wide CAS facade; the worker pool stays warm across page changes. */
export function getCasService(): CasService {
  if (!singleton) singleton = new CasService();
  return singleton;
}

/** Split a call's arguments on top-level commas (parentheses are nested). */
function splitArgs(src: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < src.length; i += 1) {
    if (src[i] === '(') depth += 1;
    else if (src[i] === ')') depth -= 1;
    else if (src[i] === ',' && depth === 0) {
      out.push(src.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(src.slice(start).trim());
  return out;
}

/** Parse a Notebook `cas` cell: `integrate(x^2, x)`, `solve(x^2-1=0, x)`, … */
export function parseCasCell(source: string): CasCallInput {
  const text = source.trim();
  // A selected LaTeX formula can be pasted straight into a CAS cell.
  if (text.includes('\\') || text.includes('$')) {
    // Imported lazily to keep the AST / pool core free of LaTeX parsing.
    return latexToCasInput(text.replace(/^\$+\$?|\$+$/g, ''));
  }
  const call = /^([a-zA-Z]+)\s*\(([\s\S]*)\)$/.exec(text);
  const alias: Record<string, CasOperation> = { int: 'integrate', der: 'diff', d: 'diff' };
  if (!call) return { op: 'simplify', expression: text };
  const rawOp = call[1]!.toLowerCase();
  const op = alias[rawOp] ?? (rawOp as CasOperation);
  const args = splitArgs(call[2]!);
  const expression = args[0] ?? '';
  const variable = args[1] || 'x';
  switch (op) {
    case 'integrate': return { op, expression, variable, lower: args[2], upper: args[3] };
    case 'diff': return { op, expression, variable };
    case 'solve': return { op, expression, variable };
    case 'series': return { op, expression, variable, order: args[2] ? Number(args[2]) : 6 };
    case 'limit': return { op, expression, variable, point: args[2] ?? '0' };
    case 'simplify': case 'expand': case 'factor': case 'toLatex': return { op, expression };
    default: return { op: 'simplify', expression: text };
  }
}
