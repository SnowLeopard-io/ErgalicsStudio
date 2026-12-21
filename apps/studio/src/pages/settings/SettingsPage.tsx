import { Button, Checkbox, Select } from '@ergalics/ui';
import { GITHUB_REPO, GITEE_REPO } from '@/config/links';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { td, useT } from '@/i18n';
import { LOCALES, type Locale } from '@/i18n/types';
import { useSettingsStore } from '@/stores/settingsStore';
import { useAppStore } from '@/stores/appStore';
import {
  storageUsage,
  clearCache,
  formatBytes,
  chunkUsageBytes,
  listChunkFileRefs,
  clearChunkCache,
  clearMigrationRecords,
  type StorageStatus,
} from '@/core/storage';
import { OpfsChunkStore, isOpfsAvailable } from '@/core/opfs';
import { migrateIdbToOpfs, type MigrationResult } from '@/core/opfs-migration';
import type { BuildCacheStats } from '@/core/build/cache';
import type { SettingsState } from '@/core/settings';
import { getGpuBackend } from '@/core/gpu';
import {
  CITATION_META,
  currentAppVersion,
  softwareCitationBibtex,
  softwareCitationPlain,
} from '@/core/citation';
import { downloadBlob } from '@/core/download';
import { Modal } from '@/components/Modal';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { CapabilityGrantsPanel } from '@/components/CapabilityGrantsPanel';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import ThemeMarketPanel from './ThemeMarketPanel';
import { PwaPanel } from './PwaPanel';
import PythonPackagesPanel from './PythonPackagesPanel';
import { UserProfilePanel } from './UserProfilePanel';
import { AmbienceSettingsPanel, AchievementsPanel } from '@/components/ambience/AmbiencePanels';
import { CodeGraph3D } from '@/components/CodeGraph3D';

/**
 * Settings taxonomy, grouped by what the user is trying to do rather than
 * by which subsystem owns a control. Each page holds one concern:
 * - 偏好: app-wide behaviour, visual personalisation, editor display, experience & ambience
 * - 工作区: identity and achievements (separate pages)
 * - 系统与环境: compute knobs, everything on disk, and language/offline runtimes
 * - 关于: project metadata, team and citation
 *
 * A page may stack several cards (e.g. performance + caches + OPFS under
 * 性能与存储) — that is deliberate: related controls stay one click away
 * instead of being scattered across top-level nav entries.
 */
const CATEGORIES = [
  { id: 'general', labelKey: 'settings.general' },
  { id: 'appearance', labelKey: 'settings.appearance' },
  { id: 'editor', labelKey: 'settings.editor' },
  { id: 'ambience', labelKey: 'settings.ambience' },
  { id: 'account', labelKey: 'settings.account' },
  { id: 'achievements', labelKey: 'settings.achievements' },
  { id: 'system', labelKey: 'settings.system' },
  { id: 'runtime', labelKey: 'settings.runtime' },
  { id: 'about', labelKey: 'settings.about' },
] as const;
type CategoryId = (typeof CATEGORIES)[number]['id'];

/** Sidebar grouping. Defined once here so the nav and the category list can
 *  never drift apart. */
const NAV_GROUPS: ReadonlyArray<{ labelKey: string; ids: readonly CategoryId[] }> = [
  { labelKey: 'settings.group_preferences', ids: ['general', 'appearance', 'editor', 'ambience'] },
  { labelKey: 'settings.group_workspace', ids: ['account', 'achievements'] },
  { labelKey: 'settings.group_system', ids: ['system', 'runtime'] },
  { labelKey: 'settings.group_about', ids: ['about'] },
];

/** Old ids stay reachable from bookmarks and welcome-page deep links. */
const CATEGORY_ALIASES: Record<string, CategoryId> = {
  theme: 'appearance',
  profile: 'account',
  performance: 'system',
  store: 'system',
  data: 'system',
  gpu: 'system',
  python: 'runtime',
  pwa: 'runtime',
};

function resolveCategory(id: string | null): CategoryId | null {
  if (!id) return null;
  if (CATEGORIES.some((c) => c.id === id)) return id as CategoryId;
  return CATEGORY_ALIASES[id] ?? null;
}

/** Development team roster shown in the About card. GitHub/Gitee mirror the
 *  same person; role & intro copy come from the i18n catalogs `about.*`.
 *  `github` is optional — some members only maintain a Gitee presence. */
interface TeamMember {
  name: string;
  giteeName: string;
  github?: string;
  gitee: string;
  roleKey: 'about.team_lead_role' | 'about.team_dev_role' | 'about.team_dev2_role' | 'about.team_dev3_role';
  introKey:
    | 'about.team_lead_intro'
    | 'about.team_dev_intro'
    | 'about.team_dev2_intro'
    | 'about.team_dev3_intro'
    | 'about.team_zspro_intro'
    | 'about.team_skyfire_intro'
    | 'about.team_xiaochen_intro'
    | 'about.team_bo117_intro';
}

const TEAM: TeamMember[] = [
  {
    name: 'SnowLeopard-io',
    giteeName: 'cnt-code',
    github: 'https://github.com/SnowLeopard-io',
    gitee: 'https://gitee.com/cnt-code',
    roleKey: 'about.team_lead_role',
    introKey: 'about.team_lead_intro',
  },
  {
    name: 'Miwafi',
    giteeName: 'Miwafi',
    github: 'https://github.com/Miwafi',
    gitee: 'https://gitee.com/Miwafi',
    roleKey: 'about.team_dev_role',
    introKey: 'about.team_dev_intro',
  },
  {
    name: 'HM-Suiji',
    giteeName: 'HM_suiji',
    github: 'https://github.com/HM-Suiji',
    gitee: 'https://gitee.com/HM_suiji',
    roleKey: 'about.team_dev2_role',
    introKey: 'about.team_dev2_intro',
  },
  {
    name: 'zhangborui_2026',
    giteeName: 'zhangborui_2026',
    gitee: 'https://gitee.com/zhangborui_2026',
    roleKey: 'about.team_dev3_role',
    introKey: 'about.team_dev3_intro',
  },
  {
    name: 'zspro',
    giteeName: 'yspro',
    github: 'https://github.com/zspro',
    gitee: 'https://gitee.com/yspro',
    roleKey: 'about.team_dev3_role',
    introKey: 'about.team_zspro_intro',
  },
  {
    name: 'skyfireitdiy',
    giteeName: 'skyfireitdiy',
    github: 'https://github.com/skyfireitdiy',
    gitee: 'https://gitee.com/skyfireitdiy',
    roleKey: 'about.team_dev3_role',
    introKey: 'about.team_skyfire_intro',
  },
  {
    name: 'XiaoChenTongXue222',
    giteeName: 'XiaoChenTongXue222',
    github: 'https://github.com/XiaoChenTongXue222',
    gitee: 'https://gitee.com/XiaoChenTongXue222',
    roleKey: 'about.team_dev3_role',
    introKey: 'about.team_xiaochen_intro',
  },
  {
    name: 'bo117',
    giteeName: 'bro-bo',
    github: 'https://github.com/bo117',
    gitee: 'https://gitee.com/bro-bo',
    roleKey: 'about.team_dev3_role',
    introKey: 'about.team_bo117_intro',
  },
];

export default function SettingsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const t = useT();
  const navigate = useNavigate();
  const {
    locale, setLocale, theme, setTheme, autoSaveInterval, setAutoSaveInterval,
    gpuBackend, setGpuBackend,
    workerPoolSize, setWorkerPoolSize, chunkRows, setChunkRows,
    editorMinimap, editorStickyScroll, editorBracketColorization, vimMode, setEditorDisplay,
    notificationDuration, setNotificationDuration,
    restoreLastProject, setRestoreLastProject,
  } = useSettingsStore();
  const notify = useAppStore((s) => s.notify);
  const appVersion = currentAppVersion();
  const [usage, setUsage] = useState<StorageStatus>({ available: false, usageBytes: 0, usageHuman: '0 B' });
  const [clearOpen, setClearOpen] = useState(false);
  const [graphOpen, setGraphOpen] = useState(false);

  // Deep link (#/settings?cat=theme) lands on the requested section; default to
  // General otherwise. The `cat` param is also kept in sync as the user browses.
  const [searchParams, setSearchParams] = useSearchParams();
  const paramCat = searchParams.get('cat');
  const [active, setActive] = useState<CategoryId>(() => resolveCategory(paramCat) ?? 'general');

  // Scroll offsets belong to the page being read, not to the shared scroll
  // container. Remembering them per category means a freshly opened page
  // starts at the top and revisiting one returns to where it was left.
  const contentRef = useRef<HTMLElement>(null);
  const scrollByCategory = useRef<Partial<Record<CategoryId, number>>>({});
  const rememberScroll = (id: CategoryId) => {
    scrollByCategory.current[id] = contentRef.current?.scrollTop ?? 0;
  };

  const selectCat = (id: CategoryId) => {
    rememberScroll(active);
    setActive(id);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id === 'general') next.delete('cat');
      else next.set('cat', id);
      return next;
    }, { replace: true });
  };

  // External navigation (deep links clicked while the page is already open)
  // must move the panel too, not just the URL.
  useEffect(() => {
    const resolved = resolveCategory(paramCat);
    if (resolved && resolved !== active) {
      rememberScroll(active);
      setActive(resolved);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional dep subset: other captured values are read-only snapshots and must not retrigger this effect
  }, [paramCat]);

  // Apply the saved offset after the new page's DOM is in place, before the
  // browser paints — otherwise the previous page's scroll position flashes.
  useLayoutEffect(() => {
    const node = contentRef.current;
    if (node) node.scrollTop = scrollByCategory.current[active] ?? 0;
  }, [active]);

  // FR-17: chunk-storage panel state (all reads degrade to zero on failure).
  const opfsAvailable = isOpfsAvailable();
  const [idbChunkBytes, setIdbChunkBytes] = useState(0);
  const [idbChunkCount, setIdbChunkCount] = useState(0);
  const [opfsBytes, setOpfsBytes] = useState(0);
  const [opfsFiles, setOpfsFiles] = useState(0);
  const [chunkClearOpen, setChunkClearOpen] = useState(false);
  const [migrateProgress, setMigrateProgress] = useState<{ done: number; total: number } | null>(null);
  const [migrateResult, setMigrateResult] = useState<MigrationResult | null>(null);
  const stopMigrationRef = useRef(false);

  // Incremental build cache (content-addressed Flow results): entries, bytes,
  // persistence mode and a "clear" action. Loaded lazily so Settings does not
  // pull the whole block system into its initial chunk.
  const [buildCache, setBuildCache] = useState<BuildCacheStats | null>(null);
  const [buildClearOpen, setBuildClearOpen] = useState(false);
  const [buildImportSummary, setBuildImportSummary] = useState<string | null>(null);
  const buildFileRef = useRef<HTMLInputElement>(null);

  const doExportBuildCache = async () => {
    try {
      const { useBlockStore } = await import('@/stores/blockStore');
      const json = await useBlockStore.getState().exportBuildCache();
      const date = new Date().toISOString().slice(0, 10);
      downloadBlob(
        `ergalics-build-cache-${date}.json`,
        new TextEncoder().encode(json),
        'application/json',
      );
      notify('success', t('settings.build_cache_exported'));
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err));
    }
  };

  const doImportBuildCache = async (file: File) => {
    try {
      const { useBlockStore } = await import('@/stores/blockStore');
      const result = await useBlockStore.getState().importBuildCache(await file.text());
      if (result.errors.length > 0) {
        setBuildImportSummary(result.errors.slice(0, 3).join('\n'));
      } else {
        setBuildImportSummary(
          t('settings.build_cache_imported', {
            imported: result.imported,
            skipped: result.skipped,
          }),
        );
      }
      notify(
        result.imported > 0 ? 'success' : 'error',
        t('settings.build_cache_imported', {
          imported: result.imported,
          skipped: result.skipped,
        }),
      );
      void refreshBuildCache();
    } catch (err) {
      setBuildImportSummary(null);
      notify('error', err instanceof Error ? err.message : String(err));
    }
  };

  const refreshBuildCache = async () => {
    try {
      const { useBlockStore } = await import('@/stores/blockStore');
      setBuildCache(await useBlockStore.getState().buildCacheStats());
    } catch {
      setBuildCache(null);
    }
  };

  const doClearBuildCache = async () => {
    try {
      const { useBlockStore } = await import('@/stores/blockStore');
      await useBlockStore.getState().clearBuildCache();
      notify('success', t('settings.build_cache_cleared'));
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err));
    } finally {
      setBuildClearOpen(false);
      void refreshBuildCache();
    }
  };

  const refreshChunkUsage = async () => {
    try {
      const [bytes, refs] = await Promise.all([chunkUsageBytes(), listChunkFileRefs()]);
      setIdbChunkBytes(bytes);
      setIdbChunkCount(refs.reduce((sum, r) => sum + r.count, 0));
    } catch {
      setIdbChunkBytes(0);
      setIdbChunkCount(0);
    }
    if (opfsAvailable) {
      try {
        const files = await new OpfsChunkStore().listFiles();
        setOpfsBytes(files.reduce((sum, f) => sum + f.totalBytes, 0));
        setOpfsFiles(files.length);
      } catch {
        setOpfsBytes(0);
        setOpfsFiles(0);
      }
    }
  };

  const doClearChunkCache = async () => {
    try {
      await clearChunkCache();
      await clearMigrationRecords();
      if (opfsAvailable) await new OpfsChunkStore().clearAll();
      notify('success', t('store2.clean_cache_done'));
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err));
    }
    setChunkClearOpen(false);
    void refreshChunkUsage();
  };

  const doMigrate = async () => {
    stopMigrationRef.current = false;
    setMigrateResult(null);
    setMigrateProgress({ done: 0, total: 0 });
    try {
      const result = await migrateIdbToOpfs({
        shouldStop: () => stopMigrationRef.current,
        onProgress: (p) => setMigrateProgress({ done: p.done, total: p.total }),
      });
      setMigrateResult(result);
    } catch (err) {
      // Never leave the progress UI stuck: surface the failure and reset.
      notify('error', err instanceof Error ? err.message : String(err));
    } finally {
      setMigrateProgress(null);
      void refreshChunkUsage();
    }
  };

  const copyCitation = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify('success', t('cite.copied'));
    } catch {
      notify('error', t('cite.copy_failed'));
    }
  };

  useEffect(() => {
    void storageUsage().then(setUsage);
    void refreshChunkUsage();
    void refreshBuildCache();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional dep subset: other captured values are read-only snapshots and must not retrigger this effect
  }, []);

  const doClearCache = async () => {
    try {
      await clearCache();
      setUsage(await storageUsage());
      // The DB records are gone, but the stores still hold the now-dead project
      // in memory (and its recent list). Refresh both so the app reflects the
      // wipe instead of presenting a phantom project that will fail on the next
      // save.
      const { useProjectStore } = await import('@/stores/projectStore');
      useProjectStore.setState({ project: null, dirty: false, status: 'ready', statusText: null, recent: [] });
      void useProjectStore.getState().loadRecent().catch(() => undefined);
      // The incremental build cache lives in its own database and is keyed by
      // content, so a full wipe should drop it as well — otherwise the next
      // run would silently reuse results from a project that no longer exists.
      try {
        const { useBlockStore } = await import('@/stores/blockStore');
        await useBlockStore.getState().clearBuildCache();
        setBuildCache(await useBlockStore.getState().buildCacheStats());
      } catch {
        /* cache clearing is best-effort */
      }
      notify('success', t('settings.cache_cleared'));
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err));
    } finally {
      setClearOpen(false);
    }
  };

  const gpu = getGpuBackend();

  const activeCat = CATEGORIES.find((c) => c.id === active) ?? CATEGORIES[0];

  return (
    <div className={`settings${embedded ? ' settings-embedded' : ''}`}>
      {/* Embedded mode (canvas tab): no page chrome — the workbench tab strip
          already identifies the view and hosts its own close button. */}
      {!embedded && (
        <header className="settings-topbar">
          <div className="settings-topbar-left">
            <Button className="settings-back" onClick={() => navigate('/workbench')}>
              <span className="settings-back-arrow" aria-hidden="true">←</span>
              {t('settings.back_home')}
            </Button>
            <span className="settings-topbar-title">{t('settings.title')}</span>
          </div>
          <div className="topbar-actions">
            <LanguageSwitcher />
            <ThemeSwitcher />
          </div>
        </header>
      )}

      <div className="settings-layout">
        <nav className="settings-sidebar">
          {NAV_GROUPS.map((group) => (
            <div key={group.labelKey} className="settings-nav-group-wrap">
              <div className="settings-nav-group">{td(group.labelKey)}</div>
              {group.ids.map((id) => {
                const cat = CATEGORIES.find((c) => c.id === id)!;
                return (
                  <Button unstyled
                    key={id}
                    className={`settings-nav-item${active === id ? ' active' : ''}`}
                    onClick={() => selectCat(id)}
                  >
                    {td(cat.labelKey)}
                  </Button>
                );
              })}
              {group.labelKey === 'settings.group_about' && (
                <Button
                  unstyled
                  className="settings-nav-item settings-nav-constellation"
                  title={t('about.graph_hint')}
                  onClick={() => setGraphOpen(true)}
                >
                  <span className="settings-nav-constellation-mark" aria-hidden="true" />
                  {t('about.graph_open')}
                </Button>
              )}
            </div>
          ))}
        </nav>

        <main
          className="settings-content"
          ref={contentRef}
          onScroll={(e) => {
            scrollByCategory.current[active] = e.currentTarget.scrollTop;
          }}
        >
          <div className="settings-content-inner">
            <h1 className="settings-title">{td(activeCat.labelKey)}</h1>

            {active === 'general' && (
              <section className="card settings-section">
                <CapabilityGrantsPanel />

                <div className="settings-row">
                  <label className="settings-label">{t('settings.language')}</label>
                  <Select
                    className="settings-control"
                    value={locale}
                    onChange={(e) => setLocale(e.target.value as Locale)}
                  >
                    {LOCALES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.label}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="settings-row">
                  <label className="settings-label">{t('settings.auto_save')}</label>
                  <Select
                    className="settings-control"
                    value={autoSaveInterval}
                    onChange={(e) => setAutoSaveInterval(Number(e.target.value))}
                  >
                    <option value={30000}>30s</option>
                    <option value={60000}>60s</option>
                    <option value={120000}>120s</option>
                    <option value={0}>{t('settings.auto_save_off')}</option>
                  </Select>
                </div>

                <h2 className="settings-section-title settings-subheading">
                  {t('settings.general_behaviour')}
                </h2>

                <div className="settings-row">
                  <label className="settings-label">{t('settings.notify_duration')}</label>
                  <Select
                    className="settings-control"
                    value={notificationDuration}
                    onChange={(e) => setNotificationDuration(e.target.value as 'short' | 'normal' | 'long')}
                  >
                    <option value="short">{t('settings.notify_short')}</option>
                    <option value="normal">{t('settings.notify_normal')}</option>
                    <option value="long">{t('settings.notify_long')}</option>
                  </Select>
                </div>

                <div className="settings-row">
                  <label className="settings-label">{t('settings.restore_last_project')}</label>
                  <Checkbox
                    checked={restoreLastProject}
                    onChange={(e) => setRestoreLastProject(e.target.checked)}
                  />
                </div>
              </section>
            )}

            {active === 'appearance' && (
              <section className="card settings-section">
                <h2 className="settings-section-title">{t('settings.theme')}</h2>
                <div className="settings-row">
                  <label className="settings-label">{t('settings.theme_mode')}</label>
                  <Select
                    className="settings-control"
                    value={theme}
                    onChange={(e) => setTheme(e.target.value as 'light' | 'dark' | 'system')}
                  >
                    <option value="light">{t('settings.theme_light')}</option>
                    <option value="dark">{t('settings.theme_dark')}</option>
                    <option value="system">{t('settings.theme_system')}</option>
                  </Select>
                </div>
              </section>
            )}

            {active === 'editor' && (
              <section className="card settings-section">
                <h2 className="settings-section-title">{t('editor.display_group')}</h2>
                {([
                  ['editorMinimap', 'editor.minimap', 'Minimap'],
                  ['editorStickyScroll', 'editor.sticky_scroll', 'Sticky Scroll'],
                  ['editorBracketColorization', 'editor.pair_colorization', 'Bracket pair colorization'],
                  ['vimMode', 'keybind.vim', 'Vim mode (code editor only)'],
                ] as const).map(([key, labelKey, fallback]) => (
                  <div className="settings-row" key={key}>
                    <label className="settings-label" htmlFor={`setting-${key}`}>
                      {td(labelKey) || fallback}
                    </label>
                    <Checkbox
                      id={`setting-${key}`}
                      checked={key === 'editorMinimap' ? editorMinimap : key === 'editorStickyScroll' ? editorStickyScroll : key === 'vimMode' ? vimMode : editorBracketColorization}
                      onChange={(e) => setEditorDisplay(key, e.target.checked)}
                    />
                  </div>
                ))}
              </section>
            )}

            {active === 'appearance' && <ThemeMarketPanel />}

            {active === 'ambience' && <AmbienceSettingsPanel />}

            {active === 'account' && <UserProfilePanel />}

            {active === 'achievements' && <AchievementsPanel />}

            {active === 'system' && (
              <section className="card settings-section">
                <h2 className="settings-section-title">{t('settings.performance')}</h2>

                <div className="settings-row">
                  <label className="settings-label">{t('settings.gpu_backend')}</label>
                  <Select
                    className="settings-control"
                    value={gpuBackend}
                    onChange={(e) => setGpuBackend(e.target.value as 'auto' | 'cpu-fallback')}
                  >
                    <option value="auto">{t('settings.gpu_auto')}</option>
                    <option value="cpu-fallback">{t('settings.gpu_cpu_fallback')}</option>
                  </Select>
                </div>

                <div className="settings-row">
                  <label className="settings-label">{t('store2.worker_pool')}</label>
                  <Select
                    className="settings-control"
                    value={workerPoolSize}
                    onChange={(e) => {
                      const v = e.target.value;
                      setWorkerPoolSize(v === 'auto' ? 'auto' : (Number(v) as SettingsState['workerPoolSize']));
                    }}
                  >
                    <option value="auto">{t('store2.auto')}</option>
                    <option value={1}>1</option>
                    <option value={2}>2</option>
                    <option value={4}>4</option>
                    <option value={8}>8</option>
                  </Select>
                </div>

                <div className="settings-row">
                  <label className="settings-label">{t('store2.chunk_rows')}</label>
                  <Select
                    className="settings-control"
                    value={chunkRows}
                    onChange={(e) => {
                      const v = e.target.value;
                      setChunkRows(v === 'auto' ? 'auto' : (Number(v) as SettingsState['chunkRows']));
                    }}
                  >
                    <option value="auto">{t('store2.auto')}</option>
                    <option value={1000}>1,000</option>
                    <option value={10000}>10,000</option>
                    <option value={50000}>50,000</option>
                  </Select>
                </div>

                <div className="settings-row">
                  <label className="settings-label">{t('welcome.hardware.gpu')}</label>
                  <div className="settings-value">
                    {gpu.name} · {gpu.available ? 'WebGPU' : 'CPU'}
                  </div>
                </div>
              </section>
            )}

            {active === 'system' && (
              <section className="card settings-section">
                <h2 className="settings-section-title">{t('settings.cache')}</h2>

                <div className="settings-row">
                  <label className="settings-label">{t('settings.cache_usage')}</label>
                  <div className="settings-value">
                    {usage.available ? formatBytes(usage.usageBytes) : t('common.unknown')}
                  </div>
                </div>

                <div className="settings-row">
                  <label className="settings-label">{t('settings.clear_cache')}</label>
                  <Button variant="danger" onClick={() => setClearOpen(true)}>
                    {t('settings.clear_cache')}
                  </Button>
                </div>
              </section>
            )}

            {active === 'system' && (
              <section className="card settings-section">
                <h2 className="settings-section-title">{t('settings.build_cache')}</h2>
                <p className="settings-label">{t('settings.build_cache_intro')}</p>

                <div className="settings-row">
                  <label className="settings-label">{t('settings.build_cache_entries')}</label>
                  <div className="settings-value">
                    {buildCache
                      ? `${buildCache.entries} / ${buildCache.maxEntries}`
                      : t('common.unknown')}
                  </div>
                </div>

                <div className="settings-row">
                  <label className="settings-label">{t('settings.build_cache_size')}</label>
                  <div className="settings-value">
                    {buildCache
                      ? `${formatBytes(buildCache.bytes)} / ${formatBytes(buildCache.maxBytes)}`
                      : t('common.unknown')}
                  </div>
                </div>

                <div className="settings-row">
                  <label className="settings-label">{t('settings.build_cache_storage')}</label>
                  <div className="settings-value">
                    {!buildCache
                      ? t('common.unknown')
                      : buildCache.persistent
                        ? buildCache.degraded
                          ? t('settings.build_cache_degraded')
                          : t('settings.build_cache_persistent')
                        : t('settings.build_cache_memory')}
                  </div>
                </div>

                <div className="settings-row">
                  <label className="settings-label">{t('settings.build_cache_export')}</label>
                  <Button
                    disabled={!buildCache || buildCache.entries === 0}
                    title={t('settings.build_cache_export_hint')}
                    onClick={() => void doExportBuildCache()}
                  >
                    {t('settings.build_cache_export')}
                  </Button>
                </div>

                <div className="settings-row">
                  <label className="settings-label">{t('settings.build_cache_import')}</label>
                  <Button
                    title={t('settings.build_cache_import_hint')}
                    onClick={() => buildFileRef.current?.click()}
                  >
                    {t('settings.build_cache_import')}
                  </Button>
                  <input
                    ref={buildFileRef}
                    type="file"
                    aria-label={t('settings.build_cache_import')}
                    accept=".json,application/json"
                    hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void doImportBuildCache(file);
                    }}
                  />
                </div>
                {buildImportSummary && (
                  <p className="settings-label" style={{ whiteSpace: 'pre-wrap' }}>
                    {buildImportSummary}
                  </p>
                )}

                <div className="settings-row">
                  <label className="settings-label">{t('settings.build_cache_clear')}</label>
                  <Button
                    variant="danger"
                    disabled={!buildCache || buildCache.entries === 0}
                    onClick={() => setBuildClearOpen(true)}
                  >
                    {t('settings.build_cache_clear')}
                  </Button>
                </div>
              </section>
            )}

            {active === 'system' && (
              <section className="card settings-section">
                <h2 className="settings-section-title">{t('store2.section_title')}</h2>

                <div className="settings-row">
                  <label className="settings-label">OPFS</label>
                  <div className="settings-value">
                    {opfsAvailable ? t('store2.opfs_available') : t('store2.opfs_unavailable')}
                  </div>
                </div>

                <div className="settings-row">
                  <label className="settings-label">{t('store2.usage_idb')}</label>
                  <div className="settings-value">{formatBytes(idbChunkBytes)}</div>
                </div>
                <div className="settings-row">
                  <label className="settings-label">{t('store2.usage_opfs')}</label>
                  <div className="settings-value">{formatBytes(opfsBytes)}</div>
                </div>

                {idbChunkBytes + opfsBytes > 0 && (
                  <div
                    className="storage-usage-bar"
                    role="img"
                    aria-label={t('store2.usage_total')}
                    title={`${t('store2.usage_idb')} ${formatBytes(idbChunkBytes)} · ${t('store2.usage_opfs')} ${formatBytes(opfsBytes)}`}
                  >
                    <div
                      className="storage-usage-idb"
                      style={{ width: `${(idbChunkBytes / Math.max(1, idbChunkBytes + opfsBytes)) * 100}%` }}
                    />
                  </div>
                )}

                {migrateProgress && (
                  <div className="settings-row">
                    <label className="settings-label">{t('store2.migrate')}</label>
                    <div className="settings-value">
                      {t('store2.migrate_progress', {
                        done: migrateProgress.done,
                        total: migrateProgress.total,
                      })}
                      <Button onClick={() => { stopMigrationRef.current = true; }}>
                        {t('store2.migrate_cancel')}
                      </Button>
                    </div>
                  </div>
                )}
                {migrateResult && (
                  <div className="settings-row">
                    <label className="settings-label">{t('store2.migrate')}</label>
                    <div className="settings-value">
                      {migrateResult.stopped ? t('store2.migrate_cancelled') : ''}
                      {t('store2.migrate_done', {
                        migrated: migrateResult.migrated,
                        skipped: migrateResult.skipped,
                      })}
                      {migrateResult.failed > 0 && (
                        <span className="sql-preview-note">
                          {' '}
                          {t('store2.migrate_failed', { failed: migrateResult.failed })}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <div className="settings-row">
                  <label className="settings-label">{t('store2.migrate')}</label>
                  <Button
                    disabled={!opfsAvailable || idbChunkBytes === 0 || migrateProgress !== null}
                    onClick={() => void doMigrate()}
                  >
                    {t('store2.migrate')}
                  </Button>
                </div>

                <div className="settings-row">
                  <label className="settings-label">{t('store2.clean_cache')}</label>
                  <Button
                    variant="danger"
                    disabled={idbChunkBytes + opfsBytes === 0}
                    onClick={() => setChunkClearOpen(true)}
                  >
                    {t('store2.clean_cache')}
                  </Button>
                </div>
              </section>
            )}

            {active === 'runtime' && (
              <>
                <PythonPackagesPanel />
                <PwaPanel />
              </>
            )}

            {active === 'about' && (
              <>
                <section className="card settings-section">
                  <h2 className="settings-section-title">{t('about.meta_heading')}</h2>
                  <div className="settings-row">
                    <label className="settings-label">{t('settings.version')}</label>
                    <div className="settings-value">{appVersion}</div>
                  </div>
                  <div className="settings-row">
                    <label className="settings-label">{t('settings.license')}</label>
                    <div className="settings-value">{CITATION_META.license}</div>
                  </div>
                  <div className="settings-row">
                    <label className="settings-label">{t('signing.author')}</label>
                    <div className="settings-value">{CITATION_META.author}</div>
                  </div>
                  <div className="settings-row">
                    <label className="settings-label">{t('about.repo_heading')}</label>
                    <div className="settings-value about-links">
                      <a className="about-link" href={GITHUB_REPO} target="_blank" rel="noreferrer">
                        GitHub · github.com/SnowLeopard-io/ErgalicsStudio
                      </a>
                      <a className="about-link" href={GITEE_REPO} target="_blank" rel="noreferrer">
                        Gitee · gitee.com/cnt-code/ergalics-studio
                      </a>
                    </div>
                  </div>
                </section>

                <section className="card settings-section">
                  <h2 className="settings-section-title">{t('about.status_heading')}</h2>
                  <p className="settings-label about-status">{t('about.status_text')}</p>
                </section>

                <section className="card settings-section">
                  <h2 className="settings-section-title">{t('about.team_heading')}</h2>
                  <div className="about-team">
                    {TEAM.map((member, index) => (
                      <article
                        className="card about-member"
                        key={member.name}
                        style={{ animationDelay: `${index * 55}ms` }}
                      >
                        <div className="about-member-top">
                          <span className="about-member-avatar" aria-hidden="true">
                            {member.name.slice(0, 1).toUpperCase()}
                          </span>
                          <div className="about-member-id">
                            <span className="about-member-handle">{member.name}</span>
                            <span className="tag tag-muted about-member-role">{td(member.roleKey)}</span>
                          </div>
                        </div>
                        <p className="about-member-intro">{td(member.introKey)}</p>
                        <div className="about-member-links">
                          {member.github && (
                            <a className="about-member-link" href={member.github} target="_blank" rel="noreferrer">
                              <span className="about-member-link-mark">GH</span>
                              <span className="about-member-link-name">{member.name}</span>
                            </a>
                          )}
                          <a className="about-member-link about-member-link-gitee" href={member.gitee} target="_blank" rel="noreferrer">
                            <span className="about-member-link-mark">G</span>
                            <span className="about-member-link-name">{member.giteeName}</span>
                          </a>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>

                <section className="card settings-section">
                  <h2 className="settings-section-title">{t('cite.section_title')}</h2>
                  <p className="settings-label">{t('cite.intro', { version: appVersion })}</p>

                  <div className="settings-row">
                    <label className="settings-label">{t('cite.bibtex_label')}</label>
                    <Button onClick={() => void copyCitation(softwareCitationBibtex())}>
                      {t('cite.copy_bibtex')}
                    </Button>
                  </div>
                  <pre className="citation-preview">{softwareCitationBibtex()}</pre>

                  <div className="settings-row">
                    <label className="settings-label">{t('cite.plain_label')}</label>
                    <Button onClick={() => void copyCitation(softwareCitationPlain(locale))}>
                      {t('cite.copy_plain')}
                    </Button>
                  </div>
                  <pre className="citation-preview">{softwareCitationPlain(locale)}</pre>

                  <p className="settings-label">{t('cite.doi_note')}</p>
                </section>
              </>
            )}
          </div>
        </main>
      </div>

      <Modal
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title={t('settings.clear_cache')}
        width={420}
        footer={
          <>
            <Button onClick={() => setClearOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void doClearCache()}>
              {t('common.confirm')}
            </Button>
          </>
        }
      >
        <p>{t('settings.clear_cache_confirm')}</p>
      </Modal>

      <Modal
        open={buildClearOpen}
        onClose={() => setBuildClearOpen(false)}
        title={t('settings.build_cache_clear')}
        width={460}
        footer={
          <>
            <Button onClick={() => setBuildClearOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void doClearBuildCache()}>
              {t('common.confirm')}
            </Button>
          </>
        }
      >
        <p>{t('settings.build_cache_clear_confirm')}</p>
        <p className="settings-label">
          {t('settings.build_cache_clear_detail', {
            count: buildCache?.entries ?? 0,
            bytes: formatBytes(buildCache?.bytes ?? 0),
          })}
        </p>
      </Modal>

      <Modal
        open={chunkClearOpen}
        onClose={() => setChunkClearOpen(false)}
        title={t('store2.clean_cache')}
        width={460}
        footer={
          <>
            <Button onClick={() => setChunkClearOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void doClearChunkCache()}>
              {t('common.confirm')}
            </Button>
          </>
        }
      >
        <p>{t('store2.clean_cache_confirm')}</p>
        <p className="settings-label">
          {t('store2.clean_cache_items', {
            count: idbChunkCount,
            bytes: formatBytes(idbChunkBytes),
            files: opfsFiles,
            bytes2: formatBytes(opfsBytes),
          })}
        </p>
      </Modal>

      {graphOpen && <CodeGraph3D onClose={() => setGraphOpen(false)} />}
    </div>
  );
}
