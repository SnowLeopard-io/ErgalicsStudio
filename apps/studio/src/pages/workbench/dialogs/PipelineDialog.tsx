// ==========================================================================
// Ergalics Studio — cross-plugin pipeline runner dialog
//
// Exposes core/pipeline in the workbench using the shared file surfaces:
// DataFilePickField / DataFilePickerModal for data sources, the VFS workspace
// (via saveTextArtifact / saveBinaryArtifact) for specs, result JSON and chart
// PNGs, and FilePickerPanel for loading saved pipeline specs.
// The active spec is the single source of truth for its source port, live
// parameters, sweep target and replay/export inputs.
// ==========================================================================

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Button, Checkbox, Input, Select } from '@ergalics/ui';
import { t, useLocale, useT } from '@/i18n';
import { Modal } from '@/components/Modal';
import { DataFilePickField, DataFilePickerModal } from '@/components/DataFilePickerModal';
import { FilesManagerModal } from '@/components/FilesManagerModal';
import { FilePickerPanel, type FilePickerColumn } from '@/components/FilePicker';
import { useAppStore } from '@/stores/appStore';
import { useProjectStore } from '@/stores/projectStore';
import { resolveDataFile } from '@/core/dataFiles';
import { downloadBlob } from '@/core/download';
import {
  deserializePipeline,
  executePipeline,
  runPipelineSweep,
  serializePipeline,
} from '@/core/pipeline/engine';
import {
  CLEAN_STATS_CHART_EXPORT_PIPELINE,
  EXAMPLE_PIPELINE_REGISTRY,
  FIELD_SOLVE_CHART_EXPORT_PIPELINE,
} from '@/core/pipeline/examples';
import { exportPipelineFigures } from '@/core/pipeline/figures';
import {
  SAMPLE_FIELD_TABLE,
  SAMPLE_XY_TABLE,
  parseCsvToTable,
  tableToSourceArtifact,
} from '@/core/pipeline/sources';
import type {
  PipelineRunResult,
  PipelineSpec,
  PipelineSweep,
  PipelineSweepPoint,
} from '@/core/pipeline/types';
import {
  inferSourcePort,
  inferSweepTarget,
  type PipelineSourcePort,
} from '@/core/pipeline/wiring';
import {
  exportPipelineRunToWorkspace,
  listWorkspacePipelineSpecs,
  loadWorkspacePipelineSpec,
  saveWorkspacePipelineSpec,
  type WorkspacePipelineSpec,
} from '@/core/pipeline/workspace';
import type { ResearchArtifact } from '@ergalics/plugin-sdk/types';
import { PipelineGraphView } from './PipelineGraphView';

interface PipelineDialogProps {
  open: boolean;
  onClose: () => void;
}

type ChainId = 'clean-stats-chart-export' | 'field-solve-chart-export';

interface LastRun {
  spec: PipelineSpec;
  sources: Record<string, ResearchArtifact>;
  result: PipelineRunResult;
}

const CHAINS: Record<ChainId, PipelineSpec> = {
  'clean-stats-chart-export': CLEAN_STATS_CHART_EXPORT_PIPELINE,
  'field-solve-chart-export': FIELD_SOLVE_CHART_EXPORT_PIPELINE,
};

const CHAIN_LABELS = {
  'clean-stats-chart-export': 'workbench.pipelines.chain_clean',
  'field-solve-chart-export': 'workbench.pipelines.chain_field',
} as const satisfies Record<ChainId, string>;

const box: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
  padding: '12px 0',
  borderBottom: '1px solid var(--color-border)',
};
const row: CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' };
const label: CSSProperties = { color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)', minWidth: 92 };
const hint: CSSProperties = { color: 'var(--color-text-tertiary)', fontSize: 'var(--font-size-xs)' };
const mono: CSSProperties = {
  fontFamily: 'var(--font-mono)',
  fontSize: 'var(--font-size-xs)',
  color: 'var(--color-text-secondary)',
  wordBreak: 'break-all',
};

/** Apply the dialog's live parameter overrides to a built-in chain spec. */
function withParams(spec: PipelineSpec, params: { dropInvalid: boolean; iterations: number; gridSize: number }): PipelineSpec {
  return {
    ...spec,
    steps: spec.steps.map((s) => {
      if (s.executorId === 'clean-table') return { ...s, params: { ...s.params, dropInvalid: params.dropInvalid ? 1 : 0 } };
      if (s.executorId === 'field-from-table') return { ...s, params: { ...s.params, size: params.gridSize } };
      if (s.executorId === 'poisson-solve') return { ...s, params: { ...s.params, iterations: params.iterations } };
      return s;
    }),
  };
}

/** Load a saved spec from the workspace, or a local JSON file. */
function PipelineSpecPickerModal({
  open,
  onChoose,
  onClose,
}: {
  open: boolean;
  onChoose: (spec: PipelineSpec) => void;
  onClose: () => void;
}) {
  const tt = useT();
  const project = useProjectStore((s) => s.project);
  const notify = useAppStore((s) => s.notify);
  const inputRef = useRef<HTMLInputElement>(null);
  const [specs, setSpecs] = useState<WorkspacePipelineSpec[]>([]);

  useEffect(() => {
    if (open) void listWorkspacePipelineSpecs(project).then(setSpecs);
  }, [open, project]);

  const load = async (read: () => Promise<PipelineSpec>) => {
    try {
      onChoose(await read());
      onClose();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err));
    }
  };

  const columns: FilePickerColumn[] = [
    {
      key: 'workspace',
      title: tt('workbench.pipelines.workspace_specs'),
      items: specs.map((s) => ({ id: s.path, name: s.name, title: s.path })),
      empty: tt('workbench.pipelines.empty_specs'),
    },
    {
      key: 'local',
      title: tt('workbench.pipelines.local_spec'),
      items: [{
        id: 'browse',
        name: tt('workbench.pipelines.browse_local'),
        icon: '▾',
        // readonly keeps the row out of onChoose (which loads workspace paths);
        // only the inline button opens the native file dialog.
        readonly: true,
        actions: (
          <Button size="sm" onClick={() => inputRef.current?.click()}>
            {tt('workbench.pipelines.load_spec')}
          </Button>
        ),
      }],
      empty: '',
    },
  ];

  return (
    <FilesManagerModal
      open={open}
      title={tt('workbench.pipelines.load_spec')}
      onClose={onClose}
      bodyClassName="project-files"
    >
      <FilePickerPanel
        columns={columns}
        onChoose={(item) => {
          if (item.id === 'browse') return;
          void load(() => loadWorkspacePipelineSpec(item.id));
        }}
      />
      <input
        ref={inputRef}
        type="file"
        accept=".json"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void load(async () => deserializePipeline(await file.text()));
          e.target.value = '';
        }}
      />
    </FilesManagerModal>
  );
}

/** Read-only run summary: verdict, determinism check, failures and artifacts. */
function PipelineRunView({
  result,
  replayCheck,
  exportedPaths,
  locale,
}: {
  result: PipelineRunResult;
  replayCheck: string | null;
  exportedPaths: string[];
  locale: string;
}) {
  const tt = useT();
  return (
    <div style={box}>
      <div style={row}>
        <strong style={{ color: result.ok ? 'var(--color-success)' : 'var(--color-error)' }}>
          {tt(result.ok ? 'workbench.pipelines.pass' : 'workbench.pipelines.fail')}
        </strong>
        <span style={label}>{tt('workbench.pipelines.fingerprint')}</span>
        <code style={mono}>{result.fingerprint}</code>
        <span style={{ color: 'var(--color-text-tertiary)', fontSize: 'var(--font-size-xs)' }}>
          {result.durationMs} ms
        </span>
      </div>
      {replayCheck && <div style={{ color: 'var(--color-success)', fontSize: 'var(--font-size-sm)' }}>{replayCheck}</div>}
      {result.failures.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--color-error)', fontSize: 'var(--font-size-sm)' }}>
          {result.failures.map((f, i) => (
            <li key={i}>
              <code>{f.stepId}{f.port ? `.${f.port}` : ''}</code> [{f.phase}] {f.message}
              {f.reasons?.map((r, j) => <div key={j} style={{ paddingLeft: 12 }}>{locale === 'zh-CN' ? r.zh : r.en}</div>)}
            </li>
          ))}
        </ul>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 8 }}>
        {Object.entries(result.outputs).map(([key, artifact]) => (
          <div key={key} style={{
            padding: 8,
            borderRadius: 'var(--radius-sm)',
            background: 'var(--color-bg-secondary)',
            border: '1px solid var(--color-border)',
          }}>
            <div style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600 }}>{key}</div>
            <div style={{ ...mono, marginTop: 4 }}>
              {artifact.kind} · {artifact.title?.[locale === 'zh-CN' ? 'zh' : 'en'] ?? artifact.provenance.producerId}
            </div>
          </div>
        ))}
      </div>
      {exportedPaths.length > 0 && (
        <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-success)' }}>
          <strong>{tt('workbench.pipelines.exported_files')}</strong>
          {exportedPaths.map((p) => <div key={p} style={mono}>{p}</div>)}
        </div>
      )}
    </div>
  );
}

/** Parameter sweep result table. */
function PipelineSweepView({
  target,
  points,
}: {
  target: PipelineSweep;
  points: PipelineSweepPoint[];
}) {
  const tt = useT();
  return (
    <div style={box}>
      <strong style={{ fontSize: 'var(--font-size-sm)' }}>
        {tt('workbench.pipelines.sweep_target', { step: target.stepId, param: target.param })}
      </strong>
      {points.map((p) => (
        <div key={String(p.value)} style={row}>
          <code style={{ minWidth: 60 }}>{String(p.value)}</code>
          <span style={{ color: p.ok ? 'var(--color-success)' : 'var(--color-error)' }}>
            {p.ok ? 'OK' : p.failures[0]?.message}
          </span>
          <code style={mono}>{p.fingerprint.slice(0, 24)}…</code>
        </div>
      ))}
    </div>
  );
}

/** Build the source artifact bound to a spec's inferred table input port. */
async function buildSourceArtifact(
  sourceName: string,
  sourcePort: PipelineSourcePort | null,
  notify: (kind: 'error', message: string) => void,
): Promise<Record<string, ResearchArtifact>> {
  if (!sourcePort) return {};
  const sample = sourcePort.requiredRoles.includes('value') ? SAMPLE_FIELD_TABLE : SAMPLE_XY_TABLE;
  let table = sample;
  if (sourceName) {
    const text = await resolveDataFile(sourceName);
    if (text === undefined) {
      notify('error', t('workbench.files.load_failed', { reason: sourceName }));
      return {};
    }
    table = parseCsvToTable(text);
  }
  return { [sourcePort.key]: tableToSourceArtifact(table, sourceName || 'sample_table') };
}

export function PipelineDialog({ open, onClose }: PipelineDialogProps) {
  const tt = useT();
  const { locale } = useLocale();
  const project = useProjectStore((s) => s.project);
  const notify = useAppStore((s) => s.notify);

  const [chainId, setChainId] = useState<ChainId>('clean-stats-chart-export');
  const [sourceName, setSourceName] = useState('');
  const [dropInvalid, setDropInvalid] = useState(true);
  const [iterations, setIterations] = useState(30);
  const [gridSize, setGridSize] = useState(12);
  const [loadedSpec, setLoadedSpec] = useState<PipelineSpec | null>(null);
  const [lastRun, setLastRun] = useState<LastRun | null>(null);
  const [exportedPaths, setExportedPaths] = useState<string[]>([]);
  const [replayCheck, setReplayCheck] = useState<string | null>(null);
  const [sweep, setSweep] = useState<{ target: PipelineSweep; points: PipelineSweepPoint[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dataPickerOpen, setDataPickerOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [specPickerOpen, setSpecPickerOpen] = useState(false);
  const [showGraph, setShowGraph] = useState(true);
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);

  const activeSpec = useMemo(
    () => loadedSpec ?? withParams(CHAINS[chainId], { dropInvalid, iterations, gridSize }),
    [loadedSpec, chainId, dropInvalid, iterations, gridSize],
  );
  const sourcePort = useMemo(
    () => inferSourcePort(activeSpec, EXAMPLE_PIPELINE_REGISTRY),
    [activeSpec],
  );
  const sweepTarget = useMemo(
    () => inferSweepTarget(activeSpec, EXAMPLE_PIPELINE_REGISTRY),
    [activeSpec],
  );

  const execute = async (
    spec: PipelineSpec,
    sources: Record<string, ResearchArtifact>,
    autoExportFigures = false,
  ): Promise<PipelineRunResult | null> => {
    setBusy(true);
    try {
      const res = await executePipeline(spec, EXAMPLE_PIPELINE_REGISTRY, sources);
      setLastRun({ spec, sources, result: res });
      if (!res.ok && res.failures[0]) {
        notify('error', tt('workbench.pipelines.failed_at', {
          step: res.failures[0].stepId,
          message: res.failures[0].message,
        }));
      } else if (res.ok && autoExportFigures && project) {
        try {
          const localeKey = locale === 'zh-CN' ? 'zh-CN' : 'en';
          const jsonPaths = await exportPipelineRunToWorkspace(project, spec, res);
          const pngPaths = await exportPipelineFigures(project, spec, res, { locale: localeKey });
          const paths = [...jsonPaths, ...pngPaths];
          setExportedPaths(paths);
          notify('success', tt('workbench.pipelines.auto_exported', { count: paths.length }));
        } catch (err) {
          notify('error', tt('workbench.pipelines.auto_export_failed', {
            message: err instanceof Error ? err.message : String(err),
          }));
        }
      }
      return res;
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const run = async () => {
    setReplayCheck(null);
    setSweep(null);
    setExportedPaths([]);
    const spec = activeSpec;
    const sources = await buildSourceArtifact(sourceName, sourcePort, notify);
    return execute(spec, sources, true);
  };

  /** Replay the exact spec + inputs that produced the displayed result. */
  const verifyReplay = async () => {
    if (!lastRun) return;
    const replay = await execute(lastRun.spec, lastRun.sources);
    if (replay) {
      setReplayCheck(tt(lastRun.result.fingerprint === replay.fingerprint
        ? 'workbench.pipelines.replay_ok'
        : 'workbench.pipelines.replay_diff'));
    }
  };

  const runSweep = async () => {
    if (!sweepTarget) return;
    setBusy(true);
    setReplayCheck(null);
    setSweep(null);
    try {
      const spec = activeSpec;
      const sources = await buildSourceArtifact(sourceName, sourcePort, notify);
      const points = await runPipelineSweep(spec, EXAMPLE_PIPELINE_REGISTRY, sources, sweepTarget);
      setSweep({ target: sweepTarget, points });
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const saveSpecToWorkspace = async () => {
    if (!project) return;
    try {
      const path = await saveWorkspacePipelineSpec(project, activeSpec);
      notify('success', tt('workbench.pipelines.saved_to', { path }));
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err));
    }
  };

  const downloadSpec = () => {
    const spec = activeSpec;
    void downloadBlob(`${spec.id}.pipeline.json`, serializePipeline(spec), 'application/json');
  };

  const handleSpecChosen = (spec: PipelineSpec) => {
    setLoadedSpec(spec);
    setSourceName('');
    setLastRun(null);
    setExportedPaths([]);
    setReplayCheck(null);
    setSweep(null);
    notify('success', tt('workbench.pipelines.loaded', { id: spec.id }));
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={tt('workbench.pipelines.title')}
        width={760}
        closeOnEscape={!dataPickerOpen && !manageOpen && !specPickerOpen}
        footer={<Button onClick={onClose}>{t('common.close')}</Button>}
      >
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={box}>
            <div style={row}>
              <span style={label}>{tt('workbench.pipelines.chain')}</span>
              <div style={{ flex: 1, minWidth: 240 }}>
                <Select
                  nativeArrow
                  value={loadedSpec ? 'custom' : chainId}
                  onChange={(e) => {
                    const v = e.target.value as ChainId | 'custom';
                    if (v === 'custom') return;
                    setLoadedSpec(null);
                    setLastRun(null);
    setExportedPaths([]);
                    setReplayCheck(null);
                    setSweep(null);
                    setSourceName('');
                    setChainId(v);
                  }}
                >
                  <option value="clean-stats-chart-export">{tt(CHAIN_LABELS['clean-stats-chart-export'])}</option>
                  <option value="field-solve-chart-export">{tt(CHAIN_LABELS['field-solve-chart-export'])}</option>
                  {loadedSpec && <option value="custom">{loadedSpec.name ?? loadedSpec.id}</option>}
                </Select>
              </div>
            </div>
            <div style={row}>
              <span style={label}>{tt('workbench.pipelines.source')}</span>
              <DataFilePickField
                value={sourceName}
                onChange={(name) => { setSourceName(name); setLastRun(null); setExportedPaths([]); setReplayCheck(null); }}
                placeholderKey="workbench.pipelines.sample"
                onOpenChange={setDataPickerOpen}
              />
              <Button size="sm" onClick={() => setManageOpen(true)}>
                {tt('workbench.pipelines.manage_data')}
              </Button>
            </div>
            {loadedSpec ? (
              <div style={{ ...hint, paddingLeft: 102 }}>
                {tt('workbench.pipelines.custom_hint', { id: loadedSpec.name ?? loadedSpec.id })}
                {sourcePort && sourcePort.requiredRoles.length > 0 && (
                  <>
                    {' · '}
                    {tt('workbench.pipelines.source_roles', {
                      port: sourcePort.key,
                      roles: sourcePort.requiredRoles.join(', '),
                    })}
                  </>
                )}
                {!sourcePort && ` · ${tt('workbench.pipelines.source_unsupported')}`}
              </div>
            ) : (
              <div style={row}>
                <span style={label}>{tt('workbench.pipelines.params')}</span>
                {chainId === 'clean-stats-chart-export' ? (
                  <label style={{ ...row, gap: 6, cursor: 'pointer' }}>
                    <Checkbox
                      checked={dropInvalid}
                      onChange={(e) => setDropInvalid(e.target.checked)}
                    />
                    <span>{tt('workbench.pipelines.drop_invalid')}</span>
                  </label>
                ) : (
                  <>
                    <label style={{ ...row, gap: 6 }}>
                      {tt('workbench.pipelines.iterations')}
                      <Input type="number" min={1} max={2000} value={iterations}
                        onChange={(e) => setIterations(Number(e.target.value) || 1)} style={{ width: 84 }} />
                    </label>
                    <label style={{ ...row, gap: 6 }}>
                      {tt('workbench.pipelines.grid_size')}
                      <Input type="number" min={4} max={128} value={gridSize}
                        onChange={(e) => setGridSize(Number(e.target.value) || 12)} style={{ width: 76 }} />
                    </label>
                  </>
                )}
              </div>
            )}
            <div style={row}>
              <span style={label}>{tt('workbench.pipelines.graph')}</span>
              <Button size="sm" onClick={() => setShowGraph((v) => !v)}>
                {tt(showGraph ? 'workbench.pipelines.graph_hide' : 'workbench.pipelines.graph_show')}
              </Button>
            </div>
            {showGraph && (
              <PipelineGraphView
                spec={activeSpec}
                registry={EXAMPLE_PIPELINE_REGISTRY}
                result={lastRun?.result}
                selectedStepId={selectedStepId}
                onSelectStep={setSelectedStepId}
              />
            )}
            <div style={row}>
              <Button size="sm" variant="primary" disabled={busy} onClick={() => void run()}>
                {tt('workbench.pipelines.run')}
              </Button>
              <Button size="sm" disabled={busy || !lastRun} onClick={() => void verifyReplay()}>
                {tt('workbench.pipelines.verify')}
              </Button>
              <Button size="sm" disabled={busy || !sweepTarget} onClick={() => void runSweep()}>
                {tt('workbench.pipelines.sweep')}
              </Button>
            </div>
            <div style={{ ...row, borderTop: '1px dashed var(--color-border)', paddingTop: 10 }}>
              <Button size="sm" disabled={!project} onClick={() => void saveSpecToWorkspace()}>
                {tt('workbench.pipelines.save_spec')}
              </Button>
              <Button size="sm" onClick={downloadSpec}>
                {tt('workbench.pipelines.save_json')}
              </Button>
              <Button size="sm" onClick={() => setSpecPickerOpen(true)}>
                {tt('workbench.pipelines.load_spec')}
              </Button>
            </div>
          </div>

          {lastRun && (
            <PipelineRunView result={lastRun.result} replayCheck={replayCheck} exportedPaths={exportedPaths} locale={locale} />
          )}
          {sweep && <PipelineSweepView target={sweep.target} points={sweep.points} />}
        </div>
      </Modal>

      <DataFilePickerModal open={manageOpen} mode="manage" onClose={() => setManageOpen(false)} />
      <PipelineSpecPickerModal
        open={specPickerOpen}
        onChoose={handleSpecChosen}
        onClose={() => setSpecPickerOpen(false)}
      />
    </>
  );
}
