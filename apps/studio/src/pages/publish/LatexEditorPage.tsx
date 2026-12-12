// ==========================================================================
// Ergalics Studio — LaTeX online editor (/studio/latex-editor)
//
// Split view: raw `.tex` source on the left, a live KaTeX preview on the
// right. Figures come from Figure Studio (one click inserts a matching
// `\includesvg` block and exports the SVG with the manuscript); equations are
// composed in a visual builder. The PDF button prints the preview, which in
// every modern browser is "Save as PDF" — no server-side TeX required.
// ==========================================================================

import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { ToolShell } from '@/components/ToolShell';
import { ExportArtifacts } from '@/components/ExportArtifacts';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { PaperPreview } from '@/components/PaperPreview';
import { useAppStore } from '@/stores/appStore';
import { getProjectRepoPath, useProjectStore } from '@/stores/projectStore';
import { readWorkspaceImage } from '@/core/workspace/images';
import { usePublishStore } from '@/stores/publishStore';
import {
  LATEX_TEMPLATES,
  applyLatexTemplate,
  equationSnippet,
  figureSnippet,
  imageFigureSnippet,
  getLatexTemplate,
  insertLatexSnippet,
  latexPreviewBody,
  latexPreviewHtml,
  renderBibtexFile,
  starterLatex,
  type LatexTemplateId,
} from '@/core/publish/latex';
import {
  figureSheetPath,
  figureSheetSvg,
  figureSlug,
  makeFigureResolver,
  referencedFigures,
  referencedImages,
} from '@/core/publish/bridge';
import { CITATION_STYLES, type CitationStyle } from '@/core/publish/citation';
import { getCasService } from '@/core/cas';
import { latexToCasInput, replaceSelectedMath, symbolicToNumericCode } from '@/core/cas/latex';
import type { CasOutcome } from '@/core/cas';
import { buildManuscriptPdf } from '@/core/publish/pdf';
import type { ManuscriptRecord } from '@/core/publish/state';
import {
  manuscriptBundle,
  manuscriptStem,
  nextWorkspaceStem,
} from '@/core/publish/unique';
import type { FigureSheet } from '@/types/project';
import { FigurePickerModal, type PickedFigure } from './FigurePickerModal';
import {
  usePublishState,
  writePublishArtifacts,
} from './shared';

const EMPTY_SHEETS: FigureSheet[] = [];

const EQUATION_PRESETS: Array<{ id: string; tex: string }> = [  { id: 'fraction', tex: '\\frac{a}{b}' },
  { id: 'sqrt', tex: '\\sqrt{x^2 + y^2}' },
  { id: 'integral', tex: '\\int_{0}^{\\infty} e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}' },
  { id: 'sum', tex: '\\sum_{i=1}^{n} x_i' },
  { id: 'matrix', tex: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}' },
  { id: 'greek', tex: '\\alpha, \\beta, \\gamma, \\Delta, \\mu, \\sigma' },
];

export default function LatexEditorPage() {
  const t = useT();
  const notify = useAppStore((s) => s.notify);
  const fileOpsVersion = useAppStore((s) => s.fileOpsVersion);
  const project = useProjectStore((s) => s.project);
  const publish = usePublishState();
  const saveManuscript = usePublishStore((s) => s.saveManuscript);
  const deleteManuscript = usePublishStore((s) => s.deleteManuscript);
  const setActiveManuscript = usePublishStore((s) => s.setActiveManuscript);

  const manuscripts = publish.manuscripts;
  const active =
    manuscripts.find((m) => m.id === publish.activeManuscriptId) ?? manuscripts[0] ?? null;

  const [source, setSource] = useState('');
  const [name, setName] = useState('');
  const [templateId, setTemplateId] = useState<LatexTemplateId>('ieee');
  const [style, setStyle] = useState<CitationStyle>('ieee');
  const [equationOpen, setEquationOpen] = useState(false);
  const [equationTex, setEquationTex] = useState('E = mc^2');
  const [casTex, setCasTex] = useState('\\int_0^1 x^2 dx');
  const [casResult, setCasResult] = useState<CasOutcome | null>(null);
  const [casBusy, setCasBusy] = useState(false);
  const [casValue, setCasValue] = useState('1');
  const [casUnit, setCasUnit] = useState('m');
  const [deleteTarget, setDeleteTarget] = useState<ManuscriptRecord | null>(null);
  const [replaceStarter, setReplaceStarter] = useState(false);
  const [figurePickerOpen, setFigurePickerOpen] = useState(false);
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const sheets = project?.state.figureSheets ?? EMPTY_SHEETS;
  const library = publish.library;

  // Load the active manuscript into the editor. `active?.id` (not `active`)
  // keeps the effect from firing on every store write (autosave).
  useEffect(() => {
    if (!active) {
      setSource('');
      setName('');
      return;
    }
    setSource(active.source);
    setName(active.name);
    setTemplateId(active.templateId);
    setStyle(active.citationStyle);
  }, [active?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Debounced write-through autosave. Does not bump `active.id`, so typing
  // never resets the textarea and never fights the effect above.
  useEffect(() => {
    if (!active) return;
    if (
      source === active.source &&
      name === active.name &&
      templateId === active.templateId &&
      style === active.citationStyle
    ) {
      return;
    }
    const timer = setTimeout(() => {
      saveManuscript({
        ...active,
        name: name.trim() || t('publish.common.untitled'),
        source,
        templateId,
        citationStyle: style,
        updatedAt: Date.now(),
      });
    }, 600);
    return () => clearTimeout(timer);
  }, [source, name, templateId, style, active, saveManuscript, t]);

  // Image refs change far less often than the source text: key the effect on
  // the referenced paths (and workspace writes), not on every keystroke.
  const imagePathsKey = useMemo(() => referencedImages(source).join('\n'), [source]);
  useEffect(() => {
    const paths = imagePathsKey ? imagePathsKey.split('\n') : [];
    if (!project || paths.length === 0) {
      setImageUrls((previous) => (Object.keys(previous).length === 0 ? previous : {}));
      return undefined;
    }
    let alive = true;
    const root = getProjectRepoPath(project);
    void Promise.all(
      paths.map(async (path): Promise<[string, string | null]> => [
        path,
        await readWorkspaceImage(root, path),
      ]),
    ).then((entries) => {
      if (!alive) return;
      const next: Record<string, string> = {};
      for (const [path, url] of entries) if (url) next[path] = url;
      setImageUrls(next);
    });
    return () => {
      alive = false;
    };
  }, [imagePathsKey, project, fileOpsVersion]);

  const resolveFigure = useMemo(
    () => makeFigureResolver(sheets, imageUrls),
    [sheets, imageUrls],
  );
  const previewHtml = useMemo(() => {
    if (!source.trim()) return '';
    return latexPreviewHtml(source, {
      entries: library,
      style,
      templateId,
      resolveFigure,
    });
  }, [source, library, style, templateId, resolveFigure]);

  // Switching the journal template rewrites the preamble (document class,
  // required packages, bibliography style) and re-themes the preview. The
  // author's body text is never touched.
  const changeTemplate = (next: LatexTemplateId) => {
    setTemplateId(next);
    if (source.trim()) setSource(applyLatexTemplate(source, next));
  };

  const equationPreview = useMemo(
    () => latexPreviewBody(`$$${equationTex}$$`, { entries: library, style }),
    [equationTex, library, style],
  );

  const createManuscript = () => {
    const now = Date.now();
    const record: ManuscriptRecord = {
      id: crypto.randomUUID(),
      name: `${t('publish.common.untitled')} ${manuscripts.length + 1}`,
      templateId: 'ieee',
      citationStyle: 'ieee',
      source: starterLatex('ieee'),
      createdAt: now,
      updatedAt: now,
    };
    saveManuscript(record);
    notify('success', t('publish.common.saved'));
  };

  const insertAtCursor = (snippet: string) => {
    const el = textareaRef.current;
    const { source: next, caret } = insertLatexSnippet(
      source,
      snippet,
      el?.selectionStart ?? source.length,
      el?.selectionEnd ?? source.length,
    );
    setSource(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(caret, caret);
    });
  };

  const insertFigure = (sheetId: string, width: number) => {
    const sheet = sheets.find((s) => s.id === sheetId);
    if (!sheet) return;
    const slug = figureSlug(sheet.name, sheet.id.slice(0, 8));
    insertAtCursor(
      `\n${figureSnippet(figureSheetPath(sheet), sheet.caption || sheet.name, `fig:${slug}`, width)}\n`,
    );
    notify('success', t('publish.latex.figure_inserted'));
  };

  const insertWorkspaceImage = (path: string) => {
    const base = path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
    const slug = figureSlug(base, 'image');
    insertAtCursor(`\n${imageFigureSnippet(path, base, `fig:${slug}`)}\n`);
    notify('success', t('publish.latex.image_inserted'));
  };

  const pickFigure = (figure: PickedFigure) => {
    setFigurePickerOpen(false);
    if (figure.kind === 'sheet') insertFigure(figure.id, 0.9);
    else insertWorkspaceImage(figure.path);
  };

  const insertEquation = () => {
    insertAtCursor(`\n${equationSnippet(equationTex)}\n`);
    setEquationOpen(false);
    notify('success', t('publish.latex.equation_inserted'));
  };

  /** Selected formula → CAS → manuscript, without leaving the workbench. */
  const runCas = async () => {
    setCasBusy(true);
    try {
      const input = latexToCasInput(casTex);
      const result = await getCasService().run(input);
      setCasResult(result);
      if (!result.ok) notify('error', t('publish.latex.cas_failed', { error: result.error ?? '' }));
    } catch (err) {
      notify('error', t('publish.latex.cas_failed', { error: err instanceof Error ? err.message : String(err) }));
    } finally {
      setCasBusy(false);
    }
  };

  const insertCasResult = () => {
    if (!casResult?.ok || !casResult.latex) return;
    const el = textareaRef.current;
    const start = el?.selectionStart ?? source.length;
    const end = el?.selectionEnd ?? source.length;
    const next = replaceSelectedMath(source, start, end, casResult.latex);
    setSource(next.source);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(next.caret, next.caret);
    });
  };

  const insertCasCode = () => {
    if (!casResult) return;
    const value = Number(casValue);
    const bindings: Record<string, { value: number; unit?: string }> = Number.isFinite(value)
      ? { x: { value, ...(casUnit ? { unit: casUnit } : {}) } }
      : {};
    const code = symbolicToNumericCode(latexToCasInput(casTex), casResult, bindings);
    insertAtCursor(`\n\`\`\`python\n${code}\n\`\`\`\n`);
  };

  const texStem = (name || 'manuscript').replace(/[^\w.-]+/g, '_');
  const buildPdf = () =>
    buildManuscriptPdf(source, {
      entries: library,
      style,
      templateId,
      resolveFigure,
    });

  const handleSaveWorkspace = async () => {
    if (!project) {
      notify('warning', t('publish.common.no_project'));
      return;
    }
    if (!active) {
      notify('warning', t('publish.latex.no_manuscript'));
      return;
    }
    try {
      const displayName = name.trim() || t('publish.common.untitled');
      // The workspace file name follows the manuscript name (HELLO →
      // manuscript/HELLO.tex). Other manuscripts reserve their stems, so a
      // duplicate name gets `-2`; re-saving keeps the same bundle.
      const stem = nextWorkspaceStem(
        displayName,
        manuscripts
          .filter((m) => m.id !== active.id)
          .map((m) => m.workspaceStem ?? manuscriptStem(m.name)),
      );
      const bundle = manuscriptBundle(stem);
      // Flush the editor buffer first: the write-through autosave is
      // debounced, so project.state could still hold the previous text.
      const manuscript: ManuscriptRecord = {
        ...active,
        name: displayName,
        source,
        templateId,
        citationStyle: style,
        workspaceStem: stem,
        updatedAt: Date.now(),
      };
      saveManuscript(manuscript);
      const files: Array<{ path: string; content?: string; bytes?: Uint8Array }> = [
        { path: bundle.tex, content: source },
        { path: 'manuscript/references.bib', content: renderBibtexFile(library) },
      ];
      // Archive the PDF next to the sources so the workspace holds a complete
      // submission bundle. A layout failure must not block the text files.
      try {
        files.push({
          path: bundle.pdf,
          bytes: await buildManuscriptPdf(source, {
            entries: library,
            style,
            templateId,
            resolveFigure,
          }),
        });
      } catch {
        notify('warning', t('publish.latex.pdf_failed'));
      }
      const wanted = new Set(referencedFigures(source));
      for (const sheet of sheets) {
        const file = figureSheetPath(sheet);
        const bare = file.replace(/^figures\//, '');
        // A manuscript written before the path gained its id suffix refers
        // to the plain slug — match that too, or the figure would silently
        // drop out of the bundle.
        const legacy = figureSlug(sheet.name, sheet.id.slice(0, 8));
        if (
          wanted.has(bare) ||
          wanted.has(file) ||
          wanted.has(legacy) ||
          wanted.has(`${legacy}.svg`)
        ) {
          files.push({ path: file, content: figureSheetSvg(sheet) });
        }
      }
      // Renaming a manuscript renames its bundle: remove the old copies.
      const cleanup =
        active.workspaceStem && active.workspaceStem !== stem
          ? [manuscriptBundle(active.workspaceStem).tex, manuscriptBundle(active.workspaceStem).pdf]
          : [];
      const written = await writePublishArtifacts(
        files,
        `${manuscript.name} (${manuscript.templateId})`,
        { cleanup },
      );
      notify('success', t('publish.common.workspace_saved', { path: written.join(', ') }));
    } catch (err) {
      notify('error', t('publish.common.error', { reason: String(err) }));
    }
  };

  const template = getLatexTemplate(templateId);
  const safeSource = source || '';

  return (
    <ToolShell toolId="latex-editor">
      <div className="publish-page">
        <aside className="publish-side">
          <div className="publish-side-head">
            <h2 className="publish-side-title">{t('publish.latex.manuscripts')}</h2>
            <button type="button" className="btn btn-sm btn-primary" data-tour="publish-new" onClick={createManuscript}>
              + {t('publish.latex.new')}
            </button>
          </div>
          <ul className="publish-list">
            {manuscripts.map((m) => (
              <li
                key={m.id}
                className={`publish-list-item${m.id === active?.id ? ' is-active' : ''}`}
              >
                <button
                  type="button"
                  className="publish-list-select"
                  onClick={() => setActiveManuscript(m.id)}
                >
                  <span className="publish-list-name">{m.name}</span>
                  <span className="publish-list-meta">
                    {getLatexTemplate(m.templateId).label} · {m.citationStyle.toUpperCase()}
                    {m.workspaceStem ? ` · manuscript/${m.workspaceStem}.tex` : ''}
                  </span>
                </button>
                <button
                  type="button"
                  className="publish-delete"
                  aria-label={t('publish.common.delete')}
                  title={t('publish.common.delete')}
                  onClick={() => setDeleteTarget(m)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          {manuscripts.length === 0 && (
            <p className="publish-muted">{t('publish.common.none')}</p>
          )}

          <div className="publish-field">
            <label className="publish-label">
              {t('publish.common.name')}
              <input
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={!active}
              />
            </label>
            <label className="publish-label">
              {t('publish.common.template')}
              <select
                className="select"
                value={templateId}
                onChange={(e) => changeTemplate(e.target.value as LatexTemplateId)}
                disabled={!active}
              >
                {LATEX_TEMPLATES.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>{tpl.label}</option>
                ))}
              </select>
            </label>
            <p className="publish-hint">{template.note}</p>
            <label className="publish-label">
              {t('publish.common.style')}
              <select
                className="select"
                value={style}
                onChange={(e) => setStyle(e.target.value as CitationStyle)}
                disabled={!active}
              >
                {CITATION_STYLES.map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!active}
              onClick={() => setReplaceStarter(true)}
            >
              {t('publish.latex.starter')}
            </button>
            <p className="publish-hint">
              {t('publish.latex.bib_hint', { n: String(library.length) })}
            </p>
          </div>
        </aside>

        <section className="publish-main">
          {!active ? (
            <div className="publish-empty">{t('publish.citation.no_entry')}</div>
          ) : (
            <>
              <div className="publish-toolbar">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setFigurePickerOpen(true)}
                  disabled={!active}
                  aria-label={t('publish.latex.insert_figure')}
                >
                  + {t('publish.latex.insert_figure')}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    const el = textareaRef.current;
                    const selected = el ? source.slice(el.selectionStart, el.selectionEnd).trim() : '';
                    if (selected) setCasTex(selected);
                    setEquationOpen((v) => !v);
                  }}
                >
                  ∑ {t('publish.latex.insert_equation')}
                </button>
                <ExportArtifacts
                  artifacts={[
                    {
                      key: 'tex',
                      label: t('publish.latex.export_tex'),
                      filename: `${texStem}.tex`,
                      mime: 'application/x-tex',
                      dir: 'manuscript',
                      content: () => source,
                    },
                    {
                      key: 'pdf',
                      label: t('publish.latex.export_pdf'),
                      filename: `${texStem}.pdf`,
                      mime: 'application/pdf',
                      dir: 'manuscript',
                      content: () => buildPdf(),
                    },
                    {
                      key: 'bundle',
                      label: t('export.bundle.manuscript'),
                      dataTour: 'publish-save',
                      filename: `${texStem}-bundle.zip`,
                      mime: 'application/zip',
                      dir: 'manuscript',
                      downloadDisabled: true,
                      // The complete submission bundle is a multi-file write
                      // (tex + bib + pdf + referenced figures + git-style
                      // rename cleanup) plus a store update — not a single
                      // blob. Both channels call the same application action.
                      content: () => null,
                      workspaceAction: () => handleSaveWorkspace(),
                    },
                  ]}
                />
              </div>

              {equationOpen && (
                <div className="publish-equation-panel">
                  <div className="publish-row">
                    {EQUATION_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setEquationTex(preset.tex)}
                      >
                        {preset.id}
                      </button>
                    ))}
                  </div>
                  <input
                    className="input publish-mono"
                    value={equationTex}
                    onChange={(e) => setEquationTex(e.target.value)}
                    placeholder={t('publish.latex.equation_hint')}
                    aria-label={t('publish.latex.equation_hint')}
                  />
                  <div
                    className="publish-equation-preview"
                    // Generated locally by KaTeX from the user's own input.
                    dangerouslySetInnerHTML={{ __html: equationPreview }}
                  />
                  <button type="button" className="btn btn-sm btn-primary" onClick={insertEquation}>
                    {t('publish.latex.insert_equation')}
                  </button>
                  <div className="publish-equation-panel">
                    <div className="publish-pane-title">{t('publish.latex.cas_title')}</div>
                    <input
                      className="input publish-mono"
                      value={casTex}
                      onChange={(e) => setCasTex(e.target.value)}
                      placeholder={t('publish.latex.cas_hint')}
                      aria-label={t('publish.latex.cas_hint')}
                    />
                    <div className="publish-row">
                      <button type="button" className="btn btn-sm" disabled={casBusy} onClick={() => void runCas()}>
                        {casBusy ? t('publish.latex.cas_busy') : t('publish.latex.cas_run')}
                      </button>
                      <button type="button" className="btn btn-sm" disabled={!casResult?.ok} onClick={insertCasResult}>
                        {t('publish.latex.cas_insert')}
                      </button>
                      <button type="button" className="btn btn-sm" disabled={!casResult} onClick={insertCasCode}>
                        {t('publish.latex.cas_code')}
                      </button>
                    </div>
                    {casResult?.ok && (
                      <>
                        <div className="publish-equation-preview" dangerouslySetInnerHTML={{ __html: latexPreviewBody(`$$${casResult.latex}$$`, { entries: library, style }) }} />
                        <div className="publish-hint">{t('publish.latex.cas_result')}: {casResult.expression}</div>
                        <div className="publish-row">
                          <span>{t('publish.latex.cas_numeric', { name: 'x' })}</span>
                          <input
                            className="input publish-mono"
                            value={casValue}
                            onChange={(e) => setCasValue(e.target.value)}
                            aria-label={t('publish.latex.cas_numeric', { name: 'x' })}
                          />
                          <select className="input" value={casUnit} onChange={(e) => setCasUnit(e.target.value)} aria-label="unit">
                            {['', 'm', 's', 'kg', 'N', 'Pa', 'K', 'J'].map((u) => <option key={u} value={u}>{u || '—'}</option>)}
                          </select>
                        </div>
                      </>
                    )}
                    {casResult?.warnings.map((warning) => (
                      <div className="publish-hint" key={warning}>{warning}</div>
                    ))}
                  </div>
                </div>
              )}

              <div className="publish-split">
                <div className="publish-pane">
                  <div className="publish-pane-title">{t('publish.latex.editor')}</div>
                  <textarea
                    ref={textareaRef}
                    className="publish-source"
                    data-tour="publish-editor"
                    value={safeSource}
                    onChange={(e) => setSource(e.target.value)}
                    spellCheck={false}
                    placeholder={t('publish.latex.placeholder')}
                    aria-label={t('publish.latex.editor')}
                  />
                </div>
                <div className="publish-pane">
                  <div className="publish-pane-title">{t('publish.latex.preview')}</div>
                  <PaperPreview
                    srcDoc={previewHtml}
                    paperWidth={794}
                    ariaLabel={t('publish.latex.preview')}
                  />
                </div>
              </div>
              <p className="publish-hint">{t('publish.latex.compile_hint')}</p>
            </>
          )}
        </section>
      </div>

      <FigurePickerModal
        open={figurePickerOpen}
        onClose={() => setFigurePickerOpen(false)}
        sheets={sheets}
        onPick={pickFigure}
      />
      <ConfirmDialog
        open={deleteTarget !== null}
        title={t('publish.common.delete')}
        message={t('publish.common.delete_confirm', { name: deleteTarget?.name ?? '' })}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) deleteManuscript(deleteTarget.id);
          setDeleteTarget(null);
        }}
      />
      <ConfirmDialog
        open={replaceStarter}
        title={t('publish.latex.starter')}
        message={t('publish.common.delete_confirm', { name: active?.name ?? '' })}
        onClose={() => setReplaceStarter(false)}
        onConfirm={() => {
          setSource(starterLatex(templateId, name || 'Untitled manuscript'));
          setReplaceStarter(false);
        }}
      />
    </ToolShell>
  );
}
