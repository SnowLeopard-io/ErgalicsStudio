import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryVfs, resetVfs, setVfs } from '@/core/vfs';
import type { Project } from '@/types/project';
import {
  clearImageEditorSession,
  loadImageEditorSession,
  saveImageEditorSession,
  type ImageEditorSessionData,
} from '@/core/image/session';

const project = (id: string): Project => ({ id } as Project);
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const data = (sourceName: string): ImageEditorSessionData => ({
  version: 1, sourceName, actions: [], cursor: 0, selection: null,
  selectedAnnotationId: null, tool: 'brush', brushSize: 12, hardness: 0.5,
  opacity: 1, color: '#ff0000', background: '#ffffff', fill: 'inpaint',
  adjust: { brightness: 0, contrast: 0, gamma: 1, grayscale: false, invert: false, threshold: null },
  strokeWidth: 2, label: 'A', fontSize: 20, pxPerUnit: 10, barLength: 50,
  unitLabel: 'µm', exportFormat: 'png', savedAt: 1,
});

describe('per-project image editor session', () => {
  beforeEach(() => setVfs(new MemoryVfs()));
  afterEach(() => resetVfs());

  it('isolates drafts by project and restores source and parameters', async () => {
    const p1 = project('p1');
    const p2 = project('p2');
    await saveImageEditorSession(p1, data('p1-figure.png'), png);
    await saveImageEditorSession(p2, data('p2-micrograph.png'), new Uint8Array([...png, 1]));

    const loaded1 = await loadImageEditorSession(p1);
    const loaded2 = await loadImageEditorSession(p2);
    expect(loaded1?.data.sourceName).toBe('p1-figure.png');
    expect(loaded1?.data.brushSize).toBe(12);
    expect(Array.from(loaded1?.basePng ?? [])).toEqual(Array.from(png));
    expect(loaded2?.data.sourceName).toBe('p2-micrograph.png');
    expect(loaded2?.basePng.byteLength).toBe(png.byteLength + 1);

    await clearImageEditorSession(p1);
    expect(await loadImageEditorSession(p1)).toBeNull();
    expect((await loadImageEditorSession(p2))?.data.sourceName).toBe('p2-micrograph.png');
  });

  it('returns null for corrupt metadata or missing base image', async () => {
    const p = project('broken');
    const vfs = new MemoryVfs();
    setVfs(vfs);
    await vfs.writeFile('/ergalics-projects/broken', 'runs/.image-editor-session.json', '{not json');
    await vfs.writeFileBinary('/ergalics-projects/broken', 'runs/.image-editor-base.png', png);
    expect(await loadImageEditorSession(p)).toBeNull();

    await vfs.writeFile('/ergalics-projects/broken', 'runs/.image-editor-session.json', JSON.stringify(data('x.png')));
    await vfs.deleteEntry('/ergalics-projects/broken', 'runs/.image-editor-base.png', false);
    expect(await loadImageEditorSession(p)).toBeNull();
  });
});
