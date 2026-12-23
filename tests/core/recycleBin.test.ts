import { describe, expect, it } from 'vitest';
import { MemoryVfs } from '@/core/vfs';
import {
  emptyTrash,
  getTrashRoot,
  listTrash,
  purgeTrashItem,
  restoreTrashItem,
  trashEntry,
} from '@/core/recycleBin';

const WORKSPACE = '/ergalics-projects/proj-1';
const TRASH = getTrashRoot('proj-1');

describe('per-project recycle bin', () => {
  it('trashes a file, restores it, and supports permanent purge', async () => {
    const vfs = new MemoryVfs();
    await vfs.writeFile(WORKSPACE, 'data/sample.csv', 'a,b\n1,2\n');

    const item = await trashEntry(vfs, WORKSPACE, TRASH, {
      name: 'sample.csv', path: 'data/sample.csv', isDir: false, size: 8,
    });
    expect(await vfs.exists(WORKSPACE, 'data/sample.csv')).toBe(false);
    expect((await listTrash(vfs, TRASH)).map((i) => i.id)).toEqual([item.id]);

    const target = await restoreTrashItem(vfs, WORKSPACE, TRASH, item.id);
    expect(target).toBe('data/sample.csv');
    expect(await vfs.readFile(WORKSPACE, target)).toBe('a,b\n1,2\n');
    expect(await listTrash(vfs, TRASH)).toHaveLength(0);

    await trashEntry(vfs, WORKSPACE, TRASH, {
      name: 'sample.csv', path: 'data/sample.csv', isDir: false, size: 8,
    });
    const [second] = await listTrash(vfs, TRASH);
    await purgeTrashItem(vfs, TRASH, second!.id);
    expect(await listTrash(vfs, TRASH)).toHaveLength(0);
    expect(await vfs.exists(WORKSPACE, 'data/sample.csv')).toBe(false);
  });

  it('preserves directory trees and avoids restore collisions', async () => {
    const vfs = new MemoryVfs();
    await vfs.writeFileBinary(WORKSPACE, 'figures/a/one.png', new Uint8Array([1, 2, 3]));
    await vfs.writeFile(WORKSPACE, 'figures/a/notes.txt', 'hello');

    const item = await trashEntry(vfs, WORKSPACE, TRASH, {
      name: 'a', path: 'figures/a', isDir: true, size: 0,
    });
    expect(item.files).toHaveLength(2);
    expect(await vfs.exists(WORKSPACE, 'figures/a')).toBe(false);

    // Recreate the original path so restore has to pick a free suffix.
    await vfs.writeFile(WORKSPACE, 'figures/a/notes.txt', 'different');
    const target = await restoreTrashItem(vfs, WORKSPACE, TRASH, item.id);
    expect(target).toBe('figures/a (1)');
    expect(await vfs.readFileBinary(WORKSPACE, 'figures/a (1)/one.png')).toEqual(new Uint8Array([1, 2, 3]));
    expect(await vfs.readFile(WORKSPACE, 'figures/a (1)/notes.txt')).toBe('hello');
    expect(await vfs.readFile(WORKSPACE, 'figures/a/notes.txt')).toBe('different');
  });

  it('empties the trash and keeps projects isolated', async () => {
    const vfs = new MemoryVfs();
    const otherTrash = getTrashRoot('proj-2');
    await vfs.writeFile(WORKSPACE, 'x.txt', 'x');
    await vfs.writeFile('/ergalics-projects/proj-2', 'y.txt', 'y');
    await trashEntry(vfs, WORKSPACE, TRASH, { name: 'x.txt', path: 'x.txt', isDir: false, size: 1 });
    await trashEntry(vfs, '/ergalics-projects/proj-2', otherTrash, { name: 'y.txt', path: 'y.txt', isDir: false, size: 1 });

    await emptyTrash(vfs, TRASH);
    expect(await listTrash(vfs, TRASH)).toHaveLength(0);
    expect(await listTrash(vfs, otherTrash)).toHaveLength(1);
  });
});
