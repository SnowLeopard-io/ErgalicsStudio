import { describe, expect, it } from 'vitest';
import { MemoryVfs } from '@/core/vfs';
import {
  imageBytesToDataUrl,
  imageMime,
  listWorkspaceImages,
  readWorkspaceImage,
} from '@/core/workspace/images';

const ROOT = '/projects/img-test';

describe('workspace image helpers', () => {
  it('recognises image extensions only', () => {
    expect(imageMime('figures/plot.PNG')).toBe('image/png');
    expect(imageMime('data.csv')).toBeNull();
  });

  it('lists nested image files and ignores other formats', async () => {
    const vfs = new MemoryVfs();
    await vfs.writeFileBinary(ROOT, 'figures/a.png', new Uint8Array([1, 2, 3]));
    await vfs.writeFile(ROOT, 'figures/b.csv', 'x,y\n1,2');
    await vfs.writeFile(ROOT, 'notes/deep/c.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const images = await listWorkspaceImages(ROOT, vfs);
    expect(images.map((image) => image.path)).toEqual([
      'figures/a.png',
      'notes/deep/c.svg',
    ]);
  });

  it('encodes raster bytes and sanitizes SVG before inlining', async () => {
    const vfs = new MemoryVfs();
    await vfs.writeFileBinary(ROOT, 'figures/a.png', new Uint8Array([1, 2, 3]));
    await vfs.writeFile(
      ROOT,
      'figures/unsafe.svg',
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><circle r="2"/></svg>',
    );
    expect(await readWorkspaceImage(ROOT, 'figures/a.png', vfs)).toBe(
      imageBytesToDataUrl(new Uint8Array([1, 2, 3]), 'image/png'),
    );
    const svg = await readWorkspaceImage(ROOT, 'figures/unsafe.svg', vfs);
    expect(svg).toMatch(/^data:image\/svg\+xml;base64,/);
    const markup = atob(svg!.split(',')[1]!);
    expect(markup).not.toContain('<script');
    expect(markup).toContain('<circle');
    expect(await readWorkspaceImage(ROOT, 'figures/missing.png', vfs)).toBeNull();
    expect(await readWorkspaceImage(ROOT, 'figures/a.csv', vfs)).toBeNull();
  });
});
