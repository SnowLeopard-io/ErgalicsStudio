import { Button } from '@ergalics/ui';
import { GITHUB_REPO, GITEE_REPO } from '@/config/links';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useLocale, useT } from '@/i18n';
import { DEFAULT_PROJECT_NAME } from '@/types/project';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import { BannerStack } from '@/components/Feedback';
import { StudioMark } from '@/components/StudioMark';
import { currentAppVersion } from '@/core/citation';
import { initGpu } from '@/core/gpu';
import { wasmStatus } from '@/core/wasm';
import { storageAvailable } from '@/core/storage';
import { useSettingsStore } from '@/stores/settingsStore';
import { useAppStore } from '@/stores/appStore';
import { useProjectStore } from '@/stores/projectStore';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { NamePromptDialog } from '../workbench/dialogs/NamePromptDialog';
import { TemplatePanel } from './TemplatePanel';
import { WelcomeFigure } from './WelcomeFigure';
import { GALLERY_ID_TO_TEMPLATE, getTemplate, loadTemplate } from '@/core/templates';
import { siteUrl, docsUrl } from '@/core/site-links';
import {
  PlusIcon,
  FileIcon,
  FolderOpenIcon,
  CloseIcon,
  GitBranchIcon,
  ToolIcon,
} from '@/components/icons';

const APP_VERSION = currentAppVersion();

interface HardwareState {
  webgpu: 'pending' | 'ok' | 'fail';
  gpuName: string;
  wasm: 'pending' | 'loaded' | 'failed';
  storage: 'pending' | 'ok' | 'fail';
}

// `#/?` search-param deep links are one-shot per page load (the params are
// cleared the first time they are consumed). In dev, React StrictMode
// double-invokes effects and the params-state commit can lag the remount,
// which used to fire `loadTemplate` twice and persist two identical projects
// into the recent list. Consume each deep link at most once per load.
let deepLinkConsumed = false;

export default function WelcomePage() {
  const t = useT();
  const { locale } = useLocale();
  const navigate = useNavigate();
  const gpuBackend = useSettingsStore((s) => s.gpuBackend);
  const addBanner = useAppStore((s) => s.addBanner);
  const notify = useAppStore((s) => s.notify);
  const recent = useProjectStore((s) => s.recent);
  const createProject = useProjectStore((s) => s.createProject);
  const openProject = useProjectStore((s) => s.openProject);
  const openFromFile = useProjectStore((s) => s.openFromFile);
  const importFolder = useProjectStore((s) => s.importFolder);
  const removeProject = useProjectStore((s) => s.remove);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  /** Git-URL clone prompt (same flow as the top-bar project menu). */
  const [cloneOpen, setCloneOpen] = useState(false);

  /** One-click clone from the welcome page: the store creates the project,
   *  we jump straight into the workbench. Progress streams into the dialog
   *  via `report`; error reporting mirrors the GitPanel (short code + CORS
   *  hint for network-level failures). */
  const cloneFromUrl = async (url: string, report: (status: string) => void) => {
    const trimmed = url.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      await useProjectStore.getState().gitClone(trimmed, undefined, undefined, (phase, loaded, total) => {
        report(total > 0 ? `${phase} ${loaded}/${total}` : `${phase} ${loaded}`);
      });
      notify('success', t('git.cloned'));
      setCloneOpen(false);
      navigate('/workbench');
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      const raw = err instanceof Error ? err.message : String(err);
      let reason = code && !raw.startsWith(code) ? `${code}: ${raw}` : raw;
      if (/failed to fetch|networkerror|cors|err_failed|proxy/i.test(reason)) {
        reason += ` — ${t('git.cors_hint')}`;
      }
      // Surface in-dialog too: a transient toast is easy to miss while the
      // modal is up, and the input stays available for a corrected retry.
      report(t('git.op_failed', { reason }));
      notify('error', t('git.op_failed', { reason }));
    } finally {
      setBusy(false);
    }
  };
  const [hardware, setHardware] = useState<HardwareState>({
    webgpu: 'pending',
    gpuName: '',
    wasm: 'pending',
    storage: 'pending',
  });
  const [busy, setBusy] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    void useProjectStore.getState().loadRecent();
  }, []);

  // Deep links from the website gallery: #/?template=<id> or #/?gallery=<id>.
  // The gallery id maps onto a subject template; either auto-loads the
  // template project and routes to its first tool step.
  useEffect(() => {
    const templateId = searchParams.get('template');
    const galleryId = searchParams.get('gallery');
    // FR-21: website theme-market deep link (#/?theme=<id>) applies the
    // matching official/installed theme, then lands on the workbench.
    const themeId = searchParams.get('theme');
    // Guard the whole deep-link branch so a StrictMode double-invoke (or a
    // remount before the params commit) never runs an action twice. Once a
    // deep link is consumed it is cleared below, so this only affects the
    // initial one-shot load — never later in-app navigation (which routes via
    // navigate state, not search params).
    const isDeepLink =
      themeId || searchParams.get('plugin') || templateId || galleryId;
    if (isDeepLink && deepLinkConsumed) return;
    if (isDeepLink) deepLinkConsumed = true;
    if (themeId) {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.delete('theme');
        return next;
      }, { replace: true });
      void import('@/core/theme-pack/registry').then(({ findThemeById, applyAndRemember }) => {
        // Website cards carry market-catalog ids ('journal-serif', …). Market
        // themes ship embedded in the app, so findThemeById resolves them
        // directly — no install round-trip — and unknown ids are reported
        // instead of failing silently (EG4-80).
        const theme = findThemeById(themeId);
        if (theme) {
          applyAndRemember(theme);
          notify('success', t('theme.applied_deep_link', { name: theme.name }));
        } else {
          notify('warning', t('theme.deep_link_not_found', { id: themeId }));
        }
      });
      // "Apply in Studio" must land on the topic's settings page with the
      // theme live — not linger on the welcome screen — so the action feels
      // wired up. The `cat=appearance` param opens the appearance section
      // directly (the old `cat=theme` alias still resolves there).
      navigate('/settings?cat=appearance');
      return;
    }
    // Website plugin-market deep link (#/?plugin=<id>): jump into the
    // workbench with the plugin dialog open, pre-filtered to that listing.
    const pluginId = searchParams.get('plugin');
    if (pluginId) {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.delete('plugin');
        return next;
      }, { replace: true });
      navigate('/workbench', { state: { openPluginDialog: true, pluginQuery: pluginId } });
      return;
    }
    const resolved =
      (templateId && getTemplate(templateId) ? templateId : undefined) ??
      (galleryId ? GALLERY_ID_TO_TEMPLATE[galleryId] : undefined);
    if (!resolved) {
      // A deep link was passed but resolved to nothing (e.g. an unknown gallery
      // id). Never strand the user on the welcome screen — land on the
      // workbench so the "Open in Studio" action still feels wired up.
      if ([...searchParams.keys()].length > 0) {
        setSearchParams({}, { replace: true });
        navigate('/workbench');
      }
      return;
    }
    // Clear the params first so a reload / back-navigation does not re-fire.
    setSearchParams({}, { replace: true });
    // The module-level `deepLinkConsumed` guard already fires this branch at
    // most once per page load, so there is deliberately no cancelled/cleanup
    // closure here: StrictMode's dev-only effect remount must let the single
    // consuming invocation run `loadTemplate` to completion and navigate.
    void (async () => {
      setBusy(true);
      const result = await loadTemplate(resolved);
      setBusy(false);
      if (result.ok) navigate(result.route);
      else {
        notify('error', t('tpl.load_failed'));
        // A failed template load must never strand the user on the welcome
        // screen either — land on the workbench so they can recover.
        navigate('/workbench');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional dep subset: other captured values are read-only snapshots and must not retrigger this effect
  }, [searchParams]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // WASM
      const wasm = await wasmStatus();
      if (!cancelled) setHardware((h) => ({ ...h, wasm }));

      // IndexedDB
      const storageOk = await storageAvailable();
      if (!cancelled) {
        setHardware((h) => ({ ...h, storage: storageOk ? 'ok' : 'fail' }));
        if (!storageOk) addBanner('warning', 'error.storage_unavailable');
      }

      // WebGPU
      const backend = await initGpu(gpuBackend);
      if (!cancelled) {
        setHardware((h) => ({
          ...h,
          webgpu: backend.available ? 'ok' : 'fail',
          gpuName: backend.name,
        }));
        if (!backend.available) {
          addBanner('warning', 'error.webgpu_unavailable');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [gpuBackend, addBanner]);

  const startNew = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await createProject('');
      navigate('/workbench');
    } finally {
      setBusy(false);
    }
  };

  const continueProject = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await openProject(id);
      navigate('/workbench');
    } catch {
      notify('error', t('project.open_failed'));
      setBusy(false);
    }
  };

  const handleOpenFile = (file: File) => {
    setBusy(true);
    void openFromFile(file)
      .then(() => navigate('/workbench'))
      .catch(() => {
        notify('error', t('project.open_failed'));
        setBusy(false);
      });
  };

  const handleOpenFolder = (files: File[]) => {
    setBusy(true);
    void importFolder(files)
      .then(() => navigate('/workbench'))
      .catch(() => {
        notify('error', t('project.open_failed'));
        setBusy(false);
      });
  };

  const projectTime = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' });

  return (
    <div className="welcome" lang={locale}>
      <header className="welcome-topbar">
        <Link className="brand" to="/">
          <StudioMark size={26} />
          <span className="brand-name">Ergalics Studio</span>
          <span className="brand-version">v{APP_VERSION}</span>
        </Link>
        <div className="topbar-actions">
          <LanguageSwitcher />
          <ThemeSwitcher />
        </div>
      </header>
      <BannerStack />

      <main className="welcome-main">
        <section className="welcome-start">
          <div className="welcome-hero">
            <h1 className="welcome-title">{t('welcome.title')}</h1>
            <p className="welcome-subtitle">{t('welcome.intro')}</p>
            <div className="welcome-cta-row">
              <Button
                variant="primary" className="welcome-cta-primary welcome-enter"
                onClick={() => void startNew()}
                disabled={busy}
              >
                <PlusIcon size={18} /> {t('welcome.start.blank')}
              </Button>
              <Button
                onClick={() => fileInputRef.current?.click()}
                disabled={busy}
              >
                <FileIcon size={17} /> {t('project.open')}
              </Button>
              <Button
                onClick={() => folderInputRef.current?.click()}
                disabled={busy}
              >
                <FolderOpenIcon size={17} /> {t('project.open_folder')}
              </Button>
            </div>
            <div className="welcome-quiet-row">
              <Button unstyled
                className="welcome-quiet-link"
                onClick={() => setTemplateOpen(true)}
                disabled={busy}
                aria-haspopup="dialog"
              >
                <ToolIcon kind="gallery" size={17} /> {t('welcome.browse_templates')}
              </Button>
              <span className="welcome-quiet-sep" aria-hidden="true" />
              <Button unstyled
                className="welcome-quiet-link"
                onClick={() => setCloneOpen(true)}
                disabled={busy}
                title={t('project.clone_prompt')}
              >
                <GitBranchIcon size={16} /> {t('project.clone')}
              </Button>
            </div>
          </div>

          {/* Recent projects: compact rows, rendered only when non-empty. */}
          {recent.length > 0 && (
            <section className="welcome-recent" aria-label={t('welcome.start.recent')}>
              <h2 className="welcome-section-title">{t('welcome.start.recent')}</h2>
              <ul className="welcome-recent-list">
                {recent.slice(0, 5).map((p) => {
                  const name = p.name || DEFAULT_PROJECT_NAME;
                  const updated = new Date(p.updatedAt);
                  return (
                    <li key={p.id} className="welcome-recent-row">
                      <Button unstyled
                        className="welcome-recent-open"
                        title={name}
                        onClick={() => void continueProject(p.id)}
                        disabled={busy}
                      >
                        <ToolIcon kind={p.domain === 'industrial' ? 'industrial' : 'analysis'} size={18} />
                        <span>{name}</span>
                      </Button>
                      {Number.isFinite(updated.getTime()) && (
                        <time className="welcome-recent-time" dateTime={updated.toISOString()}>
                          {projectTime.format(updated)}
                        </time>
                      )}
                      <Button unstyled
                        className="welcome-recent-delete"
                        title={t('common.delete')}
                        aria-label={`${t('common.delete')} ${name}`}
                        disabled={busy}
                        onClick={() => setDeleteTarget({ id: p.id, name })}
                      >
                        <CloseIcon size={14} />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </section>
        <WelcomeFigure />
      </main>

      <input
        ref={fileInputRef}
        type="file"
        accept=".clproj,application/json"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleOpenFile(file);
          e.target.value = '';
        }}
      />

      {/* webkitdirectory must be set imperatively in the ref callback
          (unreliable through React JSX attributes). */}
      <input
        ref={(el) => {
          folderInputRef.current = el;
          if (el) {
            el.setAttribute('webkitdirectory', '');
            el.setAttribute('directory', '');
          }
        }}
        type="file"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          if (files.length > 0) handleOpenFolder(files);
          e.target.value = '';
        }}
      />

      <TemplatePanel open={templateOpen} onClose={() => setTemplateOpen(false)} />

      <footer className="welcome-footer">
        <nav aria-label={t('welcome.title')}>
          <a
            href={GITHUB_REPO}
            target="_blank"
            rel="noreferrer"
          >
            <ToolIcon kind="notebook" size={15} /> {t('welcome.footer.github')}
          </a>
          <a href={GITEE_REPO} target="_blank" rel="noreferrer">
            <GitBranchIcon size={15} /> {t('welcome.footer.gitee')}
          </a>
          <a href={siteUrl()} target="_blank" rel="noreferrer">
            {t('welcome.footer.website')}
          </a>
          <a href={docsUrl()} target="_blank" rel="noreferrer">
            {t('welcome.footer.docs')}
          </a>
          <Button unstyled
            className="welcome-footer-link"
            onClick={() => navigate('/workbench', { state: { openPluginDialog: true } })}
          >
            {t('welcome.footer.market')}
          </Button>
        </nav>
        <section className="welcome-envbar" aria-label={t('welcome.hardware.title')}>
          <EnvItem
            label={t('welcome.hardware.webgpu')}
            state={hardware.webgpu}
            detail={hardware.webgpu === 'ok' ? t('welcome.hardware.webgpu_available') : t('welcome.hardware.webgpu_unavailable')}
            value={hardware.webgpu === 'fail' ? t('welcome.hardware.fallback') : hardware.gpuName}
          />
          <EnvItem
            label={t('welcome.hardware.wasm')}
            state={hardware.wasm === 'loaded' ? 'ok' : hardware.wasm === 'failed' ? 'fail' : 'pending'}
            detail={hardware.wasm === 'loaded' ? t('welcome.hardware.wasm_loaded') : t('welcome.hardware.wasm_failed')}
          />
          <EnvItem
            label={t('welcome.hardware.storage')}
            state={hardware.storage}
            detail={hardware.storage === 'ok' ? t('welcome.hardware.storage_available') : t('welcome.hardware.storage_unavailable')}
          />
        </section>
      </footer>
      {/* Deleting a pipeline/project is irreversible — confirm first. */}
      <NamePromptDialog
        open={cloneOpen}
        title={t('project.clone')}
        message={t('project.clone_prompt')}
        initial="https://"
        onClose={() => setCloneOpen(false)}
        onConfirm={cloneFromUrl}
      />
      <ConfirmDialog
        open={deleteTarget !== null}
        title={t('common.delete')}
        message={t('project.remove_confirm')}
        name={deleteTarget?.name}
        confirmLabel={t('common.delete')}
        onConfirm={() => {
          if (deleteTarget) void removeProject(deleteTarget.id);
        }}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
}

function EnvItem({
  label,
  state,
  detail,
  value,
}: {
  label: string;
  state: 'pending' | 'ok' | 'fail';
  detail: string;
  value?: string;
}) {
  const t = useT();
  const description = state === 'pending' ? t('welcome.hardware.pending') : detail;
  return (
    <span className="env-item" data-state={state} title={description}>
      <span className="env-glyph" aria-hidden="true">
        {state === 'ok' ? '✓' : state === 'fail' ? '!' : '…'}
      </span>
      <span className="env-item-label">{label}</span>
      {value && <span className="env-item-detail" title={value}>{value}</span>}
      <span className="welcome-vh">{description}</span>
    </span>
  );
}
