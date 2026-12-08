// ==========================================================================
// CAS service — shared protocol between the host and its Pyodide workers.
// Pure types only; safe to import from tests and UI code.
// ==========================================================================

import type { ExprNode } from './ast';

export type CasOperation =
  | 'simplify'
  | 'expand'
  | 'factor'
  | 'diff'
  | 'integrate'
  | 'solve'
  | 'series'
  | 'limit'
  | 'toLatex';

/** A symbolic request. Expressions use calculator syntax (`x^2`, `sin(x)`). */
export interface CasRequest {
  id: number;
  op: CasOperation;
  expression: string;
  /** Parsed AST — the worker builds SymPy objects from this, never evals text. */
  ast?: ExprNode;
  /** RHS AST for `solve` (left side is `ast`). */
  rhsAst?: ExprNode;
  /** Differentiation/integration/series/limit variable (default `x`). */
  variable?: string;
  /** Definite integration bounds or limit point. */
  lower?: string;
  /** Parsed bound ASTs (preferred; string fallbacks are only for legacy callers). */
  lowerAst?: ExprNode;
  upperAst?: ExprNode;
  pointAst?: ExprNode;
  upper?: string;
  point?: string;
  /** Series expansion order (default 6). */
  order?: number;
  /** Algebraic equation RHS; `solve` treats `expression = rhs`. */
  rhs?: string;
  /** Maximum accepted output length; the worker truncates beyond this. */
  maxOutputChars?: number;
}

/** A successful symbolic result plus its LaTeX and normalized forms. */
export interface CasResult {
  ok: boolean;
  /** SymPy's pretty-normalized expression (calculator syntax when possible). */
  expression?: string;
  /** LaTeX form suitable for Manuscript / Notebook insertion. */
  latex?: string;
  /** Solutions for `solve`, one string per branch. */
  solutions?: string[];
  /** Numeric samples used when a result was degraded to an approximation. */
  samples?: Array<{ x: number; y: number }>;
  error?: string;
  /** True when the symbolic engine exceeded a guard and returned samples. */
  degraded?: boolean;
  durationMs: number;
}

export interface CasEvent {
  type: 'ready' | 'init-failed' | 'cas-result' | 'cas-failed';
  id?: number;
  result?: CasResult;
  error?: string;
}

// ---- host → worker ----

export interface CasInitMessage {
  type: 'cas-init';
  indexURL?: string;
}

/** Load sympy ahead of the first calculation (offscreen warm-up). */
export interface CasWarmupMessage {
  type: 'cas-warmup';
  id?: number;
}

export interface CasRunMessage {
  type: 'cas-run';
  request: CasRequest;
}

export type CasWorkerRequest = CasInitMessage | CasWarmupMessage | CasRunMessage;

/** Factory seam: tests inject fake workers; production uses the real module worker. */
export type CasWorkerFactory = () => Worker;
