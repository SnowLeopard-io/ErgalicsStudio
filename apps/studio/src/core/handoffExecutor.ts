// ==========================================================================
// handoffExecutor — make "send to tool" actually DO the work.
//
// The handoff queue carries an artifact to a receiving tool, but staging a
// payload and navigating to a page is not a handoff: the receiving page must
// end up with a real figure or a real data file it can act on. This module is
// the host-side executor that turns a ResearchArtifact into the concrete
// action for each destination:
//
//   figures   → build a PlotSpec and add a panel to a real Figure Studio sheet
//   data tools→ import the artifact's CSV as a project data file, so the tool
//               opens onto real data instead of an empty picker
//   result    → publish the result id (report / notebook / reprolock consume it)
//
// The pure helpers (specFromArtifact / actionFor / csvFileName) are exported
// for tests; the side-effecting `executeHandoff` is the single entry point the
// UI awaits before opening the destination. Nothing here throws at the user:
// a failed action reports a toast and returns a result object the caller can
// assert on.
// ==========================================================================

import type { PlotSpec, PlotSeries } from '@ergalics/plugin-sdk/plot';
import { payloadOf, type ResearchArtifact } from '@ergalics/plugin-sdk/types';
import { getLocale } from '@/i18n';
import { useFigureStore } from '@/stores/figureStore';
import { useProjectStore } from '@/stores/projectStore';
import { useAppStore } from '@/stores/appStore';
import { requestOpenFile } from '@/core/handoffFileOpen';

/** Destination families, derived from the artifact kind and the target id. */
export type HandoffAction = 'figure' | 'import-data' | 'publish-result';

/** Tools that consume a data table and therefore need the CSV imported. */
export const DATA_TOOLS = new Set([
  'model-lab', 'inference', 'causal-lab', 'analysis', 'signal', 'uncertainty',
  'profiler', 'cleaning', 'etl', 'sql', 'schema', 'sweeps',
]);

/** Tools that consume a result record rather than tabular data. */
export const RESULT_TOOLS = new Set(['report', 'notebook', 'reprolock']);

/** Decide what "send" means for a target. Pure. */
export function actionFor(target: string, artifact: ResearchArtifact): HandoffAction {
  if (target === 'figures') return 'figure';
  if (DATA_TOOLS.has(target)) return 'import-data';
  if (RESULT_TOOLS.has(target)) return 'publish-result';
  // A series artifact has no table to import, but it can always be plotted.
  return artifact.kind === 'series' || artifact.kind === 'figure' ? 'figure' : 'import-data';
}

/** A safe project data-file name derived from the artifact title/producer. */
export function csvFileName(artifact: ResearchArtifact): string {
  const raw = artifact.title?.en ?? artifact.provenance.producerId ?? 'handoff';
  const base = raw
    .replace(/^example\./, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const name = base || 'handoff';
  return name.toLowerCase().endsWith('.csv') ? name : `${name}.csv`;
}

const PALETTE = ['#4aa8ff', '#22c9b0', '#ffb84a', '#a78bfa', '#5ee6d0', '#ef6f6c', '#ff8fb1'];

/**
 * Build a publication-ready PlotSpec from a research artifact.
 * A `series` artifact maps directly; a `table` artifact uses the declared
 * column roles to pick x / y (line by x, otherwise scatter), so the plot
 * respects the producer's semantics instead of guessing that column 0 is x.
 * Returns null when there is nothing plottable.
 */
export function specFromArtifact(artifact: ResearchArtifact, title?: string): PlotSpec | null {
  const zh = getLocale() === 'zh-CN';
  const locale = zh ? 'zh' : 'en';
  const seriesPayload = payloadOf(artifact, 'series');
  let plotSeries: PlotSeries[] = [];

  if (seriesPayload && seriesPayload.series.length) {
    plotSeries = seriesPayload.series
      .map((s) => ({
        name: s.label?.[locale] ?? s.key,
        kind: (s.kind === 'bars' ? 'bar' : s.kind === 'scatter' ? 'scatter' : 'line') as PlotSeries['kind'],
        color: s.color ?? PALETTE[plotSeries.length % PALETTE.length]!,
        points: s.points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)),
      }))
      .filter((s) => (s.points?.length ?? 0) > 0 || (s as PlotSeries).bars);
  } else {
    const table = payloadOf(artifact, 'table');
    if (table && table.rows.length) {
      const role = (r: string) => table.columns.find((c) => c.role === r)?.name;
      const xName = role('x') ?? role('time') ?? table.columns[0]?.name;
      const yName = role('y') ?? role('value') ?? table.columns[1]?.name;
      const xi = table.columns.findIndex((c) => c.name === xName);
      const yi = table.columns.findIndex((c) => c.name === yName);
      if (xi >= 0 && yi >= 0 && xi !== yi) {
        const points = table.rows
          .map((row, i) => ({ x: Number(row[xi] ?? i), y: Number(row[yi]) }))
          .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
        if (points.length) {
          plotSeries = [{
            name: yName ?? 'y',
            kind: 'line',
            color: PALETTE[0]!,
            points,
          }];
        }
      }
    }
  }

  if (!plotSeries.length) return null;
  return {
    width: 760,
    height: 460,
    title: title ?? artifact.title?.[locale] ?? artifact.provenance.producerId,
    grid: true,
    ticks: 5,
    legend: plotSeries.length > 1,
    series: plotSeries,
  };
}

export interface HandoffExecution {
  ok: boolean;
  action: HandoffAction;
  detail: string;
  /** Id of the created data file, when the action imported one. */
  dataFileId?: string;
  /** Id of the figure sheet, when the action created/updated one. */
  sheetId?: string;
}

function notify(kind: 'info' | 'warning' | 'error' | 'success', message: string): void {
  try { useAppStore.getState().notify(kind, message); } catch { /* headless test */ }
}

/**
 * Execute a handoff for real. This is what the "send to…" menu calls instead
 * of merely staging a payload. It ALWAYS leaves the queue intact (so semantic
 * consumers still receive roles/provenance), and additionally performs the
 * concrete action the destination expects.
 */
export async function executeHandoff(artifact: ResearchArtifact, target: string): Promise<HandoffExecution> {
  const action = actionFor(target, artifact);
  const zh = getLocale() === 'zh-CN';

  if (action === 'figure') {
    const spec = specFromArtifact(artifact);
    if (!spec) {
      const message = zh ? '没有可绘制的数据，无法发送到图表工作台。' : 'No plottable data to send to Figure Studio.';
      notify('warning', message);
      return { ok: false, action, detail: message };
    }
    try {
      const store = useFigureStore.getState();
      const sheets = useProjectStore.getState().project?.state.figureSheets ?? [];
      let sheetId = store.activeSheetId;
      if (!sheetId || !sheets.some((s) => s.id === sheetId)) sheetId = store.createSheet(spec.title);
      if (!sheetId) {
        const message = zh ? '请先打开一个项目，再发送到图表工作台。' : 'Open a project before sending to Figure Studio.';
        notify('warning', message);
        return { ok: false, action, detail: message };
      }
      const caption = artifact.warnings?.length
        ? `${artifact.title?.[zh ? 'zh' : 'en'] ?? ''} ${zh ? '（含注意项）' : '(with warnings)'}`.trim()
        : undefined;
      if (caption) store.updateSheet(sheetId, { caption });
      store.addPanel(sheetId, spec, { sourceResultId: artifact.provenance.resultId ?? null });
      store.setActive(sheetId);
      const message = zh ? '已在该图表中新增面板。' : 'Added a panel to Figure Studio.';
      notify('success', message);
      return { ok: true, action, detail: message, sheetId };
    } catch (error) {
      const message = zh ? '发送到图表工作台失败。' : 'Failed to send to Figure Studio.';
      notify('error', `${message} ${error instanceof Error ? error.message : String(error)}`);
      return { ok: false, action, detail: message };
    }
  }

  if (action === 'import-data') {
    // Import the artifact's table/series as a real project data file so the
    // receiving tool opens onto data it can actually analyse.
    const table = payloadOf(artifact, 'table');
    const series = payloadOf(artifact, 'series');
    const csv = table
      ? [table.header.join(','), ...table.rows.map((r) => r.join(','))].join('\n')
      : series && series.series.length
        ? ['index,' + series.series.map((s) => s.key).join(','),
           ...Array.from({ length: Math.max(0, ...series.series.map((s) => s.points.length)) }, (_, i) =>
             [i, ...series.series.map((s) => s.points[i]?.y ?? '')].join(','))].join('\n')
        : '';
    if (!csv) {
      const message = zh ? '该结果没有可导入的表格数据。' : 'This result carries no tabular data to import.';
      notify('warning', message);
      return { ok: false, action, detail: message };
    }
    try {
      const name = csvFileName(artifact);
      const file = new File([csv], name, { type: 'text/csv' });
      // Await the import: the destination suite reads the project's data-file
      // registry on mount, so navigating earlier would show an empty picker.
      const dataFileId = await useProjectStore.getState().addDataFile(file).catch(() => null);
      if (!dataFileId) {
        const message = zh ? '请先打开一个项目，再导入数据。' : 'Open a project before importing data.';
        notify('warning', message);
        return { ok: false, action, detail: message };
      }
      // Ask the destination suite's shared data-file picker to open this
      // exact file. Without this, example-data handoffs leave its picker
      // empty even though the CSV is now in the project.
      requestOpenFile(name, target);
      const message = zh ? `已将数据导入为 ${name}。` : `Imported data as ${name}.`;
      notify('success', message);
      return { ok: true, action, detail: message, dataFileId };
    } catch (error) {
      const message = zh ? '导入数据失败。' : 'Failed to import data.';
      notify('error', `${message} ${error instanceof Error ? error.message : String(error)}`);
      return { ok: false, action, detail: message };
    }
  }

  // publish-result: the queue already carries the result id; nothing else to
  // materialise. The receiving page reads it on mount.
  const message = zh ? '已发送结果记录。' : 'Sent the result record.';
  notify('info', message);
  return { ok: true, action, detail: message };
}
