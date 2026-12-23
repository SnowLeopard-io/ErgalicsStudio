// ==========================================================================
// Ergalics Studio — pipeline specs & results in the project workspace
//
// Reuses the workspace artifact entry point (saveTextArtifact) so saved
// pipelines and their exported outputs appear in the sidebar File Explorer
// with the same unique-name and refresh behaviour as every other artifact.
// ==========================================================================

import { getVfs } from '@/core/vfs';
import { joinVfsPath as joinPath } from '@/core/vfs/path';
import { readProjectFile } from '@/core/workspace/project-files';
import { safeArtifactStem, saveTextArtifact, type ArtifactDir } from '@/core/workspace-artifacts';
import { getProjectRepoPath } from '@/stores/projectStore';
import type { Project } from '@/types/project';
import { deserializePipeline, serializePipeline } from './engine';
import type { PipelineRunResult, PipelineSpec } from './types';

/** Workspace directories scanned for saved pipeline specs. */
const SPEC_DIRS: readonly ArtifactDir[] = ['runs', 'results', 'data'];
const SPEC_SUFFIX = '.pipeline.json';

export interface WorkspacePipelineSpec {
  /** Repo-relative path, e.g. `runs/clean-stats.pipeline.json`. */
  path: string;
  name: string;
}

/** List saved `*.pipeline.json` specs in the current project workspace. */
export async function listWorkspacePipelineSpecs(
  project: Project | null,
): Promise<WorkspacePipelineSpec[]> {
  if (!project) return [];
  const vfs = getVfs();
  const rootPath = getProjectRepoPath(project);
  const found: WorkspacePipelineSpec[] = [];
  for (const dir of SPEC_DIRS) {
    let entries;
    try {
      entries = await vfs.readDir(rootPath, dir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDir || !entry.name.endsWith(SPEC_SUFFIX)) continue;
      found.push({ path: joinPath(dir, entry.name), name: entry.name });
    }
  }
  return found;
}

/** Read and validate a pipeline spec saved in the workspace. */
export async function loadWorkspacePipelineSpec(path: string): Promise<PipelineSpec> {
  return deserializePipeline(await readProjectFile(path));
}

/** Save a pipeline spec into `runs/` (unique name, explorer refresh). */
export function saveWorkspacePipelineSpec(
  project: Project,
  spec: PipelineSpec,
): Promise<string> {
  const filename = `${safeArtifactStem(spec.id, 'pipeline')}${SPEC_SUFFIX}`;
  return saveTextArtifact(project, 'runs', filename, serializePipeline(spec));
}

/** Export every output artifact of a successful run as JSON into `results/`. */
export async function exportPipelineRunToWorkspace(
  project: Project,
  spec: PipelineSpec,
  run: PipelineRunResult,
): Promise<string[]> {
  const stem = safeArtifactStem(spec.id, 'pipeline');
  const paths: string[] = [];
  for (const [port, artifact] of Object.entries(run.outputs)) {
    const filename = `${stem}-${safeArtifactStem(port, 'output')}.json`;
    paths.push(await saveTextArtifact(project, 'results', filename, JSON.stringify(artifact, null, 2)));
  }
  return paths;
}
