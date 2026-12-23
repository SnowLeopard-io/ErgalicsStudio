// ==========================================================================
// Ergalics Studio — shared pipeline workbench helpers and result views
//
// Keeps the chain definitions, source binding, spec picker and run/sweep
// readouts in one place so the standalone pipeline workbench is the single
// entry point to core/pipeline.
// ==========================================================================

import { useEffect, useRef, useState } from 'react';
import { Button } from '@ergalics/ui';
import { t, td, useT } from '@/i18n';
import { FilesManagerModal } from '@/components/FilesManagerModal';
import { FilePickerPanel, type FilePickerColumn } from '@/components/FilePicker';
import { useAppStore } from '@/stores/appStore';
import { useProjectStore } from '@/stores/projectStore';
import { resolveDataFile } from '@/core/dataFiles';
import { deserializePipeline } from '@/core/pipeline/engine';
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
import type { PipelineSourcePort } from '@/core/pipeline/wiring';
import {
  listWorkspacePipelineSpecs,
  loadWorkspacePipelineSpec,
  type WorkspacePipelineSpec,
} from '@/core/pipeline/workspace';
import type { ResearchArtifact } from '@ergalics/plugin-sdk/types';
import { ARTIFACT_KIND_LABELS } from '@/editor/flow/pipelineAdapter';

type Translate = (key: string, params?: Record<string, string | number>) => string;

/** Translate core/pipeline's English validation messages for display. */
export function localizePipelineMessage(message: string, tt: Translate): string {
  const rules: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
    [/^pipeline has no steps$/, () => tt('workbench.pipelines.err_no_steps')],
    [/^duplicate step id "(.+)"$/, (m) => tt('workbench.pipelines.err_duplicate_step', { id: m[1] ?? '' })],
    [/^unknown executor "(.+)"$/, (m) => tt('workbench.pipelines.err_unknown_executor', { id: m[1] ?? '' })],
    [/^step "(.+)" is part of a dependency cycle$/, (m) => tt('workbench.pipelines.err_cycle', { id: m[1] ?? '' })],
    [/^no input bound to "(.+)"$/, (m) => tt('workbench.pipelines.err_no_input', { key: m[1] ?? '' })],
    [/^artifact "(.+)" incompatible with "(.+)"$/, (m) => tt('workbench.pipelines.err_incompatible', { id: m[1] ?? '', key: m[2] ?? '' })],
    [/^unknown source step "(.+)"$/, (m) => tt('workbench.pipelines.err_unknown_source', { id: m[1] ?? '' })],
    [/^unknown target step "(.+)"$/, (m) => tt('workbench.pipelines.err_unknown_target', { id: m[1] ?? '' })],
    [/^input port "(.+)" has more than one incoming edge$/, (m) => tt('workbench.pipelines.err_multi_incoming', { key: m[1] ?? '' })],
    [/^port kind mismatch: (.+)$/, (m) => tt('workbench.pipelines.err_port_mismatch', { message: m[1] ?? '' })],
    [/^output "(.+)" is (.+), expected (.+)$/, (m) => tt('workbench.pipelines.err_port_mismatch', { message: m[0] ?? '' })],
    [/^(?:unknown (?:output|input) port|duplicate (?:accepts|emits) port|undeclared output port|executor did not produce output) "(.+)"$/, (m) => tt('workbench.pipelines.err_unknown_port', { id: m[1] ?? '' })],
  ];
  for (const [pattern, render] of rules) {
    const match = message.match(pattern);
    if (match) return render(match);
  }
  return message;
}

export interface LastRun {
  spec: PipelineSpec;
  sources: Record<string, ResearchArtifact>;
  result: PipelineRunResult;
}

/** Load a saved spec from the workspace, or a local JSON file. */
export function PipelineSpecPickerModal({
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
export function PipelineRunView({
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
    <section className="pipe-run-card">
      <div className="pipe-run-head">
        <span className={`pipe-run-verdict ${result.ok ? 'ok' : 'fail'}`}>
          {tt(result.ok ? 'workbench.pipelines.pass' : 'workbench.pipelines.fail')}
        </span>
        <span className="pipe-run-label">{tt('workbench.pipelines.fingerprint')}</span>
        <code className="pipe-run-mono pipe-run-fingerprint">{result.fingerprint}</code>
        <span className="pipe-run-duration">{tt('workbench.pipelines.duration', { ms: result.durationMs })}</span>
      </div>
      {replayCheck && <div className="pipe-run-replay">{replayCheck}</div>}
      {result.failures.length > 0 && (
        <ul className="pipe-run-failures">
          {result.failures.map((f, i) => (
            <li key={i}>
              <code>{f.stepId}{f.port ? `.${f.port}` : ''}</code> [{f.phase}] {localizePipelineMessage(f.message, td)}
              {f.reasons?.map((r, j) => <div key={j} className="pipe-run-reason">{locale === 'zh-CN' ? r.zh : r.en}</div>)}
            </li>
          ))}
        </ul>
      )}
      {Object.keys(result.outputs).length > 0 && (
        <>
          <div className="pipe-run-section">{tt('workbench.pipelines.result_artifacts')}</div>
          <div className="pipe-run-artifacts">
            {Object.entries(result.outputs).map(([key, artifact]) => (
              <div key={key} className="pipe-run-artifact">
                <div className="pipe-run-artifact-key">{key}</div>
                <div className="pipe-run-mono">
                  {locale === 'zh-CN' ? ARTIFACT_KIND_LABELS[artifact.kind]?.zh : ARTIFACT_KIND_LABELS[artifact.kind]?.en}
                  {' · '}
                  {artifact.title?.[locale === 'zh-CN' ? 'zh' : 'en'] ?? artifact.provenance.producerId}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {exportedPaths.length > 0 && (
        <div className="pipe-run-exported">
          <div className="pipe-run-section">{tt('workbench.pipelines.exported_files')}</div>
          <div className="pipe-run-files">
            {exportedPaths.map((p) => <code key={p}>{p}</code>)}
          </div>
        </div>
      )}
    </section>
  );
}

/** Parameter sweep result table. */
export function PipelineSweepView({
  target,
  points,
}: {
  target: PipelineSweep;
  points: PipelineSweepPoint[];
}) {
  const tt = useT();
  return (
    <section className="pipe-run-card">
      <div className="pipe-run-section">
        {tt('workbench.pipelines.sweep_target', { step: target.stepId, param: target.param })}
      </div>
      <div className="pipe-run-sweep">
        {points.map((p) => (
          <div key={String(p.value)} className="pipe-run-sweep-row">
            <code>{String(p.value)}</code>
            <span className={p.ok ? 'pipe-run-ok' : 'pipe-run-fail-text'}>
              {p.ok ? tt('workbench.pipelines.sweep_ok') : (p.failures[0] ? localizePipelineMessage(p.failures[0].message, td) : '')}
            </span>
            <code className="pipe-run-mono">{p.fingerprint.slice(0, 24)}…</code>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Build the source artifact bound to a spec's inferred table input port. */
export async function buildSourceArtifact(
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

