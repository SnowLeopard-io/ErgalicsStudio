// ==========================================================================
// Ergalics Studio — standalone visual pipeline workbench (/studio/pipeline)
//
// Uses the existing Flow block canvas as the drag-and-drop editor for
// ResearchArtifact pipelines, while core/pipeline remains the execution and
// provenance authority. The canvas starts empty; examples are loaded only
// through an explicit picker. The active canvas draft is autosaved per
// project, and the node parameter inspector lives in the global right panel.
// ==========================================================================

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { Button, Dropdown, type MenuItemDef } from '@ergalics/ui';
import { NODE_WIDTH } from '@/components/blocks/geometry';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { useSurfaceChrome } from '@/stores/surfaceChromeStore';
import { t, td, useLocale, useT } from '@/i18n';
import { ToolShell } from '@/components/ToolShell';
import { ResearchPageHead } from '@/pages/research/ResearchPageHead';
import { BlockPalette } from '@/components/blocks/BlockPalette';
import { BlockCanvas } from '@/components/blocks/BlockCanvas';
import { ParamEditor } from '@/components/blocks/ParamEditor';
import { GraphStoreProvider } from '@/components/blocks/graphStore';
import { createBlockGraphStore } from '@/stores/blockStore';
import { DataFilePickerModal } from '@/components/DataFilePickerModal';
import { useAppStore } from '@/stores/appStore';
import { useProjectStore } from '@/stores/projectStore';
import { executePipeline, validatePipeline } from '@/core/pipeline/engine';
import { executePipelineWithBackend } from '@/core/pipeline/nativeExecution';
import { backendLabel, getRuntimeConfig, setRuntimeConfig, type BackendPreference, type ComputeBackend } from '@/core/runtimeRouter';
import { EXAMPLE_PIPELINE_REGISTRY } from '@/core/pipeline/examples';
import { PIPELINE_EXAMPLES, type PipelineExample } from '@/core/pipeline/modules';
import { exportPipelineFigures } from '@/core/pipeline/figures';
import { inferSourcePort, inferSweepTarget } from '@/core/pipeline/wiring';
import { loadPipelineSession, savePipelineSession } from '@/core/pipeline/session';
import {
  exportPipelineRunToWorkspace,
  saveWorkspacePipelineSpec,
} from '@/core/pipeline/workspace';
import {
  flowGraphToPipeline,
  pipelineToFlowGraph,
  registerPipelineBlocks,
} from '@/editor/flow/pipelineAdapter';
import type { BlockGraphState } from '@/types/block';
import type { PipelineRunResult, PipelineSpec, PipelineSweepPoint } from '@/core/pipeline/types';
import {
  PipelineRunView,
  PipelineSpecPickerModal,
  PipelineSweepView,
  buildSourceArtifact,
  localizePipelineMessage,
  type LastRun,
} from './pipelineShared';

registerPipelineBlocks(EXAMPLE_PIPELINE_REGISTRY);

const EMPTY_GRAPH: BlockGraphState = {
  instances: [],
  connections: [],
  viewport: { x: 0, y: 0, zoom: 1 },
};
/** Fit every pipeline node into the live canvas width after hydration / resize. */
function fitPipelineViewport(store: ReturnType<typeof createBlockGraphStore>): void {
  const { instances, canvasSize } = store.getState();
  if (!instances.length || canvasSize.width < 40 || canvasSize.height < 40) return;
  const minX = Math.min(...instances.map((i) => i.position.x));
  const minY = Math.min(...instances.map((i) => i.position.y));
  const maxX = Math.max(...instances.map((i) => i.position.x + NODE_WIDTH));
  const maxY = Math.max(...instances.map((i) => i.position.y + 280));
  const pad = 24;
  const zoom = Math.max(0.25, Math.min(
    1,
    (canvasSize.width - pad * 2) / (maxX - minX),
    (canvasSize.height - pad * 2) / (maxY - minY),
  ));
  store.getState().setViewport({
    x: (canvasSize.width - (maxX - minX) * zoom) / 2 - minX * zoom,
    y: (canvasSize.height - (maxY - minY) * zoom) / 2 - minY * zoom,
    zoom,
  });
}

export default function PipelineWorkbenchPage() {
  const tt = useT();
  const { locale } = useLocale();
  const project = useProjectStore((s) => s.project);
  const projectId = project?.id ?? '';
  const notify = useAppStore((s) => s.notify);
  const setRightPanelOpen = useAppStore((s) => s.setRightPanelOpen);
  const location = useLocation();
  const standalone = location.pathname.startsWith('/studio');
  const pipelineHost = useSurfaceChrome((s) => s.pipelineHost);

  // Isolated graph store: editing here never mutates the global flow-mode DAG.
  const store = useMemo(() => createBlockGraphStore(false), []);
  const [sourceName, setSourceName] = useState('');
  const [flowGraph, setFlowGraph] = useState<BlockGraphState>(EMPTY_GRAPH);
  const [lastRun, setLastRun] = useState<LastRun | null>(null);
  const [runtimePreference, setRuntimePreference] = useState<BackendPreference>(() => getRuntimeConfig().preference);
  const [exportedPaths, setExportedPaths] = useState<string[]>([]);
  const [replayCheck, setReplayCheck] = useState<string | null>(null);
  const [sweep, setSweep] = useState<{ target: NonNullable<ReturnType<typeof inferSweepTarget>>; points: PipelineSweepPoint[] } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dataPickerOpen, setDataPickerOpen] = useState(false);
  const [specPickerOpen, setSpecPickerOpen] = useState(false);
  const [pendingExample, setPendingExample] = useState<PipelineExample | null>(null);
  const [resultsCollapsed, setResultsCollapsed] = useState(false);
  const hydrating = useRef(false);
  const sessionReady = useRef(false);
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { spec, rejected } = useMemo(
    () => flowGraphToPipeline(flowGraph, EXAMPLE_PIPELINE_REGISTRY),
    [flowGraph],
  );
  const validation = useMemo(
    () => validatePipeline(spec, EXAMPLE_PIPELINE_REGISTRY),
    [spec],
  );
  const sourcePort = useMemo(
    () => inferSourcePort(spec, EXAMPLE_PIPELINE_REGISTRY),
    [spec],
  );
  const sweepTarget = useMemo(
    () => inferSweepTarget(spec, EXAMPLE_PIPELINE_REGISTRY),
    [spec],
  );

  // Embedded mode: the node inspector lives in the global right sidebar.
  useEffect(() => {
    if (!standalone) setRightPanelOpen(true);
  }, [standalone, setRightPanelOpen]);

  // Restore this project's canvas draft before enabling autosave.
  useEffect(() => {
    sessionReady.current = false;
    if (!projectId) {
      hydrating.current = true;
      store.getState().fromJSON(EMPTY_GRAPH);
      hydrating.current = false;
      setFlowGraph(EMPTY_GRAPH);
      setSourceName('');
      setLastRun(null);
      setExportedPaths([]);
      setReplayCheck(null);
      setSweep(null);
      setStatus(null);
      return;
    }
    let cancelled = false;
    void loadPipelineSession(useProjectStore.getState().project!).then((saved) => {
      if (cancelled || useProjectStore.getState().project?.id !== projectId) return;
      hydrating.current = true;
      store.getState().fromJSON(saved?.graph ?? EMPTY_GRAPH);
      hydrating.current = false;
      setFlowGraph(saved?.graph ?? EMPTY_GRAPH);
      setSourceName(saved?.sourceName ?? '');
      setLastRun(null);
      setExportedPaths([]);
      setReplayCheck(null);
      setSweep(null);
      setStatus(null);
      sessionReady.current = true;
    });
    return () => { cancelled = true; };
  }, [projectId, store]);

  // Debounced per-project autosave of node positions, edges and source binding.
  useEffect(() => {
    if (!projectId || !sessionReady.current) return;
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    autosaveTimer.current = setTimeout(() => {
      const current = useProjectStore.getState().project;
      if (!current || current.id !== projectId) return;
      void savePipelineSession(current, store.getState().toJSON(), sourceName).catch(() => undefined);
    }, 400);
    return () => { if (autosaveTimer.current) clearTimeout(autosaveTimer.current); };
  }, [flowGraph, sourceName, projectId, store]);

  useEffect(() => {
    const unsub = store.subscribe((s, prev) => {
      if (!hydrating.current && s.canvasSize !== prev.canvasSize) fitPipelineViewport(store);
      if (hydrating.current || (s.instances === prev.instances && s.connections === prev.connections)) return;
      setFlowGraph(s.toJSON());
      setLastRun(null);
      setExportedPaths([]);
      setReplayCheck(null);
      setSweep(null);
    });
    return unsub;
  }, [store]);

  const execute = async (target: PipelineSpec, autoExport: boolean) => {
    setBusy(true);
    try {
      const sources = await buildSourceArtifact(sourceName, sourcePort, notify);
      const result = await executePipelineWithBackend(target, EXAMPLE_PIPELINE_REGISTRY, sources);
      setLastRun({ spec: target, sources, result });
      if (!result.ok && result.failures[0]) {
        notify('error', tt('workbench.pipelines.failed_at', {
          step: result.failures[0].stepId,
          message: result.failures[0].message,
        }));
      } else if (result.ok && autoExport && project) {
        try {
          const localeKey = locale === 'zh-CN' ? 'zh-CN' : 'en';
          const jsonPaths = await exportPipelineRunToWorkspace(project, target, result);
          const pngPaths = await exportPipelineFigures(project, target, result, { locale: localeKey });
          const paths = [...jsonPaths, ...pngPaths];
          setExportedPaths(paths);
          notify('success', tt('workbench.pipelines.auto_exported', { count: paths.length }));
        } catch (err) {
          notify('error', tt('workbench.pipelines.auto_export_failed', {
            message: err instanceof Error ? err.message : String(err),
          }));
        }
      }
      return result;
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const run = () => {
    setResultsCollapsed(false);
    setReplayCheck(null);
    setSweep(null);
    setExportedPaths([]);
    void execute(spec, true);
  };

  const verifyReplay = async () => {
    if (!lastRun) return;
    const sources = await buildSourceArtifact(sourceName, sourcePort, notify);
    const replay = await executePipeline(lastRun.spec, EXAMPLE_PIPELINE_REGISTRY, sources);
    setReplayCheck(tt(lastRun.result.fingerprint === replay.fingerprint
      ? 'workbench.pipelines.replay_ok'
      : 'workbench.pipelines.replay_diff'));
  };

  const runSweep = async () => {
    if (!sweepTarget) return;
    setBusy(true);
    setResultsCollapsed(false);
    setReplayCheck(null);
    setSweep(null);
    try {
      const { runPipelineSweep } = await import('@/core/pipeline/engine');
      const sources = await buildSourceArtifact(sourceName, sourcePort, notify);
      const points = await runPipelineSweep(spec, EXAMPLE_PIPELINE_REGISTRY, sources, sweepTarget);
      setSweep({ target: sweepTarget, points });
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const saveSpec = async () => {
    if (!project) return;
    try {
      const path = await saveWorkspacePipelineSpec(project, spec);
      notify('success', tt('workbench.pipelines.saved_to', { path }));
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err));
    }
  };

  const clearCanvas = () => {
    hydrating.current = true;
    store.getState().fromJSON(EMPTY_GRAPH);
    hydrating.current = false;
    setFlowGraph(EMPTY_GRAPH);
    setSourceName('');
    setLastRun(null);
    setExportedPaths([]);
    setReplayCheck(null);
    setSweep(null);
    setStatus(null);
  };

  const chooseSpec = (loaded: PipelineSpec) => {
    setResultsCollapsed(false);
    hydrating.current = true;
    store.getState().fromJSON(pipelineToFlowGraph(loaded, EXAMPLE_PIPELINE_REGISTRY));
    hydrating.current = false;
    fitPipelineViewport(store);
    setFlowGraph(store.getState().toJSON());
    setLastRun(null);
    setExportedPaths([]);
    setReplayCheck(null);
    setSweep(null);
    setStatus(tt('workbench.pipelines.loaded', { id: loaded.name ?? loaded.id }));
  };

  const exampleItems: MenuItemDef[] = PIPELINE_EXAMPLES.map((ex) => ({
    key: ex.id,
    label: locale === 'zh-CN' ? ex.title.zh : ex.title.en,
    description: locale === 'zh-CN' ? ex.description.zh : ex.description.en,
    searchText: `${ex.title.zh} ${ex.title.en} ${ex.description.zh} ${ex.description.en}`,
    onClick: () => setPendingExample(ex),
  }));

  const applyExample = (ex: PipelineExample) => {
    setPendingExample(null);
    chooseSpec(ex.spec);
  };

  const dataLabel = !sourcePort
    ? tt('workbench.pipelines.data_none')
    : sourceName
      ? tt('workbench.pipelines.data_chosen', { name: sourceName })
      : tt(sourcePort.requiredRoles.includes('value')
        ? 'workbench.pipelines.data_sample_field'
        : 'workbench.pipelines.data_sample_xy');
  const dataTitle = sourcePort?.requiredRoles.length
    ? tt('workbench.pipelines.data_roles', { roles: sourcePort.requiredRoles.join(', ') })
    : undefined;

  const inspector = <div className="pipe-wb-inspector"><ParamEditor /></div>;

  const nativeResult = lastRun?.result as (PipelineRunResult & { backend?: ComputeBackend; fallbackReason?: string }) | undefined;

  const diagnostics = (
    <div className="pipe-wb-status">
      <span className="pipe-wb-status-count">
        {tt('workbench.pipelines.step_edge_count', { steps: spec.steps.length, edges: spec.edges.length })}
      </span>
      <button
        type="button"
        className="pipe-wb-data-chip"
        title={locale === 'zh-CN' ? '点击切换计算后端（自动 / 原生 / TS）' : 'Click to switch compute backend (auto / native / TS)'}
        onClick={() => {
          const order: BackendPreference[] = ['auto', 'native', 'ts'];
          const next = order[(order.indexOf(runtimePreference) + 1) % order.length]!;
          setRuntimePreference(next);
          setRuntimeConfig({ preference: next });
        }}
      >
        {backendLabel(nativeResult?.backend ?? (runtimePreference === 'ts' ? 'ts' : 'wasm'), locale)}
        {nativeResult?.fallbackReason ? ` · ${locale === 'zh-CN' ? '降级' : 'fallback'}` : ''}
      </button>
      {rejected.length > 0 && (
        <span className="pipe-wb-warn" title={rejected.map((r) => `${r.from.step}.${r.from.port} → ${r.to.step}.${r.to.port}: ${localizePipelineMessage(r.reason, td)}`).join('\n')}>
          {tt('workbench.pipelines.rejected_edges', { count: rejected.length })}
        </span>
      )}
      {validation.failures.length > 0 && spec.steps.length > 0 && (
        <span className="pipe-wb-warn" title={validation.failures.map((f) => `${f.stepId}: ${localizePipelineMessage(f.message, td)}`).join('\n')}>
          {validation.failures.map((f) => localizePipelineMessage(f.message, td)).join(' · ')}
        </span>
      )}
      {status && <span>{status}</span>}
      {replayCheck && <span>{replayCheck}</span>}
      {lastRun && <span className="mono">{t('workbench.pipelines.fingerprint_short', { hash: lastRun.result.fingerprint.slice(0, 16) })}</span>}
    </div>
  );

  return (
    <ToolShell toolId="pipeline">
      <ResearchPageHead toolId="pipeline" />
      <div className="pipe-wb">
        <GraphStoreProvider store={store}>
          <div className="block-workbench pipe-wb-body">
            <div className="block-workbench-left">
              <BlockPalette pipelineOnly />
            </div>
            <div className="block-workbench-center">
              <div className="pipe-wb-canvas-bar">
                <div className="pipe-wb-canvas-bar-group">
                  <Button size="sm" disabled={spec.steps.length === 0} onClick={clearCanvas}>
                    {tt('workbench.pipelines.clear_canvas')}
                  </Button>
                  <Button size="sm" disabled={!project || spec.steps.length === 0} onClick={() => void saveSpec()}>
                    {tt('workbench.pipelines.save_spec')}
                  </Button>
                  <Button size="sm" onClick={() => setSpecPickerOpen(true)}>
                    {tt('workbench.pipelines.open_saved')}
                  </Button>
                  <Button size="sm" onClick={() => setDataPickerOpen(true)}>
                    {tt('workbench.pipelines.select_data')}
                  </Button>
                  <span className={`pipe-wb-data-chip${sourceName ? ' chosen' : ''}`} title={dataTitle}>
                    {dataLabel}
                  </span>
                </div>
                <div className="pipe-wb-canvas-bar-group">
                  <Button size="sm" disabled={busy || !lastRun} onClick={() => void verifyReplay()}>
                    {tt('workbench.pipelines.verify')}
                  </Button>
                  <Button size="sm" disabled={busy || !sweepTarget} onClick={() => void runSweep()}>
                    {tt('workbench.pipelines.sweep')}
                  </Button>
                  <Button size="sm" variant="primary" disabled={busy || validation.failures.length > 0} onClick={run}>
                    {tt('workbench.pipelines.run')}
                  </Button>
                </div>
                <Dropdown
                  align="right"
                  ariaLabel={tt('workbench.pipelines.load_example')}
                  trigger={<span>{tt('workbench.pipelines.load_example')} ▾</span>}
                  triggerClassName="btn btn-sm pipe-wb-example-trigger"
                  panelClassName="pipe-wb-example-menu"
                  items={exampleItems}
                />
              </div>
              <div className="block-workbench-canvas">
                <BlockCanvas />
                {spec.steps.length === 0 && (
                  <div className="pipe-wb-blank-hint">
                    <div className="pipe-wb-blank-card">
                      <div className="pipe-wb-blank-glyph" aria-hidden="true">⌁</div>
                      <div>{tt('workbench.pipelines.blank_hint')}</div>
                    </div>
                  </div>
                )}
              </div>
              {diagnostics}
            </div>
          </div>
          {pipelineHost
            ? createPortal(inspector, pipelineHost)
            : standalone ? <div className="block-workbench-right pipe-wb-inline-panel">{inspector}</div> : null}
        </GraphStoreProvider>

        {(lastRun || sweep) && (
          <div className={`pipe-wb-results${resultsCollapsed ? ' collapsed' : ''}`}>
            <div className="pipe-wb-results-head">
              <span>{tt('workbench.pipelines.results_title')}</span>
              <Button size="xs" variant="ghost" onClick={() => setResultsCollapsed((v) => !v)}>
                {tt(resultsCollapsed ? 'workbench.pipelines.results_expand' : 'workbench.pipelines.results_collapse')}
              </Button>
            </div>
            {!resultsCollapsed && (
              <div className="pipe-wb-results-body">
                {lastRun && (
                  <PipelineRunView result={lastRun.result} replayCheck={replayCheck} exportedPaths={exportedPaths} locale={locale} />
                )}
                {sweep && <PipelineSweepView target={sweep.target} points={sweep.points} />}
              </div>
            )}
          </div>
        )}
      </div>

      <DataFilePickerModal
        open={dataPickerOpen}
        value={sourceName}
        onChoose={setSourceName}
        onClose={() => setDataPickerOpen(false)}
      />
      <PipelineSpecPickerModal
        open={specPickerOpen}
        onChoose={chooseSpec}
        onClose={() => setSpecPickerOpen(false)}
      />
      <ConfirmDialog
        open={Boolean(pendingExample)}
        title={tt('workbench.pipelines.example_confirm_title')}
        message={tt('workbench.pipelines.example_confirm_message')}
        name={pendingExample ? (locale === 'zh-CN' ? pendingExample.title.zh : pendingExample.title.en) : undefined}
        confirmLabel={tt('workbench.pipelines.example_confirm_ok')}
        danger
        onConfirm={() => { if (pendingExample) applyExample(pendingExample); }}
        onClose={() => setPendingExample(null)}
      />
    </ToolShell>
  );
}
