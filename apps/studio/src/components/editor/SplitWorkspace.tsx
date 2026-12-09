// ==========================================================================
// Ergalics Studio — two-pane editor workspace (R5.1)
//
// Each pane owns its own Monaco instance and file selection, so the same file
// can be opened in both panes (e.g. source left, figure right). The layout is
// part of the per-project workbench session.
// ==========================================================================

import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { useAppStore } from '@/stores/appStore';
import { useProjectStore, getProjectRepoPath } from '@/stores/projectStore';
import { getVfs } from '@/core/vfs';
import { monacoLanguageFor } from './fileEditors/shared';
import { useMonacoEditor } from './fileEditors/useMonacoEditor';

const IMAGE_RE = /\.(png|jpe?g|gif|webp|svg)$/i;

function SplitPane({ index }: { index: 0 | 1 }) {
  const t = useT();
  const paths = useAppStore((s) => s.splitLayout.paths);
  const setSplitLayout = useAppStore((s) => s.setSplitLayout);
  const editorFiles = useAppStore((s) => s.editorFiles);
  const filePreviews = useAppStore((s) => s.filePreviews);
  const path = paths[index];
  const [text, setText] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const language = monacoLanguageFor(path);

  const choices = useMemo(() => {
    const fromEditors = Object.values(editorFiles).map((f) => ({ path: f.path, name: f.name }));
    const fromPreviews = Object.values(filePreviews).map((f) => ({ path: f.path, name: f.name }));
    return [...new Map([...fromEditors, ...fromPreviews].map((f) => [f.path, f])).values()];
  }, [editorFiles, filePreviews]);

  useEffect(() => {
    const project = useProjectStore.getState().project;
    if (!project || !path) {
      setText('');
      setImageUrl('');
      return;
    }
    const vfs = getVfs();
    const root = getProjectRepoPath(project);
    let alive = true;
    let url = '';
    if (IMAGE_RE.test(path)) {
      void vfs.readFileBinary(root, path).then((bytes) => {
        if (!alive) return;
        url = URL.createObjectURL(new Blob([bytes as BlobPart]));
        setImageUrl(url);
      }).catch(() => undefined);
    } else {
      void vfs.readFile(root, path).then((value) => {
        if (alive) setText(value);
      }).catch(() => undefined);
    }
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
      setImageUrl('');
    };
  }, [path]);

  const editorRef = useMonacoEditor(containerRef, {
    language: language || 'plaintext',
    value: text,
    onChange: setText,
  });

  const save = () => {
    const project = useProjectStore.getState().project;
    if (!project || !path) return;
    const value = editorRef.current?.getValue() ?? text;
    void getVfs().writeFile(getProjectRepoPath(project), path, value);
    useAppStore.getState().bumpFileOps();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && editorRef.current) {
        const scoped = editorRef.current.getDomNode();
        if (scoped?.contains(document.activeElement)) {
          e.preventDefault();
          save();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, text]);

  return (
    <section className="v27-editor-group">
      <div className="v27-split-strip">
        <select
          className="input input-sm"
          value={path}
          aria-label={t('split.right')}
          onChange={(e) => setSplitLayout({ paths: (e.target.value === paths[1 - index] ? [e.target.value, path] : [...paths.slice(0, index), e.target.value, ...paths.slice(index + 1)]) as [string, string] })}
        >
          <option value="">—</option>
          {choices.map((file) => (
            <option key={file.path} value={file.path}>{file.name}</option>
          ))}
        </select>
        {!IMAGE_RE.test(path) && path && (
          <button type="button" className="btn btn-sm" onClick={save}>{t('common.save')}</button>
        )}
      </div>
      {path && IMAGE_RE.test(path) ? (
        imageUrl ? <img className="v27-split-preview" src={imageUrl} alt={path} /> : <div className="v27-diff-loading">{t('diff.loading')}</div>
      ) : (
        <div ref={containerRef} className="v27-editor-monaco" />
      )}
    </section>
  );
}

export function SplitWorkspace() {
  const t = useT();
  const split = useAppStore((s) => s.splitLayout);
  const setSplitLayout = useAppStore((s) => s.setSplitLayout);
  const activeTab = useAppStore((s) => s.activeTab);
  if (!split.enabled) return null;
  const current = activeTab?.startsWith('editor:') ? activeTab.slice('editor:'.length) : '';

  return (
    <div className={`v27-editor-grid${split.direction === 'vertical' ? ' is-vertical' : ''}`}>
      <SplitPane index={0} />
      <SplitPane index={1} />
      <div className="v27-split-actions">
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setSplitLayout({ direction: split.direction === 'horizontal' ? 'vertical' : 'horizontal' })}
        >
          {split.direction === 'horizontal' ? t('split.down') : t('split.right')}
        </button>
        {current && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setSplitLayout({ paths: [current, split.paths[1]] })}
          >
            {t('split.ungroup')}
          </button>
        )}
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setSplitLayout({ enabled: false })}
        >
          {t('split.close_group')}
        </button>
      </div>
    </div>
  );
}
