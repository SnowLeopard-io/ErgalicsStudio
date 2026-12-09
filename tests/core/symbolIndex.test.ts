import { describe, expect, it } from 'vitest';
import {
  buildSymbolIndex,
  findDefinition,
  parseSymbols,
  symbolHover,
  symbolPathAtLine,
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

  it('resolves the enclosing symbol chain at a breadcrumb cursor line', () => {
    const symbols = parseSymbols(
      'model.py',
      [
        'class Model:',
        '    def solve(self, x):',
        '        return helper(x)',
        '    def report(self):',
        '        pass',
        'def helper(x):',
        '    return x * 2',
      ].join('\n'),
      'python',
    );
    // Inside solve(): class → method (outermost first).
    expect(symbolPathAtLine(symbols, 'model.py', 3).map((s) => s.name)).toEqual([
      'Model',
      'solve',
    ]);
    // On the top-level helper(): only itself.
    expect(symbolPathAtLine(symbols, 'model.py', 7).map((s) => s.name)).toEqual(['helper']);
    // Before any definition: no trail.
    expect(symbolPathAtLine(symbols, 'model.py', 0)).toEqual([]);
    // A different file has no enclosing symbols.
    expect(symbolPathAtLine(symbols, 'other.py', 3)).toEqual([]);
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
