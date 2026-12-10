import { useEffect, useRef, useState, type JSX } from 'react';
import { useT } from '@/i18n';
import { useProjectStore, getProjectRepoPath } from '@/stores/projectStore';
import { useAppStore, type FilePreviewState } from '@/stores/appStore';
import { Modal } from '@/components/Modal';
import { mdToHtml } from '@/core/notebook/notebook';
import { enhanceMarkdownDom } from '@/core/markdown/enhance';
import { downloadBlob } from '@/core/download';
import { getVfs } from '@/core/vfs';

function fmtSize(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

const IMG_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  avif: 'image/avif',
};

/** True when a markdown image src must not be touched (external / inline). */
function isExternalImgSrc(src: string): boolean {
  return /^(https?:|data:|blob:|mailto:)/i.test(src) || src.startsWith('#');
}

function imgExt(path: string): string {
  const m = /\.(\w+)$/.exec(path);
  return m ? (m[1]?.toLowerCase() ?? '') : '';
}

/** Join a base dir with a relative segment path, resolving `.` / `..`. */
function joinRelPath(base: string, rel: string): string {
  const parts = base ? base.split('/') : [];
  for (const seg of rel.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.' && seg !== '') parts.push(seg);
  }
  return parts.join('/');
}

/**
 * Candidate project paths for a markdown image src: resolved against the md
 * file's directory first, then the project root (the common case — artifacts
 * saved into `figures/` at the repo root are referenced root-relatively).
 */
function mdImageCandidates(src: string, mdPath: string): string[] {
  const raw = src.trim();
  if (!raw || isExternalImgSrc(raw)) return [];
  const dir = mdPath.includes('/') ? mdPath.slice(0, mdPath.lastIndexOf('/')) : '';
  const rel = raw.startsWith('/') ? raw.slice(1) : raw.replace(/^\.\//, '');
  const candidates: string[] = [];
  const fromDir = raw.startsWith('/') ? '' : joinRelPath(dir, rel);
  if (fromDir && fromDir !== rel) candidates.push(fromDir);
  if (rel) candidates.push(rel);
  // Browsers percent-encode hrefs; also try the decoded form for non-ASCII names.
  try {
    const decoded = decodeURIComponent(rel);
    if (decoded !== rel && !candidates.includes(decoded)) candidates.push(decoded);
  } catch {
    /* malformed percent-encoding — literal form already covered */
  }
  return candidates;
}

const MD_VIEWS = ['edit', 'preview', 'split'] as const;
type MdView = (typeof MD_VIEWS)[number];

/** Bounded recursive walk of the workspace tree collecting image files for
 *  the markdown "insert image" picker (workspace-sourced only — no local
 *  file dialog). Depth/amount caps keep pathological trees responsive. */
async function listWorkspaceImages(rootPath: string): Promise<{ path: string; size: number }[]> {
  const out: { path: string; size: number }[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 6 || out.length >= 500) return;
    const entries = await getVfs().readDir(rootPath, dir); // missing dir → []
    for (const entry of entries) {
      if (entry.isDir) await walk(entry.path, depth + 1);
      else if (IMG_MIME[imgExt(entry.name)]) out.push({ path: entry.path, size: entry.size });
    }
  };
  await walk('', 0);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * File preview overlay (VS Code editor-area style). Renders by kind:
 * text → monospace `<pre>`; markdown → editable preview/split with save-back
 * to the working tree; image/pdf/video/audio → binary blob URL embed;
 * unknown → info placeholder + download. The canvas stays mounted underneath.
 */

/** Binary content placeholder shown between "tab opened" and "bytes ready". */
export function PreviewLoading() {
  return (
    <div className="central-file-loading" role="status">
      <span className="central-file-loading-spinner" aria-hidden="true" />
      <p>{useT()('workbench.preview.loading')}</p>
    </div>
  );
}

/**
 * unknown → info placeholder + download. The canvas stays mounted underneath.
 */
export function PreviewOverlay({ preview }: { preview: FilePreviewState }) {
  const t = useT();
  const project = useProjectStore((s) => s.project);
  const notify = useAppStore((s) => s.notify);
  const bumpFileOps = useAppStore((s) => s.bumpFileOps);

  const [view, setView] = useState<MdView>('preview');
  const [mdText, setMdText] = useState(preview.content ?? '');
  // Markdown preview host — upgraded in place after each render (mermaid
  // diagrams, KaTeX math) via the async enhancer.
  const mdPreviewRef = useRef<HTMLDivElement>(null);
  const mdEditRef = useRef<HTMLTextAreaElement>(null);
  // Blob URLs created for project-relative markdown images (resolved VFS path
  // → URL). Cached so React re-renders don't re-read bytes; revoked on unmount.
  const mdImgUrlsRef = useRef(new Map<string, string>());

  // "Insert image" picker: online URL or a clickable workspace-file table —
  // deliberately no OS file dialog (workspace discipline + portable md).
  const [imgPickerOpen, setImgPickerOpen] = useState(false);
  const [imgUrl, setImgUrl] = useState('');
  const [wsImages, setWsImages] = useState<{ path: string; size: number }[] | null>(null);

  // Re-arm the draft + view whenever a different file is opened.
  useEffect(() => {
    setMdText(preview.content ?? '');
    setView('preview');
  }, [preview.path, preview.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  // Enhance the rendered markdown (mermaid → SVG, TeX → KaTeX) whenever the
  // preview text or the visible pane changes.
  useEffect(() => {
    if (view !== 'preview' && view !== 'split') return;
    const el = mdPreviewRef.current;
    if (el) void enhanceMarkdownDom(el);
  }, [mdText, view]);

  // Resolve project-relative markdown images to blob URLs read from the VFS:
  // `<img src="figures/x.png">` would otherwise hit the app origin and 404.
  // Runs after the enhancer effect, so DOMPurify-stripped-free relative srcs
  // are rewritten in place; the cache keeps keystroke re-renders cheap.
  useEffect(() => {
    if ((view !== 'preview' && view !== 'split') || !project) return;
    const host = mdPreviewRef.current;
    if (!host) return;
    const rootPath = getProjectRepoPath(project);
    const cache = mdImgUrlsRef.current;
    let cancelled = false;
    const apply = async () => {
      const imgs = Array.from(host.querySelectorAll('img[src]'));
      for (const img of imgs) {
        const raw = img.getAttribute('src') ?? '';
        const candidates = mdImageCandidates(raw, preview.path);
        if (!candidates.length) continue;
        let url = '';
        for (const path of candidates) {
          const hit = cache.get(path);
          if (hit) {
            url = hit;
            break;
          }
          try {
            const bytes = await getVfs().readFileBinary(rootPath, path);
            if (cancelled) return;
            const blob = new Blob([bytes as BlobPart], {
              type: IMG_MIME[imgExt(path)] ?? 'application/octet-stream',
            });
            url = URL.createObjectURL(blob);
            cache.set(path, url);
            break;
          } catch {
            /* try the next candidate path */
          }
        }
        if (!cancelled && url && img.getAttribute('src') !== url) img.setAttribute('src', url);
      }
    };
    void apply();
    return () => {
      cancelled = true;
    };
  }, [mdText, view, project, preview.path]);

  // Revoke the markdown image blob URLs when the overlay unmounts.
  useEffect(() => {
    const cache = mdImgUrlsRef.current;
    return () => {
      for (const url of cache.values()) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          /* already revoked */
        }
      }
      cache.clear();
    };
  }, []);

  // Revoke the binary blob URL when the overlay unmounts (the store also
  // revokes on close, so this guards the mode-switch / new-file path).
  useEffect(() => {
    return () => {
      if (preview.blobUrl) {
        try {
          URL.revokeObjectURL(preview.blobUrl);
        } catch {
          /* already revoked */
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveMarkdown = async () => {
    if (!project) return;
    const vfs = getVfs();
    const rootPath = getProjectRepoPath(project);
    try {
      await vfs.writeFile(rootPath, preview.path, mdText);
      notify('success', t('workbench.preview.saved'));
      bumpFileOps(); // let the explorer refresh its listings
    } catch {
      notify('error', t('workbench.preview.save_failed'));
    }
  };

  const downloadFile = async () => {
    if (!project) return;
    const vfs = getVfs();
    const rootPath = getProjectRepoPath(project);
    try {
      const blob = preview.blobUrl
        ? await (await fetch(preview.blobUrl)).blob()
        : new Blob([(await vfs.readFileBinary(rootPath, preview.path)) as BlobPart], {
            type: preview.mimeType,
          });
      downloadBlob(preview.name, blob, preview.mimeType);
    } catch {
      notify('error', t('workbench.preview.download_failed'));
    }
  };

  /** Insert an image reference into the md draft at the cursor. `ref` is a
   *  workspace-relative path (picked from the workspace table) or an external
   *  http(s) URL typed by the user. Switches to split view first so the
   *  result is visible. */
  const insertImageRef = (ref: string) => {
    if (view === 'preview') setView('split');
    const snippet = `![](${ref})`;
    const ta = mdEditRef.current;
    const start = ta && view !== 'preview' ? (ta.selectionStart ?? mdText.length) : mdText.length;
    const end = ta && view !== 'preview' ? (ta.selectionEnd ?? start) : start;
    const next = mdText.slice(0, start) + snippet + mdText.slice(end);
    setMdText(next);
    requestAnimationFrame(() => {
      if (!ta) return;
      ta.focus();
      const pos = start + snippet.length;
      ta.setSelectionRange(pos, pos);
    });
  };

  // Load the workspace image table each time the picker opens.
  useEffect(() => {
    if (!imgPickerOpen || !project) return undefined;
    let alive = false;
    void listWorkspaceImages(getProjectRepoPath(project)).then((list) => {
      if (!alive) setWsImages(list);
    });
    return () => {
      alive = true;
    };
  }, [imgPickerOpen, project]);

  const insertOnlineImage = () => {
    const url = imgUrl.trim();
    if (!/^https?:\/\/\S+$/i.test(url)) {
      notify('warning', t('workbench.preview.image_url_invalid'));
      return;
    }
    insertImageRef(url);
    setImgUrl('');
    setImgPickerOpen(false);
  };

  let body: JSX.Element;
  switch (preview.kind) {
    case 'text':
      body = (
        <>
          <pre className="central-file-preview-content">{preview.content}</pre>
          {(preview.content?.length ?? 0) >= 200_000 && (
            <p className="central-file-preview-note">{t('workbench.preview.truncated')}</p>
          )}
        </>
      );
      break;
    case 'markdown':
      body = (
        <div className="central-md">
          <div className="central-md-toolbar">
            <div className="central-md-modes" role="group" aria-label={t('workbench.preview.mode_label')}>
              {MD_VIEWS.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`explorer-pill${view === m ? ' active' : ''}`}
                  onClick={() => setView(m)}
                >
                  {t(`workbench.preview.mode_${m}`)}
                </button>
              ))}
            </div>
            <div className="central-md-actions">
              <button type="button" className="btn btn-sm" onClick={() => setImgPickerOpen(true)}>
                {t('workbench.preview.insert_image')}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => void saveMarkdown()}>
                {t('workbench.preview.save')}
              </button>
            </div>
          </div>
          <Modal
            open={imgPickerOpen}
            title={t('workbench.preview.insert_image')}
            onClose={() => setImgPickerOpen(false)}
            width={520}
          >
            <div className="md-img-picker">
              <div className="md-img-url">
                <input
                  type="url"
                  value={imgUrl}
                  placeholder={t('workbench.preview.image_url_placeholder')}
                  onChange={(e) => setImgUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') insertOnlineImage();
                  }}
                />
                <button type="button" className="btn btn-sm" onClick={insertOnlineImage}>
                  {t('workbench.preview.image_insert')}
                </button>
              </div>
              <div className="md-img-workspace">{t('workbench.preview.image_workspace')}</div>
              {wsImages === null ? (
                <p className="md-img-empty">{t('workbench.preview.loading')}</p>
              ) : wsImages.length === 0 ? (
                <p className="md-img-empty">{t('workbench.preview.image_workspace_empty')}</p>
              ) : (
                <div className="md-img-list" role="listbox" aria-label={t('workbench.preview.image_workspace')}>
                  {wsImages.map((f) => (
                    <button
                      key={f.path}
                      type="button"
                      role="option"
                      aria-selected={false}
                      className="md-img-row"
                      title={t('workbench.preview.image_pick')}
                      onClick={() => {
                        insertImageRef(f.path);
                        setImgPickerOpen(false);
                      }}
                    >
                      <span className="md-img-path">{f.path}</span>
                      <span className="md-img-size">{fmtSize(f.size)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Modal>
          <div className={`central-md-body mode-${view}`}>
            {(view === 'edit' || view === 'split') && (
              <textarea
                ref={mdEditRef}
                className="central-md-edit"
                value={mdText}
                spellCheck={false}
                onChange={(e) => setMdText(e.target.value)}
                onKeyDown={(e) => {
                  // Editor-standard save shortcut: Ctrl/Cmd+S writes the
                  // draft back to the working tree without leaving the keys.
                  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                    e.preventDefault();
                    void saveMarkdown();
                  }
                }}
              />
            )}
            {(view === 'preview' || view === 'split') && (
              <div
                ref={mdPreviewRef}
                className="central-md-preview"
                dangerouslySetInnerHTML={{ __html: mdToHtml(mdText) }}
              />
            )}
          </div>
        </div>
      );
      break;
    case 'image':
      body = (
        <div className="central-file-media">
          {preview.blobUrl ? (
            <img src={preview.blobUrl} alt={preview.name} />
          ) : (
            <PreviewLoading />
          )}
        </div>
      );
      break;
    case 'pdf':
      body = (
        <div className="central-file-media">
          {preview.blobUrl ? (
            // object 带内建回退：环境阻止内嵌 PDF 查看器时显示下载提示。
            <object data={preview.blobUrl} type="application/pdf" title={preview.name}>
              <div className="central-file-unknown">
                <p className="central-file-unknown-title">{t('workbench.preview.pdf_blocked')}</p>
                <button type="button" className="btn" onClick={() => void downloadFile()}>
                  {t('workbench.preview.download')}
                </button>
              </div>
            </object>
          ) : (
            <PreviewLoading />
          )}
        </div>
      );
      break;
    case 'video':
      body = (
        <div className="central-file-media">
          {preview.blobUrl ? <video src={preview.blobUrl} controls /> : <PreviewLoading />}
        </div>
      );
      break;
    case 'audio':
      body = (
        <div className="central-file-media">
          {preview.blobUrl ? <audio src={preview.blobUrl} controls /> : <PreviewLoading />}
        </div>
      );
      break;
    default:
      body = (
        <div className="central-file-unknown">
          <div className="central-file-unknown-icon">?</div>
          <p className="central-file-unknown-title">{t('workbench.preview.unsupported')}</p>
          <p className="central-file-unknown-desc">
            {preview.mimeType}
            {preview.size > 0 ? ` · ${fmtSize(preview.size)}` : ''}
          </p>
          <button type="button" className="btn" onClick={() => void downloadFile()}>
            {t('workbench.preview.download')}
          </button>
        </div>
      );
  }

  // 画布标签条已提供文件名、只读标识与关闭按钮，这里只渲染预览本体，
  // 避免标签行下方再出现一条重复的头部标签（与内嵌套件同一约定）。
  // “用插件打开”列表在右栏文件信息下方（见 RightPanel）。
  return <div className="central-file-preview">{body}</div>;
}
