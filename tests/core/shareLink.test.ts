// Share links must restore the *view* (active plugin, result timeline,
// figure sheets), not just data — otherwise opening the link shows an empty
// workbench. Also verify untrusted payloads are sanitized before persistence.
import { describe, expect, it } from 'vitest';
import {
  buildSharePayload,
  decodeSharePayload,
  encodeSharePayload,
  type ShareOptions,
} from '@/core/share/link';
import type { Project } from '@/types/project';

const options: ShareOptions = { data: true, params: true, scene: true };

function makeProject(): Project {
  return {
    id: 'p1',
    name: 'Markov study',
    createdAt: 1,
    updatedAt: 2,
    data: { files: [{ id: 'f1', name: 'm.csv', content: 'a,b\n1,2' }], processed: null },
    state: {
      activePlugin: 'stats-markov',
      parameters: { 'stats-markov': { alpha: 0.5 } },
      camera: null,
      scene: null,
      results: [{ resultId: 'r1', pluginId: 'stats-markov', createdAt: '2026-01-01' }],
      figureSheets: [{ id: 's1', title: 'Figure 1' }],
      notebook: { cells: [{ id: 'c1', source: 'print(1)' }] },
      editorSessions: [{ id: 'e1', path: 'code/a.py' }],
      activeEditorSession: 'e1',
      workbenchMode: 'code',
    },
    metadata: { version: '1.0', description: null, tags: [] },
  } as unknown as Project;
}

describe('self-contained share links', () => {
  it('round-trips plugin and artifact state so the link opens a real view', () => {
    const encoded = encodeSharePayload(buildSharePayload(makeProject(), options));
    const decoded = decodeSharePayload(encoded);

    expect(decoded).not.toBeNull();
    expect(decoded!.name).toBe('Markov study');
    expect(decoded!.activePlugin).toBe('stats-markov');
    expect(decoded!.results).toHaveLength(1);
    expect(decoded!.figureSheets).toHaveLength(1);
    expect(decoded!.notebook).toEqual({ cells: [{ id: 'c1', source: 'print(1)' }] });
    expect(decoded!.editorSessions).toHaveLength(1);
    expect(decoded!.activeEditorSession).toBe('e1');
    expect(decoded!.workbenchMode).toBe('code');
    expect(decoded!.params).toEqual({ 'stats-markov': { alpha: 0.5 } });
  });

  it('honours the include-data switch', () => {
    const payload = buildSharePayload(makeProject(), { ...options, data: false });
    const decoded = decodeSharePayload(encodeSharePayload(payload));
    expect(decoded!.data.files).toEqual([]);
  });

  it('rejects malformed and oversized payloads', () => {
    expect(decodeSharePayload('not-a-real-payload')).toBeNull();
    const huge = encodeSharePayload(buildSharePayload(makeProject(), options));
    expect(decodeSharePayload(huge, 1)).toBeNull();
  });

  it('drops non-object entries and invalid modes from untrusted links', () => {
    const raw = {
      name: 'x',
      activePlugin: 42,
      results: [{ resultId: 'ok' }, 'junk', null],
      figureSheets: ['junk', { id: 'ok' }],
      workbenchMode: 'unknown',
      data: { files: [{ id: 'f' }, 7] },
    };
    const encoded = encodeSharePayload(raw as ReturnType<typeof buildSharePayload>);
    const decoded = decodeSharePayload(encoded);

    expect(decoded!.activePlugin).toBeNull();
    expect(decoded!.results).toHaveLength(1);
    expect(decoded!.figureSheets).toHaveLength(1);
    expect(decoded!.workbenchMode).toBe('standard');
    expect(decoded!.data.files).toHaveLength(1);
  });
});
