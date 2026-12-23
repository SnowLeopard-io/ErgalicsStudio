// ==========================================================================
// Ergalics Studio — Online JSON / Domain-Text Editor (Monaco + Zod, Lazy)
//
// Powers `kind: 'json'` (with Monaco JSON Schema autocomplete, hover docs &
// diagnostics) and `kind: 'text'` / schema-less text files, sharing the exact
// same live-sync and global project-data save-back contract as TabularDataEditor.
// ==========================================================================

import { Button, Input } from '@ergalics/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { t, useLocale } from '@/i18n';
import type { DataValidationIssue } from '@ergalics/plugin-sdk/types';
import { validatePluginDataText } from '@/core/data-schema/ingestion';
import { DataQualityBadge } from './DataQualityBadge';
import { downloadText } from '@ergalics/plugin-sdk/plot';
import {
  buildSchemaTemplateText,
  useDataEditorStore,
  type DataEditorSession,
} from '@/stores/dataEditorStore';
import { useProjectStore } from '@/stores/projectStore';
import { usePluginStore } from '@/stores/pluginStore';
import { useAppStore } from '@/stores/appStore';
import { useSettingsStore } from '@/stores/settingsStore';
import type * as MonacoNS from 'monaco-editor';

export function TextDataEditor({ session }: { session: DataEditorSession }) {
  const { locale } = useLocale();
  const theme = useSettingsStore((s) => s.theme);
  const resolvedTheme: 'light' | 'dark' =
    theme === 'light' || theme === 'dark'
      ? theme
      : typeof window !== 'undefined' &&
          window.matchMedia('(prefers-color-scheme: light)').matches
        ? 'light'
        : 'dark';

  const updateEditorDraftText = useDataEditorStore((s) => s.updateEditorDraftText);
  const markEditorSaved = useDataEditorStore((s) => s.markEditorSaved);
  const ingestForPlugin = useDataEditorStore((s) => s.ingestForPlugin);
  const notify = useAppStore((s) => s.notify);

  const [text, setText] = useState(session.text);
  const [dirty, setDirty] = useState(false);
  const [saveAsMode, setSaveAsMode] = useState(false);
  const [saveAsName, setSaveAsName] = useState(session.fileName);
  const [saving, setSaving] = useState(false);

  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<MonacoNS.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof MonacoNS | null>(null);
  const liveTimerRef = useRef<number | null>(null);
  const sessionKeyRef = useRef(session.sessionKey);

  const isJson =
    session.schema?.kind === 'json' || session.fileName.toLowerCase().endsWith('.json');
  const language = isJson
    ? 'json'
    : session.schema?.kind === 'text'
      ? (session.schema.language ?? 'plaintext')
      : 'plaintext';

  // Reset buffer when switching to a brand-new editing session.
  useEffect(() => {
    if (sessionKeyRef.current !== session.sessionKey) {
      sessionKeyRef.current = session.sessionKey;
      setText(session.text);
      setDirty(false);
      setSaveAsMode(false);
      setSaveAsName(session.fileName);
      if (editorRef.current && editorRef.current.getValue() !== session.text) {
        editorRef.current.setValue(session.text);
      }
    }
  }, [session.sessionKey, session.text, session.fileName]);

  // Mount Monaco lazily + bind JSON Schema diagnostics when kind === 'json'.
  useEffect(() => {
    let disposed = false;
    let model: MonacoNS.editor.ITextModel | null = null;

    void import('@/core/monaco/setup').then(({ monaco, monacoThemeData }) => {
      if (disposed || !hostRef.current) return;
      monacoRef.current = monaco;

      const themeName = resolvedTheme === 'dark' ? 'ergalics-dark' : 'ergalics-light';
      monaco.editor.defineTheme(themeName, monacoThemeData(resolvedTheme));
      monaco.editor.setTheme(themeName);

      const uriStr = `inmemory://ergalics-data/${session.sessionKey}/${session.fileName}`;
      const uri = monaco.Uri.parse(uriStr);

      if (session.schema?.kind === 'json') {
        // Monaco 0.57 exposes jsonDefaults under languages.json (typed lazily).
        const jsonLang = (monaco.languages as unknown as {
          json?: {
            jsonDefaults?: {
              setDiagnosticsOptions: (opts: Record<string, unknown>) => void;
            };
          };
        }).json;
        jsonLang?.jsonDefaults?.setDiagnosticsOptions({
          validate: true,
          allowComments: false,
          schemas: [
            {
              uri: `inmemory://ergalics-schema/${session.schema.id}.json`,
              fileMatch: [uriStr],
              schema: session.schema.schema,
            },
          ],
        });
      }

      model = monaco.editor.createModel(text, language, uri);
      const ed = monaco.editor.create(hostRef.current, {
        model,
        automaticLayout: true,
        minimap: { enabled: false },
        fontSize: 13,
        lineNumbers: 'on',
        scrollBeyondLastLine: false,
        tabSize: 2,
        wordWrap: 'on',
      });
      editorRef.current = ed;

      if (session.focusRow) {
        ed.revealLineInCenter(session.focusRow);
        ed.setPosition({ lineNumber: session.focusRow, column: 1 });
      }

      ed.onDidChangeModelContent(() => {
        const nextVal = ed.getValue();
        setText(nextVal);
        setDirty(true);
        updateEditorDraftText(nextVal);
      });
    });

    return () => {
      disposed = true;
      editorRef.current?.dispose();
      editorRef.current = null;
      model?.dispose();
    };
    // Mount once per sessionKey/language; theme updates handled separately.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional dep subset: other captured values are read-only snapshots and must not retrigger this effect
  }, [session.sessionKey, language]);

  // Live Zod validation against schema (fast for JSON/text).
  const validation = useMemo(() => {
    if (!session.schema) return null;
    return validatePluginDataText(text, session.schema, {
      fileName: session.fileName,
      locale,
    });
  }, [text, session.schema, session.fileName, locale]);
  const issues: DataValidationIssue[] = validation?.status === 'invalid' ? validation.issues : [];
  const quality = validation?.status === 'ok' ? validation.quality : undefined;

  // 300ms debounced Live-Sync.
  useEffect(() => {
    if (!dirty || !session.liveSync || !session.pluginId || issues.length > 0) return;
    if (liveTimerRef.current !== null) window.clearTimeout(liveTimerRef.current);
    liveTimerRef.current = window.setTimeout(() => {
      liveTimerRef.current = null;
      void ingestForPlugin({
        pluginId: session.pluginId!,
        schemaId: session.schema?.id,
        fileName: session.fileName,
        text,
        origin: 'online-editor',
        fileId: session.fileId,
        silent: true,
      });
    }, 300);
    return () => {
      if (liveTimerRef.current !== null) window.clearTimeout(liveTimerRef.current);
    };
  }, [
    dirty,
    text,
    issues.length,
    session.liveSync,
    session.pluginId,
    session.schema?.id,
    session.fileName,
    session.fileId,
    ingestForPlugin,
  ]);

  const handleLoadTemplate = () => {
    if (!session.schema) return;
    const tpl = buildSchemaTemplateText(session.schema);
    setText(tpl);
    setDirty(true);
    updateEditorDraftText(tpl);
    editorRef.current?.setValue(tpl);
  };

  const handleFormatJson = () => {
    if (!isJson) return;
    try {
      const pretty = JSON.stringify(JSON.parse(text), null, 2);
      setText(pretty);
      setDirty(true);
      updateEditorDraftText(pretty);
      editorRef.current?.setValue(pretty);
    } catch {
      notify('warning', t('dataEditor.cannot_format_invalid_json'));
    }
  };

  const handleApply = async () => {
    if (!session.pluginId) return;
    await ingestForPlugin({
      pluginId: session.pluginId,
      schemaId: session.schema?.id,
      fileName: session.fileName,
      text,
      origin: 'online-editor',
      fileId: session.fileId,
    });
  };

  const handleSaveToProject = async (mode: 'overwrite' | 'save-as') => {
    setSaving(true);
    try {
      const projectStore = useProjectStore.getState();
      if (!projectStore.project) {
        const prevActiveId = usePluginStore.getState().activeId ?? session.pluginId;
        await projectStore.createProject('');
        if (prevActiveId && usePluginStore.getState().activeId !== prevActiveId) {
          await usePluginStore.getState().activate(prevActiveId);
          useAppStore.getState().showPluginCanvas();
        }
      }
      if (mode === 'overwrite' && session.fileId && session.origin === 'project-file') {
        const ok = await useProjectStore
          .getState()
          .updateDataFile(session.fileId, text, session.pluginId ?? undefined);
        if (ok) {
          markEditorSaved(session.fileId, session.fileName, text);
          setDirty(false);
          if (session.pluginId) {
            await ingestForPlugin({
              pluginId: session.pluginId,
              schemaId: session.schema?.id,
              fileName: session.fileName,
              text,
              origin: 'project-file',
              fileId: session.fileId,
              silent: true,
            });
          }
          notify('success', t('dataEditor.saved_p0_2', { p0: session.fileName }));
        }
        return;
      }
      const ext = isJson ? '.json' : '.txt';
      const rawName = saveAsName.trim() || session.fileName || `data${ext}`;
      const finalName = rawName.includes('.') ? rawName : `${rawName}${ext}`;
      const file = new File([text], finalName, {
        type: isJson ? 'application/json' : 'text/plain',
      });
      const newId = await useProjectStore.getState().addDataFile(file);
      if (newId) {
        markEditorSaved(newId, finalName, text);
        setDirty(false);
        setSaveAsMode(false);
        if (session.pluginId) {
          await ingestForPlugin({
            pluginId: session.pluginId,
            schemaId: session.schema?.id,
            fileName: finalName,
            text,
            origin: 'project-file',
            fileId: newId,
            silent: true,
          });
        }
        notify('success', t('dataEditor.saved_to_project_p0_2', { p0: finalName }));
      }
    } catch (err) {
      notify(
        'error',
        `${t('dataEditor.save_failed_2')}${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setSaving(false);
    }
  };

  const canOverwrite = Boolean(session.fileId && session.origin === 'project-file');
  const hasErrors = issues.length > 0;

  return (
    <div className="pds-editor-surface">
      <div className="pds-editor-toolbar">
        <div className="pds-editor-toolbar-group">
          {session.schema && (
            <Button size="xs" onClick={handleLoadTemplate}>
              {t('dataEditor.load_template')}
            </Button>
          )}
          {isJson && (
            <Button size="xs" onClick={handleFormatJson}>
              {t('dataEditor.format_json')}
            </Button>
          )}
        </div>
        <div className="pds-editor-toolbar-group">
          <Button
            size="xs"
            onClick={() =>
              downloadText(text, session.fileName, isJson ? 'application/json' : 'text/plain')
            }
          >
            {t('dataEditor.export')}
          </Button>
        </div>
      </div>

      <div className="pds-monaco-wrap" ref={hostRef} />

      <div className="pds-editor-footer">
        <div className="pds-editor-status">
          {hasErrors ? (
            <Button unstyled
              className="pds-status-err pds-status-btn"
              onClick={() => {
                const line = issues[0]?.row;
                if (line && editorRef.current) {
                  editorRef.current.revealLineInCenter(line);
                  editorRef.current.setPosition({ lineNumber: line, column: 1 });
                  editorRef.current.focus();
                }
              }}
            >
              ⚠ {issues[0]?.message}
              {issues.length > 1 ? ` (+${issues.length - 1})` : ''}
            </Button>
          ) : (
            <span className="pds-status-ok">✓ {t('dataEditor.valid_2')}</span>
          )}
          <DataQualityBadge quality={quality} />
        </div>

        <div className="pds-editor-actions">
          {saveAsMode ? (
            <span className="pds-saveas-inline">
              <Input
                type="text"
                className="pds-saveas-input"
                aria-label="file name"
                value={saveAsName}
                onChange={(e) => setSaveAsName(e.target.value)}
              />
              <Button
                size="xs" variant="primary"
                disabled={saving}
                onClick={() => void handleSaveToProject('save-as')}
              >
                {t('dataEditor.save_2')}
              </Button>
              <Button
                size="xs"
                onClick={() => setSaveAsMode(false)}
              >
                {t('dataEditor.cancel_3')}
              </Button>
            </span>
          ) : (
            <>
              {canOverwrite && (
                <Button
                  size="sm"
                  disabled={hasErrors || saving}
                  onClick={() => void handleSaveToProject('overwrite')}
                >
                  {t('dataEditor.overwrite_file_2')}
                </Button>
              )}
              <Button
                size="sm"
                disabled={hasErrors || saving}
                onClick={() => {
                  setSaveAsName(session.fileName);
                  setSaveAsMode(true);
                }}
              >
                {canOverwrite
                  ? t('dataEditor.save_as_2')
                  : t('dataEditor.save_to_project_2')}
              </Button>
              {session.pluginId && (
                <Button
                  size="sm" variant="primary"
                  disabled={hasErrors}
                  onClick={() => void handleApply()}
                >
                  {t('dataEditor.apply_to_plugin_2')}
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
