import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryVfs, setVfs } from '@/core/vfs';
import { useAppStore } from '@/stores/appStore';
import { useProjectStore } from '@/stores/projectStore';
import type { Project } from '@/types/project';
import { CLEAN_STATS_CHART_EXPORT_PIPELINE, EXAMPLE_PIPELINE_REGISTRY } from '@/core/pipeline/examples';
import { executePipeline } from '@/core/pipeline/engine';
import { SAMPLE_XY_TABLE, tableToSourceArtifact } from '@/core/pipeline/sources';
import {
  exportPipelineRunToWorkspace,
  listWorkspacePipelineSpecs,
  loadWorkspacePipelineSpec,
  saveWorkspacePipelineSpec,
} from '@/core/pipeline/workspace';

const project = { id: 'pipeline-ws-test' } as unknown as Project;

describe('pipeline workspace integration', () => {
  beforeEach(() => {
    setVfs(new MemoryVfs());
    useProjectStore.setState({ project });
  });

  it('saves, lists and reloads a spec through the workspace VFS', async () => {
    const before = useAppStore.getState().fileOpsVersion;
    const path = await saveWorkspacePipelineSpec(project, CLEAN_STATS_CHART_EXPORT_PIPELINE);
    expect(path).toMatch(/^runs\/.+\.pipeline\.json$/);
    expect(useAppStore.getState().fileOpsVersion).toBe(before + 1);

    const listed = await listWorkspacePipelineSpecs(project);
    expect(listed.map((s) => s.path)).toContain(path);

    const loaded = await loadWorkspacePipelineSpec(path);
    expect(loaded).toEqual(CLEAN_STATS_CHART_EXPORT_PIPELINE);
  });

  it('exports every output artifact of a run into results/', async () => {
    const run = await executePipeline(
      CLEAN_STATS_CHART_EXPORT_PIPELINE,
      EXAMPLE_PIPELINE_REGISTRY,
      { 'clean.raw': tableToSourceArtifact(SAMPLE_XY_TABLE) },
    );
    expect(run.ok).toBe(true);
    const paths = await exportPipelineRunToWorkspace(project, CLEAN_STATS_CHART_EXPORT_PIPELINE, run);
    expect(paths).toHaveLength(Object.keys(run.outputs).length);
    expect(paths.every((p) => p.startsWith('results/'))).toBe(true);
  });
});
