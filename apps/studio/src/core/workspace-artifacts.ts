// ==========================================================================
// Ergalics Studio — save lab artifacts into the project workspace
//
// 科研模块（labs）产出的图表 / 清洗数据 / 统计结果等工件的统一入库入口：
// 写入项目工作区（git-free Vfs）的标准骨架目录（figures/ data/ runs/，
// SKEL §3.1），重名自动追加序号，成功后 bumpFileOps 让侧栏文件
// 资源管理器刷新。不涉及 git。
// ==========================================================================

import { getProjectRepoPath } from '@/stores/projectStore';
import { useAppStore } from '@/stores/appStore';
import { getVfs } from './vfs';
import { joinVfsPath as joinPath } from './vfs/path';
import type { Project } from '@/types/project';

/**
 * Make a user-facing title safe for use as a file-name stem.
 *
 * `\w` is ASCII-only, so a pure-Chinese title was previously reduced to "-"
 * (`figures/-.svg`). Unicode letters/digits are valid in VFS paths and in
 * every modern filesystem, so keep them; collapse whitespace/punctuation to
 * a single hyphen and trim the edges. Callers append their own extension.
 */
export function safeArtifactStem(name: string, fallback = 'figure'): string {
  const stem = name
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/^[._-]+|[._-]+$/g, '');
  return stem || fallback;
}

/** Skeleton dirs of the project template; '' = repo root (e.g. repro.lock). */
export type ArtifactDir =
  | 'figures'
  | 'data'
  | 'runs'
  | 'results'
  | 'study'
  | 'manuscript'
  | 'code'
  | '';

/** Pick `name`, or `name (2)`, `(3)`, … when the target already exists. */
async function uniqueName(
  rootPath: string,
  dir: string,
  name: string,
): Promise<string> {
  const vfs = getVfs();
  let names: Set<string>;
  try {
    const entries = await vfs.readDir(rootPath, dir);
    names = new Set(entries.map((e) => e.name));
  } catch {
    names = new Set();
  }
  if (!names.has(name)) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 2; ; i += 1) {
    const cand = `${stem} (${i})${ext}`;
    if (!names.has(cand)) return cand;
  }
}

async function saveArtifact(
  project: Project,
  dir: ArtifactDir,
  filename: string,
  write: (rootPath: string, path: string) => Promise<void>,
): Promise<string> {
  const rootPath = getProjectRepoPath(project);
  const finalName = await uniqueName(rootPath, dir, filename);
  const path = joinPath(dir, finalName);
  await write(rootPath, path);
  useAppStore.getState().bumpFileOps(); // refresh the sidebar explorer
  return path;
}

/** Save UTF-8 text (SVG chart, CSV, JSON snapshot, …) into a skeleton dir. */
export function saveTextArtifact(
  project: Project,
  dir: ArtifactDir,
  filename: string,
  content: string,
): Promise<string> {
  return saveArtifact(project, dir, filename, (rootPath, path) =>
    getVfs().writeFile(rootPath, path, content),
  );
}

/** Save binary data (PNG snapshot, PDF, …) into a skeleton dir. */
export function saveBinaryArtifact(
  project: Project,
  dir: ArtifactDir,
  filename: string,
  data: Uint8Array,
): Promise<string> {
  return saveArtifact(project, dir, filename, (rootPath, path) =>
    getVfs().writeFileBinary(rootPath, path, data),
  );
}
