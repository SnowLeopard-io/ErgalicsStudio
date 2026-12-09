// ==========================================================================
// Ergalics Studio — two-pane editor workspace (R5.1)
//
// Each pane owns its own Monaco instance and file selection, so the same file
// can be opened in both panes (e.g. source left, figure right). The layout is
// part of the per-project workbench session.
// ==========================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { useAppStore } from '@/stores/appStore';
import { useProjectStore, getProjectRepoPath } from '@/stores/projectStore';
import { getVfs } from '@/core/vfs';
import { monacoLanguageFor } from './fileEditors/shared';
import { useMonacoEditor } from './fileEditors/useMonacoEditor';
import { FilePickerPanel, fileIcon, type FilePickerColumn } from '@/components/FilePicker';
import { FilesManagerModal } from '@/components/FilesManagerModal';

const IMAGE_RE = /\.(png|jpe?g|gif|webp|svg)$/i;

/** Character cap on the recursive workspace walk, matching the image picker. */
const MAX_FILES = 1000;
const MAX_DEPTH = 8;

/** Bounded recursive walk of the workspace tree collecting every file path
 *  the split panes can open. Shared by both panes' file pickers. */
async function listWorkspaceFiles(rootPath: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || out.length >= MAX_FILES) return;
    const entries = await getVfs().readDir(rootPath, dir);
    for (const entry of entries) {
      if (out.length >= MAX_FILES) return;
      if (entry.isDir) await walk(entry.path, depth + 1);
      else out.push(entry.path);
    }
  };
  await walk('', 0);
  return out.sort((a, b) => a.localeCompare(b));
}

interface PaneFilePickerProps {
  open: boolean;
  value: string;
  otherPath: string;
  onChoose: (path: string) => void;
  onClose: () => void;
}

/** The shared two-column file window, fed with the project's workspace files.
 *  'Open files' lists the tabs already open in the canvas; 'Project files'
 *  lists everything the VFS exposes. Reuses FilePickerPanel so the split
 *  panes' picker never drifts from the data-file / industrial pickers. */
function PaneFilePicker({ open, value, otherPath, onChoose, onClose }: PaneFilePickerProps) {
  const t = useT();
  const [files, setFiles] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const project = useProjectStore.getState().project;
    if (!project) {
      setFiles([]);
      return;
    }
    void listWorkspaceFiles(getProjectRepoPath(project)).then((list) => {
      if (alive) setFiles(list);
    });
    return () => {
      alive = false;
    };
  }, [open]);

  const editorFiles = useAppStore((s) => s.editorFiles);
  const filePreviews = useAppStore((s) => s.filePreviews);
  // The maps are keyed by TAB keys ('editor:path' / 'file:path'); the raw VFS
  // path lives in each entry's `path` field. Never feed tab keys to the VFS.
  const openFiles = useMemo(
    () =>
      [...new Set([
        ...Object.values(editorFiles).map((f) => f.path),
        ...Object.values(filePreviews).map((f) => f.path),
      ])].filter(Boolean).sort((a, b) => a.localeCompare(b)),
    [editorFiles, filePreviews],
  );

  const columns = useMemo<FilePickerColumn[]>(() => {
    const toItem = (path: string) => {
      const name = path.split('/').pop() ?? path;
      return {
        id: path,
        name,
        icon: fileIcon(name),
        meta: path.includes('/') ? path : undefined,
        title: path,
      };
    };
    return [
      {
        key: 'open',
        title: t('split.picker.open_files'),
        items: openFiles.map(toItem),
        empty: t('split.picker.empty_open'),
      },
      {
        key: 'project',
        title: t('split.picker.project_files'),
        items: files.filter((p) => p !== otherPath).map(toItem),
        empty: t('split.picker.empty_project'),
      },
    ];
  }, [files, openFiles, otherPath, t]);

  return (
    <FilesManagerModal open={open} title={t('split.picker.title')} onClose={onClose} width={760}>
      <FilePickerPanel
        columns={columns}
        value={value}
        onChoose={(item) => {
          onChoose(item.id);
          onClose();
        }}
      />
    </FilesManagerModal>
  );
}

function SplitPane({ index }: { index: 0 | 1 }) {
  const t = useT();
  const paths = useAppStore((s) => s.splitLayout.paths);
  const setSplitLayout = useAppStore((s) => s.setSplitLayout);
  const path = paths[index];
  const [text, setText] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const language = monacoLanguageFor(path);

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

  const chooseFile = useCallback(
    (next: string) => {
      const base = [...paths] as [string, string];
      if (next && next === paths[1 - index]) base[1 - index] = paths[index];
      base[index] = next;
      setSplitLayout({ paths: base });
    },
    [index, paths, setSplitLayout],
  );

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

  const fileName = path ? (path.split('/').pop() ?? path) : '';

  return (
    <section className="editor-group">
      {/* VS Code-style editor tab: click to switch this pane's file through the
          shared project file picker, plus a breadcrumb trail for the path. */}
      <div className="split-editor-tabs">
        <button
          type="button"
          className={`split-file-tab${path ? ' is-active' : ''}`}
          title={path || t('split.empty')}
          onClick={() => setPickerOpen(true)}
        >
          <span className="data-file-picker-icon">{path ? fileIcon(fileName) : '▾'}</span>
          <span className="split-file-tab-name">{path ? fileName : t('split.empty')}</span>
        </button>
        {path && !IMAGE_RE.test(path) && (
          <button type="button" className="split-save-btn" title={t('common.save')} onClick={save}>
            {t('common.save')}
          </button>
        )}
      </div>
      {path && (
        <div className="breadcrumb split-breadcrumb" title={path}>
          {path.split('/').map((segment, i, arr) => (
            <span className="breadcrumb-segment" key={`${segment}-${i}`}>
              {i > 0 && <span className="breadcrumb-sep">›</span>}
              <span className={i === arr.length - 1 ? 'is-current' : undefined}>
                {i === arr.length - 1 && <span className="breadcrumb-icon">{'{}'}</span>}
                {segment}
              </span>
            </span>
          ))}
        </div>
      )}
      {/* Keep the Monaco host mounted at all times: useMonacoEditor creates the
          instance once on mount. Conditionally removing this node when path was
          empty meant selecting a file later never created an editor (blank pane). */}
      <div className="split-editor-host">
        <div ref={containerRef} className="editor-monaco" />
        {IMAGE_RE.test(path) && (
          imageUrl
            ? <img className="split-preview" src={imageUrl} alt={path} />
            : <div className="diff-loading">{t('diff.loading')}</div>
        )}
        {!path && <div className="split-empty">{t('split.empty')}</div>}
      </div>
      <PaneFilePicker
        open={pickerOpen}
        value={path}
        otherPath={paths[1 - index] ?? ''}
        onChoose={chooseFile}
        onClose={() => setPickerOpen(false)}
      />
    </section>
  );
}

export function SplitWorkspace() {
  const t = useT();
  const split = useAppStore((s) => s.splitLayout);
  const setSplitLayout = useAppStore((s) => s.setSplitLayout);
  const activeTab = useAppStore((s) => s.activeTab);
  if (!split.enabled) return null;
  // The canvas activates both editor tabs ('editor:path') and plain previews
  // ('file:path'); strip either prefix so "merge panes" follows the active file.
  const current = activeTab?.startsWith('editor:')
    ? activeTab.slice('editor:'.length)
    : activeTab?.startsWith('file:')
      ? activeTab.slice('file:'.length)
      : '';

  return (
    <div className={`editor-grid${split.direction === 'vertical' ? ' is-vertical' : ''}`}>
      <SplitPane index={0} />
      <SplitPane index={1} />
      <div className="split-actions">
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
