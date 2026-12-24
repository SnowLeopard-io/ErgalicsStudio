// ==========================================================================
// Ergalics Studio — standalone Monaco editor hook (file editor tabs)
//
// A slim wrapper around monaco.editor.create for file-editing tabs in the
// standard-mode canvas (design doc P2). Owns: theme application, the shared
// `studio.*` completion providers, external value sync (disk reload), Ctrl+S
// save wiring and dispose. The code-mode editor (CodeEditor.tsx) keeps its
// own richer setup — sessions, runtimes and preview surfaces.
// ==========================================================================

import { useEffect, useRef, type RefObject } from 'react';
import type * as MonacoNS from 'monaco-editor';
import { useTheme } from '@/theme';
import { monaco, applyMonacoTheme, monacoThemeData } from '@/core/monaco/setup';
import { monacoDisplayOptions } from '@/core/monaco/displayOptions';
import { useSettingsStore } from '@/stores/settingsStore';
import { useBreadcrumbStore } from '@/stores/breadcrumbStore';
import { STUDIO_COMPLETIONS, studioCapabilityCompletions } from '@/core/monaco/completions';

interface UseMonacoEditorOptions {
  language: string;
  /** Authoritative buffer (store payload). Synced into the model whenever it
   *  changes from the outside (disk reload); local edits flow out via
   *  `onChange` instead. */
  value: string;
  readOnly?: boolean;
  onChange?: (value: string) => void;
  onSave?: () => void;
  /** Notebook-style Ctrl/⌘+Enter run action (only bound when provided). */
  onRun?: () => void;
  /** Project file path this editor edits; when set, cursor moves report to
   *  the breadcrumb store so the VS Code-style trail follows the active file. */
  breadcrumbPath?: string;
}

export function useMonacoEditor(
  containerRef: RefObject<HTMLElement | null>,
  opts: UseMonacoEditorOptions,
): RefObject<MonacoNS.editor.IStandaloneCodeEditor | null> {
  const editorRef = useRef<MonacoNS.editor.IStandaloneCodeEditor | null>(null);
  const { resolved } = useTheme();
  // Latest callbacks without re-creating the editor on parent re-renders.
  const optsRef = useRef(opts);
  optsRef.current = opts;
  /** True while this hook pushes a value INTO the model — the echo must not
   *  loop back through onChange (it would re-mark the tab dirty after a
   *  disk reload). */
  const silentRef = useRef(false);

  // Theme follows the app theme reactively (same 'ergalics' theme id the
  // code-mode editor registers; define+set is idempotent).
  useEffect(() => {
    applyMonacoTheme(resolved);
    monaco.editor.defineTheme('ergalics', monacoThemeData(resolved));
    monaco.editor.setTheme('ergalics');
  }, [resolved]);

  // Create once per mount; dispose + drop completion providers on unmount.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const o = optsRef.current;
    const editor = monaco.editor.create(el, {
      value: o.value,
      language: o.language,
      theme: 'ergalics',
      readOnly: o.readOnly,
      automaticLayout: true,
      // R2.2: gutter lane for Git change markers (left of line numbers).
      glyphMargin: true,
      fontSize: 14,
      ...monacoDisplayOptions(useSettingsStore.getState()),
      scrollBeyondLastLine: false,
      insertSpaces: true,
      renderWhitespace: 'selection',
      wordWrap: 'on',
      padding: { top: 12, bottom: 12 },
    });
    editorRef.current = editor;

    editor.onDidChangeModelContent(() => {
      if (silentRef.current) return;
      optsRef.current.onChange?.(editor.getValue());
    });
    // VS Code-style breadcrumb: report cursor from the focused editor only.
    const reportCursor = () => {
      const path = optsRef.current.breadcrumbPath;
      if (path) {
        useBreadcrumbStore.getState().setCursor(path, editor.getPosition()?.lineNumber ?? 1);
      }
    };
    editor.onDidChangeCursorPosition(reportCursor);
    editor.onDidFocusEditorText(reportCursor);
    reportCursor();
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      optsRef.current.onSave?.();
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      optsRef.current.onRun?.();
    });

    // studio.* completions for every language this editor may host. Providers
    // are editor-independent — dispose them with the editor so remounts never
    // stack duplicate registrations.
    const providers = (['python', 'r', 'javascript'] as const).map((lang) =>
      monaco.languages.registerCompletionItemProvider(lang, {
        provideCompletionItems: (model, position) => {
          const word = model.getWordUntilPosition(position);
          const range: MonacoNS.IRange = {
            startLineNumber: position.lineNumber,
            endLineNumber: position.lineNumber,
            startColumn: word.startColumn,
            endColumn: word.endColumn,
          };
          return { suggestions: [...STUDIO_COMPLETIONS, ...studioCapabilityCompletions()].map((c) => ({ ...c, range })) };
        },
      }),
    );

    return () => {
      providers.forEach((p) => p.dispose());
      // The model was created implicitly by `value:` and is NOT owned by the
      // editor — editor.dispose() leaves it in Monaco's model registry. Every
      // open/close of a file tab used to leak one model (with its tokens,
      // decorations and undo stack), so a multi-file session kept getting
      // slower. Dispose it explicitly; a model shared elsewhere (setModel) is
      // never used by this hook, so there is nothing else to detach.
      const model = editor.getModel();
      editor.dispose();
      model?.dispose();
      editorRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional dep subset: other captured values are read-only snapshots and must not retrigger this effect
  }, []);

  // R3.1: display toggles apply immediately without recreating the editor.
  const minimap = useSettingsStore((s) => s.editorMinimap);
  const stickyScroll = useSettingsStore((s) => s.editorStickyScroll);
  const bracketColorization = useSettingsStore((s) => s.editorBracketColorization);
  useEffect(() => {
    editorRef.current?.updateOptions(
      monacoDisplayOptions({
        editorMinimap: minimap,
        editorStickyScroll: stickyScroll,
        editorBracketColorization: bracketColorization,
      }),
    );
  }, [minimap, stickyScroll, bracketColorization]);

  // External value sync: replace the model only when the incoming buffer
  // differs from what the user sees (never clobber mid-typing state).
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || editor.getValue() === opts.value) return;
    silentRef.current = true;
    editor.setValue(opts.value);
    window.requestAnimationFrame(() => {
      silentRef.current = false;
    });
  }, [opts.value]);

  // Language switch (rare: only after a rename to a different extension).
  useEffect(() => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (editor && model) monaco.editor.setModelLanguage(model, opts.language);
  }, [opts.language]);

  return editorRef;
}
