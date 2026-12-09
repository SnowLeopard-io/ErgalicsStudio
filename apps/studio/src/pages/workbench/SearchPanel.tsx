// ==========================================================================
// Ergalics Studio — sidebar workspace search & replace (activity bar · 搜索)
//
// Scans the project Vfs text files for a query and groups matches by file,
// VS Code style. The replace row computes a pure plan (core/search/
// replaceWorkspace) before writing anything, so unsaved editor buffers can
// be flagged as conflicts and a whole batch can be undone in one step.
// Clicking a result opens the file through the shared `openProjectFile`
// entry point with a line/column reveal target.
// Search itself lives in core/search/workspaceSearch (pure and unit-tested);
// this component only owns debounce + presentation + store glue.
// ==========================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '@/i18n';
import {
  CaseSensitiveIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  FileIcon,
  FileSearchIcon,
  RefreshIcon,
  RegexIcon,
  SearchIcon,
  WholeWordIcon,
} from '@/components/icons';
import { useAppStore } from '@/stores/appStore';
import { useProjectStore, getProjectRepoPath } from '@/stores/projectStore';
import { getVfs } from '@/core/vfs';
import {
  searchWorkspace,
  type SearchFileResult,
  type SearchMatch,
  type SearchResult,
} from '@/core/search/workspaceSearch';
import {
  applyReplace,
  planReplace,
  replaceNthInText,
  undoReplace,
  type ReplacePlan,
  type ReplaceSnapshot,
} from '@/core/search/replaceWorkspace';
import { openProjectFile } from '@/core/workspace/open-file';

/** Debounce before walking the tree: typing should not scan per keystroke. */
const SEARCH_DEBOUNCE_MS = 220;

function HighlightedSnippet({ match }: { match: SearchMatch }) {
  const before = match.text.slice(0, match.highlightStart);
  const hit = match.text.slice(
    match.highlightStart,
    match.highlightStart + match.highlightLength,
  );
  const after = match.text.slice(match.highlightStart + match.highlightLength);
  return (
    <span className="search-match-text">
      {before}
      {hit ? <mark className="search-hit">{hit}</mark> : null}
      {after}
    </span>
  );
}

export function SearchPanel() {
  const t = useT();
  const project = useProjectStore((s) => s.project);
  const projectId = project?.id ?? null;
  const fileOpsVersion = useAppStore((s) => s.fileOpsVersion);
  const editorFiles = useAppStore((s) => s.editorFiles);

  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [showReplace, setShowReplace] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [preserveCase, setPreserveCase] = useState(false);
  const [include, setInclude] = useState('');
  const [exclude, setExclude] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [plan, setPlan] = useState<ReplacePlan | null>(null);
  const [undoStack, setUndoStack] = useState<ReplaceSnapshot[]>([]);
  /** Selection for one-by-one replace: file path + match index. */
  const [pendingMatch, setPendingMatch] = useState<{ path: string; index: number } | null>(null);
  const [busy, setBusy] = useState(false);

  /** Monotonic token: a slow scan must never overwrite a newer query. */
  const scanSeq = useRef(0);

  const scanOptions = { caseSensitive, wholeWord, regex, includeGlobs: include, excludeGlobs: exclude };

  useEffect(() => {
    const q = query.trim();
    const seq = ++scanSeq.current;
    setPlan(null);
    if (!q) {
      setResult(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        const current = useProjectStore.getState().project;
        if (!current) {
          if (seq === scanSeq.current) {
            setResult(null);
            setLoading(false);
          }
          return;
        }
        try {
          const scanned = await searchWorkspace(
            getVfs(),
            getProjectRepoPath(current),
            q,
            scanOptions,
          );
          if (seq === scanSeq.current) setResult(scanned);
        } catch {
          if (seq === scanSeq.current) setResult(null);
        } finally {
          if (seq === scanSeq.current) setLoading(false);
        }
      })();
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, caseSensitive, wholeWord, regex, include, exclude, projectId, fileOpsVersion, refreshNonce]);

  const openFile = (file: SearchFileResult, match?: SearchMatch) => {
    void openProjectFile(file.path, {
      size: file.size,
      line: match?.line,
      column: match?.column,
    }).catch(() => undefined);
  };

  const toggleFile = (path: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  /** Collect current on-disk text for the matched files and build a plan. */
  const makePlan = useCallback(async (): Promise<ReplacePlan | null> => {
    const current = useProjectStore.getState().project;
    if (!current || !query.trim() || !result) return null;
    const root = getProjectRepoPath(current);
    const vfs = getVfs();
    const files: Record<string, string> = {};
    for (const file of result.files) {
      try {
        files[file.path] = await vfs.readFile(root, file.path);
      } catch {
        /* a file deleted since the scan cannot be replaced */
      }
    }
    const dirty = new Set(
      Object.values(editorFiles)
        .filter((f) => f.dirty)
        .map((f) => f.path),
    );
    return planReplace(files, query.trim(), replacement, {
      ...scanOptions,
      preserveCase,
    }, dirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, replacement, result, editorFiles, caseSensitive, wholeWord, regex, include, exclude, preserveCase]);

  const previewReplace = () => {
    void makePlan().then((next) => {
      setPlan(next);
      if (next?.conflicts.length) {
        useAppStore.getState().notify(
          'warning',
          t('search.replace_conflicts', { files: next.conflicts.join(', ') }),
        );
      }
    });
  };

  const write = useCallback(async (path: string, text: string) => {
    const current = useProjectStore.getState().project;
    if (!current) throw new Error('no project open');
    await getVfs().writeFile(getProjectRepoPath(current), path, text);
  }, []);

  const applyAll = async () => {
    const active = plan ?? (await makePlan());
    if (!active || active.conflicts.length || active.total === 0) return;
    setBusy(true);
    try {
      const applied = await applyReplace(active, write);
      setUndoStack((stack) => [...stack, applied.undo]);
      setPlan(null);
      useAppStore.getState().bumpFileOps();
      useAppStore.getState().notify('success', t('search.replace_done', { count: active.total }));
      setRefreshNonce((n) => n + 1);
    } catch (err) {
      useAppStore.getState().notify('error', String(err));
    } finally {
      setBusy(false);
    }
  };

  /** Replace a single match: splice only the nth hit in the live file text. */
  const applyOne = async (path: string, index: number) => {
    if (!query.trim()) return;
    const current = useProjectStore.getState().project;
    if (!current) return;
    setBusy(true);
    try {
      const original = await getVfs().readFile(getProjectRepoPath(current), path);
      const next = replaceNthInText(
        original,
        query.trim(),
        replacement,
        index,
        { ...scanOptions, preserveCase },
      );
      if (!next.replaced) {
        setPendingMatch(null);
        return;
      }
      await write(path, next.text);
      setUndoStack((stack) => [
        ...stack,
        { entries: [{ path, content: original }] },
      ]);
      setPlan(null);
      setPendingMatch(null);
      useAppStore.getState().bumpFileOps();
      useAppStore.getState().notify('success', t('search.replace_done', { count: 1 }));
      setRefreshNonce((n) => n + 1);
    } catch (err) {
      useAppStore.getState().notify('error', String(err));
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    const snapshot = undoStack[undoStack.length - 1];
    if (!snapshot) return;
    setBusy(true);
    try {
      await undoReplace(snapshot, write);
      setUndoStack((stack) => stack.slice(0, -1));
      useAppStore.getState().bumpFileOps();
      useAppStore.getState().notify('success', t('search.replace_undone'));
      setRefreshNonce((n) => n + 1);
    } catch (err) {
      useAppStore.getState().notify('error', String(err));
    } finally {
      setBusy(false);
    }
  };

  const hasQuery = query.trim().length > 0;
  const replaceEnabled = hasQuery && showReplace && replacement.length > 0;

  return (
    <div className="search-panel">
      <div className="search-panel-header">
        <h3 className="explorer-heading">{t('workbench.activity.search')}</h3>
        <button
          type="button"
          className="search-icon-btn"
          aria-label={t('search.refresh')}
          title={t('search.refresh')}
          disabled={!hasQuery || loading}
          onClick={() => setRefreshNonce((n) => n + 1)}
        >
          <RefreshIcon size={13} />
        </button>
      </div>

      <div className="search-input-wrap">
        <SearchIcon size={14} className="search-input-icon" />
        <input
          className="input search-input"
          type="search"
          value={query}
          placeholder={t('search.placeholder')}
          aria-label={t('search.placeholder')}
          autoFocus
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') setRefreshNonce((n) => n + 1);
          }}
        />
        {hasQuery && (
          <button
            type="button"
            className="search-clear-btn"
            aria-label={t('search.clear')}
            title={t('search.clear')}
            onClick={() => setQuery('')}
          >
            <CloseIcon size={12} />
          </button>
        )}
      </div>

      {showReplace && (
        <div className="search-replace-row">
          <input
            className="input search-input search-replace-input"
            type="text"
            value={replacement}
            placeholder={t('search.replace_placeholder')}
            aria-label={t('search.replace_placeholder')}
            spellCheck={false}
            onChange={(e) => setReplacement(e.target.value)}
          />
          <button
            type="button"
            className={`icon-btn${preserveCase ? ' is-active' : ''}`}
            title={t('search.replace_preserve_case')}
            aria-pressed={preserveCase}
            disabled={!regex}
            onClick={() => setPreserveCase((v) => !v)}
          >
            Aa
          </button>
        </div>
      )}

      <div className="search-options" role="group" aria-label={t('search.options')}>
        <button
          type="button"
          className={`search-option${showReplace ? ' is-active' : ''}`}
          aria-pressed={showReplace}
          aria-label={t('search.toggle_replace')}
          title={t('search.toggle_replace')}
          onClick={() => setShowReplace((v) => !v)}
        >
          <span className="search-replace-glyph">R</span>
        </button>
        <button
          type="button"
          className={`search-option${caseSensitive ? ' is-active' : ''}`}
          aria-pressed={caseSensitive}
          aria-label={t('search.case_sensitive')}
          title={t('search.case_sensitive')}
          onClick={() => setCaseSensitive((v) => !v)}
        >
          <CaseSensitiveIcon size={16} />
        </button>
        <button
          type="button"
          className={`search-option${wholeWord ? ' is-active' : ''}`}
          aria-pressed={wholeWord}
          aria-label={t('search.whole_word')}
          title={t('search.whole_word')}
          onClick={() => setWholeWord((v) => !v)}
        >
          <WholeWordIcon size={16} />
        </button>
        <button
          type="button"
          className={`search-option${regex ? ' is-active' : ''}`}
          aria-pressed={regex}
          aria-label={t('search.regex')}
          title={t('search.regex')}
          onClick={() => setRegex((v) => !v)}
        >
          <RegexIcon size={16} />
        </button>
        <button
          type="button"
          className={`search-option${showFilters ? ' is-active' : ''}`}
          aria-pressed={showFilters}
          aria-label={t('search.filters')}
          title={t('search.filters')}
          onClick={() => setShowFilters((v) => !v)}
        >
          <span className="search-replace-glyph">*</span>
        </button>
      </div>

      {showFilters && (
        <div className="search-filters">
          <label>
            <span>{t('search.include')}</span>
            <input
              className="input input-sm"
              type="text"
              value={include}
              placeholder="*.py, src/**"
              spellCheck={false}
              onChange={(e) => setInclude(e.target.value)}
            />
          </label>
          <label>
            <span>{t('search.exclude')}</span>
            <input
              className="input input-sm"
              type="text"
              value={exclude}
              placeholder="*.log, tests/**"
              spellCheck={false}
              onChange={(e) => setExclude(e.target.value)}
            />
          </label>
        </div>
      )}

      {replaceEnabled && (
        <div className="search-replace-actions">
          <button type="button" className="btn btn-sm" disabled={busy} onClick={previewReplace}>
            {t('search.replace_preview')}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={busy || !plan || plan.total === 0 || plan.conflicts.length > 0}
            title={t('search.replace_all_hint')}
            onClick={() => void applyAll()}
          >
            {t('search.replace_all', { count: plan?.total ?? 0 })}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy || undoStack.length === 0}
            onClick={() => void undo()}
          >
            {t('search.replace_undo')}
          </button>
        </div>
      )}

      {plan && (
        <div className={`search-plan-summary${plan.conflicts.length ? ' has-conflict' : ''}`}>
          {plan.conflicts.length > 0
            ? t('search.replace_conflicts', { files: plan.conflicts.join(', ') })
            : t('search.replace_summary', {
                files: plan.files.length,
                count: plan.total,
              })}
        </div>
      )}

      <div className="search-results" aria-live="polite">
        {!project && <div className="empty-hint">{t('search.no_project')}</div>}

        {project && !hasQuery && (
          <div className="search-empty">
            <FileSearchIcon size={22} />
            <span>{t('search.empty_hint')}</span>
          </div>
        )}

        {project && hasQuery && loading && (
          <div className="search-status">
            <span className="spinner" />
            <span>{t('search.searching')}</span>
          </div>
        )}

        {project && hasQuery && !loading && result?.invalidRegex && (
          <div className="search-empty search-error">{t('search.invalid_regex')}</div>
        )}

        {project && hasQuery && !loading && result && !result.invalidRegex && (
          <>
            {result.total === 0 ? (
              <div className="search-empty">
                <FileSearchIcon size={22} />
                <span>{t('search.no_results')}</span>
              </div>
            ) : (
              <>
                <div className="search-summary">
                  <span>
                    {t('search.summary', {
                      files: result.files.length,
                      matches: result.total,
                    })}
                  </span>
                  {result.truncated && (
                    <span className="search-truncated">{t('search.truncated')}</span>
                  )}
                </div>

                <ul className="search-file-list">
                  {result.files.map((file) => {
                    const isCollapsed = collapsed.has(file.path);
                    const dir = file.path.includes('/')
                      ? file.path.slice(0, file.path.lastIndexOf('/'))
                      : '';
                    return (
                      <li key={file.path} className="search-file-group">
                        <button
                          type="button"
                          className="search-file-header"
                          aria-expanded={!isCollapsed}
                          onClick={() => toggleFile(file.path)}
                        >
                          <span className="search-file-chevron">
                            {isCollapsed ? (
                              <ChevronRightIcon size={12} />
                            ) : (
                              <ChevronDownIcon size={12} />
                            )}
                          </span>
                          <FileIcon size={13} />
                          <span className="search-file-name" title={file.path}>
                            {file.name}
                          </span>
                          {dir && <span className="search-file-dir">{dir}</span>}
                          <span className="search-file-count">{file.matches.length}</span>
                        </button>

                        {!isCollapsed && (
                          <ul className="search-match-list">
                            {file.matches.map((match, i) => (
                              <li key={`${match.line}:${match.column}:${i}`} className="search-match-li">
                                <button
                                  type="button"
                                  className="search-match-row"
                                  title={t('search.open_hint')}
                                  onClick={() => openFile(file, match)}
                                >
                                  <span className="search-line-no">{match.line}</span>
                                  <HighlightedSnippet match={match} />
                                </button>
                                {replaceEnabled && (
                                  <button
                                    type="button"
                                    className="search-match-replace"
                                    title={t('search.replace_one_hint')}
                                    disabled={busy}
                                    onClick={() => {
                                      setPendingMatch({ path: file.path, index: i });
                                      void applyOne(file.path, i);
                                    }}
                                  >
                                    ✓
                                  </button>
                                )}
                                {pendingMatch?.path === file.path && pendingMatch.index === i && (
                                  <span className="search-match-pending">…</span>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
