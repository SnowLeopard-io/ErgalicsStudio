// ==========================================================================
// Ergalics Studio — per-project recycle bin (VFS-backed)
//
// Deletions from the workspace file explorer move their bytes into a separate
// per-project VFS root (/ergalics-trash/<projectId>) so the trash never shows
// up in the project tree, git status, or workspace snapshots. Items can be
// restored to their original path or permanently purged.
// ==========================================================================

import type { Vfs, VfsEntry } from './vfs';
import { joinVfsPath } from './vfs/path';

export interface TrashItem {
  id: string;
  name: string;
  /** Original workspace-relative path (file or directory). */
  originPath: string;
  isDir: boolean;
  size: number;
  deletedAt: number;
  /** Trash-root-relative paths of stored files (flat list). */
  files: string[];
}

interface TrashIndex {
  version: 1;
  items: TrashItem[];
}

const INDEX = 'index.json';
const MAX_ITEMS = 100;

/** Trash root is isolated from the project workspace by project id. */
export function getTrashRoot(projectId: string): string {
  return `/ergalics-trash/${projectId}`;
}

async function readIndex(vfs: Vfs, root: string): Promise<TrashIndex> {
  try {
    const raw = await vfs.readFile(root, INDEX);
    const parsed = JSON.parse(raw) as Partial<TrashIndex>;
    if (parsed?.version === 1 && Array.isArray(parsed.items)) {
      return {
        version: 1,
        items: parsed.items.filter((i): i is TrashItem =>
          typeof i?.id === 'string' && typeof i?.originPath === 'string' && Array.isArray(i?.files)),
      };
    }
  } catch {
    /* fresh bin */
  }
  return { version: 1, items: [] };
}

function writeIndex(vfs: Vfs, root: string, index: TrashIndex): Promise<void> {
  return vfs.writeFile(root, INDEX, JSON.stringify(index, null, 2));
}

function itemDir(id: string): string {
  return `items/${id}`;
}

function removeDirQuietly(vfs: Vfs, root: string, dir: string): Promise<void> {
  return vfs.deleteEntry(root, dir, true).catch(() => undefined);
}

async function collectFiles(
  vfs: Vfs,
  workspaceRoot: string,
  entry: VfsEntry,
  prefix: string,
  out: Array<{ rel: string; bytes: Uint8Array }>,
): Promise<void> {
  if (!entry.isDir) {
    out.push({ rel: prefix, bytes: await vfs.readFileBinary(workspaceRoot, entry.path) });
    return;
  }
  const children = await vfs.readDir(workspaceRoot, entry.path);
  for (const child of children) {
    await collectFiles(vfs, workspaceRoot, child, joinVfsPath(prefix, child.name), out);
  }
}

/** Copy `entry` (and all descendants, if a directory) into the trash, prune
 *  the oldest items beyond the cap, then delete the original. */
export async function trashEntry(
  vfs: Vfs,
  workspaceRoot: string,
  trashRoot: string,
  entry: VfsEntry,
): Promise<TrashItem> {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const collected: Array<{ rel: string; bytes: Uint8Array }> = [];
  await collectFiles(vfs, workspaceRoot, entry, entry.name, collected);

  const stored: string[] = [];
  let size = 0;
  for (const file of collected) {
    const target = `${itemDir(id)}/${file.rel}`;
    await vfs.writeFileBinary(trashRoot, target, file.bytes);
    stored.push(target);
    size += file.bytes.byteLength;
  }

  const item: TrashItem = {
    id,
    name: entry.name,
    originPath: entry.path,
    isDir: entry.isDir,
    size,
    deletedAt: Date.now(),
    files: stored,
  };
  const index = await readIndex(vfs, trashRoot);
  index.items.unshift(item);
  const evicted = index.items.splice(MAX_ITEMS);
  await writeIndex(vfs, trashRoot, index);

  for (const old of evicted) {
    await removeDirQuietly(vfs, trashRoot, itemDir(old.id));
  }
  await vfs.deleteEntry(workspaceRoot, entry.path, entry.isDir);
  return item;
}

export function listTrash(vfs: Vfs, trashRoot: string): Promise<TrashItem[]> {
  return readIndex(vfs, trashRoot).then((idx) => idx.items);
}

/** Pick a non-colliding restore path when the original still exists. */
async function restorePath(origin: string, exists: (path: string) => Promise<boolean>): Promise<string> {
  if (!(await exists(origin))) return origin;
  const slash = origin.lastIndexOf('/');
  const dir = slash >= 0 ? origin.slice(0, slash) : '';
  const base = slash >= 0 ? origin.slice(slash + 1) : origin;
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : '';
  for (let n = 1; n < 100; n += 1) {
    const candidate = joinVfsPath(dir, `${stem} (${n})${ext}`);
    if (!(await exists(candidate))) return candidate;
  }
  return joinVfsPath(dir, `${stem} (restored)${ext}`);
}

/** Restore a trashed item into the workspace. Returns the actual target path. */
export async function restoreTrashItem(
  vfs: Vfs,
  workspaceRoot: string,
  trashRoot: string,
  id: string,
): Promise<string> {
  const index = await readIndex(vfs, trashRoot);
  const i = index.items.findIndex((item) => item.id === id);
  if (i < 0) throw new Error('Trash item not found');
  const item = index.items[i]!;
  const exists = (path: string) => vfs.exists(workspaceRoot, path);
  const target = await restorePath(item.originPath, exists);
  const prefix = `${itemDir(id)}/${item.name}`;
  for (const stored of item.files) {
    const rel = stored === prefix
      ? ''
      : stored.startsWith(`${prefix}/`) ? stored.slice(prefix.length + 1) : item.name;
    const bytes = await vfs.readFileBinary(trashRoot, stored);
    await vfs.writeFileBinary(workspaceRoot, rel ? joinVfsPath(target, rel) : target, bytes);
  }
  index.items.splice(i, 1);
  await writeIndex(vfs, trashRoot, index);
  await removeDirQuietly(vfs, trashRoot, itemDir(id));
  return target;
}

/** Permanently delete one item from the trash. */
export async function purgeTrashItem(
  vfs: Vfs,
  trashRoot: string,
  id: string,
): Promise<void> {
  const index = await readIndex(vfs, trashRoot);
  await writeIndex(vfs, trashRoot, {
    ...index,
    items: index.items.filter((item) => item.id !== id),
  });
  await removeDirQuietly(vfs, trashRoot, itemDir(id));
}

/** Permanently delete every item in the trash. */
export async function emptyTrash(vfs: Vfs, trashRoot: string): Promise<void> {
  const index = await readIndex(vfs, trashRoot);
  for (const item of index.items) {
    await removeDirQuietly(vfs, trashRoot, itemDir(item.id));
  }
  await writeIndex(vfs, trashRoot, { version: 1, items: [] });
}

/** Format a byte count for the trash panel. */
export function formatTrashSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
