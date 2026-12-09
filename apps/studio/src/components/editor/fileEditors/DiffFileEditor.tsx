// ==========================================================================
// Ergalics Studio — embedded Monaco diff editor (R2.1)
//
// Opens as a normal central editor tab from the Git change tree. Supports
// working-tree ↔ HEAD, staged ↔ HEAD and arbitrary commit-to-commit pairs,
// with side-by-side / inline rendering and hunk navigation.
// ==========================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as MonacoNS from 'monaco-editor';
import { useT } from '@/i18n';
import { useTheme } from '@/theme';
import { useAppStore, editorTabKey } from '@/stores/appStore';
import { useProjectStore, getProjectRepoPath } from '@/stores/projectStore';
import { getGitAdapter } from '@/core/git';
import type { DiffResult } from '@/core/git/types';
import { monaco, applyMonacoTheme, monacoThemeData } from '@/core/monaco/setup';
import { diffToTexts, type DiffViewOptions } from '@/core/workbench/diffText';
import { codeLanguageForFile } from './shared';

function parseOptions(raw: string | undefined): DiffViewOptions {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as DiffViewOptions) : {};
  } catch {
    return {};
  }
}

export function DiffFileEditor({ path }: { path: string }) {
  const t = useT();
  const { resolved } = useTheme();
  const name = path.split('/').pop() ?? path;
  const rawOptions = useAppStore((s) => s.editorFiles[editorTabKey(path)]?.payload);
  const options = useMemo(() => parseOptions(rawOptions), [rawOptions]);
  const commits = useProjectStore((s) => s.gitCommits);
  const [sideBySide, setSideBySide] = useState(true);
  const [diff, setDiff] = useState<DiffResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selection, setSelection] = useState({
    base: options.commitA || options.commitB ? 'commits' : options.staged ? 'staged' : 'working',
    commitA: options.commitA ?? commits[1]?.shortHash ?? 'HEAD~1',
    commitB: options.commitB ?? commits[0]?.shortHash ?? 'HEAD',
  });
  const hostRef = useRef<HTMLDivElement | null>(null);
  const diffRef = useRef<MonacoNS.editor.IStandaloneDiffEditor | null>(null);
  const modelsRef = useRef<MonacoNS.editor.ITextModel[]>([]);
  const nonce = useRef(0);

  useEffect(() => {
    applyMonacoTheme(resolved);
    monaco.editor.defineTheme('ergalics', monacoThemeData(resolved));
    monaco.editor.setTheme('ergalics');
  }, [resolved]);

  /** Re-read the diff whenever the selected base changes. */
  useEffect(() => {
    const seq = ++nonce.current;
    const project = useProjectStore.getState().project;
    if (!project) return;
    setLoading(true);
    setError('');
    const repo = getProjectRepoPath(project);
    const adapter = getGitAdapter();
    const query =
      selection.base === 'commits'
        ? adapter.diff(repo, {
            filePath: path,
            commitA: selection.commitA,
            commitB: selection.commitB,
          })
        : adapter.diff(repo, {
            filePath: path,
            staged: selection.base === 'staged',
          });
    void query
      .then((results) => {
        if (seq !== nonce.current) return;
        setDiff(results[0] ?? null);
      })
      .catch((err) => {
        if (seq === nonce.current) setError(String(err));
      })
      .finally(() => {
        if (seq === nonce.current) setLoading(false);
      });
  }, [path, selection.base, selection.commitA, selection.commitB]);

  /** Create the diff editor once; text is pushed in through models. */
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const editor = monaco.editor.createDiffEditor(host, {
      theme: 'ergalics',
      automaticLayout: true,
      readOnly: true,
      originalEditable: false,
      renderSideBySide: true,
      scrollBeyondLastLine: false,
      fontSize: 13,
      minimap: { enabled: false },
      wordWrap: 'on',
      padding: { top: 10, bottom: 10 },
    });
    diffRef.current = editor;
    return () => {
      editor.dispose();
      diffRef.current = null;
    };
  }, []);

  useEffect(() => {
    const editor = diffRef.current;
    if (!editor) return;
    editor.updateOptions({ renderSideBySide: sideBySide });
  }, [sideBySide]);

  useEffect(() => {
    const editor = diffRef.current;
    if (!editor) return;
    for (const model of modelsRef.current) model.dispose();
    modelsRef.current = [];
    if (!diff) {
      editor.setModel(null);
      return;
    }
    const { oldText, newText } = diffToTexts(diff);
    const language = codeLanguageForFile(name) ?? 'plaintext';
    const stamp = nonce.current;
    const original = monaco.editor.createModel(
      oldText,
      language,
      monaco.Uri.parse(`git://diff/${stamp}/original/${path}`),
    );
    const modified = monaco.editor.createModel(
      newText,
      language,
      monaco.Uri.parse(`git://diff/${stamp}/modified/${path}`),
    );
    modelsRef.current = [original, modified];
    editor.setModel({ original, modified });
    return () => {
      for (const model of modelsRef.current) model.dispose();
      modelsRef.current = [];
      editor.setModel(null);
    };
  }, [diff, name, path]);

  const revealHunk = useCallback(
    (direction: 1 | -1) => {
      const editor = diffRef.current;
      const hunks = diff?.hunks ?? [];
      if (!editor || hunks.length === 0) return;
      const current = editor.getPosition()?.lineNumber ?? 1;
      const starts = hunks.map((h) => h.newStart);
      const next =
        direction === 1
          ? (starts.find((l) => l > current) ?? starts[0])
          : ([...starts].reverse().find((l) => l < current) ?? starts[starts.length - 1]);
      if (next !== undefined) {
        editor.revealLineInCenter(next);
        editor.setPosition({ lineNumber: next, column: 1 });
      }
    },
    [diff],
  );

  const summary = diff
    ? `+${diff.additions} −${diff.deletions}`
    : '';

  return (
    <div className="v27-diff">
      <div className="v27-diff-head">
        <span className="v27-diff-title" title={path}>
          {name} {summary && <span className="search-file-count">{summary}</span>}
        </span>
        <select
          className="input input-sm"
          aria-label={t('diff.base')}
          value={selection.base}
          onChange={(e) => setSelection((s) => ({ ...s, base: e.target.value }))}
        >
          <option value="working">{t('diff.working_vs_head')}</option>
          <option value="staged">{t('diff.commits')} (index)</option>
          <option value="commits">{t('diff.commits')}</option>
        </select>
        {selection.base === 'commits' && (
          <>
            <select
              className="input input-sm"
              value={selection.commitA}
              onChange={(e) => setSelection((s) => ({ ...s, commitA: e.target.value }))}
            >
              {commits.map((c) => (
                <option key={c.hash} value={c.shortHash}>
                  {c.shortHash} {c.message.slice(0, 28)}
                </option>
              ))}
            </select>
            <select
              className="input input-sm"
              value={selection.commitB}
              onChange={(e) => setSelection((s) => ({ ...s, commitB: e.target.value }))}
            >
              <option value="HEAD">HEAD</option>
              {commits.map((c) => (
                <option key={c.hash} value={c.shortHash}>
                  {c.shortHash} {c.message.slice(0, 28)}
                </option>
              ))}
            </select>
          </>
        )}
        <div className="v27-diff-seg" role="group" aria-label={t('diff.mode_side_by_side')}>
          <button
            type="button"
            aria-pressed={sideBySide}
            onClick={() => setSideBySide(true)}
          >
            {t('diff.mode_side_by_side')}
          </button>
          <button
            type="button"
            aria-pressed={!sideBySide}
            onClick={() => setSideBySide(false)}
          >
            {t('diff.mode_inline')}
          </button>
        </div>
        <button
          type="button"
          className="icon-btn"
          title={t('gutter.prev_change')}
          onClick={() => revealHunk(-1)}
        >
          ↑
        </button>
        <button
          type="button"
          className="icon-btn"
          title={t('gutter.next_change')}
          onClick={() => revealHunk(1)}
        >
          ↓
        </button>
      </div>
      {loading && <div className="v27-diff-loading">{t('diff.loading')}</div>}
      {!loading && error && <div className="v27-diff-empty">{error}</div>}
      {!loading && !error && !diff && (
        <div className="v27-diff-empty">{t('diff.no_changes')}</div>
      )}
      <div
        ref={hostRef}
        className="v27-diff-host"
        style={{ display: diff && !loading ? 'block' : 'none' }}
      />
    </div>
  );
}
