import { describe, it, expect } from 'vitest';
import {
  CLEAN_STATS_CHART_EXPORT_PIPELINE,
  EXAMPLE_PIPELINE_REGISTRY,
  FIELD_SOLVE_CHART_EXPORT_PIPELINE,
} from '@/core/pipeline/examples';
import { executePipeline } from '@/core/pipeline/engine';
import {
  addPipelineStep,
  canConnectPipelinePorts,
  removePipelineStep,
} from '@/core/pipeline/edit';
import {
  flowGraphToPipeline,
  pipelineBlockMeta,
  pipelineToFlowGraph,
} from '@/editor/flow/pipelineAdapter';
import { compile } from '@/blocks/compiler';
import { createBlockRegistry } from '@/blocks/registry';
import type { BlockGraph } from '@/types/block';

describe('Flow canvas <-> pipeline adapter', () => {
  it('round-trips both reference chains with identical execution fingerprints', async () => {
    for (const spec of [CLEAN_STATS_CHART_EXPORT_PIPELINE, FIELD_SOLVE_CHART_EXPORT_PIPELINE]) {
      const graph = pipelineToFlowGraph(spec, EXAMPLE_PIPELINE_REGISTRY);
      const back = flowGraphToPipeline(graph, EXAMPLE_PIPELINE_REGISTRY);
      expect(back.rejected).toEqual([]);
      expect(back.spec.steps).toEqual(spec.steps);
      expect(back.spec.edges).toEqual(spec.edges);
      const a = await executePipeline(spec, EXAMPLE_PIPELINE_REGISTRY);
      const b = await executePipeline(back.spec, EXAMPLE_PIPELINE_REGISTRY);
      expect(b.ok).toBe(a.ok);
      expect(b.fingerprint).toBe(a.fingerprint);
    }
  });

  it('derives ArtifactKind port contracts on Flow block metadata', () => {
    const meta = pipelineBlockMeta('pearson-test', EXAMPLE_PIPELINE_REGISTRY)!;
    expect(meta.id).toBe('pipeline.pearson-test');
    expect(meta.inputs[0]?.artifactKind).toBe('table');
    expect(meta.outputs.find((p) => p.id === 'model')?.artifactKind).toBe('model');
  });

  it('rejects non-pipeline blocks, invalid edges and cycles on conversion', () => {
    const graph = pipelineToFlowGraph(CLEAN_STATS_CHART_EXPORT_PIPELINE, EXAMPLE_PIPELINE_REGISTRY);
    graph.instances.push({
      id: 'foreign', blockId: 'source.load_csv', position: { x: 0, y: 0 }, params: {},
    });
    graph.connections.push({
      id: 'bad', from: { nodeId: 'clean', portId: 'clean' }, to: { nodeId: 'foreign', portId: 'in' },
    });
    graph.connections.push({
      id: 'cycle', from: { nodeId: 'clean', portId: 'clean' }, to: { nodeId: 'clean', portId: 'raw' },
    });
    const back = flowGraphToPipeline(graph, EXAMPLE_PIPELINE_REGISTRY);
    expect(back.spec.steps).toHaveLength(CLEAN_STATS_CHART_EXPORT_PIPELINE.steps.length);
    expect(back.spec.edges).toHaveLength(CLEAN_STATS_CHART_EXPORT_PIPELINE.edges.length);
    expect(back.rejected).toEqual([{
      from: { step: 'clean', port: 'clean' },
      to: { step: 'clean', port: 'raw' },
      reason: 'Self-loop',
    }]);
  });

  it('reports artifact kind mismatches in the Flow compiler', () => {
    const registry = createBlockRegistry();
    for (const executorId of Object.keys(EXAMPLE_PIPELINE_REGISTRY)) {
      const meta = pipelineBlockMeta(executorId, EXAMPLE_PIPELINE_REGISTRY);
      if (meta) registry.register(meta);
    }
    const graph: BlockGraph = {
      id: 'test',
      instances: [
        { id: 'clean', blockId: 'pipeline.clean-table', position: { x: 0, y: 0 }, params: {} },
        { id: 'solve', blockId: 'pipeline.poisson-solve', position: { x: 200, y: 0 }, params: {} },
      ],
      connections: [{
        id: 'c1',
        from: { nodeId: 'clean', portId: 'clean' },
        to: { nodeId: 'solve', portId: 'grid' },
      }],
    };
    const result = compile(graph, registry);
    expect(result.diagnostics.some((d) => d.code === 'artifact_kind_mismatch')).toBe(true);
  });
});

describe('pure pipeline edit helpers', () => {
  it('adds unique step ids and cascades removal to incident edges', () => {
    const base = CLEAN_STATS_CHART_EXPORT_PIPELINE;
    const added = addPipelineStep(base, 'clean-table', EXAMPLE_PIPELINE_REGISTRY);
    expect(added.stepId).toBe('clean-table');
    const again = addPipelineStep(added.spec, 'clean-table', EXAMPLE_PIPELINE_REGISTRY);
    expect(again.stepId).toBe('clean-table_2');
    const removed = removePipelineStep(added.spec, 'test');
    expect(removed.steps.some((s) => s.id === 'test')).toBe(false);
    expect(removed.edges.some((e) => e.from.step === 'test' || e.to.step === 'test')).toBe(false);
  });

  it('enforces kind, bound-input and cycle rules', () => {
    const base = CLEAN_STATS_CHART_EXPORT_PIPELINE;
    expect(canConnectPipelinePorts(
      base,
      { step: 'clean', port: 'clean' },
      { step: 'test', port: 'data' },
      EXAMPLE_PIPELINE_REGISTRY,
    ).reason).toBe('duplicate');
    expect(canConnectPipelinePorts(
      base,
      { step: 'clean', port: 'clean' },
      { step: 'clean', port: 'raw' },
      EXAMPLE_PIPELINE_REGISTRY,
    ).reason).toBe('cycle');
    const added = addPipelineStep(base, 'clean-table', EXAMPLE_PIPELINE_REGISTRY).spec;
    expect(canConnectPipelinePorts(
      added,
      { step: 'clean-table', port: 'clean' },
      { step: 'chart', port: 'data' },
      EXAMPLE_PIPELINE_REGISTRY,
    ).reason).toBe('bound-input');
    expect(canConnectPipelinePorts(
      base,
      { step: 'test', port: 'model' },
      { step: 'chart', port: 'data' },
      EXAMPLE_PIPELINE_REGISTRY,
    ).reason).toBe('kind-mismatch');
  });
});
