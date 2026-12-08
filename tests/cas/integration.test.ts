import { describe, expect, it } from 'vitest';
import { parseCasCell } from '../../apps/studio/src/core/cas';
import { CAS_HOST_TOOLS } from '../../apps/studio/src/core/ai/tools/casTools';
import { validateToolArgs, isReadOnlyTool } from '../../apps/studio/src/core/ai/tools/registry';

describe('CAS entry integration', () => {
  it('parses the three acceptance cells', () => {
    expect(parseCasCell('integrate(x^2, x)')).toMatchObject({ op: 'integrate', expression: 'x^2', variable: 'x' });
    expect(parseCasCell('solve(x^2+3x-4, x)')).toMatchObject({ op: 'solve', expression: 'x^2+3x-4' });
    expect(parseCasCell('limit(sin(x)/x, x, 0)')).toMatchObject({ op: 'limit', point: '0' });
    expect(parseCasCell('x^2+1')).toMatchObject({ op: 'simplify' });
    expect(parseCasCell('\\int_0^1 x^2 dx')).toMatchObject({ op: 'integrate', lower: '0', upper: '1' });
  });

  it('registers read-only cas.* tools with schema validation', () => {
    const names = CAS_HOST_TOOLS.map((t) => t.definition.name);
    expect(names).toEqual(['cas.simplify', 'cas.solve', 'cas.integrate', 'cas.toLatex']);
    names.forEach((name) => expect(isReadOnlyTool(name)).toBe(true));
    const tool = CAS_HOST_TOOLS[0]!;
    expect(validateToolArgs(tool.definition.inputSchema, {})).toContain('expression');
    expect(validateToolArgs(tool.definition.inputSchema, { expression: 'x^2' })).toBeNull();
  });
});
