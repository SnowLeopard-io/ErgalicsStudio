import { Button, Dropdown } from '@ergalics/ui';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useT } from '@/i18n';
import { DEFAULT_PROJECT_NAME } from '@/types/project';
import { useProjectStore } from '@/stores/projectStore';
import { usePluginStore } from '@/stores/pluginStore';
import { useTourStore } from '@/stores/tourStore';
import { useAppStore } from '@/stores/appStore';
import { downloadBlob } from '@/core/download';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import { NotificationCenter } from '@/components/NotificationCenter';
import { openToolEmbedded } from '@/pages/research/toolRegistry';
import { StudioMark } from '@/components/StudioMark';
import { ChevronDownIcon, DatabaseIcon, FolderOpenIcon, GaugeIcon, MoreIcon, SaveIcon, ShareIcon, SparklesIcon, HelpIcon, SplitIcon, ToolIcon } from '@/components/icons';
import { useAiPanelStore } from '@/stores/aiPanelStore';
import { CommandCenterTrigger } from '@/components/CommandPalette';
import { useShortcutsStore } from '@/stores/shortcutsStore';

import { TopBarDialogs, type TopBarDialogKey } from './TopBarDialogs';
import { ConvertMenu } from './ConvertMenu';

// Keep live samples out of TopBar: rendering the project menus and all its
// dialogs (including the example catalogue) can stall a moving 3D scene.
function PerformanceMenuLabel({ title }: { title: string }) {
  const fps = useAppStore((s) => s.perf.fps);
  return fps > 0 ? `${title} · ${fps} FPS` : title;
}

function PerformanceWarning({ title, onClick }: { title: string; onClick: () => void }) {
  const fps = useAppStore((s) => s.perf.warnings.fps ? s.perf.fps : 0);
  if (fps <= 0) return null;
  const label = `${title} · ${fps} FPS`;
  return (
    <Button unstyled
      className="cluster-btn icon-only perf-entry topbar-hide-narrow perf-warn"
      title={label}
      aria-label={label}
      onClick={onClick}
    >
      <GaugeIcon size={15} />
      <span className="perf-indicator-dot" aria-hidden="true" />
    </Button>
  );
}

export function TopBar() {
  const t = useT();
  const navigate = useNavigate();
  const project = useProjectStore((s) => s.project);
  const dirty = useProjectStore((s) => s.dirty);
  const recent = useProjectStore((s) => s.recent);
  /** True while the open project is backed by a git repo (hides clone). */
  const gitIsRepo = useProjectStore((s) => s.gitRepo?.isRepo === true);
  const openProject = useProjectStore((s) => s.openProject);
  const save = useProjectStore((s) => s.save);
  const saveAs = useProjectStore((s) => s.saveAs);
  const openFromFile = useProjectStore((s) => s.openFromFile);
  const importFolder = useProjectStore((s) => s.importFolder);
  const notify = useAppStore((s) => s.notify);
  const resetToWelcome = useAppStore((s) => s.resetToWelcome);
  const startTour = useTourStore((s) => s.start);
  const aiOpen = useAiPanelStore((s) => s.open);
  const toggleAi = useAiPanelStore((s) => s.toggle);

  // Single dialog key: only one TopBar dialog can be open at a time, so the
  // previous eleven booleans collapse into this one piece of state (rendered
  // by <TopBarDialogs /> at the bottom of this file).
  const [dialog, setDialog] = useState<TopBarDialogKey | null>(null);
  const openDialog = (key: TopBarDialogKey) => () => setDialog(key);
  const closeDialog = () => setDialog(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const projectFileCount = project?.data.files.length ?? 0;

  const location = useLocation();
  // Welcome-page entry states: openResearchDialog / openTool embed the tool
  // in the central canvas; openDataDialog opens the bundled-samples dialog.
  useEffect(() => {
    const state = location.state as
      | { openResearchDialog?: string; openDataDialog?: boolean; openTool?: string }
      | null;
    let consumed = false;
    if (state?.openResearchDialog) {
      openToolEmbedded(navigate, state.openResearchDialog, location.pathname);
      consumed = true;
    }
    if (state?.openTool) {
      openToolEmbedded(navigate, state.openTool, location.pathname);
      consumed = true;
    }
    if (state?.openDataDialog) {
      setDialog('data');
      consumed = true;
    }
    if (consumed) window.history.replaceState({}, '');
  }, [location.state, location.pathname, navigate]);

  const handleOpenFile = (file: File) => {
    void openFromFile(file).catch(() => notify('error', t('project.open_failed')));
  };

  const perfTitle = t('workbench.perf.title');

  return (
    <header className="topbar">
      {/* Zone 1 — brand, current project name. The sidebar and right panel
          carry their own edge collapse buttons, so the old ☰ shortcut is
          gone (it was a leftover duplicate). */}

      {/* Brand = home: back to the boot state — empty canvas with the
          welcome screen (plugin deactivated, all canvas tabs closed). */}
      <a
        className="brand"
        href="#/workbench"
        onClick={(e) => {
          e.preventDefault();
          resetToWelcome();
          navigate('/workbench');
        }}
      >
        <StudioMark />
        <span className="brand-name">Ergalics Studio</span>
      </a>

      {/* 项目下拉：触发器即项目名。上半区切换最近项目，下半区是全部
          项目管理操作（新建/打开/重命名/另存为/删除/导出日志）——原来
          单独的"项目"菜单与之功能重叠，已并入此处。 */}
      <Dropdown
        ariaLabel={t('workbench.menu.project')}
        triggerClassName="project-name"
        align="left"
        trigger={
          <span title={project ? project.name : t('project.new')}>
            <FolderOpenIcon size={15} />
            <span className="project-name-label">{project ? project.name : t('project.new')}</span>
            {dirty && <span className="project-dirty">•</span>}
            <span className="more-caret">
              <ChevronDownIcon size={12} />
            </span>
          </span>
        }
        items={[
          { key: 'recent-header', label: t('workbench.project.recent'), header: true },
          ...(recent.length > 0
            ? recent.map((p) => ({
                key: p.id,
                label: p.name || DEFAULT_PROJECT_NAME,
                active: p.id === project?.id,
                onClick: () => void openProject(p.id),
              }))
            : [{ key: 'no-recent', label: t('workbench.sidebar.no_recent'), disabled: true }]),
          { key: 'sep-projects', label: '' },
          { key: 'actions-header', label: t('workbench.menu.project'), header: true },
          { key: 'new', label: t('project.new'), onClick: openDialog('new') },
          { key: 'open', label: t('project.open'), onClick: () => fileInputRef.current?.click() },
          {
            key: 'open_folder',
            label: t('project.open_folder'),
            onClick: () => folderInputRef.current?.click(),
          },
          // Clone spawns a NEW project — meaningless while a git-backed
          // project is already open, so the entry hides in that case.
          ...(gitIsRepo ? [] : [{ key: 'clone', label: t('project.clone'), onClick: openDialog('clone') }]),
          { key: 'rename', label: t('project.rename'), onClick: openDialog('rename') },
          { key: 'save_as', label: t('project.save_as'), onClick: () => saveAs() },
          {
            key: 'export_log',
            label: t('workbench.export_log'),
            onClick: () => {
              void usePluginStore
                .getState()
                .exportDiagnostics()
                .then((json) => {
                  downloadBlob(
                    `ergalics-run-log-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
                    json,
                    'application/json',
                  );
                  notify('success', t('workbench.export_log_done'));
                })
                .catch(() => notify('error', t('workbench.export_log')));
            },
          },
          { key: 'sep-danger', label: '' },
          { key: 'danger-header', label: t('workbench.menu.danger'), header: true },
          {
            key: 'delete',
            label: t('project.delete'),
            disabled: !project,
            danger: true,
            onClick: openDialog('project_delete'),
          },
        ]}
      />

      {/* Command center — VS Code style persistent search trigger; opens the
          single anchored dropdown (the old centered modal is merged into it). */}
      <div className="topbar-center">
        <CommandCenterTrigger />
      </div>

      <div className="topbar-actions">
        {/* Zone 2 — the single work-mode entry point is the conversion menu;
            it lists every mode (including Standard) and the three code
            dialects, so no separate mode-button strip is needed. */}
        <div className="topbar-cluster convert-cluster">
          <ConvertMenu />
        </div>

        <span className="topbar-divider" aria-hidden="true" />

        {/* Zone 3a — data. */}
        <div className="topbar-cluster">
          <Button unstyled
            className="cluster-btn"
            title={t('workbench.files.title')}
            onClick={openDialog('files')}
          >
            <DatabaseIcon size={15} /> {t('workbench.files.data')}
            {projectFileCount > 0 && <span className="cluster-badge">{projectFileCount}</span>}
          </Button>
          <Button unstyled className="cluster-btn" data-tour="examples" onClick={openDialog('data')}>
            <ToolIcon kind="analysis" size={15} /> {t('workbench.example.title')}
          </Button>
          <Button unstyled className="cluster-btn" title={t('workbench.pipelines.title')}
            onClick={() => openToolEmbedded(navigate, 'pipeline', location.pathname)}>
            <SplitIcon size={15} /> {t('workbench.pipelines.title')}
          </Button>
        </div>

        <span className="topbar-divider" aria-hidden="true" />

        {/* Zone 3b — project file operations: 保存/分享直达（管理操作已并入
            左侧项目名下拉，避免功能重叠）。 */}
        <div className="topbar-cluster">
          <Button unstyled className="cluster-btn" onClick={() => void save()}>
            <SaveIcon size={15} /> {t('common.save')}
          </Button>
          <Button unstyled className="cluster-btn" onClick={openDialog('share')}>
            <ShareIcon size={15} /> {t('workbench.share')}
          </Button>
        </div>

        <span className="topbar-divider" aria-hidden="true" />

        {/* Zone 4 — global tools. Low-frequency entries (shortcuts) and the
            perf gauge live in the ⋯ overflow menu; the gauge surfaces here
            only while a perf warning is active. AI + the guided tour stay
            direct — the tour must be discoverable at the top right. */}
        <div className="topbar-cluster cluster-icons">
          <Button unstyled
            className={`cluster-btn icon-only${aiOpen ? ' is-active' : ''}`}
            title={t('ai.toggle')}
            aria-label={t('ai.toggle')}
            aria-pressed={aiOpen}
            data-tour="ai-assistant"
            onClick={toggleAi}
          >
            <SparklesIcon size={15} />
          </Button>
          <PerformanceWarning title={perfTitle} onClick={openDialog('perf')} />
          <Button unstyled
            className="cluster-btn icon-only"
            title={t('workbench.tour.title')}
            aria-label={t('workbench.tour.title')}
            data-tour="tour"
            onClick={() => startTour('menu')}
          >
            <HelpIcon size={15} />
          </Button>
          <NotificationCenter />
          <LanguageSwitcher />
          <ThemeSwitcher />
        </div>

        <Dropdown
          ariaLabel={t('workbench.menu.more')}
          triggerClassName="cluster-btn icon-only topbar-overflow"
          align="right"
          trigger={<MoreIcon size={16} />}
          items={[
            { key: 'palette', label: t('ux.cc.open'), onClick: () => document.querySelector<HTMLElement>('.cc-trigger')?.click() },
            { key: 'shortcuts', label: t('ux.shortcuts.title'), onClick: () => useShortcutsStore.getState().toggle() },
            { key: 'ai', label: t('ai.toggle'), onClick: () => toggleAi() },
            { key: 'settings', label: t('workbench.tools.settings'), onClick: () => navigate('/settings') },
            { key: 'perf', label: <PerformanceMenuLabel title={perfTitle} />, searchText: perfTitle, onClick: openDialog('perf') },
          ]}
        />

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

        {/* 文件夹项目导入：webkitdirectory 选择整个文件夹，交给
            projectStore.importFolder（含 project.clproj 时按原生项目导入）。
            React JSX 不会把 webkitdirectory 可靠地写到 DOM 上，必须在 ref
            回调里用 setAttribute 显式设置。 */}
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
            if (files.length > 0) {
              void importFolder(files).catch(() => notify('error', t('project.open_failed')));
            }
            e.target.value = '';
          }}
        />
      </div>

      <TopBarDialogs dialog={dialog} onClose={closeDialog} />
    </header>
  );
}
