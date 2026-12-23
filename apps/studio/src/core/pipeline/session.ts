// ==========================================================================
// Ergalics Studio — per-project pipeline editor session persistence
//
// The live canvas draft (node positions, connections, viewport and bound
// data file) is stored in the project's own VFS workspace under a hidden
// file in runs/, following the same convention as the image editor draft.
// Switching projects or reopening the pipeline page restores that project's
// draft without leaking into another one. Explicit "save spec" writes a
// separate named `<id>.pipeline.json` artifact for sharing / reloading.
// ==========================================================================

import { getVfs, type Vfs } from '@/core/vfs';
import { getProjectRepoPath } from '@/stores/projectStore';
import type { Project } from '@/types/project';
import type { BlockGraphState } from '@/types/block';

export const PIPELINE_SESSION_FILE = 'runs/.pipeline-editor-session.json';

export interface PipelineSessionData {
  version: 1;
  graph: BlockGraphState;
  sourceName: string;
  savedAt: number;
}

/** Persisted drafts are external input (older builds / hand-edited JSON). */
function sanitize(raw: unknown): PipelineSessionData | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Partial<PipelineSessionData>;
  if (d.version !== 1 || typeof d.savedAt !== 'number') return null;
  const g = d.graph as Partial<BlockGraphState> | undefined;
  if (!g || !Array.isArray(g.instances) || !Array.isArray(g.connections)) return null;
  const vp = g.viewport;
  const viewport = vp && typeof vp.x === 'number' && typeof vp.y === 'number' && typeof vp.zoom === 'number'
    ? { x: vp.x, y: vp.y, zoom: vp.zoom }
    : { x: 0, y: 0, zoom: 1 };
  return {
    version: 1,
    graph: { instances: g.instances, connections: g.connections, viewport },
    sourceName: typeof d.sourceName === 'string' ? d.sourceName : '',
    savedAt: d.savedAt,
  };
}

/** Autosave the active project's canvas draft. */
export async function savePipelineSession(
  project: Project,
  graph: BlockGraphState,
  sourceName: string,
  vfs: Vfs = getVfs(),
): Promise<void> {
  const data: PipelineSessionData = {
    version: 1,
    graph,
    sourceName,
    savedAt: Date.now(),
  };
  await vfs.writeFile(getProjectRepoPath(project), PIPELINE_SESSION_FILE, JSON.stringify(data));
}

/** Load the active project's canvas draft, or null when none / corrupt. */
export async function loadPipelineSession(
  project: Project,
  vfs: Vfs = getVfs(),
): Promise<PipelineSessionData | null> {
  try {
    const text = await vfs.readFile(getProjectRepoPath(project), PIPELINE_SESSION_FILE);
    return sanitize(JSON.parse(text));
  } catch {
    return null;
  }
}
