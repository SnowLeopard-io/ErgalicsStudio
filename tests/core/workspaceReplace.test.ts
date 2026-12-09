import { describe, expect, it } from 'vitest';
import type { Vfs, VfsEntry } from '@/core/vfs';
import {
  globToRegExp,
  pathMatchesFilters,
  searchWorkspace,
} from '@/core/search/workspaceSearch';
import {
  applyReplace,
  expandReplacement,
  planReplace,
  planTextReplace,
  replaceNthInText,
  undoReplace,
} from '@/core/search/replaceWorkspace';

function entry(name: string, path: string, isDir = false, size = 10): VfsEntry {
  return { name, path, isDir, size };
}

function fakeFs(tree: Record<string, VfsEntry[]>, texts: Record<string, string>) {
  return {
    readDir: async (_root: string, dir: string) => tree[dir] ?? [],
    readFile: async (_root: string, path: string) => {
      const text = texts[path];
      if (text === undefined) throw new Error('missing');
      return text;
    },
  } satisfies Pick<Vfs, 'readDir' | 'readFile'>;
}

describe('glob filters', () => {
  it('treats slashless patterns as name patterns at any depth', () => {
    expect(globToRegExp('*.log').test('a.log')).toBe(true);
    expect(globToRegExp('*.log').test('deep/nested/a.log')).toBe(true);
    expect(globToRegExp('node_modules').test('src/node_modules')).toBe(true);
    expect(globToRegExp('node_modules/**').test('node_modules/pkg/a.js')).toBe(true);
  });

  it('applies default exclusions plus custom include/exclude', () => {
    expect(pathMatchesFilters('src/keep.py')).toBe(true);
    expect(pathMatchesFilters('src/debug.log')).toBe(false);
    expect(pathMatchesFilters('node_modules/pkg/index.js')).toBe(false);
    expect(pathMatchesFilters('src/keep.py', { includeGlobs: '*.py' })).toBe(true);
    expect(pathMatchesFilters('src/keep.js', { includeGlobs: '*.py' })).toBe(false);
    expect(pathMatchesFilters('src/keep.py', { excludeGlobs: 'src/**', noDefaultExcludes: true })).toBe(false);
  });

  it('prunes excluded directories during the walk and reports truncation', async () => {
    const tree: Record<string, VfsEntry[]> = {
      '': [entry('src', 'src', true), entry('node_modules', 'node_modules', true), entry('app.log', 'app.log')],
      src: [entry('a.py', 'src/a.py')],
      node_modules: [entry('huge.js', 'node_modules/huge.js')],
    };
    const texts = {
      'src/a.py': 'target\n',
      'node_modules/huge.js': 'target\n',
      'app.log': 'target\n',
    };
    const result = await searchWorkspace(fakeFs(tree, texts), 'root', 'target');
    expect(result.files.map((f) => f.path)).toEqual(['src/a.py']);
    expect(result.truncated).toBe(false);
  });
});

describe('replacement expansion', () => {
  it('supports $1 capture groups in regex mode and literal $ in literal mode', () => {
    const re = new RegExp('(\\w+)\\s*=\\s*0', 'g');
    const match = re.exec('alpha = 0')!;
    expect(expandReplacement(match, '$1 := 0', { regex: true })).toBe('alpha := 0');
    expect(expandReplacement(match, '$1 := 0')).toBe('$1 := 0');
    expect(expandReplacement(match, '[$&]', { regex: true })).toBe('[alpha = 0]');
  });

  it('preserves case with the VS Code rule', () => {
    const lower = new RegExp('value', 'i').exec('value')!;
    expect(expandReplacement(lower, 'Result', { preserveCase: true })).toBe('result');
    const upper = new RegExp('value', 'i').exec('VALUE')!;
    expect(expandReplacement(upper, 'Result', { preserveCase: true })).toBe('RESULT');
    const title = new RegExp('value', 'i').exec('Value')!;
    expect(expandReplacement(title, 'Result', { preserveCase: true })).toBe('Result');
  });

  it('replaces only the requested match', () => {
    const text = 'a = 0\nb = 0\n';
    expect(replaceNthInText(text, '0', '1', 1).text).toBe('a = 0\nb = 1\n');
    expect(replaceNthInText(text, '0', '1', 9).replaced).toBe(false);
  });
});

describe('plan / apply / undo across files', () => {
  const files = {
    'a.py': 'x = 0\ny = 0\n',
    'b.py': 'z = 0\n',
    'c.py': 'w = 0\n',
    'skip.py': 'nothing here\n',
  };

  it('plans, applies and restores all matches in one undo step (acceptance case)', async () => {
    const plan = planReplace(files, '(\\w+)\\s*=\\s*0', '$1 := 0', { regex: true });
    expect(plan.invalidRegex).toBe(false);
    expect(plan.total).toBe(4);
    expect(plan.files.map((f) => f.path)).toEqual(['a.py', 'b.py', 'c.py']);
    expect(plan.files[0]!.replacement).toBe('x := 0\ny := 0\n');

    const written: Record<string, string> = { ...files };
    const write = async (path: string, text: string) => {
      written[path] = text;
    };
    const applied = await applyReplace(plan, write);
    expect(applied.written).toEqual(['a.py', 'b.py', 'c.py']);
    expect(written['a.py']).toBe('x := 0\ny := 0\n');
    await undoReplace(applied.undo, write);
    expect(written).toEqual(files);
  });

  it('flags unsaved buffers as conflicts and refuses to write them', async () => {
    const plan = planReplace(files, '0', '1', {}, new Set(['b.py']));
    expect(plan.conflicts).toEqual(['b.py']);
    await expect(
      applyReplace(plan, async () => undefined),
    ).rejects.toThrow(/conflicts/);
  });

  it('reports an invalid regex without touching files', () => {
    const plan = planReplace(files, '(', 'x', { regex: true });
    expect(plan.invalidRegex).toBe(true);
    expect(plan.total).toBe(0);
  });

  it('produces an empty plan for an empty query', () => {
    expect(planTextReplace('abc', '', 'x').replacements).toEqual([]);
    expect(planReplace(files, '', 'x').total).toBe(0);
  });
});
