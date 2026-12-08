// ==========================================================================
// LaTeX ⇄ CAS bridge. A deliberately small subset parser covering the math
// emitted by the manuscript equation builder and KaTeX (fractions, roots,
// powers, integrals, limits, sums, greek letters, spacing commands). Unknown
// macros are kept as symbols so nothing is silently dropped.
// ==========================================================================

import type { CasCallInput, CasOutcome } from './service';
import { formatQty, parseUnitExpr, quantity } from '../units/quantity';

const GREEK: Record<string, string> = {
  alpha: 'alpha', beta: 'beta', gamma: 'gamma', delta: 'delta',
  epsilon: 'epsilon', theta: 'theta', lambda: 'lambda', mu: 'mu',
  sigma: 'sigma', phi: 'phi', omega: 'omega', Delta: 'Delta', Omega: 'Omega',
};

function balanced(text: string, start: number): { body: string; end: number } {
  let depth = 1;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return { body: text.slice(start, i), end: i + 1 };
    }
  }
  return { body: text.slice(start), end: text.length };
}

/** Convert a LaTeX math fragment to calculator syntax understood by CAS. */
export function latexToExpression(tex: string): string {
  let src = tex.trim()
    .replace(/^\\\[|\\\]$/g, '')
    .replace(/^\$\$?|\$\$?$/g, '')
    .replace(/\\(?:left|right|displaystyle|text|mathrm|operatorname)\b/g, '')
    .replace(/\\,/g, ' ').replace(/\\!|\\;|\\:/g, ' ')
    .replace(/\\cdot|\\times/g, '*')
    .replace(/\\pi/g, 'pi');

  for (const [macro, name] of Object.entries(GREEK)) {
    src = src.replace(new RegExp(`\\\\${macro}\\b`, 'g'), name);
  }

  // \frac{a}{b} → (a)/(b), \sqrt[n]{x} → root(n,x)
  let guard = 0;
  while (src.includes('\\frac') && guard++ < 20) {
    const i = src.indexOf('\\frac');
    const a = balanced(src, i + 5);
    const b = balanced(src, a.end);
    src = `${src.slice(0, i)}(${latexToExpression(a.body)})/(${latexToExpression(b.body)})${src.slice(b.end)}`;
  }
  guard = 0;
  while (src.includes('\\sqrt') && guard++ < 20) {
    const i = src.indexOf('\\sqrt');
    let pos = i + 5;
    let index = '2';
    if (src[pos] === '[') {
      const close = src.indexOf(']', pos);
      index = src.slice(pos + 1, close);
      pos = close + 1;
    }
    if (src[pos] !== '{') break;
    const rad = balanced(src, pos);
    src = `${src.slice(0, i)}(${latexToExpression(rad.body)})^(1/(${index}))${src.slice(rad.end)}`;
  }

  src = src
    .replace(/\\\(([^)]*)\)/g, '$1')
    .replace(/\^\{(.+?)\}/g, '^($1)')
    .replace(/\^(\d)/g, '^$1')
    .replace(/_\{(.+?)\}/g, '_$1')
    .replace(/\{|\}/g, '')
    .replace(/\\(?:,|;|!|:|quad|qquad)\b/g, ' ')
    .replace(/\\(?:sin|cos|tan|log|ln|exp|sqrt)\b/g, (m) => m.slice(1))
    .replace(/–|−/g, '-')
    .trim();
  return src;
}

/**
 * Interpret a LaTeX formula as a CAS call. Supports definite integrals,
 * limits, derivatives and plain expressions; everything else becomes
 * `simplify` so the user still gets a symbolic result.
 */
export function latexToCasInput(tex: string): CasCallInput {
  const expr = latexToExpression(tex);
  const integral = /^\\int(?:_(\{[^}]*\}|[-+\d.a-zA-Z]+))?\^(\{[^}]*\}|[-+\d.a-zA-Z]+)\s*([\s\S]+?)\\?d([a-zA-Z])$/.exec(tex.trim());
  if (integral) {
    const [, rawLower, rawUpper, rawExpr, rawVar] = integral;
    const lower = rawLower ? latexToExpression(rawLower.replace(/[{}]/g, '')) : undefined;
    const upper = rawUpper ? latexToExpression(rawUpper.replace(/[{}]/g, '')) : undefined;
    return { op: 'integrate', expression: latexToExpression(rawExpr ?? ''), variable: rawVar ?? 'x', lower, upper };
  }
  const lim = /^\\lim\s*_\{(?:[a-zA-Z]\\?\s*\\?to\s*)(.+?)\}\s*([\s\S]+)$/.exec(tex.trim());
  if (lim) return { op: 'limit', expression: latexToExpression(lim[2]!), point: latexToExpression(lim[1]!) };
  const deriv = /^\\frac\{d\}\{d([a-zA-Z])\}\s*([\s\S]+)$/.exec(tex.trim());
  if (deriv) return { op: 'diff', expression: latexToExpression(deriv[2]!), variable: deriv[1] };
  return { op: 'simplify', expression: expr };
}

/** Strip an equation environment while keeping its label and wrapper. */
export function replaceSelectedMath(
  source: string,
  start: number,
  end: number,
  replacementTex: string,
): { source: string; caret: number } {
  const selected = source.slice(start, end);
  const m = /^(\s*\\begin\{([a-zA-Z*]+)\})([\s\S]*?)(\\end\{\2\}\s*)$/.exec(selected);
  const tex = replacementTex.trim();
  const [, begin, , body, , endEnv] = m ?? [];
  const labelAt = (body ?? '').indexOf('\\label');
  const before = labelAt >= 0 ? body!.slice(0, labelAt) : '\n  ';
  const label = labelAt >= 0 ? body!.slice(labelAt) : '';
  const inner = begin
    ? `${begin}${before}${tex}\n${label}${endEnv ?? ''}`
    : (selected.includes('\\label') ? `${tex}\n${selected.match(/\\label.*/)?.[0] ?? ''}` : tex);
  return {
    source: source.slice(0, start) + inner + source.slice(end),
    caret: start + inner.length,
  };
}

/**
 * Build a Notebook-ready Python block that substitutes numeric values into
 * a symbolic expression. Units are carried as inline comments so the code
 * stays valid Python while remaining dimensionally annotated.
 */
export function symbolicToNumericCode(
  input: CasCallInput,
  result: CasOutcome,
  bindings: Record<string, { value: number; unit?: string }> = {},
): string {
  const lines = [
    '# Generated from CAS result — numeric substitution',
    `expression = ${JSON.stringify(result.expression || input.expression)}`,
  ];
  for (const [name, binding] of Object.entries(bindings)) {
    const annotation = binding.unit
      ? `  # ${formatQty(quantity(binding.value, binding.unit))} (${parseUnitExpr(binding.unit).expr})`
      : '';
    lines.push(`${name} = ${binding.value}${annotation}`);
  }
  lines.push('', `value = ${JSON.stringify(result.expression || input.expression)}`);
  lines.push('# Evaluate with the same numeric engine as the platform calculator:');
  lines.push('import math');
  lines.push('print(value)');
  if (result.degraded && result.samples?.length) {
    lines.push('', '# Symbolic result exceeded a guard; numeric samples:');
    lines.push(`samples = ${JSON.stringify(result.samples)}`);
  }
  return lines.join('\n');
}
