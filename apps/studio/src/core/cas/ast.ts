// ==========================================================================
// CAS expression AST — a tiny, shared algebra tree.
//
// The platform's formula calculator, the LaTeX bridge and the SymPy worker
// all speak this tree (serialised as calculator-syntax strings on the wire).
// Keeping the parser in TypeScript means every guard and code generator can
// run without booting Python.
// ==========================================================================

export type ExprNode =
  | { type: 'num'; value: number }
  | { type: 'sym'; name: string }
  | { type: 'unary'; op: '-' | '+'; arg: ExprNode }
  | { type: 'binary'; op: '+' | '-' | '*' | '/' | '^'; left: ExprNode; right: ExprNode }
  | { type: 'call'; name: string; args: ExprNode[] };

const FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh',
  'exp', 'log', 'ln', 'sqrt', 'abs', 'floor', 'ceil', 'sign',
]);

interface Tok { kind: 'num' | 'id' | 'op' | 'lp' | 'rp' | 'comma'; text: string }

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (/\s/.test(ch)) { i += 1; continue; }
    if (ch === '(' || ch === '[' || ch === '{') { out.push({ kind: 'lp', text: '(' }); i += 1; continue; }
    if (ch === ')' || ch === ']' || ch === '}') { out.push({ kind: 'rp', text: ')' }); i += 1; continue; }
    if (ch === ',') { out.push({ kind: 'comma', text: ',' }); i += 1; continue; }
    if (/[0-9.]/.test(ch)) {
      const m = /^[0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?/.exec(src.slice(i));
      if (!m) throw new Error(`invalid number at ${i}`);
      out.push({ kind: 'num', text: m[0] }); i += m[0].length; continue;
    }
    if (/[A-Za-z_π]/.test(ch)) {
      const m = /^[A-Za-z_π][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ kind: 'id', text: m[0] === 'π' ? 'pi' : m[0] }); i += m[0].length; continue;
    }
    const canon: Record<string, string> = {
      '+': '+', '-': '-', '−': '-', '*': '*', '×': '*', '·': '*',
      '/': '/', '÷': '/', '^': '^', '**': '**',
    };
    if (ch === '*' && src[i + 1] === '*') {
      out.push({ kind: 'op', text: '^' }); i += 2; continue;
    }
    const op = canon[ch];
    if (!op) throw new Error(`unexpected character "${ch}"`);
    out.push({ kind: 'op', text: op }); i += 1;
  }
  return out;
}

/** Recursive-descent parser: power, unary, multiply/divide, add/subtract. */
export function parseExpression(src: string): ExprNode {
  const toks = tokenize(src);
  let pos = 0;
  const peek = () => toks[pos];
  const take = () => toks[pos++];

  function parseSum(): ExprNode {
    let left = parseProduct();
    let t = peek();
    while (t?.kind === 'op' && (t.text === '+' || t.text === '-')) {
      const op = take()!.text as '+' | '-';
      left = { type: 'binary', op, left, right: parseProduct() };
      t = peek();
    }
    return left;
  }
  function parseProduct(): ExprNode {
    let left = parseUnary();
    let t = peek();
    while (t?.kind === 'op' && (t.text === '*' || t.text === '/')) {
      const op = take()!.text as '*' | '/';
      left = { type: 'binary', op, left, right: parseUnary() };
      t = peek();
    }
    return left;
  }
  function parseUnary(): ExprNode {
    const t = peek();
    if (t?.kind === 'op' && (t.text === '-' || t.text === '+')) {
      const op = take()!.text as '-' | '+';
      return { type: 'unary', op, arg: parseUnary() };
    }
    return parsePower();
  }
  function parsePower(): ExprNode {
    let base = parseAtom();
    const t = peek();
    if (t?.kind === 'op' && t.text === '^') {
      take();
      return { type: 'binary', op: '^', left: base, right: parseUnary() };
    }
    // Implicit multiplication: `2x`, `3 sin(x)`, `(x+1)(x-1)`.
    while (peek() && (peek()!.kind === 'lp' || peek()!.kind === 'id' || peek()!.kind === 'num')) {
      const t = peek()!;
      if (t.kind === 'num' && base.type === 'num') break;
      base = { type: 'binary', op: '*', left: base, right: parseAtom() };
    }
    return base;
  }
  function parseAtom(): ExprNode {
    const t = take();
    if (!t) throw new Error('unexpected end of expression');
    if (t.kind === 'num') return { type: 'num', value: Number(t.text) };
    if (t.kind === 'lp') {
      const inner = parseSum();
      if (take()?.kind !== 'rp') throw new Error('missing closing parenthesis');
      return inner;
    }
    if (t.kind === 'id') {
      if (peek()?.kind === 'lp') {
        if (!FUNCTIONS.has(t.text)) throw new Error(`unknown function "${t.text}"`);
        take();
        const args: ExprNode[] = [];
        if (peek()?.kind !== 'rp') {
          do { args.push(parseSum()); } while (peek()?.kind === 'comma' && (take(), true));
        }
        if (take()?.kind !== 'rp') throw new Error('missing closing parenthesis');
        return { type: 'call', name: t.text, args };
      }
      return { type: 'sym', name: t.text };
    }
    throw new Error(`unexpected token "${t.text}"`);
  }

  const ast = parseSum();
  if (pos !== toks.length) throw new Error(`unexpected token "${toks[pos]!.text}"`);
  return ast;
}

/** Canonical calculator string from an AST (also safe as SymPy input). */
export function astToSympy(node: ExprNode): string {
  switch (node.type) {
    case 'num': return Number.isInteger(node.value) ? String(node.value) : String(node.value);
    case 'sym': return node.name === 'pi' ? 'pi' : node.name;
    case 'unary': return `(${node.op}${astToSympy(node.arg)})`;
    case 'call': {
      const name = node.name === 'ln' ? 'log' : node.name;
      return `${name}(${node.args.map(astToSympy).join(', ')})`;
    }
    case 'binary': {
      const l = astToSympy(node.left);
      const r = astToSympy(node.right);
      if (node.op === '^') return `(${l})^(${r})`;
      return `(${l}${node.op}${r})`;
    }
  }
}

/** LaTeX rendering of the same tree (used by the numeric-code generator). */
export function astToLatex(node: ExprNode): string {
  switch (node.type) {
    case 'num': return String(node.value);
    case 'sym': return node.name === 'pi' ? '\\pi' : node.name;
    case 'unary': return `${node.op}${astToLatex(node.arg)}`;
    case 'call': {
      const name = node.name === 'ln' ? '\\ln' : node.name === 'abs' ? '\\lvert' : `\\${node.name}`;
      const close = node.name === 'abs' ? '\\rvert' : '';
      return `${name}(${node.args.map(astToLatex).join(', ')})${close}`;
    }
    case 'binary': {
      const l = astToLatex(node.left);
      const r = astToLatex(node.right);
      if (node.op === '^') {
        const wrapped = node.left.type === 'num' || node.left.type === 'sym' ? l : `(${l})`;
        return `${wrapped}^{${r}}`;
      }
      if (node.op === '*') return `${l} \\cdot ${r}`;
      if (node.op === '/') return `\\frac{${l}}{${r}}`;
      return `${l} ${node.op} ${r}`;
    }
  }
}

const FN_IMPL: Record<string, (...a: number[]) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan,
  asin: Math.asin, acos: Math.acos, atan: Math.atan,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  exp: Math.exp, log: Math.log, ln: Math.log,
  sqrt: Math.sqrt, abs: Math.abs, floor: Math.floor,
  ceil: Math.ceil, sign: Math.sign,
};

/** Numeric evaluation used for degradation and the generated code preview. */
export function evaluateAst(node: ExprNode, vars: Record<string, number> = {}): number {
  switch (node.type) {
    case 'num': return node.value;
    case 'sym': return node.name === 'pi' ? Math.PI : (vars[node.name] ?? NaN);
    case 'unary': return node.op === '-' ? -evaluateAst(node.arg, vars) : evaluateAst(node.arg, vars);
    case 'call': {
      const fn = FN_IMPL[node.name];
      if (!fn) throw new Error(`unknown function ${node.name}`);
      return fn(...node.args.map((a) => evaluateAst(a, vars)));
    }
    case 'binary': {
      const l = evaluateAst(node.left, vars);
      const r = evaluateAst(node.right, vars);
      switch (node.op) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        case '/': return l / r;
        case '^': return Math.pow(l, r);
      }
    }
  }
}

/** Split `lhs = rhs` into two expression strings (no `=` → rhs `0`). */
export function splitEquation(input: string): { lhs: string; rhs: string } {
  const parts = input.split('=');
  if (parts.length > 2) throw new Error('only one "=" is allowed in an equation');
  return { lhs: parts[0]!.trim(), rhs: (parts[1] ?? '0').trim() };
}
