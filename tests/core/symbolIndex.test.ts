import { describe, expect, it } from 'vitest';
import {
  buildSymbolIndex,
  findDefinition,
  parseSymbols,
  symbolHover,
} from '@/core/workbench/symbolIndex';

describe('workspace symbol index', () => {
  it('parses Python definitions with docstrings', () => {
    const symbols = parseSymbols(
      'a.py',
      ['def solve(x, y=1) -> float:', '    """Run the solver."""', '    return x + y', 'class Model:', '    pass'].join('\n'),
      'python',
    );
    expect(symbols).toHaveLength(2);
    expect(symbols[0]).toMatchObject({
      name: 'solve',
      kind: 'function',
      line: 1,
      column: 5,
      signature: 'solve(x, y=1) -> float',
      docstring: 'Run the solver.',
    });
    expect(symbols[1]?.kind).toBe('class');
  });

  it('parses R and JavaScript definitions including arrow functions', () => {
    expect(parseSymbols('a.R', 'my_fn <- function(x) x + 1', 'r')[0]).toMatchObject({
      name: 'my_fn',
      signature: 'my_fn <- function(x)',
    });
    const js = parseSymbols(
      'a.js',
      ['export function run(a) {', '// Execute a step', '}', 'const helper = (x) => x'].join('\n'),
      'javascript',
    );
    expect(js.map((s) => s.name)).toEqual(['run', 'helper']);
    expect(js[0]?.docstring).toBe('Execute a step');
  });

  it('prefers a definition in the current file and renders hover details', () => {
    const index = buildSymbolIndex({
      'a.py': { text: 'def f(x):\n    """First."""\n    pass', language: 'python' },
      'b.py': { text: 'def f(y):\n    pass', language: 'python' },
    });
    expect(findDefinition(index, 'f', 'b.py')?.path).toBe('b.py');
    expect(findDefinition(index, 'f', 'c.py')?.path).toBe('a.py');
    expect(findDefinition(index, 'missing')).toBeUndefined();
    expect(symbolHover(findDefinition(index, 'f', 'a.py')!)).toContain('First.');
  });
});
