// ==========================================================================
// Ergalics Studio — Report Builder (/report, F8 / FR8.4–FR8.6)
//
// Left: saved reports + ordered section editor (heading / markdown / figure
// / table / runs-summary / filter). Right: live self-contained HTML preview
// in an iframe (srcdoc) plus export/download. Specs persist in
// project.state.reports via the research store.
// ==========================================================================

import { Button, Checkbox, Input, Select, Textarea } from '@ergalics/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { td, useT } from '@/i18n';
import { ToolShell } from '@/components/ToolShell';
import { ResearchPageHead } from '@/pages/research/ResearchPageHead';
import { PaperPreview } from '@/components/PaperPreview';
import { useAppStore } from '@/stores/appStore';
import { useProjectStore } from '@/stores/projectStore';
import { useExperimentStore } from '@/stores/experimentStore';
import { useResultStore } from '@/stores/resultStore';
import { useResearchStore } from '@/stores/researchStore';
import { useTrackedTask } from '@/stores/taskStore';
import { buildReportHtml } from '@/core/report/builder';
import type { ReportSection, ReportSpec, ReportTheme, ReportLang } from '@/core/report/builder';
import { downloadBlob } from '@/core/download';
import { ExportArtifacts } from '@/components/ExportArtifacts';
import { DataFilePickField } from '@/components/DataFilePickerModal';

type SectionType = ReportSection['type'];

interface SectionDraft {
  type: SectionType;
  text: string;
  level: 1 | 2 | 3;
  sheetId: string;
  caption: string;
  tableId: string;
  title: string;
  fileId: string;
  maxRows: string;
  includeFull: boolean;
  filterId: string;
  field: string;
  label: string;
  kind: 'range' | 'categorical';
  /** Result record referenced by a method section. */
  resultId: string;
}

// EG4-35: per-section ids are generated fresh on addSection/fromSection —
// EMPTY_SECTION is a shared module constant, and copying fixed ids from it
// made every table (and every filter) in a report share one DOM id, so the
// filter controls cross-drove all tables and the exported HTML duplicated ids.
const freshTableId = (): string => `t${crypto.randomUUID().slice(0, 8)}`;
const freshFilterId = (): string => `f${crypto.randomUUID().slice(0, 8)}`;

const EMPTY_SECTION: SectionDraft = {
  type: 'heading',
  text: '',
  level: 2,
  sheetId: '',
  caption: '',
  tableId: '',
  title: '',
  fileId: '',
  maxRows: '200',
  includeFull: false,
  filterId: '',
  field: '',
  label: '',
  kind: 'range',
  resultId: '',
};

function toSection(d: SectionDraft): ReportSection | null {
  switch (d.type) {
    case 'heading':
      return d.text.trim() ? { type: 'heading', text: d.text, level: d.level } : null;
    case 'markdown':
      return d.text.trim() ? { type: 'markdown', text: d.text } : null;
    case 'figure':
      return d.sheetId ? { type: 'figure', sheetId: d.sheetId, caption: d.caption || undefined } : null;
    case 'table':
      if (!d.tableId.trim() || !d.fileId) return null;
      return {
        type: 'table',
        id: d.tableId.trim(),
        fileId: d.fileId,
        title: d.title || undefined,
        maxRows: Math.max(1, Math.floor(Number(d.maxRows)) || 200),
        includeFull: d.includeFull,
      };
    case 'runs-summary':
      return { type: 'runs-summary' };
    case 'method':
      return d.resultId.trim()
        ? { type: 'method', resultId: d.resultId.trim(), title: d.title || undefined }
        : null;
    case 'filter':
      return d.filterId.trim() && d.field.trim()
        ? {
            type: 'filter',
            id: d.filterId.trim(),
            field: d.field.trim(),
            label: d.label || undefined,
            kind: d.kind,
          }
        : null;
  }
}

function fromSection(s: ReportSection): SectionDraft {
  const d = { ...EMPTY_SECTION, type: s.type, tableId: freshTableId(), filterId: freshFilterId() };
  if (s.type === 'heading') {
    d.text = s.text;
    d.level = s.level ?? 2;
  } else if (s.type === 'markdown') {
    d.text = s.text;
  } else if (s.type === 'figure') {
    d.sheetId = s.sheetId ?? '';
    d.caption = s.caption ?? '';
  } else if (s.type === 'table') {
    d.tableId = s.id;
    d.fileId = s.fileId ?? '';
    d.title = s.title ?? '';
    d.maxRows = String(s.maxRows ?? 200);
    d.includeFull = !!s.includeFull;
  } else if (s.type === 'filter') {
    d.filterId = s.id;
    d.field = s.field;
    d.label = s.label ?? '';
    d.kind = s.kind;
  }
  return d;
}

export default function ReportBuilderPage() {
  const t = useT();
  const notify = useAppStore((s) => s.notify);
  const project = useProjectStore((s) => s.project);
  const runs = useExperimentStore((s) => s.runs);
  // Result records back the method sections: a report that shows numbers
  // without the method that produced them is not reproducible.
  const results = useResultStore((s) => s.records);
  const loadRuns = useExperimentStore((s) => s.loadRuns);
  const saveReportStore = useResearchStore((s) => s.saveReport);
  const deleteReportStore = useResearchStore((s) => s.deleteReport);

  const reports = useMemo(() => project?.state.reports ?? [], [project]);
  const sheets = project?.state.figureSheets ?? [];
  // Parse-sniffed: the table section embeds parsed rows, so simulation-config
  // JSON files (which can never parse) must not be offered here. The listing
  // lives in the shared picker (DataFilePickField) now.

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [theme, setTheme] = useState<ReportTheme>('light');
  const [lang, setLang] = useState<ReportLang>('zh');
  const [drafts, setDrafts] = useState<SectionDraft[]>([]);
  const [html, setHtml] = useState('');
  /** Bumped on every rebuild — the preview iframe keys on it so each new
   *  document remounts a fresh iframe (Chromium will not reliably repaint an
   *  existing srcdoc iframe, which left the preview blank until a reload). */
  const [buildId, setBuildId] = useState(0);
  const [exporting, setExporting] = useState(false);

  // Undo for structural edits (add / move / delete). Text editing keeps the
  // browser's native undo; Ctrl+Z here only fires when focus is outside fields.
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const undoStack = useRef<Array<() => void>>([]);
  const pushUndo = useCallback((run: () => void) => {
    undoStack.current.push(run);
    if (undoStack.current.length > 30) undoStack.current.shift();
  }, []);
  const runUndo = useCallback(() => {
    const item = undoStack.current.pop();
    if (item) item();
  }, []);

  const trackTask = useTrackedTask();

  useEffect(() => {
    void loadRuns();
  }, [loadRuns, project?.id]);

  const spec: ReportSpec | null = useMemo(() => {
    if (!project) return null;
    const sections = drafts
      .map(toSection)
      .filter((s): s is ReportSection => s !== null);
    return {
      id: selectedId ?? undefined,
      name: name || undefined,
      title: title || name || 'Report',
      subtitle: subtitle || undefined,
      theme,
      lang,
      sections,
    };
  }, [project, drafts, selectedId, name, title, subtitle, theme, lang]);

  // Live preview: debounced rebuild on edits; the core is synchronous apart
  // from figures, the delay only smooths fast typing.
  useEffect(() => {
    let cancelled = false;
    if (!project || !spec) {
      setHtml('');
      return;
    }
    const timer = setTimeout(() => {
      void buildReportHtml(project, spec, { runs, results })
        .then((out) => {
          if (!cancelled) {
            setHtml(out);
            setBuildId((n) => n + 1);
          }
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [project, spec, runs, results]);

  const beginNew = () => {
    const id = crypto.randomUUID();
    setSelectedId(id);
    setName(`report-${new Date().toISOString().slice(0, 10)}`);
    setTitle('');
    setSubtitle('');
    setTheme('light');
    setLang('zh');
    setDrafts([]);
  };

  const openReport = useCallback((r: ReportSpec) => {
    setSelectedId(r.id ?? null);
    setName(r.name ?? '');
    setTitle(r.title);
    setSubtitle(r.subtitle ?? '');
    setTheme(r.theme ?? 'light');
    setLang(r.lang ?? 'zh');
    setDrafts(r.sections.map(fromSection));
  }, []);

  // The builder used to open blank: saved sections (including ones appended by
  // 数据分析's "插入报告") only appeared after clicking a report in the list.
  // When nothing is selected, open the last saved report — the same one
  // "插入报告" appends to — so switching to this tab shows the new paragraph.
  useEffect(() => {
    if (selectedId) return;
    const last = reports[reports.length - 1];
    if (last) openReport(last);
  }, [reports, selectedId, openReport]);

  const addSection = (type: SectionType) => {
    const prev = draftsRef.current;
    pushUndo(() => setDrafts(prev));
    setDrafts((arr) => [
      ...arr,
      // Fresh ids per section (EG4-35) — never the shared constant's.
      { ...EMPTY_SECTION, type, tableId: freshTableId(), filterId: freshFilterId() },
    ]);
  };

  const patchDraft = (i: number, patch: Partial<SectionDraft>) => {
    setDrafts((arr) => arr.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  };

  const move = (i: number, dir: -1 | 1) => {
    const prev = draftsRef.current;
    const j = i + dir;
    if (j < 0 || j >= prev.length) return;
    pushUndo(() => setDrafts(prev));
    setDrafts((arr) => {
      const next = arr.slice();
      const [item] = next.splice(i, 1);
      next.splice(j, 0, item!);
      return next;
    });
  };

  const removeSection = (i: number) => {
    const prev = draftsRef.current;
    const removed = prev[i];
    if (!removed) return;
    pushUndo(() => setDrafts(prev));
    setDrafts((arr) => arr.filter((_, j) => j !== i));
    notify('info', t('report.section_removed', { type: td(`report.section_${removed.type}`) }), {
      label: t('common.undo'),
      run: () => setDrafts(prev),
    });
  };

  const deleteReport = (report: ReportSpec) => {
    if (!report.id) return;
    deleteReportStore(report.id);
    if (selectedId === report.id) beginNew();
    const restore = () => {
      saveReportStore(report);
      openReport(report);
    };
    pushUndo(restore);
    notify('info', t('report.deleted', { name: report.name || report.title }), {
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

  const handleSave = () => {
    if (!spec) return;
    const id = selectedId ?? crypto.randomUUID();
    setSelectedId(id);
    saveReportStore({ ...spec, id, updatedAt: Date.now() });
    notify('success', t('report.saved'));
  };

  const handleExport = async () => {
    if (!project || !spec || exporting) return;
    setExporting(true);
    try {
      await trackTask(
        t('report.task_export'),
        async () => {
          const out = await buildReportHtml(project, spec, { runs, results });
          const safeName = (spec.name || 'report').replace(/[^\w.-]+/g, '_');
          downloadBlob(`${safeName}.html`, new TextEncoder().encode(out), 'text/html');
        },
        () => void handleExport(),
      );
      notify('success', t('report.export_done'));
    } catch (err) {
      notify('error', t('report.export_failed', { reason: String(err) }));
    } finally {
      setExporting(false);
    }
  };

  return (
    <ToolShell toolId="report">
      <ResearchPageHead toolId="report" />
      {project && (
        <div className="report-main">
          <aside className="figures-side report-side">
            <div className="figures-side-header">
              <h2 className="figures-subtitle">{t('report.reports')}</h2>
              <Button size="sm" variant="primary" onClick={beginNew}>
                + {t('report.new')}
              </Button>
            </div>
            <ul className="figures-panel-list">
              {reports.map((r) => (
                <li
                  key={r.id}
                  className={`figures-panel-item${selectedId === r.id ? ' figures-panel-active' : ''}`}
                >
                  <Button unstyled className="figures-panel-select" onClick={() => openReport(r)}>
                    <div className="figures-panel-name">{r.name || r.title}</div>
                    <div className="figures-panel-meta">{r.sections.length} sections</div>
                  </Button>
                  <div className="figures-panel-actions">
                    <Button
                      size="sm" variant="danger"
                      onClick={() => deleteReport(r)}
                    >
                      {t('common.delete')}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
            {reports.length === 0 && <div className="empty-hint">{t('report.no_reports')}</div>}

            <div className="report-meta">
              <label className="figures-label">{t('report.name')}
                <Input value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label className="figures-label">{t('report.report_title')}
                <Input value={title} onChange={(e) => setTitle(e.target.value)} />
              </label>
              <label className="figures-label">{t('report.subtitle')}
                <Input value={subtitle} onChange={(e) => setSubtitle(e.target.value)} />
              </label>
              <div className="sweep-row">
                <label className="figures-label">{t('report.theme')}
                  <Select nativeArrow value={theme} onChange={(e) => setTheme(e.target.value as ReportTheme)}>
                    <option value="light">{t('report.theme_light')}</option>
                    <option value="dark">{t('report.theme_dark')}</option>
                  </Select>
                </label>
                <label className="figures-label">{t('report.lang')}
                  <Select nativeArrow value={lang} onChange={(e) => setLang(e.target.value as ReportLang)}>
                    <option value="zh">{t('report.lang_zh')}</option>
                    <option value="en">{t('report.lang_en')}</option>
                  </Select>
                </label>
              </div>
            </div>

            <div className="figures-side-header">
              <h2 className="figures-subtitle">{t('report.sections')}</h2>
              <DropdownAdd onAdd={addSection} />
            </div>
            <ul className="report-section-list">
              {drafts.map((d, i) => (
                <li key={i} className="report-section-item">
                  <div className="report-section-head">
                    <span className="figures-panel-tag">{i + 1}</span>
                    <strong>{td(`report.section_${d.type}`)}</strong>
                    <span className="report-section-buttons">
                      <Button
                        size="sm"
                        aria-label={t('report.move_up')}
                        title={t('report.move_up')}
                        onClick={() => move(i, -1)}
                      >
                        ↑
                      </Button>
                      <Button
                        size="sm"
                        aria-label={t('report.move_down')}
                        title={t('report.move_down')}
                        onClick={() => move(i, 1)}
                      >
                        ↓
                      </Button>
                      <Button
                        size="sm" variant="danger"
                        aria-label={t('report.remove_section')}
                        title={t('report.remove_section')}
                        onClick={() => removeSection(i)}
                      >
                        ×
                      </Button>
                    </span>
                  </div>
                  {(d.type === 'heading' || d.type === 'markdown') && (
                    <>
                      {d.type === 'heading' && (
                        <Select
                          nativeArrow
                          value={d.level}
                          onChange={(e) => patchDraft(i, { level: Number(e.target.value) as 1 | 2 | 3 })}
                        >
                          <option value={1}>H1</option>
                          <option value={2}>H2</option>
                          <option value={3}>H3</option>
                        </Select>
                      )}
                      <Textarea
                        aria-label={`${i + 1}. ${td(`report.section_${d.type}`)}`}
                        rows={d.type === 'markdown' ? 4 : 1}
                        value={d.text}
                        onChange={(e) => patchDraft(i, { text: e.target.value })}
                      />
                    </>
                  )}
                  {d.type === 'figure' && (
                    <div className="report-field-grid">
                      <Select nativeArrow value={d.sheetId} onChange={(e) => patchDraft(i, { sheetId: e.target.value })}>
                        <option value="">{t('report.figure_pick')}</option>
                        {sheets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </Select>
                      <Input placeholder={t('figure.caption')} value={d.caption}
                        onChange={(e) => patchDraft(i, { caption: e.target.value })} />
                    </div>
                  )}
                  {d.type === 'table' && (
                    <div className="report-field-grid">
                      <DataFilePickField
                        value={d.fileId}
                        placeholderKey="report.table_file"
                        onChange={(name) => patchDraft(i, { fileId: name })}
                      />
                      <Input placeholder={t('report.table_id')} value={d.tableId}
                        onChange={(e) => patchDraft(i, { tableId: e.target.value })} />
                      <Input placeholder={t('report.table_title')} value={d.title}
                        onChange={(e) => patchDraft(i, { title: e.target.value })} />
                      <Input title={t('report.max_rows')} value={d.maxRows}
                        onChange={(e) => patchDraft(i, { maxRows: e.target.value })} />
                      <label className="research-check">
                        <Checkbox checked={d.includeFull}
                          onChange={(e) => patchDraft(i, { includeFull: e.target.checked })} />
                        {t('report.include_full')}
                      </label>
                    </div>
                  )}
                  {d.type === 'filter' && (
                    <div className="report-field-grid">
                      <Input placeholder={t('report.filter_id')} value={d.filterId}
                        onChange={(e) => patchDraft(i, { filterId: e.target.value })} />
                      <Input placeholder={t('report.filter_field')} value={d.field}
                        onChange={(e) => patchDraft(i, { field: e.target.value })} />
                      <Input placeholder={t('report.filter_label')} value={d.label}
                        onChange={(e) => patchDraft(i, { label: e.target.value })} />
                      <Select nativeArrow value={d.kind}
                        onChange={(e) => patchDraft(i, { kind: e.target.value as 'range' | 'categorical' })}>
                        <option value="range">{t('report.filter_range')}</option>
                        <option value="categorical">{t('report.filter_categorical')}</option>
                      </Select>
                    </div>
                  )}
                  {d.type === 'runs-summary' && (
                    <span className="figures-panel-meta">{runs.length} runs</span>
                  )}
                  {d.type === 'method' && (
                    <div className="report-field-grid">
                      <Input placeholder={t('report.method_result_id')} value={d.resultId}
                        onChange={(e) => patchDraft(i, { resultId: e.target.value })} />
                      <Input placeholder={t('report.method_title')} value={d.title}
                        onChange={(e) => patchDraft(i, { title: e.target.value })} />
                    </div>
                  )}
                </li>
              ))}
            </ul>

            <div className="sweep-actions">
              <Button onClick={handleSave}>{t('report.save')}</Button>
              <ExportArtifacts
                artifacts={[
                  {
                    key: 'html',
                    label: t('report.export'),
                    filename: `${(spec?.name || 'report').replace(/[^\w.-]+/g, '_')}.html`,
                    mime: 'text/html',
                    dir: 'manuscript',
                    disabled: exporting || !html,
                    content: () => html,
                  },
                ]}
              />
            </div>
          </aside>

          <section className="report-preview-wrap">
            {/* Shared paper preview: fixed 794px A4 paper, zoom scales the
                paper (transform) instead of reflowing the layout. */}
            <PaperPreview
              srcDoc={html || null}
              buildId={buildId}
              sandbox="allow-scripts"
              ariaLabel={t('report.preview')}
            />
          </section>
        </div>
      )}
    </ToolShell>
  );
}

function DropdownAdd({ onAdd }: { onAdd: (type: SectionType) => void }) {
  const t = useT();
  const types: SectionType[] = ['heading', 'markdown', 'figure', 'table', 'runs-summary', 'filter', 'method'];
  return (
    <Select
      nativeArrow className="btn-sm report-add-select"
      value=""
      onChange={(e) => {
        if (e.target.value) onAdd(e.target.value as SectionType);
        e.target.value = '';
      }}
    >
      <option value="">+ {t('report.add_section')}</option>
      {types.map((ty) => (
        <option key={ty} value={ty}>{td(`report.section_${ty}`)}</option>
      ))}
    </Select>
  );
}
