// ==========================================================================
// Ergalics Studio — cross-plugin pipeline runner dialog
//
// Exposes core/pipeline in the workbench using the shared file surfaces:
// DataFilePickField / DataFilePickerModal for data sources, the VFS workspace
// (via saveTextArtifact) for saving specs and exporting results, and
// FilePickerPanel for loading saved pipeline specs.
// ==========================================================================

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Button, Input, Select } from '@ergalics/ui';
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
import {
  SAMPLE_FIELD_TABLE,
  SAMPLE_XY_TABLE,
  parseCsvToTable,
  tableToSourceArtifact,
} from '@/core/pipeline/sources';
import {
  exportPipelineRunToWorkspace,
  listWorkspacePipelineSpecs,
  loadWorkspacePipelineSpec,
  saveWorkspacePipelineSpec,
  type WorkspacePipelineSpec,
} from '@/core/pipeline/workspace';
import type {
  PipelineRunResult,
  PipelineSpec,
  PipelineSweepPoint,
} from '@/core/pipeline/types';

interface PipelineDialogProps {
  open: boolean;
  onClose: () => void;
}

type ChainId = 'clean-stats-chart-export' | 'field-solve-chart-export';

const CHAINS: Record<ChainId, { spec: PipelineSpec; sourcePort: string }> = {
  'clean-stats-chart-export': {
    spec: CLEAN_STATS_CHART_EXPORT_PIPELINE,
    sourcePort: 'clean.raw',
  },
  'field-solve-chart-export': {
    spec: FIELD_SOLVE_CHART_EXPORT_PIPELINE,
    sourcePort: 'field.raw',
  },
};

const box: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  padding: '12px 0',
  borderBottom: '1px solid var(--color-border)',
};
const row: CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' };
const label: CSSProperties = { color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)', minWidth: 92 };
const mono: CSSProperties = {
  fontFamily: 'var(--font-mono)',
  fontSize: 'var(--font-size-xs)',
  color: 'var(--color-text-secondary)',
  wordBreak: 'break-all',
};

/** Apply the dialog's live parameter overrides to a pipeline spec. */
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
        actions: (
          <Button unstyled className="cluster-btn" onClick={() => inputRef.current?.click()}>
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
        onChoose={(item) => void load(() => loadWorkspacePipelineSpec(item.id))}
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
  locale,
}: {
  result: PipelineRunResult;
  replayCheck: string | null;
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
    </div>
  );
}

/** Parameter sweep result table. */
function PipelineSweepView({ points }: { points: PipelineSweepPoint[] }) {
  const tt = useT();
  return (
    <div style={box}>
      <strong style={{ fontSize: 'var(--font-size-sm)' }}>{tt('workbench.pipelines.sweep')}</strong>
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
  const [result, setResult] = useState<PipelineRunResult | null>(null);
  const [replayCheck, setReplayCheck] = useState<string | null>(null);
  const [sweep, setSweep] = useState<PipelineSweepPoint[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [dataPickerOpen, setDataPickerOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [specPickerOpen, setSpecPickerOpen] = useState(false);

  const buildSpec = () =>
    withParams(loadedSpec ?? CHAINS[chainId].spec, { dropInvalid, iterations, gridSize });

  const buildSource = async () => {
    const chain = CHAINS[chainId];
    const table = sourceName
      ? parseCsvToTable(await resolveDataFile(sourceName) ?? '')
      : chainId === 'clean-stats-chart-export' ? SAMPLE_XY_TABLE : SAMPLE_FIELD_TABLE;
    return { key: chain.sourcePort, artifact: tableToSourceArtifact(table, sourceName || 'sample_table') };
  };

  const run = async (specOverride?: PipelineSpec): Promise<PipelineRunResult | null> => {
    setBusy(true);
    setReplayCheck(null);
    setSweep(null);
    try {
      const spec = specOverride ?? buildSpec();
      const src = await buildSource();
      const res = await executePipeline(spec, EXAMPLE_PIPELINE_REGISTRY, { [src.key]: src.artifact });
      setResult(res);
      if (!res.ok && res.failures[0]) {
        notify('error', tt('workbench.pipelines.failed_at', {
          step: res.failures[0].stepId,
          message: res.failures[0].message,
        }));
      }
      return res;
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const verifyReplay = async () => {
    const first = result?.fingerprint;
    const second = await run();
    if (first && second) {
      setReplayCheck(tt(first === second.fingerprint
        ? 'workbench.pipelines.replay_ok'
        : 'workbench.pipelines.replay_diff'));
    }
  };

  const runSweep = async () => {
    setBusy(true);
    try {
      const spec = buildSpec();
      const src = await buildSource();
      const sweepSpec = chainId === 'clean-stats-chart-export'
        ? { stepId: 'clean', param: 'dropInvalid', values: [0, 1] }
        : { stepId: 'solve', param: 'iterations', values: [1, 10, 40] };
      setSweep(await runPipelineSweep(spec, EXAMPLE_PIPELINE_REGISTRY, { [src.key]: src.artifact }, sweepSpec));
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const saveToWorkspace = async () => {
    if (!project) return;
    try {
      const path = await saveWorkspacePipelineSpec(project, buildSpec());
      notify('success', tt('workbench.pipelines.saved_to', { path }));
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err));
    }
  };

  const exportToWorkspace = async () => {
    if (!project || !result?.ok) return;
    try {
      const paths = await exportPipelineRunToWorkspace(project, buildSpec(), result);
      notify('success', tt('workbench.pipelines.exported', { count: paths.length }));
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err));
    }
  };

  const downloadSpec = () => {
    const spec = buildSpec();
    void downloadBlob(`${spec.id}.pipeline.json`, serializePipeline(spec), 'application/json');
  };

  const handleSpecChosen = (spec: PipelineSpec) => {
    setLoadedSpec(spec);
    setResult(null);
    notify('success', tt('workbench.pipelines.loaded', { id: spec.id }));
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={tt('workbench.pipelines.title')}
        width={720}
        closeOnEscape={!dataPickerOpen && !manageOpen && !specPickerOpen}
        footer={<Button onClick={onClose}>{t('common.close')}</Button>}
      >
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={box}>
            <div style={row}>
              <span style={label}>{tt('workbench.pipelines.chain')}</span>
              <Select
                nativeArrow
                value={loadedSpec ? 'custom' : chainId}
                onChange={(e) => {
                  const v = e.target.value as ChainId | 'custom';
                  if (v === 'custom') return;
                  setLoadedSpec(null);
                  setResult(null);
                  setSourceName('');
                  setChainId(v);
                }}
              >
                <option value="clean-stats-chart-export">Clean → Statistics → Chart → Export</option>
                <option value="field-solve-chart-export">Import Field → Poisson Solver → Profile → Export</option>
                {loadedSpec && <option value="custom">{loadedSpec.name ?? loadedSpec.id}</option>}
              </Select>
            </div>
            <div style={row}>
              <span style={label}>{tt('workbench.pipelines.source')}</span>
              <DataFilePickField
                value={sourceName}
                onChange={(name) => { setSourceName(name); setResult(null); }}
                placeholderKey="workbench.pipelines.sample"
                onOpenChange={setDataPickerOpen}
              />
              <Button unstyled className="cluster-btn" onClick={() => setManageOpen(true)}>
                {tt('workbench.pipelines.manage_data')}
              </Button>
            </div>
            <div style={row}>
              <span style={label}>{tt('workbench.pipelines.params')}</span>
              {chainId === 'clean-stats-chart-export' ? (
                <label style={{ ...row, gap: 6 }}>
                  <Input type="checkbox" checked={dropInvalid}
                    onChange={(e) => setDropInvalid(e.target.checked)} />
                  {tt('workbench.pipelines.drop_invalid')}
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
            <div style={row}>
              <Button variant="primary" disabled={busy} onClick={() => void run()}>
                {tt('workbench.pipelines.run')}
              </Button>
              <Button disabled={busy || !result} onClick={() => void verifyReplay()}>
                {tt('workbench.pipelines.verify')}
              </Button>
              <Button disabled={busy} onClick={() => void runSweep()}>
                {tt('workbench.pipelines.sweep')}
              </Button>
              <Button unstyled className="cluster-btn" disabled={!project} onClick={() => void saveToWorkspace()}>
                {tt('workbench.pipelines.save_workspace')}
              </Button>
              <Button unstyled className="cluster-btn" disabled={!result?.ok || !project}
                onClick={() => void exportToWorkspace()}>
                {tt('workbench.pipelines.export_workspace')}
              </Button>
              <Button unstyled className="cluster-btn" onClick={downloadSpec}>
                {tt('workbench.pipelines.save_json')}
              </Button>
              <Button unstyled className="cluster-btn" onClick={() => setSpecPickerOpen(true)}>
                {tt('workbench.pipelines.load_spec')}
              </Button>
            </div>
          </div>

          {result && <PipelineRunView result={result} replayCheck={replayCheck} locale={locale} />}
          {sweep && <PipelineSweepView points={sweep} />}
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
