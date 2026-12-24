// ==========================================================================
// Ergalics Studio — code file editor (canvas editor tab, design doc P2)
//
// Edits a `.py` / `.js` / `.r` file from the project working tree inside a
// standard-mode canvas tab. The buffer lives in appStore.editorFiles (the
// tab strip owns dirty state + save&close); this component mirrors edits
// into it (debounced), saves on Ctrl+S / toolbar button, and reloads from
// disk when the file changes externally while the buffer is clean.
// ==========================================================================

import { Button, IconButton } from '@ergalics/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import type * as MonacoNS from 'monaco-editor';
import { useT } from '@/i18n';
import { PlayIcon, StopIcon } from '@/components/icons';
import { useAppStore, editorTabKey } from '@/stores/appStore';
import { useEditorStore } from '@/stores/editorStore';
import { useProjectStore, getProjectRepoPath } from '@/stores/projectStore';
import { registerEditorFlush } from '@/stores/editorFlush';
import { useWorkspaceSymbols } from '@/hooks/useWorkspaceSymbols';
import { getGitAdapter } from '@/core/git';
import type { DiffHunk } from '@/core/git/types';
import { monaco } from '@/core/monaco/setup';
import {
  diffGutterMarkers,
  hunkAtLine,
  materializeHunk,
  navigateChange,
} from '@/core/workbench/diffText';
import { useMonacoEditor } from './useMonacoEditor';
import { monacoLanguageFor, codeLanguageForFile, readRepoFileText } from './shared';
import { interruptCodeRun, runCodeText } from '../runCodeText';

const PUSH_DEBOUNCE_MS = 300;

export function CodeFileEditor({
  path,
  breadcrumbPath = path,
}: {
  path: string;
  breadcrumbPath?: string;
}) {
  const t = useT();
  // Session-backed buffers (code samples rendered in a split pane) use a
  // virtual `sample:` path: never write them to the project tree or query git
  // for them. Their content is bridged back to the editor session on unmount.
  const isVirtualBuffer = path.startsWith('sample:');
  const state = useAppStore((s) => s.editorFiles[editorTabKey(path)]);
  const fileOpsVersion = useAppStore((s) => s.fileOpsVersion);
  const revealNonce = useAppStore((s) => s.revealTarget?.nonce ?? 0);
  const updateEditorFile = useAppStore((s) => s.updateEditorFile);
  const saveEditorFile = useAppStore((s) => s.saveEditorFile);
  useWorkspaceSymbols();

  const containerRef = useRef<HTMLDivElement>(null);
  const pushTimer = useRef<number | null>(null);
  const opsSnapshot = useRef(fileOpsVersion);
  const monacoLang = monacoLanguageFor(path);

  const flush = useCallback(
    (value: string) => {
      if (pushTimer.current !== null) {
        window.clearTimeout(pushTimer.current);
        pushTimer.current = null;
      }
      // Do not mark the tab dirty when nothing actually changed — an unmount
      // flush used to turn every file into a permanently dirty buffer, which
      // then blocked external reloads (and could pin an empty payload).
      const cur = useAppStore.getState().editorFiles[editorTabKey(path)];
      if (cur && cur.payload === value) return;
      updateEditorFile(path, value);
    },
    [path, updateEditorFile],
  );

  const [showExternalDiff, setShowExternalDiff] = useState(false);

  // Indirect through a ref so save() can read the live Monaco instance without
  // capturing a variable declared later (useMonacoEditor needs onSave now).
  const saveRef = useRef<() => void>(() => {});
  const save = useCallback(() => {
    if (isVirtualBuffer) return;
    const cur = useAppStore.getState().editorFiles[editorTabKey(path)];
    if (cur?.externalChange) {
      useAppStore.getState().notify('warning', t('external.change_desc', { path }));
      return;
    }
    const editor = editorRef.current;
    if (editor) flush(editor.getValue());
    void saveEditorFile(path);
    // editorRef is exposed via saveRef after useMonacoEditor mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional dep subset: other captured values are read-only snapshots and must not retrigger this effect
  }, [flush, saveEditorFile, path, t, isVirtualBuffer]);
  saveRef.current = save;

  const isRunning = useEditorStore((s) => s.isRunning);
  const runnableLanguage = codeLanguageForFile(path);
  const runActionRef = useRef<() => void>(() => {});

  const editorRef = useMonacoEditor(containerRef, {
    language: monacoLang,
    value: state?.payload ?? '',
    onChange: (value) => {
      // Debounce so dragging a selection / holding a key doesn't spam the store.
      if (pushTimer.current !== null) window.clearTimeout(pushTimer.current);
      pushTimer.current = window.setTimeout(() => {
        pushTimer.current = null;
        updateEditorFile(path, value);
      }, PUSH_DEBOUNCE_MS);
    },
    onSave: () => saveRef.current(),
    onRun: () => runActionRef.current(),
    breadcrumbPath,
  });

  // Run this file's live Monaco buffer through the same kernel/console/history
  // pipeline as the full code surface — essential in split mode, where both
  // panes render CodeFileEditor instead of the code-mode surface with its run
  // toolbar and REPL. One shared kernel means one run at a time.
  const handleRun = useCallback(() => {
    if (isRunning) {
      if (runnableLanguage) void interruptCodeRun(runnableLanguage);
      return;
    }
    if (!runnableLanguage) return;
    const code =
      editorRef.current?.getValue() ??
      useAppStore.getState().editorFiles[editorTabKey(path)]?.payload ??
      '';
    void runCodeText(code, runnableLanguage);
  }, [editorRef, isRunning, path, runnableLanguage]);
  runActionRef.current = handleRun;

  // ---- R2.2 Git gutter markers + hunk actions ---------------------------
  const [hunks, setHunks] = useState<DiffHunk[]>([]);
  const [hunkMenu, setHunkMenu] = useState<{
    x: number;
    y: number;
    line: number;
    hunk: DiffHunk;
  } | null>(null);
  const gutterRef = useRef<MonacoNS.editor.IEditorDecorationsCollection | null>(null);

  useEffect(() => {
    if (isVirtualBuffer) {
      setHunks([]);
      return;
    }
    const project = useProjectStore.getState().project;
    if (!project) {
      setHunks([]);
      return;
    }
    let alive = true;
    void getGitAdapter()
      .diff(getProjectRepoPath(project), { filePath: path })
      .then((results) => {
        if (alive) setHunks(results[0]?.hunks ?? []);
      })
      .catch(() => {
        if (alive) setHunks([]);
      });
    return () => {
      alive = false;
    };
  }, [path, fileOpsVersion, isVirtualBuffer]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const markers = diffGutterMarkers(hunks, 'new');
    gutterRef.current?.clear();
    gutterRef.current = editor.createDecorationsCollection(
      markers.map((m) => ({
        range: {
          startLineNumber: m.line,
          startColumn: 1,
          endLineNumber: m.line,
          endColumn: 1,
        },
        options: {
          glyphMarginClassName: `gutter-${m.kind}`,
          glyphMarginHoverMessage: { value: t('gutter.menu_title') },
        },
      })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional dep subset: other captured values are read-only snapshots and must not retrigger this effect
  }, [hunks, fileOpsVersion]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const sub = editor.onMouseDown((event) => {
      if (event.target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) return;
      const line = event.target.position?.lineNumber;
      if (!line) return;
      const hunk = hunkAtLine(hunks, line, 'new');
      if (!hunk) return;
      setHunkMenu({
        x: Math.min(event.event.posx, window.innerWidth - 190),
        y: Math.min(event.event.posy, window.innerHeight - 160),
        line,
        hunk,
      });
    });
    return () => sub.dispose();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional dep subset: other captured values are read-only snapshots and must not retrigger this effect
  }, [hunks, fileOpsVersion]);

  const stageHunk = async (hunk: DiffHunk) => {
    const project = useProjectStore.getState().project;
    if (!project) return;
    try {
      const adapter = getGitAdapter();
      if (adapter.stageHunk) {
        await adapter.stageHunk(getProjectRepoPath(project), path, hunk);
      } else {
        await useProjectStore.getState().gitAdd([path]);
      }
      await useProjectStore.getState().refreshGitStatus();
      useAppStore.getState().bumpFileOps();
      useAppStore.getState().notify('success', t('gutter.stage_hunk'));
    } catch (err) {
      useAppStore.getState().notify('error', String(err));
    }
    setHunkMenu(null);
  };

  const revertHunk = (hunk: DiffHunk) => {
    const editor = editorRef.current;
    const current = editor?.getValue() ?? useAppStore.getState().editorFiles[editorTabKey(path)]?.payload ?? '';
    updateEditorFile(path, materializeHunk(current, hunk, 'old'));
    void saveEditorFile(path);
    useAppStore.getState().notify('success', t('gutter.revert_hunk'));
    setHunkMenu(null);
  };

  const openDiff = () => {
    useAppStore.getState().openFileEditor({
      path,
      name: `${state?.name ?? path} (diff)`,
      editor: 'diff',
      payload: '{}',
    });
    setHunkMenu(null);
  };

  const jumpChange = (direction: 1 | -1) => {
    const editor = editorRef.current;
    if (!editor) return;
    const markers = diffGutterMarkers(hunks, 'new');
    const next = navigateChange(markers, editor.getPosition()?.lineNumber ?? 1, direction);
    if (next !== undefined) {
      editor.revealLineInCenter(next);
      editor.setPosition({ lineNumber: next, column: 1 });
    }
  };

  // External-change detection: when the working tree moves under a CLEAN
  // buffer (another surface saved this file), reload it. A dirty buffer wins
  // — the user's unsaved edits must never be silently replaced.
  useEffect(() => {
    if (isVirtualBuffer) return;
    if (fileOpsVersion === opsSnapshot.current) return;
    opsSnapshot.current = fileOpsVersion;
    const cur = useAppStore.getState().editorFiles[editorTabKey(path)];
    if (!cur) return;
    void readRepoFileText(path).then((text) => {
      // Re-check the live tab state: edits made while the read was in flight
      // replaced the store entry — a stale snapshot must not clobber them.
      const now = useAppStore.getState().editorFiles[editorTabKey(path)];
      if (!now || now !== cur || text === null || text === now.payload) return;
      if (now.dirty) {
        // R6.2: a dirty buffer must never be overwritten silently. Flag the
        // conflict so the tab shows the prompt and save() is blocked.
        useAppStore.setState((s) => {
          const key = editorTabKey(path);
          const file = s.editorFiles[key];
          if (!file) return s;
          return {
            editorFiles: {
              ...s.editorFiles,
              [key]: { ...file, externalChange: true, diskContent: text },
            },
          };
        });
        useAppStore.getState().notify('warning', t('external.change_desc', { path }));
        return;
      }
      updateEditorFile(path, text);
      const after = useAppStore.getState().editorFiles[editorTabKey(path)];
      // updateEditorFile marks dirty — restore the clean flag after a reload.
      if (after && after.dirty) {
        useAppStore.setState((s) => ({
          editorFiles: {
            ...s.editorFiles,
            [editorTabKey(path)]: { ...after, dirty: false },
          },
        }));
      }
    });
  }, [fileOpsVersion, path, updateEditorFile, t, isVirtualBuffer]);

  // Search-result navigation: reveal + highlight the target line whenever a
  // new jump is requested for this path (the nonce makes repeated jumps to
  // the same line distinct). The decoration is cleared on the next jump.
  const highlightRef = useRef<MonacoNS.editor.IEditorDecorationsCollection | null>(null);
  useEffect(() => {
    const target = useAppStore.getState().revealTarget;
    if (!target || target.path !== path) return;
    const editor = editorRef.current;
    if (!editor) return;
    editor.revealLineInCenter(target.line);
    editor.setPosition({ lineNumber: target.line, column: target.column ?? 1 });
    editor.focus();
    highlightRef.current?.clear();
    highlightRef.current = editor.createDecorationsCollection([
      {
        range: {
          startLineNumber: target.line,
          startColumn: 1,
          endLineNumber: target.line,
          endColumn: 1,
        },
        options: {
          isWholeLine: true,
          className: 'monaco-search-reveal-line',
          overviewRuler: { color: '#2dd4bf', position: 1 },
        },
      },
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional dep subset: other captured values are read-only snapshots and must not retrigger this effect
  }, [revealNonce, path]);

  // Flush a pending debounced push before the pane unmounts, and let save /
  // close flows pull the live buffer synchronously via the registry.
  useEffect(() => {
    const flushFromEditor = () => {
      const editor = editorRef.current;
      if (editor) flush(editor.getValue());
    };
    const unregister = registerEditorFlush(editorTabKey(path), flushFromEditor);
    return () => {
      unregister();
      flushFromEditor();
    };
    // editorRef is a stable ref object returned by useMonacoEditor above.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional dep subset: other captured values are read-only snapshots and must not retrigger this effect
  }, [flush, path]);

  // Do NOT return null before the editor DOM mounts. Split panes seed virtual
  // sample buffers in CentralArea's useLayoutEffect, which runs AFTER this
  // component's first render: returning null there left containerRef empty so
  // useMonacoEditor (create-once effect) never created Monaco at all. Rendering
  // the container unconditionally lets the value-sync effect fill in the seed.
  if (state?.broken) {
    return <BrokenFileView name={state.name} payload={state.payload} />;
  }

  return (
    <div className="central-file-editor">
      {state?.externalChange && (
        <div className="external-prompt" role="alert">
          <strong>{t('external.change_title')}</strong>
          <span>{t('external.change_desc', { path })}</span>
          <div className="keybind-tools">
            <Button
              size="sm" variant="primary"
              onClick={() => {
                const key = editorTabKey(path);
                const disk = useAppStore.getState().editorFiles[key]?.diskContent ?? '';
                updateEditorFile(path, disk);
                flush(disk);
                void saveEditorFile(path);
                useAppStore.setState((s) => {
                  const file = s.editorFiles[key];
                  if (!file) return s;
                  return { editorFiles: { ...s.editorFiles, [key]: { ...file, externalChange: false, diskContent: undefined, dirty: false } } };
                });
                setShowExternalDiff(false);
              }}
            >
              {t('external.reload')}
            </Button>
            <Button
              size="sm"
              onClick={() => {
                useAppStore.setState((s) => {
                  const key = editorTabKey(path);
                  const file = s.editorFiles[key];
                  if (!file) return s;
                  return { editorFiles: { ...s.editorFiles, [key]: { ...file, externalChange: false } } };
                });
                setShowExternalDiff(false);
              }}
            >
              {t('external.keep')}
            </Button>
            <Button size="sm" onClick={() => setShowExternalDiff((v) => !v)}>
              {t('external.preview')}
            </Button>
          </div>
          {showExternalDiff && (
            <div className="external-diff">
              <div>--- disk ---</div>
              <div>{state.diskContent ?? ''}</div>
              <div>+++ buffer +++</div>
              <div>{editorRef.current?.getValue() ?? state.payload}</div>
            </div>
          )}
        </div>
      )}
      {(runnableLanguage !== null || hunks.length > 0) && (
        <div className="central-file-editor-toolbar">
          {runnableLanguage !== null && (
            <Button
              unstyled
              className="be-run-btn"
              title={t('editor.run.hint')}
              onClick={handleRun}
            >
              <span className="be-run-icon">
                {isRunning ? <StopIcon size={12} /> : <PlayIcon size={12} />}
              </span>
              <span>{isRunning ? t('editor.stop') : t('editor.run')}</span>
            </Button>
          )}
          {hunks.length > 0 && (
            <>
              <IconButton
                title={t('gutter.prev_change')}
                onClick={() => jumpChange(-1)}
              >
                ↑
              </IconButton>
              <IconButton
                title={t('gutter.next_change')}
                onClick={() => jumpChange(1)}
              >
                ↓
              </IconButton>
              <Button size="sm" onClick={openDiff} title={t('diff.open')}>
                {t('diff.open')}
              </Button>
            </>
          )}
        </div>
      )}
      <div ref={containerRef} className="central-file-editor-monaco" />
      {hunkMenu && (
        <div className="gutter-menu" style={{ left: hunkMenu.x, top: hunkMenu.y }} role="menu">
          <Button unstyled role="menuitem" onClick={() => void stageHunk(hunkMenu.hunk)}>
            {t('gutter.stage_hunk')}
          </Button>
          <Button unstyled role="menuitem" onClick={() => revertHunk(hunkMenu.hunk)}>
            {t('gutter.revert_hunk')}
          </Button>
          <Button unstyled role="menuitem" onClick={openDiff}>
            {t('gutter.open_diff')}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Shared save chip (dirty dot + label) used by every file editor toolbar. */
export function SaveButton({ dirty, onSave }: { dirty: boolean; onSave: () => void }) {
  const t = useT();
  return (
    <Button size="sm" className="central-editor-save" onClick={onSave} title={t('workbench.editor.save')}>
      {dirty && <span className="central-editor-dirty-dot" aria-hidden="true" />}
      {t('workbench.editor.save')}
    </Button>
  );
}

/** Read-only degrade for content that failed to parse as its editor format. */
export function BrokenFileView({ name, payload }: { name: string; payload: string }) {
  const t = useT();
  return (
    <div className="central-file-editor">
      <div className="central-editor-broken-banner" role="alert">
        {t('workbench.editor.broken')}
      </div>
      <div className="central-editor-broken-head">{name}</div>
      <pre className="central-editor-broken-source">{payload}</pre>
    </div>
  );
}
