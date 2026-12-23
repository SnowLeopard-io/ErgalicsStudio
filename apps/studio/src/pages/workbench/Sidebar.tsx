import { Button, Input } from '@ergalics/ui';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type AnimationEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { td, useT, useLocale } from '@/i18n';
import { useProjectStore } from '@/stores/projectStore';
import { usePluginStore } from '@/stores/pluginStore';
import { PluginDialog } from '../plugin-dialog/PluginDialog';
import { GitPanel } from '@/components/GitPanel';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronLeftIcon,
  CloseIcon,
  SearchIcon,
  PluginIcon,
  PlusIcon,
  ToolIcon,
} from '@/components/icons';
import { EmptyState } from '@/components/EmptyState';
import { FileExplorer } from '@/pages/workbench/FileExplorer';
import { SearchPanel } from '@/pages/workbench/SearchPanel';
import { TimelinePanel } from '@/pages/workbench/TimelinePanel';
import { RecycleBinPanel } from '@/pages/workbench/RecycleBinPanel';
import { PanelHeading } from './PanelHeading';
import { PLUGIN_DISCIPLINES, disciplineOf } from '@/core/plugin-host/pack-registry';
import type { PluginRegistryEntry } from '@ergalics/plugin-sdk';
import { usePanelWidth } from '@/hooks/usePanelWidth';
import { useAppStore } from '@/stores/appStore';
import { GRID_GROUPS, INDUSTRIAL_GROUPS, INDUSTRIAL_TOOLS, RESEARCH_TOOLS, openToolEmbedded } from '@/pages/research/toolRegistry';
import { getVisibleTools } from '@ergalics/plugin-sdk/types';
import { getRecentSnapshot, subscribeRecent } from '@/core/recentTools';

/** Views whose heading comes straight from the activity-bar i18n key. */
const TITLED_VIEWS = new Set<string>(['research', 'industrial', 'tools', 'timeline', 'trash']);

/** Utility-toolkit entries shown in the sidebar tools view (activity bar). */
const UTIL_TOOLS = RESEARCH_TOOLS.filter((tool) => tool.group === 'utils');

/** Research-suite groups for the sidebar research view, derived from the
 *  registry so a newly registered group (e.g. publish) shows up here too. */
const RESEARCH_GROUP_IDS = GRID_GROUPS.filter((group) => group !== 'utils');

/** Collapsed discipline groups persist per-machine so the sidebar layout
 *  survives reloads (mirrors the panel-prefs persistence in appStore). */
const GROUPS_PREFS_KEY = 'ergalics:sidebar-groups';

function loadCollapsedGroups(): Partial<Record<string, boolean>> {
  try {
    const raw = localStorage.getItem(GROUPS_PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Partial<Record<string, boolean>> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'boolean') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function persistCollapsedGroups(collapsed: Partial<Record<string, boolean>>): void {
  try {
    localStorage.setItem(GROUPS_PREFS_KEY, JSON.stringify(collapsed));
  } catch {
    /* private mode — no persistence */
  }
}

export function Sidebar() {
  const t = useT();
  const location = useLocation();
  const navigate = useNavigate();

  const registry = usePluginStore((s) => s.registry);
  const activeId = usePluginStore((s) => s.activeId);
  const loadingIds = usePluginStore((s) => s.loadingIds);
  const activate = usePluginStore((s) => s.activate);

  const [pluginOpen, setPluginOpen] = useState(false);
  const [pluginFocusId, setPluginFocusId] = useState<string | undefined>(undefined);
  /** Free-text filter over the plugin registry (localized name, ID, description). */
  const [pluginQuery, setPluginQuery] = useState('');
  /** Free-text filter over the research tool list (name, id, description). */
  const [researchQuery, setResearchQuery] = useState('');
  /** Free-text filter over the industrial tool list. */
  const [industrialQuery, setIndustrialQuery] = useState('');
  /** Collapsed discipline groups (all expanded by default; persists). */
  const [collapsed, setCollapsed] = useState<Partial<Record<string, boolean>>>(() => loadCollapsedGroups());

  const resize = usePanelWidth('ergalics:sidebar-width', 248, 180, 480);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const sidebarView = useAppStore((s) => s.sidebarView);
  const activeTab = useAppStore((s) => s.activeTab);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);

  /** 收起退场进行中：wrap 播放宽度收拢动画，动画结束后才真正翻转 store，
   *  这样收起和展开两个方向都有过渡。 */
  const [closing, setClosing] = useState(false);
  /** 展开入场已结束：panel-wrap-opening 的 overflow:hidden 会裁剪挂在外缘
   *  的收起按钮，动画结束后必须摘掉该类。计时兜底覆盖 animationend 未触发
   *  的情况（如 reduced-motion 下动画被禁用）。 */
  const [entered, setEntered] = useState(false);

  // 重新展开时清掉退场标记，否则下次挂载的 wrap 会带上收拢动画类。
  const collapseFallbackTimer = useRef<number | null>(null);
  useEffect(() => {
    if (sidebarOpen) {
      setClosing(false);
      if (collapseFallbackTimer.current !== null) {
        window.clearTimeout(collapseFallbackTimer.current);
        collapseFallbackTimer.current = null;
      }
      const t = window.setTimeout(() => setEntered(true), 280);
      return () => window.clearTimeout(t);
    }
    setEntered(false);
  }, [sidebarOpen]);

  const handleCollapse = () => {
    if (closing) return;
    setClosing(true);
    // 兜底：onAnimationEnd 因任何原因未触发时也保证最终收起。
    // 保存句柄，避免快速“收起→展开”后旧兜底定时器把侧栏再次收起。
    if (collapseFallbackTimer.current !== null) window.clearTimeout(collapseFallbackTimer.current);
    collapseFallbackTimer.current = window.setTimeout(() => {
      collapseFallbackTimer.current = null;
      if (useAppStore.getState().sidebarOpen) toggleSidebar();
    }, 300);
  };

  const onCollapseAnimEnd = (e: AnimationEvent<HTMLDivElement>) => {
    // 子元素的入场动画也会冒泡 animationend，必须限定目标和动画名。
    if (closing && e.target === e.currentTarget && e.animationName === 'panel-collapse') {
      if (useAppStore.getState().sidebarOpen) toggleSidebar();
    }
  };

  // 活动栏点击已激活入口的收起请求以窗口事件到达（appStore.setSidebarView
  // 派发），复用与边缘收起按钮相同的退场动画路径。
  useEffect(() => {
    const onCollapseRequest = () => handleCollapse();
    window.addEventListener('ergalics:collapse-sidebar', onCollapseRequest);
    return () => window.removeEventListener('ergalics:collapse-sidebar', onCollapseRequest);
    // handleCollapse reads store state via getState() and setters are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional dep subset: other captured values are read-only snapshots and must not retrigger this effect
  }, []);

  /** Activating a plugin hands the canvas back to it: switch to the plugin
   *  tab. Open file/suite tabs stay in the strip and can be switched back. */
  const showPluginCanvas = (pluginId?: string) => useAppStore.getState().showPluginCanvas(pluginId);

  useEffect(() => {
    void useProjectStore.getState().loadRecent();
  }, []);

  // The welcome page's "Market" link navigates here with
  // { state: { openPluginDialog: true } } — open the plugin dialog and
  // consume the flag so a refresh does not re-open it. A website plugin
  // deep link adds { pluginQuery: '<id>' } to focus that listing.
  useEffect(() => {
    const state = location.state as { openPluginDialog?: boolean; pluginQuery?: string } | null;
    if (state?.openPluginDialog) {
      setPluginFocusId(state.pluginQuery);
      setPluginOpen(true);
      window.history.replaceState({}, '');
    }
  }, [location.state]);

  // Group the loaded registry by discipline, keeping the registry's own
  // order inside each group; empty groups are omitted.
  const { locale } = useLocale();
  // The plugin panel is domain-agnostic: industrial and research tools live in
  // their OWN sidebar views, so filtering the plugin list by the project's
  // domain here would hide every research plugin in industrial projects.
  const visibleRegistry = registry;
  const groups = useMemo(() => {
    const byDiscipline = new Map<string, PluginRegistryEntry[]>();
    for (const entry of visibleRegistry) {
      const d = disciplineOf(entry.id);
      const list = byDiscipline.get(d) ?? [];
      list.push(entry);
      byDiscipline.set(d, list);
    }
    return PLUGIN_DISCIPLINES.filter((d) => byDiscipline.has(d.id)).map((d) => ({
      ...d,
      label: d.nameI18n[locale] ?? d.nameI18n['en-US']!,
      entries: byDiscipline.get(d.id)!,
    }));
  }, [visibleRegistry, locale]);

  // Search spans both locales' names/descriptions so a Chinese query still
  // finds a plugin while the UI is in English (and vice versa).
  const filteredGroups = useMemo(() => {
    const q = pluginQuery.trim().toLowerCase();
    if (!q) return groups;
    return groups
      .map((group) => ({
        ...group,
        entries: group.entries.filter((entry) =>
          [
            entry.id,
            entry.name,
            entry.description,
            entry.author,
            ...Object.values(entry.nameI18n ?? {}),
            ...Object.values(entry.descriptionI18n ?? {}),
          ]
            .join(' ')
            .toLowerCase()
            .includes(q),
        ),
      }))
      .filter((group) => group.entries.length > 0);
  }, [groups, pluginQuery]);
  const searching = pluginQuery.trim().length > 0;

  const recentIds = useSyncExternalStore(subscribeRecent, getRecentSnapshot);
  const researchGroups = useMemo(() => {
    const q = researchQuery.trim().toLowerCase();
    const visible = getVisibleTools(RESEARCH_TOOLS, 'research');
    const matches = (tool: (typeof visible)[number]) =>
      !q || [tool.id, tool.titleKey, tool.descKey, td(tool.titleKey), td(tool.descKey)]
        .join(' ')
        .toLowerCase()
        .includes(q);
    // Recency comes from an external store: opening any tool publishes a new
    // snapshot, so this group refreshes without needing a view switch.
    const recent = recentIds.slice(0, 3)
      .map((id) => visible.find((tool) => tool.id === id))
      .filter((tool): tool is (typeof visible)[number] =>
        tool != null && tool.group !== 'utils' && matches(tool));
    const groups = RESEARCH_GROUP_IDS.map((group) => ({
      group,
      tools: visible.filter((tool) => tool.group === group && matches(tool)),
    })).filter((entry) => entry.tools.length > 0);
    return recent.length > 0 ? [{ group: 'recent', tools: recent }, ...groups] : groups;
  }, [researchQuery, recentIds]);

  /** Industrial groups follow the design doc order regardless of registry
   *  insertion order, so the sidebar always reads geometry → … → post. */
  const industrialGroups = useMemo(() => {
    const q = industrialQuery.trim().toLowerCase();
    const visible = getVisibleTools(INDUSTRIAL_TOOLS, 'industrial');
    return INDUSTRIAL_GROUPS.map((group) => ({
      group,
      tools: visible.filter((tool) => {
        if (tool.group !== group) return false;
        if (!q) return true;
        return [tool.id, tool.titleKey, tool.descKey, td(tool.titleKey), td(tool.descKey)]
          .join(' ')
          .toLowerCase()
          .includes(q);
      }),
    })).filter((entry) => entry.tools.length > 0);
  }, [industrialQuery]);

  const toggleGroup = (id: string) => {
    const next = { ...collapsed, [id]: !collapsed[id] };
    setCollapsed(next);
    persistCollapsedGroups(next);
  };

  // 收起态：侧栏本体不渲染，只在其原位置（中央区左侧）露一个窄的
  // 展开按钮，点击恢复展开。
  const heading = sidebarView === 'plugins' ? t('workbench.sidebar.plugins')
    : TITLED_VIEWS.has(sidebarView) ? td(`workbench.activity.${sidebarView}`)
      : null;

  if (!sidebarOpen) {
    return (
      <Button unstyled
        className="panel-edge-btn panel-edge-left"
        aria-label={t('ux.panel.expand_sidebar')}
        title={t('ux.panel.expand_sidebar')}
        onClick={toggleSidebar}
      >
        <ChevronRightIcon size={12} />
      </Button>
    );
  }

  return (
    // 手柄挂在包裹层而非侧栏内部：侧栏 overflow 会裁剪超出边界的部分，
    // 感应区必须整体落在侧栏右缘外才完整可命中。
    <div
      className={`panel-wrap${closing ? ' panel-wrap-closing' : entered ? '' : ' panel-wrap-opening'}`}
      style={
        {
          width: resize.width,
          // 收拢动画期间冻结内容宽度（内容被裁剪而非挤压回绕）。
          '--panel-closing-width': `${resize.width}px`,
        } as CSSProperties
      }
      onAnimationEnd={onCollapseAnimEnd}
    >
      <div
        className="panel-resize-handle panel-resize-right"
        role="separator"
        aria-orientation="vertical"
        aria-label={t('ux.resize.sidebar')}
        title={t('ux.resize.sidebar')}
        onPointerDown={resize.onPointerDown}
        onPointerMove={resize.onPointerMove}
        onPointerUp={resize.onPointerUp}
        onDoubleClick={resize.onDoubleClick}
      />
      {!heading && <Button unstyled
        className="panel-collapse-btn panel-collapse-right"
        aria-label={t('ux.panel.collapse_sidebar')}
        title={t('ux.panel.collapse_sidebar')}
        onClick={handleCollapse}
      >
        <ChevronLeftIcon size={12} />
      </Button>}
      <aside className="sidebar">
      {heading && <PanelHeading side="left" title={heading} onCollapse={handleCollapse} />}
      {/* 视图内容：活动栏（ActivityBar）决定显示哪一个。项目切换下拉
          位于顶部栏的项目名处。 */}
      {sidebarView === 'files' && <FileExplorer />}
      {sidebarView === 'trash' && <RecycleBinPanel />}

      {sidebarView === 'search' && <SearchPanel />}

      {sidebarView === 'git' && <GitPanel alwaysOpen />}
      {sidebarView === 'timeline' && <TimelinePanel />}

      {sidebarView === 'research' && (
        <>
          <div className="search-input-wrap plugin-search">
            <SearchIcon size={14} className="search-input-icon" />
            <Input
              className="search-input"
              type="search"
              value={researchQuery}
              placeholder={t('launcher.search')}
              aria-label={t('launcher.search')}
              spellCheck={false}
              onChange={(e) => setResearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setResearchQuery('');
              }}
            />
            {researchQuery !== '' && (
              <Button unstyled
                className="search-clear-btn"
                aria-label={t('search.clear')}
                title={t('search.clear')}
                onClick={() => setResearchQuery('')}
              >
                <CloseIcon size={12} />
              </Button>
            )}
          </div>
          <nav className="sidebar-group">
            {researchGroups.length === 0 && (
              <EmptyState className="sidebar-plugin-empty" title={t('launcher.empty')} />
            )}
            {researchGroups.map(({ group, tools }) => (
              <section key={group} className="plugin-group">
                <h3 className="sidebar-heading">
                  {group === 'recent' ? t('launcher.recent_group') : td(`tool.group.${group}`)}
                </h3>
                <ul className="plugin-list">
                  {tools.map((tool) => {
                    const active = activeTab === `tool:${tool.id}`;
                    return (
                      <li key={tool.id}>
                        <Button unstyled
                          data-menu-key={tool.id}
                          className={`plugin-item util-item${active ? ' active' : ''}`}
                          title={td(tool.descKey)}
                          onClick={() => openToolEmbedded(navigate, tool.id, location.pathname)}
                        >
                          <span className="plugin-icon"><ToolIcon kind={tool.icon} size={15} /></span>
                          <span className="util-item-text">
                            <span className="plugin-item-name">{td(tool.titleKey)}</span>
                            <span className="util-item-desc">{td(tool.descKey)}</span>
                          </span>
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </nav>
        </>
      )}

      {sidebarView === 'industrial' && (
        <>
          <div className="search-input-wrap plugin-search">
            <SearchIcon size={14} className="search-input-icon" />
            <Input
              className="search-input"
              type="search"
              value={industrialQuery}
              placeholder={t('industrial.search')}
              aria-label={t('industrial.search')}
              spellCheck={false}
              onChange={(e) => setIndustrialQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setIndustrialQuery('');
              }}
            />
            {industrialQuery !== '' && (
              <Button unstyled
                className="search-clear-btn"
                aria-label={t('search.clear')}
                title={t('search.clear')}
                onClick={() => setIndustrialQuery('')}
              >
                <CloseIcon size={12} />
              </Button>
            )}
          </div>
          <nav className="sidebar-group" aria-label={t('workbench.activity.industrial')}>
            {industrialGroups.length === 0 && (
              <EmptyState className="sidebar-plugin-empty" title={t('industrial.empty')} />
            )}
            {industrialGroups.map(({ group, tools }) => (
              <section key={group} className="plugin-group">
                <h3 className="sidebar-heading">{td(`industrial.group.${group}`)}</h3>
                <ul className="plugin-list">
                  {tools.map((tool) => {
                    const active = activeTab === `tool:${tool.id}`;
                    return (
                      <li key={tool.id}>
                        <Button unstyled
                          className={`plugin-item util-item${active ? ' active' : ''}`}
                          data-tool-id={tool.id}
                          data-tool-kind={tool.kind ?? 'editor'}
                          title={td(tool.descKey)}
                          onClick={() => openToolEmbedded(navigate, tool.id, location.pathname)}
                        >
                          <span className="plugin-icon"><ToolIcon kind={tool.icon} size={15} /></span>
                          <span className="util-item-text">
                            <span className="plugin-item-name">{td(tool.titleKey)}</span>
                            <span className="util-item-desc">{td(tool.descKey)}</span>
                          </span>
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </nav>
        </>
      )}

      {sidebarView === 'tools' && (
      <nav className="sidebar-group">
        <ul className="plugin-list">
          {UTIL_TOOLS.map((tool) => {
            const active = activeTab === `tool:${tool.id}`;
            return (
              <li key={tool.id}>
                <Button unstyled
                  className={`plugin-item util-item${active ? ' active' : ''}`}
                  title={td(tool.descKey)}
                  onClick={() => openToolEmbedded(navigate, tool.id, location.pathname)}
                >
                  <span className="plugin-icon"><ToolIcon kind={tool.icon} size={15} /></span>
                  <span className="util-item-text">
                    <span className="plugin-item-name">{td(tool.titleKey)}</span>
                    <span className="util-item-desc">{td(tool.descKey)}</span>
                  </span>
                </Button>
              </li>
            );
          })}
        </ul>
      </nav>
      )}

      {sidebarView === 'plugins' && (
      <nav className="sidebar-group">
        <div className="search-input-wrap plugin-search">
          <SearchIcon size={14} className="search-input-icon" />
          <Input
            className="search-input"
            type="search"
            value={pluginQuery}
            placeholder={t('workbench.sidebar.plugin_search')}
            aria-label={t('workbench.sidebar.plugin_search')}
            spellCheck={false}
            onChange={(e) => setPluginQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setPluginQuery('');
            }}
          />
          {searching && (
            <Button unstyled
              className="search-clear-btn"
              aria-label={t('search.clear')}
              title={t('search.clear')}
              onClick={() => setPluginQuery('')}
            >
              <CloseIcon size={12} />
            </Button>
          )}
        </div>
        <Button className="plugin-load" size="sm" fullWidth onClick={() => setPluginOpen(true)}>
          <PlusIcon size={15} /> {t('workbench.empty.load_plugin')}
        </Button>
        {registry.length === 0 && (
          <EmptyState className="sidebar-plugin-empty" title={t('workbench.plugin.none')} />
        )}
        {registry.length > 0 && filteredGroups.length === 0 && (
          <EmptyState
            className="sidebar-plugin-empty"
            title={t('workbench.sidebar.plugin_search_none')}
          />
        )}
        {filteredGroups.map((group) => {
          // Matches hidden inside a collapsed group would look like no result,
          // so a query temporarily expands every group that still has matches.
          const isCollapsed = !searching && collapsed[group.id] === true;
          return (
            <div key={group.id} className="plugin-group">
              <Button unstyled
                className="plugin-group-header"
                aria-expanded={!isCollapsed}
                onClick={() => {
                  // Groups are force-expanded while filtering, so a header click
                  // would only flip a hidden preference — ignore it then.
                  if (!searching) toggleGroup(group.id);
                }}
              >
                <span className={`plugin-group-chevron ${isCollapsed ? 'is-collapsed' : ''}`}>
                  <ChevronDownIcon size={12} />
                </span>
                <span className="plugin-group-name">{group.label}</span>
                <span className="plugin-group-count">{group.entries.length}</span>
              </Button>
              <div className={`plugin-group-body${isCollapsed ? ' is-collapsed' : ''}`}>
                <ul className="plugin-list">
                  {group.entries.map((entry) => (
                    <li key={entry.id}>
                      <Button unstyled
                        className={`plugin-item ${activeId === entry.id ? 'active' : ''}`}
                        data-plugin-id={entry.id}
                        aria-current={activeId === entry.id || undefined}
                        title={`${entry.name} ${entry.version}`}
                        onClick={() => {
                          void activate(entry.id);
                          // Pass the id so canvas auto-restore cannot bring
                          // back the suite's old plugin over this click.
                          showPluginCanvas(entry.id);
                        }}
                      >
                        <span className="plugin-icon"><PluginIcon id={entry.id} fallback={entry.icon} /></span>
                        <span className="plugin-item-name">{entry.name}</span>
                        {loadingIds.includes(entry.id) && (
                          <span className="plugin-item-loading"><span className="spinner" /></span>
                        )}
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          );
        })}
      </nav>
      )}

      <PluginDialog open={pluginOpen} onClose={() => { setPluginOpen(false); setPluginFocusId(undefined); }} focusId={pluginFocusId} />
      </aside>
    </div>
  );
}
