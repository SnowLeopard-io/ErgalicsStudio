// lockfile-wheels.ts — transitive closure and mirror selection for Pyodide's
// official compiled WASM wheels.
import { describe, it, expect, vi } from 'vitest';
import {
  chooseWheelMirror,
  isWheelResponse,
  pyodideWheelMirrorRoots,
  resolveLockedClosure,
  type PyodideLockfile,
} from '@/core/pyodide/lockfile-wheels';

const LOCK: PyodideLockfile = {
  packages: {
    'scikit-learn': {
      name: 'scikit-learn',
      version: '1.8.0',
      file_name: 'scikit_learn-1.8.0-wasm32.whl',
      depends: ['scipy>=1.6', 'joblib', 'threadpoolctl'],
    },
    scipy: {
      name: 'scipy',
      version: '1.18.0',
      file_name: 'scipy-1.18.0-wasm32.whl',
      depends: ['numpy'],
    },
    numpy: {
      name: 'numpy',
      version: '2.4.6',
      file_name: 'numpy-2.4.6-wasm32.whl',
      depends: [],
    },
    joblib: {
      name: 'joblib',
      version: '1.5.3',
      file_name: 'joblib-1.5.3-py3-none-any.whl',
      depends: [],
    },
    threadpoolctl: {
      name: 'threadpoolctl',
      version: '3.6.0',
      file_name: 'threadpoolctl-3.6.0-py3-none-any.whl',
      depends: [],
    },
  },
};

describe('resolveLockedClosure', () => {
  it('expands transitive dependencies and deduplicates them', () => {
    const names = resolveLockedClosure(LOCK, ['scikit-learn']).map((p) => p.name);
    expect(names).toEqual(
      expect.arrayContaining(['scikit-learn', 'scipy', 'numpy', 'joblib', 'threadpoolctl']),
    );
    expect(new Set(names).size).toBe(names.length);
  });

  it('ignores unknown names and handles cycles', () => {
    const cyclic: PyodideLockfile = {
      packages: {
        a: { name: 'a', version: '1', file_name: 'a.whl', depends: ['b'] },
        b: { name: 'b', version: '1', file_name: 'b.whl', depends: ['a'] },
      },
    };
    expect(resolveLockedClosure(cyclic, ['a', 'unknown']).map((p) => p.name).sort()).toEqual(['a', 'b']);
  });
});

describe('mirror helpers', () => {
  it('uses the three configured mirror hosts in order', () => {
    const roots = pyodideWheelMirrorRoots();
    expect(roots).toHaveLength(3);
    expect(roots[0]).toContain('fastly.jsdelivr.net');
    expect(roots[1]).toContain('gcore.jsdelivr.net');
    expect(roots[2]).toContain('cdn.jsdelivr.net');
  });

  it('rejects SPA index.html responses pretending to be wheels', () => {
    expect(isWheelResponse({ ok: true, headers: new Headers({ 'content-type': 'text/html' }) })).toBe(false);
    expect(isWheelResponse({ ok: true, headers: new Headers({ 'content-type': 'application/octet-stream' }) })).toBe(true);
    expect(isWheelResponse({ ok: false, headers: new Headers() })).toBe(false);
  });

  it('falls through to the next mirror and returns the first working root', async () => {
    const roots = ['https://a.test/', 'https://b.test/'];
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.startsWith(roots[0])) return { ok: false, headers: new Headers(), status: 404 } as Response;
      return { ok: true, headers: new Headers({ 'content-type': 'application/octet-stream' }) } as Response;
    }) as unknown as typeof fetch;
    const pick = await chooseWheelMirror(['foo.whl'], roots, fetchImpl);
    expect(pick?.root).toBe(roots[1]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
