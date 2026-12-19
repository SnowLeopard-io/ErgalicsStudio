// ==========================================================================
// Ergalics Studio — Figure Studio (/figures)
//
// Publication-figure workbench: multi-panel sheets composed on journal
// templates. Left: sheet/panel management; right: live SVG preview + caption
// + export (SVG / PDF / PNG 600dpi). All figure data persists in
// project.state.figureSheets via figureStore.
// ==========================================================================

import { Button, Checkbox, Input, Select, Textarea } from '@ergalics/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { td, useT } from '@/i18n';
import { Modal } from '@/components/Modal';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { EmptyState } from '@/components/EmptyState';
import { ExportArtifacts } from '@/components/ExportArtifacts';
import { ResultPickerModal } from '@/components/ResultPickerModal';
import { LayersIcon } from '@/components/icons';
import { ToolShell } from '@/components/ToolShell';
import { ResearchPageHead } from '@/pages/research/ResearchPageHead';
import { useAppStore } from '@/stores/appStore';
import { useProjectStore } from '@/stores/projectStore';
import { useResultStore } from '@/stores/resultStore';
import { useTrackedTask } from '@/stores/taskStore';
import {
  useFigureStore,
} from '@/stores/figureStore';
import { composeFigure, JOURNAL_TEMPLATES, panelCellSize, saveFigureToWorkspace } from '@/core/figure/compose';
import { plotGeometry } from '@ergalics/plugin-sdk/plot';
import { FigureReadout, type FigurePanelGeom } from '@/components/FigureReadout';
import type { FigureExportFormat } from '@/core/figure/compose';
import { autoPanelTag, runSubmissionCheck } from '@/core/submit/checklist';
import type {
  SubmissionDoc,
  SubmissionExportSettings,
  SubmissionTargetId,
} from '@/core/submit/checklist';
import { SubmissionCheckModal } from './SubmissionCheckModal';
import { CaptionGeneratorModal } from './CaptionGeneratorModal';
import { createDataTable } from '@ergalics/plugin-sdk/types';
import {
  dataTableToBar,
  dataTableToHistogram,
  dataTableToLine,
  dataTableToScatter,
} from '@ergalics/plugin-sdk/plot';
import type { PlotSpec, ChartKind } from '@ergalics/plugin-sdk/plot';
import { buildPaperPackage, zipPaperPackage, type PaperPackageOptions } from '@/core/package/paper';
import { downloadBlob } from '@/core/download';
import { saveBinaryArtifact, safeArtifactStem } from '@/core/workspace-artifacts';

/** Resolve the ResultRecord behind a sheet's panels for export sidecars.
 *
 *  Only explicitly bound panels count. The previous fallback to the active
 *  plugin's latest result made the provenance check pass for a figure whose
 *  numbers never came from that result (and fail on Figure Studio itself,
 *  where no plugin is active), so the checklist could not be trusted. */
function figureProvenance(panels: import('@/types/project').FigureSheet['panels'], colorMode: 'rgb' | 'cmyk') {
  const results = useResultStore.getState();
  const ids = panels
    .map((p) => p.sourceResultId)
    .filter((id): id is string => Boolean(id));
  const record = ids
    .map((id) => results.getResult(id))
    .find((r): r is NonNullable<typeof r> => Boolean(r));
  return { record, sourceResultIds: ids, colorSpace: colorMode };
}

/**
 * Strict submission gate: every bound source result must carry an input
 * fingerprint. A panel bound to a record with no `dataHash` (e.g. "input
 * fingerprint not recorded") must not appear provenance-complete.
 */
function provenanceComplete(panels: import('@/types/project').FigureSheet['panels']): boolean {
  const results = useResultStore.getState();
  const ids = panels
    .map((p) => p.sourceResultId)
    .filter((id): id is string => Boolean(id));
  if (ids.length === 0) return false;
  return ids.every((id) => {
    const record = results.getResult(id);
    return Boolean(record?.input.dataHash);
  });
}

type PanelKind = Extract<ChartKind, 'line' | 'scatter' | 'histogram' | 'bar' | 'field'>;

interface PanelDraft {
  kind: PanelKind;
  title: string;
  xLabel: string;
  yLabel: string;
  seriesName: string;
  color: string;
  /** One point per line: "x,y" (line/scatter) or a value / "x0,x1,y" (bars). */
  dataText: string;
  row: string;
  col: string;
  /** ResultRecord whose numbers this panel shows ('' = manual data). */
  sourceResultId: string;
}

const EMPTY_DRAFT: PanelDraft = {
  kind: 'line',
  title: '',
  xLabel: '',
  yLabel: '',
  seriesName: '',
  color: '#0072B2',
  dataText: '',
  row: '',
  col: '',
  sourceResultId: '',
};

interface ParsedData {
  points?: Array<{ x: number; y: number }>;
  values?: number[];
  bars?: Array<{ x0: number; x1: number; y: number }>;
  /** Field grid: one entry per grid row, each of equal length. */
  grid?: number[][];
}

/**
 * Parse the pasted data block. Lines starting with '#' are comments.
 * - line/scatter: first two numbers per line are (x, y); a lone number gets
 *   its row index as x.
 * - histogram/bar: three numbers per line are explicit (x0, x1, y) bars;
 *   one number per line is a raw value (auto-binned / counted).
 */
function parsePanelData(kind: PanelKind, text: string): ParsedData | null {
  const rows: number[][] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const nums = trimmed
      .split(/[,;\s]+/)
      .filter((tok) => tok !== '')
      .map(Number)
      .filter((n) => Number.isFinite(n));
    if (nums.length > 0) rows.push(nums);
  }
  if (rows.length === 0) return null;

  if (kind === 'field') {
    // Field grid: each line is one grid row; all rows must have equal length.
    const cols = rows[0]!.length;
    if (cols < 2 || rows.some((r) => r.length !== cols)) return null;
    return { grid: rows };
  }

  if (kind === 'line' || kind === 'scatter') {
    const points = rows.map((r, i) =>
      r.length >= 2 ? { x: r[0]!, y: r[1]! } : { x: i, y: r[0]! },
    );
    return points.length > 0 ? { points } : null;
  }
  const barRows = rows.filter((r) => r.length >= 3);
  if (barRows.length === rows.length) {
    return {
      bars: barRows.map((r) => ({ x0: r[0]!, x1: r[1]!, y: r[2]! })),
    };
  }
  const values = rows.map((r) => r[0]!);
  return values.length > 0 ? { values } : null;
}

/** Build a PlotSpec from the draft, reusing the tested DataTable adapters. */
export function buildPanelSpec(draft: PanelDraft): PlotSpec | null {
  const parsed = parsePanelData(draft.kind, draft.dataText);
  if (!parsed) return null;
  const opts = {
    title: draft.title || undefined,
    xLabel: draft.xLabel || undefined,
    yLabel: draft.yLabel || undefined,
    color: draft.color || undefined,
  };

  if (draft.kind === 'field' && parsed.grid) {
    // Field map: rectangular grid rendered as a shaded 3D surface with a
    // diverging colormap (the line color picker does not apply here).
    const rows = parsed.grid.length;
    const cols = parsed.grid[0]!.length;
    return {
      width: 336,
      height: 252,
      ...opts,
      series: [
        {
          name: draft.seriesName || 'field',
          kind: 'field',
          color: draft.color || '#D55E00',
          field: { values: parsed.grid.flat(), rows, cols, surface: true },
        },
      ],
    };
  }

  if (draft.kind === 'line' || draft.kind === 'scatter') {
    const xs = parsed.points!.map((p) => p.x);
    const ys = parsed.points!.map((p) => p.y);
    const table = createDataTable('panel', [
      { name: 'x', type: 'f64', data: Float64Array.from(xs) },
      { name: 'y', type: 'f64', data: Float64Array.from(ys) },
    ]);
    const spec =
      draft.kind === 'line'
        ? dataTableToLine(table, 'x', 'y', opts)
        : dataTableToScatter(table, 'x', 'y', opts);
    if (draft.seriesName) spec.series[0]!.name = draft.seriesName;
    return spec;
  }

  if (parsed.bars) {
    // Explicit bars: assemble directly (adapters count raw values only).
    return {
      width: 640,
      height: 420,
      ...opts,
      series: [
        {
          name: draft.seriesName || draft.kind,
          kind: draft.kind,
          color: draft.color || '#0072B2',
          bars: parsed.bars,
        },
      ],
    };
  }

  const table = createDataTable('panel', [
    { name: 'v', type: 'f64', data: Float64Array.from(parsed.values!) },
  ]);
  const spec =
    draft.kind === 'histogram'
      ? dataTableToHistogram(table, 'v', opts)
      : dataTableToBar(table, 'v', opts);
  if (draft.seriesName) spec.series[0]!.name = draft.seriesName;
  return spec;
}

/** Draft from an existing panel spec (round-trip for editing). */
function draftFromSpec(
  spec: PlotSpec,
  row: number,
  col: number,
  sourceResultId = '',
): PanelDraft {
  const s = spec.series[0];
  const kind: PanelKind = (s?.kind as PanelKind) ?? 'line';
  let dataText = '';
  if (s?.field) {
    // Round-trip the grid: one line per row, comma-separated values.
    const { values, rows, cols } = s.field;
    const lines: string[] = [];
    for (let r = 0; r < rows; r += 1) {
      lines.push(
        Array.from({ length: cols }, (_, c) => String(values[r * cols + c] ?? 0)).join(','),
      );
    }
    dataText = lines.join('\n');
  } else if (s?.points) {
    dataText = s.points.map((p) => `${p.x},${p.y}`).join('\n');
  } else if (s?.bars) {
    dataText = s.bars.map((b) => `${b.x0},${b.x1},${b.y}`).join('\n');
  }
  return {
    kind,
    title: spec.title ?? '',
    xLabel: spec.xLabel ?? '',
    yLabel: spec.yLabel ?? '',
    seriesName: s?.name ?? '',
    color: s?.color ?? '#0072B2',
    dataText,
    row: String(row),
    col: String(col),
    sourceResultId,
  };
}

function exportLabel(format: FigureExportFormat): string {
  if (format === 'png600') return 'PNG (600 dpi)';
  return format.toUpperCase();
}

export default function FigureStudioPage() {
  const t = useT();
  const [pdfVector, setPdfVector] = useState(false);
  const [paperBusy, setPaperBusy] = useState(false);

  const notify = useAppStore((s) => s.notify);
  const project = useProjectStore((s) => s.project);
  const results = useResultStore((s) => s.records);
  const activeSheetId = useFigureStore((s) => s.activeSheetId);
  const setActive = useFigureStore((s) => s.setActive);
  const createSheet = useFigureStore((s) => s.createSheet);
  const deleteSheet = useFigureStore((s) => s.deleteSheet);
  const restoreSheet = useFigureStore((s) => s.restoreSheet);
  const updateSheet = useFigureStore((s) => s.updateSheet);
  const addPanel = useFigureStore((s) => s.addPanel);
  const updatePanel = useFigureStore((s) => s.updatePanel);
  const removePanel = useFigureStore((s) => s.removePanel);
  const restorePanel = useFigureStore((s) => s.restorePanel);
  const exportSheet = useFigureStore((s) => s.exportSheet);

  const sheets = project?.state.figureSheets ?? [];
  const active = sheets.find((s) => s.id === activeSheetId) ?? sheets[0] ?? null;

  useEffect(() => {
    if (active && active.id !== activeSheetId) setActive(active.id);
  }, [active, activeSheetId, setActive]);

  const [editorOpen, setEditorOpen] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [editIndex, setEditIndex] = useState<number | null>(null);
  const [draft, setDraft] = useState<PanelDraft>(EMPTY_DRAFT);

  // Destructive edits stay instant and reversible: each deletion pushes a
  // restore closure, offered both as a toast action and through Ctrl+Z.
  const undoStack = useRef<Array<{ run: () => void }>>([]);
  const pushUndo = useCallback((run: () => void) => {
    undoStack.current.push({ run });
    if (undoStack.current.length > 20) undoStack.current.shift();
  }, []);
  const runUndo = useCallback(() => {
    const item = undoStack.current.pop();
    if (!item) return;
    item.run();
  }, []);

  /** Register long work in the status-bar task center; failures stay listed
   *  with a retry action instead of vanishing with the toast. */
  const trackTask = useTrackedTask();

  // FR-03 submission assistant state.
  const [submitTarget, setSubmitTarget] = useState<SubmissionTargetId>('ieee');
  const [exportSettings, setExportSettings] = useState<SubmissionExportSettings>({
    format: 'png600',
    rasterDpi: 600,
    colorMode: 'rgb',
    fontEmbedded: true,
  });
  const [checkOpen, setCheckOpen] = useState(false);
  const [captionOpen, setCaptionOpen] = useState(false);
  const [pendingExport, setPendingExport] = useState<FigureExportFormat | null>(null);
  const [pendingDelete, setPendingDelete] = useState(false);

  const composed = useMemo(() => {
    if (!active) return null;
    return composeFigure({
      panels: active.panels,
      templateId: active.templateId,
      caption: active.caption,
    });
  // Sheet mutations are immutable (figureStore.mutateSheet spreads a new sheet
  // object), so `active`'s identity covers panels/templateId/caption changes.
  }, [active]);

  // Panel tags keyed by the panel's ARRAY index, numbered the way
  // composeFigure does (row-major). The sidebar lists the panels in array
  // order but the exported figure numbers them row-major — using the array
  // index for the tag made the two disagree.
  const panelTags = useMemo(() => {
    const map = new Map<number, string>();
    if (!active) return map;
    const order = active.panels
      .map((p, i) => ({ p, i }))
      .sort((a, b) => a.p.row - b.p.row || a.p.col - b.p.col);
    order.forEach((entry, k) => map.set(entry.i, entry.p.tag ?? autoPanelTag(k)));
    return map;
  }, [active]);

  // Per-panel plot geometry (figure coordinates) feeding the interactive
  // crosshair readout. Mirrors composeFigure's row-major panel order so
  // geometry[i] matches placed[i].
  const panelGeoms = useMemo<FigurePanelGeom[]>(() => {
    if (!active || !composed) return [];
    const { cellW, cellH, gap } = panelCellSize(active.templateId);
    const sorted = [...active.panels].sort((a, b) => a.row - b.row || a.col - b.col);
    return sorted.map((panel, i) => {
      // placed[] mirrors the same row-major order as sorted — safe indexing.
      const placed = composed.placed[i]!;
      return {
        x: placed.col * (cellW + gap),
        y: placed.row * (cellH + gap),
        geometry: plotGeometry({ ...panel.spec, width: cellW, height: cellH }),
      };
    });
  }, [active, composed]);

  const openAdd = () => {
    setEditIndex(null);
    setDraft(EMPTY_DRAFT);
    setEditorOpen(true);
  };

  const openEdit = (index: number) => {
    if (!active) return;
    const panel = active.panels[index];
    if (!panel) return;
    setEditIndex(index);
    setDraft(draftFromSpec(panel.spec, panel.row, panel.col, panel.sourceResultId ?? ''));
    setEditorOpen(true);
  };

  const savePanel = () => {
    if (!active) return;
    const spec = buildPanelSpec(draft);
    if (!spec) {
      notify('error', t('figure.panel_data_invalid'));
      return;
    }
    const row = draft.row === '' ? undefined : Math.max(0, Math.floor(Number(draft.row) || 0));
    const col = draft.col === '' ? undefined : Math.max(0, Math.floor(Number(draft.col) || 0));
    const placement = {
      ...(row !== undefined ? { row } : {}),
      ...(col !== undefined ? { col } : {}),
      // '' means the user explicitly chose "manual data" — pass null so the
      // store does not substitute an unrelated latest result.
      sourceResultId: draft.sourceResultId === '' ? null : draft.sourceResultId,
    };
    if (editIndex === null) addPanel(active.id, spec, placement);
    else updatePanel(active.id, editIndex, spec, placement);
    setEditorOpen(false);
  };

  const draftSourceRecord = draft.sourceResultId
    ? results.find((r) => r.resultId === draft.sourceResultId)
    : undefined;
  const draftSourceLabel = draft.sourceResultId
    ? draftSourceRecord
      ? `${draftSourceRecord.pluginId} · ${
          draftSourceRecord.metrics[0]?.label ?? draftSourceRecord.resultId.slice(0, 8)
        }`
      : t('figure.source_result_missing')
    : t('figure.source_result_none');

  const submissionDoc: SubmissionDoc | null = active
    ? {
        templateId: active.templateId,
        caption: active.caption,
        panels: active.panels,
        export: exportSettings,
        hasProvenance: !!figureProvenance(active.panels, exportSettings.colorMode).record,
        provenanceComplete: provenanceComplete(active.panels),
      }
    : null;

  /** Failing-check count for one export format (0 = export straight away). */
  const failingFor = (format: FigureExportFormat): number => {
    if (!submissionDoc) return 0;
    return runSubmissionCheck(
      { ...submissionDoc, export: { ...exportSettings, format } },
      submitTarget,
    ).failedCount;
  };

  const doExport = async (format: FigureExportFormat) => {
    if (!active) return;
    try {
      // The chosen raster resolution must reach the exporter — the PDF
      // carries a raster too, so a hard-coded dpi made the export disagree
      // with the submission check.
      await trackTask(
        t('figure.task_export', { format: exportLabel(format) }),
        () =>
          exportSheet(active.id, format, exportSettings.rasterDpi, {
            pdfMode: pdfVector ? 'vector' : 'raster',
          }),
        () => void doExport(format),
      );
      notify('success', t('figure.exported', { format: exportLabel(format) }));
    } catch (err) {
      notify('error', t('figure.export_failed', { reason: String(err) }));
    }
  };

  /** Save the active sheet into the workspace `figures/` dir (no download). */
  const saveSheetToWorkspace = async (format: FigureExportFormat) => {
    const project = useProjectStore.getState().project;
    if (!active || !project) {
      notify('error', t('labs.no_project'));
      return;
    }
    try {
      const path = await trackTask(
        t('figure.task_save', { format: exportLabel(format) }),
        () =>
          saveFigureToWorkspace(
            project,
            { templateId: active.templateId, caption: active.caption, panels: active.panels },
            format,
            active.name || 'figure',
            exportSettings.rasterDpi,
            { ...figureProvenance(active.panels, exportSettings.colorMode), pdfMode: pdfVector ? 'vector' : 'raster' },
          ),
        () => void saveSheetToWorkspace(format),
      );
      notify('success', t('labs.saved_ws', { path }));
    } catch (err) {
      notify('error', t('figure.export_failed', { reason: String(err) }));
    }
  };

  /** FR-8: one stable-named zip with figure, caption, provenance, script and checklist. */
  const paperPackageOptions = (): PaperPackageOptions | null => {
    if (!active) return null;
    const prov = figureProvenance(active.panels, exportSettings.colorMode);
    if (!prov.record) {
      notify('error', t('prov.noRecord'));
      return null;
    }
    return {
      figure: { templateId: active.templateId, caption: active.caption, panels: active.panels },
      record: prov.record,
      caption: active.caption,
      dpi: exportSettings.rasterDpi,
      pdfMode: pdfVector ? 'vector' : 'raster',
      sourceResultIds: prov.sourceResultIds,
      check: submissionDoc
        ? runSubmissionCheck(
            { ...submissionDoc, export: { ...exportSettings, format: pdfVector ? 'pdf' : 'svg' } },
            submitTarget,
          )
        : undefined,
      t: (key, params) => td(key, params),
    };
  };

  /** Build once; both channels consume the same bytes. */
  const buildPaperZip = async (): Promise<Uint8Array | null> => {
    const opts = paperPackageOptions();
    return opts ? zipPaperPackage(await buildPaperPackage(opts)) : null;
  };

  const paperZipName = () =>
    `${safeArtifactStem(active?.name || 'figure')}-paper.zip`;

  const exportPaper = async () => {
    if (!active || paperBusy) return;
    setPaperBusy(true);
    try {
      const bytes = await trackTask(
        t('figure.task_paper'),
        buildPaperZip,
        () => void exportPaper(),
      );
      if (!bytes) return;
      await downloadBlob(paperZipName(), bytes, 'application/zip');
      notify('success', t('figure.paper_exported'));
    } catch (err) {
      notify('error', t('figure.paper_failed', { reason: String(err) }));
    } finally {
      setPaperBusy(false);
    }
  };

  /** Same paper package, written into the project's `results/` folder. */
  const savePaperToWorkspace = async () => {
    const project = useProjectStore.getState().project;
    if (!active || paperBusy) return;
    if (!project) {
      notify('error', t('labs.no_project'));
      return;
    }
    setPaperBusy(true);
    try {
      const bytes = await trackTask(
        t('figure.task_paper'),
        buildPaperZip,
        () => void savePaperToWorkspace(),
      );
      if (!bytes) return;
      const path = await saveBinaryArtifact(project, 'results', paperZipName(), bytes);
      notify('success', t('labs.saved_ws', { path }));
    } catch (err) {
      notify('error', t('figure.paper_failed', { reason: String(err) }));
    } finally {
      setPaperBusy(false);
    }
  };

  const confirmPendingExport = async () => {
    if (pendingExport === null) return;
    const format = pendingExport;
    setPendingExport(null);
    await doExport(format);
  };

  // Deleting a whole sheet (all panels at once) gets a confirm — it sits next
  // to positive actions in the toolbar and is easy to hit by accident. The
  // deletion itself stays reversible via undo. Ctrl+Z replays the most recent
  // deletion while focus is not in a text field.
  const handleDeleteSheet = () => {
    if (!active) return;
    const sheet = active;
    const index = sheets.findIndex((s) => s.id === sheet.id);
    deleteSheet(sheet.id);
    const restore = () => restoreSheet(sheet, index);
    pushUndo(restore);
    notify('info', t('figure.sheet_deleted', { name: sheet.name }), {
      label: t('common.undo'),
      run: restore,
    });
  };

  const handleRemovePanel = (index: number) => {
    if (!active) return;
    const sheetId = active.id;
    const panel = active.panels[index];
    if (!panel) return;
    const tag = panelTags.get(index) ?? autoPanelTag(index);
    removePanel(sheetId, index);
    const restore = () => restorePanel(sheetId, panel, index);
    pushUndo(restore);
    notify('info', t('figure.panel_removed', { tag }), {
      label: t('common.undo'),
      run: restore,
    });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'z') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (undoStack.current.length === 0) return;
      e.preventDefault();
      runUndo();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [runUndo]);

  const sheetActions =
    project && sheets.length > 0 ? (
      <>
        <Select
          nativeArrow className="figures-sheet-select"
          value={active?.id ?? ''}
          aria-label={t('figure.sheets')}
          onChange={(e) => setActive(e.target.value)}
        >
          {sheets.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Button size="sm" onClick={() => createSheet()}>
          + {t('figure.new_sheet')}
        </Button>
        <Button size="sm" variant="danger" onClick={() => setPendingDelete(true)}>
          {t('figure.delete_sheet')}
        </Button>
        <Button size="sm" onClick={() => { setCheckOpen(false); setCaptionOpen(true); }}
          data-tour="figure-caption">
          {t('submit.caption_generate')}
        </Button>
        <Button size="sm" variant="primary" onClick={() => { setCaptionOpen(false); setCheckOpen(true); }}>
          {t('submit.check')}
        </Button>
      </>
    ) : null;

  return (
    <ToolShell toolId="figures" headerExtra={sheetActions}>
      <ResearchPageHead toolId="figures" />
      {project && sheets.length === 0 && (
        <EmptyState
          icon={<LayersIcon size={30} strokeWidth={1.4} />}
          title={t('figure.no_sheets')}
          description={t('figure.no_sheets_hint')}
          actions={
            <Button variant="primary" onClick={() => createSheet()}>
              + {t('figure.new_sheet')}
            </Button>
          }
        />
      )}

      {active && (
        <div className="figures-main">
          <aside className="figures-side">
            <div className="figures-field">
              <label className="figures-label" htmlFor="figure-name">
                {t('project.name')}
              </label>
              <Input
                id="figure-name"
                value={active.name}
                onChange={(e) => updateSheet(active.id, { name: e.target.value })}
              />
            </div>

            <div className="figures-field">
              <label className="figures-label" htmlFor="figure-template">
                {t('figure.template')}
              </label>
              <Select
                id="figure-template"
                nativeArrow
                value={active.templateId}
                onChange={(e) => updateSheet(active.id, { templateId: e.target.value })}
              >
                {JOURNAL_TEMPLATES.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name}
                  </option>
                ))}
              </Select>
            </div>

            <div className="figures-side-header">
              <h2 className="figures-subtitle">
                {t('figure.panels')} ({active.panels.length})
              </h2>
              <Button
                id="figure-add-panel"
                size="sm" variant="primary"
                onClick={openAdd}
              >
                + {t('figure.add_panel')}
              </Button>
            </div>

            {active.panels.length === 0 && (
                <EmptyState
                  className="empty-state-compact"
                  icon={<LayersIcon size={28} strokeWidth={1.4} />}
                  title={t('figure.empty')}
                  description={t('figure.empty_hint')}
                  actions={
                    <Button
                      variant="primary" size="sm"
                      onClick={openAdd}
                    >
                      + {t('figure.add_panel')}
                    </Button>
                  }
                />
              )}

            <ul id="figure-panel-list" className="figures-panel-list" tabIndex={-1}>
              {active.panels.map((panel, index) => {
                // The renderer numbers the panels ROW-MAJOR; the sidebar must
                // use the same order or the tags disagree with the exported
                // figure (and with the submission checklist).
                const tag = panelTags.get(index) ?? autoPanelTag(index);
                const kind = panel.spec.series[0]?.kind ?? '';
                const name = panel.spec.series[0]?.name ?? '';
                const bound = panel.sourceResultId
                  ? results.find((r) => r.resultId === panel.sourceResultId)
                  : undefined;
                return (
                  <li key={index} className="figures-panel-item">
                    <span className="figures-panel-tag">{tag}</span>
                    <div className="figures-panel-info">
                      <div className="figures-panel-name" title={panel.spec.title || name}>
                        {panel.spec.title || name || kind}
                      </div>
                      <div className="figures-panel-meta">
                        {kind} · {t('figure.panel_row')} {panel.row} · {t('figure.panel_col')} {panel.col}
                      </div>
                      <div
                        className={`figures-panel-source${panel.sourceResultId ? (bound ? '' : ' is-missing') : ' is-unbound'}`}
                        title={panel.sourceResultId ?? t('figure.source_result_none')}
                      >
                        {panel.sourceResultId
                          ? bound
                            ? `${bound.pluginId} · ${bound.metrics[0]?.label ?? bound.resultId.slice(0, 8)}`
                            : t('figure.source_result_missing')
                          : t('figure.source_result_unbound')}
                      </div>
                    </div>
                    <div className="figures-panel-actions">
                      <Button
                        size="sm"
                        onClick={() => openEdit(index)}
                      >
                        {t('figure.edit')}
                      </Button>
                      <Button
                        size="sm" variant="danger"
                        aria-label={t('figure.remove_panel', { tag })}
                        onClick={() => handleRemovePanel(index)}
                      >
                        {t('common.delete')}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </aside>

          <section className="figures-stage">
            <div className="figures-preview" aria-label={t('figure.preview')} data-tour="figure-preview">
              {composed && (
                <FigureReadout panels={panelGeoms}>
                  <div
                    className="figures-preview-svg"
                    // Composed figure markup is fully generated by the core
                    // renderer (numeric layout + escaped text) — safe to inject.
                    dangerouslySetInnerHTML={{ __html: composed.markup }}
                  />
                </FigureReadout>
              )}
              {active.panels.length === 0 && <EmptyState title={t('figure.empty')} />}
            </div>

            <div className="figures-field">
              <label className="figures-label" htmlFor="figure-caption">
                {t('figure.caption')}
              </label>
              <Textarea
                id="figure-caption"
                className="figures-caption"
                rows={3}
                placeholder={t('figure.caption_placeholder')}
                value={active.caption}
                onChange={(e) => updateSheet(active.id, { caption: e.target.value })}
              />
            </div>

            <div id="figure-export-row" className="figures-export" tabIndex={-1}>
              <ExportArtifacts
                artifacts={[
                  ...(['svg', 'pdf', 'png600'] as FigureExportFormat[]).map((format) => ({
                    key: format,
                    // The debut tour's save step highlights the first
                    // workspace button — the SVG card. It must be the only tagged
                    // export so querySelector lands on the button that actually saves.
                    ...(format === 'svg' ? { dataTour: 'figure-save-ws' } : {}),
                    label: exportLabel(format),
                    filename: `${safeArtifactStem(active?.name || 'figure')}.${format === 'png600' ? 'png' : format}`,
                    mime: format === 'svg' ? 'image/svg+xml' : format === 'pdf' ? 'application/pdf' : 'image/png',
                    dir: 'figures' as const,
                    disabled: active.panels.length === 0,
                    downloadAction: () =>
                      failingFor(format) > 0 ? setPendingExport(format) : doExport(format),
                    workspaceAction: () => saveSheetToWorkspace(format),
                    content: () => null,
                    extra: format === 'pdf' ? (
                      <label className="figures-vector-toggle" title={t('figure.vector_pdf')}>
                        <Checkbox
                          checked={pdfVector}
                          onChange={(e) => setPdfVector(e.target.checked)}
                        />
                        {t('figure.vector_pdf')}
                      </label>
                    ) : undefined,
                  })),
                  {
                    key: 'paper',
                    label: t('figure.paper_package'),
                    filename: paperZipName(),
                    mime: 'application/zip',
                    dir: 'results',
                    disabled: active.panels.length === 0 || paperBusy,
                    downloadAction: () => exportPaper(),
                    workspaceAction: () => savePaperToWorkspace(),
                    content: () => null,
                  },
                ]}
              />
            </div>
          </section>
        </div>
      )}

      <Modal
        open={editorOpen}
        title={editIndex === null ? t('figure.add_panel') : t('figure.edit_panel')}
        width={520}
        onClose={() => setEditorOpen(false)}
        closeOnEscape={!sourceOpen}
        footer={
          <>
            <Button onClick={() => setEditorOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" onClick={savePanel}>
              {t('common.ok')}
            </Button>
          </>
        }
      >
        <div className="figures-editor">
          <div className="figures-editor-grid">
            <div className="figures-field">
              <label className="figures-label" htmlFor="panel-kind">
                {t('figure.panel_kind')}
              </label>
              <Select
                id="panel-kind"
                nativeArrow
                value={draft.kind}
                onChange={(e) => setDraft({ ...draft, kind: e.target.value as PanelKind })}
              >
                <option value="line">{t('figure.kind_line')}</option>
                <option value="scatter">{t('figure.kind_scatter')}</option>
                <option value="histogram">{t('figure.kind_histogram')}</option>
                <option value="bar">{t('figure.kind_bar')}</option>
                <option value="field">{t('figure.kind_field')}</option>
              </Select>
            </div>
            <div className="figures-field">
              <label className="figures-label" htmlFor="panel-title">
                {t('figure.panel_title')}
              </label>
              <Input
                id="panel-title"
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </div>
            <div className="figures-field">
              <label className="figures-label" htmlFor="panel-x">
                {t('figure.panel_xlabel')}
              </label>
              <Input
                id="panel-x"
                value={draft.xLabel}
                onChange={(e) => setDraft({ ...draft, xLabel: e.target.value })}
              />
            </div>
            <div className="figures-field">
              <label className="figures-label" htmlFor="panel-y">
                {t('figure.panel_ylabel')}
              </label>
              <Input
                id="panel-y"
                value={draft.yLabel}
                onChange={(e) => setDraft({ ...draft, yLabel: e.target.value })}
              />
            </div>
            <div className="figures-field">
              <label className="figures-label" htmlFor="panel-name">
                {t('figure.panel_name')}
              </label>
              <Input
                id="panel-name"
                value={draft.seriesName}
                onChange={(e) => setDraft({ ...draft, seriesName: e.target.value })}
              />
            </div>
            <div className="figures-field">
              <label className="figures-label" htmlFor="panel-color">
                {t('figure.panel_color')}
              </label>
              <input
                id="panel-color"
                type="color"
                className="input figures-color"
                value={draft.color}
                onChange={(e) => setDraft({ ...draft, color: e.target.value })}
              />
            </div>
            <div className="figures-field figures-field-small">
              <label className="figures-label" htmlFor="panel-row">
                {t('figure.panel_row')}
              </label>
              <Input
                id="panel-row"
                type="text"
                inputMode="numeric"
                placeholder="0"
                value={draft.row}
                onChange={(e) => setDraft({ ...draft, row: e.target.value })}
              />
            </div>
            <div className="figures-field figures-field-small">
              <label className="figures-label" htmlFor="panel-col">
                {t('figure.panel_col')}
              </label>
              <Input
                id="panel-col"
                type="text"
                inputMode="numeric"
                placeholder="0"
                value={draft.col}
                onChange={(e) => setDraft({ ...draft, col: e.target.value })}
              />
            </div>
          </div>

          <div className="figures-field">
            <label className="figures-label" htmlFor="panel-source">
              {t('figure.source_result')}
            </label>
            <Button unstyled
              id="panel-source"
              className="input figures-source-trigger"
              onClick={() => setSourceOpen(true)}
            >
              <span
                className={`figures-source-icon${draft.sourceResultId ? '' : ' is-unbound'}`}
                aria-hidden="true"
              >
                {draft.sourceResultId ? '∑' : '▾'}
              </span>
              <span className="figures-source-label">{draftSourceLabel}</span>
            </Button>
            <span className="figures-field-hint">{t('figure.source_result_hint')}</span>
          </div>

          <div className="figures-field">
            <label className="figures-label" htmlFor="panel-data">
              {t('figure.panel_data')}
            </label>
            <Textarea
              id="panel-data"
              className="figures-data"
              rows={7}
              placeholder={'0,1\n1,2.5\n2,4.1'}
              value={draft.dataText}
              onChange={(e) => setDraft({ ...draft, dataText: e.target.value })}
            />
            <span className="figures-field-hint">
              {draft.kind === 'field'
                ? t('figure.panel_data_hint_field')
                : t('figure.panel_data_hint')}
            </span>
          </div>
        </div>
      </Modal>

      <ResultPickerModal
        open={sourceOpen}
        value={draft.sourceResultId}
        onChoose={(resultId) => setDraft((d) => ({ ...d, sourceResultId: resultId }))}
        onClose={() => setSourceOpen(false)}
      />

      {submissionDoc && (
        <SubmissionCheckModal
          open={checkOpen}
          onClose={() => setCheckOpen(false)}
          doc={submissionDoc}
          targetId={submitTarget}
          onTargetChange={setSubmitTarget}
          settings={exportSettings}
          onSettingsChange={(patch) => setExportSettings((s) => ({ ...s, ...patch }))}
        />
      )}

      {active && (
        <CaptionGeneratorModal
          open={captionOpen}
          onClose={() => setCaptionOpen(false)}
          panels={active.panels}
          currentCaption={active.caption}
          onApply={(caption) => {
            updateSheet(active.id, { caption });
            notify('success', t('submit.caption_applied'));
          }}
        />
      )}

      <ConfirmDialog
        open={pendingDelete}
        title={t('figure.delete_sheet_confirm_title')}
        message={t('figure.delete_sheet_confirm', { name: active?.name ?? '' })}
        confirmLabel={t('figure.delete_sheet')}
        onConfirm={handleDeleteSheet}
        onClose={() => setPendingDelete(false)}
      />

      <ConfirmDialog
        open={pendingExport !== null}
        title={t('submit.export_confirm_title')}
        message={t('submit.export_confirm', {
          count: submissionDoc
            ? runSubmissionCheck(
                { ...submissionDoc, export: { ...exportSettings, format: pendingExport ?? 'svg' } },
                submitTarget,
              ).failedCount
            : 0,
        })}
        confirmLabel={t('submit.export_continue')}
        onConfirm={() => void confirmPendingExport()}
        onClose={() => setPendingExport(null)}
      />
    </ToolShell>
  );
}
