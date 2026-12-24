// python-packages.ts — pinned-package persistence semantics (settings storage
// panel). The vitest default environment is node, so localStorage is stubbed
// with the same in-memory shape (get/set/clear).
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  VENDORED_PYTHON_PACKAGES,
  normalizePackageName,
  parsePackageSpec,
  getPinnedPythonPackages,
  getPinnedPythonPackageEntries,
  addPinnedPythonPackages,
  upsertPinnedPythonPackages,
  removePinnedPythonPackage,
  unpinnedVendoredPackages,
  subscribePinnedPythonPackages,
} from '@/core/pyodide/python-packages';
import {
  PYODIDE_UNSUPPORTED_STDLIB,
  summarizePythonError,
  unsupportedStdlibError,
} from '@/core/pyodide/pyodide-error';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => void store.clear(),
});

describe('parsePackageSpec', () => {
  it('distinguishes vendored wheels from PyPI specs', () => {
    expect(parsePackageSpec('numpy')).toEqual({ name: 'numpy', spec: 'numpy', source: 'vendored' });
    expect(parsePackageSpec('tabulate')).toEqual({ name: 'tabulate', spec: 'tabulate', source: 'pypi' });
    expect(parsePackageSpec('Tabulate_Adv==0.9.0')).toEqual({
      name: 'tabulate-adv',
      spec: 'Tabulate_Adv==0.9.0',
      source: 'pypi',
    });
  });

  it('routes version-constrained vendored names through micropip', () => {
    expect(parsePackageSpec('numpy==2.4.6')?.source).toBe('pypi');
  });

  it('accepts comma-separated version clauses', () => {
    expect(parsePackageSpec('requests>=2.30,<3')?.spec).toBe('requests>=2.30,<3');
  });

  it('rejects URLs, local paths, flags, extras and environment markers', () => {
    for (const bad of [
      'foo @ https://example.com/foo.whl',
      './local_pkg',
      '-r requirements.txt',
      '--index-url https://evil.test',
      'requests[socks]',
      'requests; python_version < "3.12"',
      'foo && bar',
      '',
    ]) {
      expect(parsePackageSpec(bad)).toBeNull();
    }
  });

  it('normalizes package names per PEP 503', () => {
    expect(normalizePackageName('My.Pkg__Name')).toBe('my-pkg-name');
  });
});

describe('python-packages pinned list', () => {
  beforeEach(() => store.clear());

  it('starts empty', () => {
    expect(getPinnedPythonPackages()).toEqual([]);
    expect(getPinnedPythonPackageEntries()).toEqual([]);
  });

  it('pins and dedupes valid packages', () => {
    expect(addPinnedPythonPackages(['pandas', 'pandas', 'scipy'])).toEqual(['pandas', 'scipy']);
    expect(getPinnedPythonPackages()).toEqual(['pandas', 'scipy']);
  });

  it('accepts arbitrary PyPI packages and records versions', () => {
    const specs = ['tabulate==0.9.0', 'requests'].map(parsePackageSpec);
    const entries = upsertPinnedPythonPackages(
      specs.filter((s): s is NonNullable<typeof s> => s !== null),
      { tabulate: '0.9.0' },
    );
    expect(entries.map((e) => [e.name, e.source, e.version])).toEqual([
      ['tabulate', 'pypi', '0.9.0'],
      ['requests', 'pypi', undefined],
    ]);
  });

  it('migrates the legacy string[] format including non-vendored names', () => {
    localStorage.setItem('ergalics:python:pinned-packages', JSON.stringify(['pandas', 'tabulate']));
    expect(getPinnedPythonPackageEntries()).toEqual([
      { name: 'pandas', spec: 'pandas', source: 'vendored', version: undefined },
      { name: 'tabulate', spec: 'tabulate', source: 'pypi', version: undefined },
    ]);
  });

  it('survives a reload (localStorage is the point of the feature)', () => {
    addPinnedPythonPackages(['matplotlib']);
    expect(getPinnedPythonPackages()).toEqual(['matplotlib']);
  });

  it('unpins a package and keeps the others', () => {
    addPinnedPythonPackages(['pandas', 'tabulate']);
    expect(removePinnedPythonPackage('Tabulate')).toEqual(['pandas']);
  });

  it('unpinnedVendoredPackages lists what is not pinned yet', () => {
    addPinnedPythonPackages(['pandas']);
    const rest = unpinnedVendoredPackages();
    expect(rest).not.toContain('pandas');
    expect(rest).toContain('sympy');
    expect(rest).toHaveLength(VENDORED_PYTHON_PACKAGES.length - 1);
  });

  it('corrupt storage degrades to an empty list', () => {
    localStorage.setItem('ergalics:python:pinned-packages', 'not json{');
    expect(getPinnedPythonPackages()).toEqual([]);
    localStorage.setItem('ergalics:python:pinned-packages', JSON.stringify(['nope!!', 42]));
    expect(getPinnedPythonPackages()).toEqual([]);
  });

  it('notifies subscribers when pinned packages change from another surface', () => {
    const listener = vi.fn();
    const off = subscribePinnedPythonPackages(listener);
    addPinnedPythonPackages(['tabulate']);
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    removePinnedPythonPackage('tabulate');
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('summarizePythonError', () => {
  it('reduces a micropip traceback to its final exception line', () => {
    const traceback = [
      'Traceback (most recent call last):',
      '  File "/lib/python314.3/pyodide/_base.py", line 619, in eval_code_async',
      '    return await CodeRunner(...).run_async(globals, locals)',
      '  File "/lib/python314.3/site-packages/micropip/_micropip.py", line 622, in install',
      "ValueError: Can't fetch metadata for 'turtle'. Please make sure you have entered a correct package name",
    ].join('\n');
    expect(summarizePythonError(traceback)).toBe(
      "ValueError: Can't fetch metadata for 'turtle'. Please make sure you have entered a correct package name",
    );
  });

  it('keeps plain errors and truncates long ones', () => {
    expect(summarizePythonError('offline mode')).toBe('offline mode');
    expect(summarizePythonError('x'.repeat(400)).endsWith('…')).toBe(true);
  });

  it('flags Pyodide-unsupported stdlib modules', () => {
    expect(PYODIDE_UNSUPPORTED_STDLIB.has('turtle')).toBe(true);
    expect(unsupportedStdlibError('turtle')).toBe('UNSUPPORTED_STDLIB: turtle');
  });
});
