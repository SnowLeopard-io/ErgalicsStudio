// ==========================================================================
// Result store — the only writer of project.state.results (FR-1 / FR-2)
//
// `publishResult` mints one immutable record per computation and appends it
// to the portable project snapshot. Display surfaces read from these records;
// they never reach into plugin internals for numbers.
// ==========================================================================

import { create } from 'zustand';
import { useProjectStore } from './projectStore';
import { usePluginStore } from './pluginStore';
import { getGpuBackend } from '@/core/gpu';
import {
  createResultRecord,
  compareResults,
  type CreateResultRecordArgs,
} from '@/core/result/record';
import type { ResultComparisonRow, ResultRecord } from '@/core/result/types';
import type { Project } from '@/types/project';
import {
  isAuditSuppressed,
  withAuditSuppressed,
} from '@/core/result/auditScope';
import { setResultPublisher, type ScienceMetric } from '@ergalics/plugin-sdk/bridges';
import { setExportSidecarHook } from '@/core/result/exportHook';
import { buildSidecar, downloadSidecar, hashDownloadData } from '@/core/result/sidecar';
import {
  getCurrentDataHash,
  getPluginDataSource,
  setCurrentDataHash,
} from '@/core/result/activeData';

// Data-loading paths report their fingerprint through core/result/activeData
// (see projectStore.addDataFile / updateDataFile / useFileRouting). Re-exported
// here for existing import sites.
export { setCurrentDataHash, getCurrentDataHash };
export {
  getCurrentDataSource,
  setCurrentDataSource,
  resetCurrentDataSource,
  getPluginDataSource,
  setPluginDataSource,
} from '@/core/result/activeData';

interface ResultStore {
  /** Mirror of project.state.results for reactive consumers. */
  records: ResultRecord[];
  /** Fast lookup of the last result id per plugin. */
  latestByPlugin: Record<string, string>;
  publishResult: (args: CreateResultRecordArgs) => ResultRecord;
  /**
   * Project a suite RunRecord into a bindable ResultRecord. Idempotent per
   * runId so a suite that already publishes its own result is never doubled.
   */
  publishRunResult: (run: {
    id: string;
    source: string;
    label?: string;
    params: Record<string, unknown>;
    inputsHash?: string;
    metrics: Record<string, number>;
    metricUnits?: Record<string, string>;
    seed?: number | null;
  }) => ResultRecord | null;
  publishMetrics: (pluginId: string, metrics: ScienceMetric[], context?: { params?: Record<string, string | number | boolean>; seed?: number }) => ResultRecord;
  getResult: (resultId: string) => ResultRecord | undefined;
  getLatest: (pluginId: string) => ResultRecord | undefined;
  compare: (originalId: string, reproduced: ResultRecord) => ResultComparisonRow[];
  syncFromProject: (records: ResultRecord[]) => void;
}

function indexRecords(records: ResultRecord[]): Record<string, string> {
  const latest: Record<string, string> = {};
  for (const r of records) latest[r.pluginId] = r.resultId;
  return latest;
}

export const useResultStore = create<ResultStore>((set, get) => ({
  records: [],
  latestByPlugin: {},

  syncFromProject: (records) => set({ records, latestByPlugin: indexRecords(records) }),

  publishResult: (args) => {
    const projectStore = useProjectStore.getState();
    const project = projectStore.project;
    const pluginId = args.pluginId;
    const pluginVersion =
      args.pluginVersion ??
      usePluginStore.getState().registry.find((e) => e.id === pluginId)?.version ??
      'unknown';
    const snapshotParams = project?.state.parameters?.[pluginId] ?? {};
    // Real execution backend, not the settings preference: "auto" + a live
    // device means WebGPU; fallback / no device means CPU.
    const gpu = getGpuBackend();
    const resolvedBackend = gpu.available && !gpu.fallback ? 'webgpu' : 'cpu';
    const backend = args.environment?.backend ?? resolvedBackend;
    // FR-1: default the input fingerprint to the data this plugin was fed.
    // Plugin-scoped first (a project may hold several datasets at once),
    // then the global fallback for plugin-agnostic load paths.
    const activeSource = getPluginDataSource(pluginId);
    const record = createResultRecord({
      ...args,
      pluginId,
      pluginVersion,
      dataHash: args.dataHash || activeSource?.hash || '',
      sources:
        args.sources ??
        (activeSource ? [{ name: activeSource.name, hash: activeSource.hash }] : []),
      params: { ...snapshotParams, ...(args.params ?? {}) },
      environment: { backend, ...(args.environment ?? {}) },
      ...(args.parentResultId && !args.parentFingerprint
        ? {
            parentFingerprint: get().getResult(args.parentResultId)?.fingerprint,
          }
        : {}),
    });

    // Append to the reactive mirror FIRST. The project write below fires the
    // sync subscription, which replaces the mirror with the same records;
    // doing it the other way round appended the record twice.
    set((s) => ({
      records: [...s.records, record],
      latestByPlugin: { ...s.latestByPlugin, [pluginId]: record.resultId },
    }));
    if (project) {
      const results = [...(project.state.results ?? []), record];
      useProjectStore.setState({
        project: { ...project, state: { ...project.state, results } },
      });
      projectStore.setDirty(true);
    }
    return record;
  },

  publishRunResult: (run) => {
    // A run with no numeric conclusions has nothing to bind; and sources that
    // mint their own ResultRecord (sweep aggregate, industrial FEM solve)
    // must not be doubled. Those publish without a runId, so the check below
    // alone cannot catch them — skip them explicitly.
    if (run.source === 'sweep' || run.source === 'industrial') return null;
    const numeric = Object.entries(run.metrics).filter(
      ([, value]) => typeof value === 'number' && Number.isFinite(value),
    );
    if (numeric.length === 0) return null;
    if (get().records.some((r) => r.runId === run.id)) {
      return get().records.find((r) => r.runId === run.id) ?? null;
    }
    return get().publishResult({
      pluginId: `suite.${run.source}`,
      pluginVersion: '1',
      runId: run.id,
      ...(run.inputsHash ? { dataHash: run.inputsHash } : {}),
      params: run.params,
      ...(run.seed !== null && run.seed !== undefined ? { seed: run.seed } : {}),
      metrics: numeric.map(([key, value]) => ({
        key,
        label: run.label ? `${run.label} · ${key}` : key,
        value: value as number,
        display: String(Number((value as number).toPrecision(6))),
        ...(run.metricUnits?.[key] ? { unit: run.metricUnits[key] } : {}),
      })),
    });
  },

  /**
   * Adapter for the existing `setScienceOutputs` bus: every plugin that
   * publishes metrics gets a ResultRecord without changing plugin code.
   *
   * The publisher context carries the resolved parameters and the seed, so
   * the record captures what actually produced the numbers — including the
   * defaults the user never touched.
   */
  publishMetrics: (pluginId, metrics, context) =>
    get().publishResult({
      pluginId,
      ...(context?.params ? { params: { ...context.params } } : {}),
      ...(context?.seed !== undefined ? { seed: context.seed } : {}),
      metrics: metrics.map((m) => ({
        key: m.key,
        label: m.label,
        value: m.value,
        display: m.value,
        ...(m.unit ? { unit: m.unit } : {}),
        ...(m.severity ? { severity: m.severity } : {}),
        ...(m.hint ? { hint: m.hint } : {}),
        ...(m.methodology ? { methodology: m.methodology } : {}),
      })),
    }),

  getResult: (resultId) => get().records.find((r) => r.resultId === resultId),

  getLatest: (pluginId) => {
    const id = get().latestByPlugin[pluginId];
    return id ? get().getResult(id) : undefined;
  },

  compare: (originalId, reproduced) => {
    const original = get().getResult(originalId);
    return original ? compareResults(original, reproduced) : [];
  },
}));

/** Project identity the current mirror belongs to. A different project gets a
 *  clean mirror; the same project must never lose records just because a save
 *  or apply step replaced its object with a slightly older snapshot. */
let boundProjectId: string | null = null;

function reconcileProject(project: Project | null): void {
  const incoming = project?.state.results ?? [];
  const projectId = project?.id ?? null;
  const current = useResultStore.getState().records;
  const previousBound = boundProjectId;
  if (!project) {
    boundProjectId = null;
    useResultStore.getState().syncFromProject([]);
    return;
  }
  if (boundProjectId !== projectId) {
    boundProjectId = projectId;
    // Records minted before any project existed (first-run plugin runs, the
    // 30-second debut, user-created demos) live only in the mirror. When the
    // first project is created, adopt them into its snapshot instead of
    // dropping them — otherwise the result picker shows zero records even
    // though the user just ran several computations. Only a genuinely fresh
    // binding (previousBound === null) adopts; switching between two real
    // projects must never carry one project's records into the other.
    if (previousBound === null && incoming.length === 0 && current.length > 0) {
      useProjectStore.setState({
        project: { ...project, state: { ...project.state, results: [...current] } },
      });
      useProjectStore.getState().setDirty(true);
      return;
    }
    useResultStore.getState().syncFromProject(incoming);
    return;
  }
  const ids = new Set(incoming.map((r) => r.resultId));
  const extras = current.filter((r) => !ids.has(r.resultId));
  if (extras.length === 0) {
    useResultStore.getState().syncFromProject(incoming);
    return;
  }
  // Fold records minted against this project back into the durable snapshot;
  // the follow-up subscription with the merged array has no extras and stops.
  const merged = [...incoming, ...extras];
  useProjectStore.setState({
    project: { ...project, state: { ...project.state, results: merged } },
  });
  useProjectStore.getState().setDirty(true);
}

/** Keep the reactive mirror in step with project open / share-link loads. */
useProjectStore.subscribe((state, prev) => {
  if (state.project !== prev.project) reconcileProject(state.project);
});

// Machine-triggered metric publishes (built-in example previews, plugin
// `init()`, project restore) belong in the output strip, not in the compute
// timeline. The scope lives in its own dependency-free module so both the
// host stores can share it without a circular import.
/** Kept as the public name used by the example loader. */
export const withExamplePreview = withAuditSuppressed;

/** Register the metrics→record bridge once at app boot. */
export function initResultStore(): void {
  setResultPublisher((pluginId, metrics, context) => {
    if (isAuditSuppressed()) {
      // Empty id clears any stale provenance on this plugin's output: the
      // preview numbers must not inherit an earlier research run's badge.
      return { resultId: '' };
    }
    return useResultStore.getState().publishMetrics(pluginId, metrics, context);
  });  setExportSidecarHook((fileName, data, _mimeType, pluginId) => {
    const match = /\.(svg|png|pdf|csv)$/i.exec(fileName);
    if (!match) return;
    const record = useResultStore.getState().getLatest(pluginId);
    if (!record) return;
    void hashDownloadData(data).then((hash) => {
      downloadSidecar(
        buildSidecar(
          record,
          { name: fileName, hash },
          { format: match[1]?.toLowerCase() ?? 'bin', colorSpace: 'rgb' },
          [record.resultId],
        ),
      );
    });
  });
  useResultStore.getState().syncFromProject(
    useProjectStore.getState().project?.state.results ?? [],
  );
}
