import { describe, expect, it } from 'vitest';
import {
  latexToExpression, latexToCasInput, replaceSelectedMath, symbolicToNumericCode,
} from '../../apps/studio/src/core/cas/latex';

describe('LaTeX ⇄ CAS bridge', () => {
  it('parses the acceptance integral', () => {
    const call = latexToCasInput('\\int_0^1 x^2 dx');
    expect(call).toMatchObject({ op: 'integrate', variable: 'x', lower: '0', upper: '1' });
    expect(call.expression.replace(/\s/g, '')).toBe('x^2');
  });

  it('parses fractions, roots, greek letters and limits', () => {
    expect(latexToExpression('\\frac{1}{2}\\sqrt{\\pi}')).toContain('pi');
    expect(latexToCasInput('\\lim_{x\\to0}\\frac{\\sin(x)}{x}').op).toBe('limit');
    expect(latexToExpression('\\alpha+\\beta')).toBe('alpha+beta');
  });

  it('keeps the equation environment and label when replacing math', () => {
    const src = '\\begin{equation}\n  \\int x^2 dx\n  \\label{eq:one}\n\\end{equation}';
    const out = replaceSelectedMath(src, 0, src.length, '\\frac{x^3}{3}');
    expect(out.source).toContain('\\begin{equation}');
    expect(out.source).toContain('\\label{eq:one}');
    expect(out.source).toContain('\\frac{x^3}{3}');
  });

  it('generates numeric code with unit annotations', () => {
    const code = symbolicToNumericCode(
      { op: 'integrate', expression: 'x^2' },
      { ok: true, expression: 'x**3/3', latex: '', durationMs: 1, warnings: [] },
      { x: { value: 2, unit: 'm' } },
    );
    expect(code).toContain('x = 2');
    expect(code).toContain('m');
    expect(code).toContain('print(value)');
  });
});
