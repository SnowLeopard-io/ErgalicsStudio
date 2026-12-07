// ==========================================================================
// Ergalics Studio — research tool launcher (top-bar "lab" dropdown)
//
// Replaces the old flat 14-item menu: a "recent" group (most recently used
// tools with a badge) followed by all tools grouped by discipline, with a
// filter input and full keyboard navigation. Every item shows icon + name
// + one-line description so the tool can be identified before opening.
// ==========================================================================

import { useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useT, useLocale } from '@/i18n';
import { Dropdown, type MenuItemDef } from './Dropdown';
import { ToolIcon, FlaskIcon, ChevronDownIcon } from './icons';
import {
  GRID_GROUPS,
  GRID_TOOLS,
  getTool,
  openToolEmbedded,
  type ResearchGroupId,
} from '@/pages/research/toolRegistry';
import { getRecentTools } from '@/core/recentTools';

export function ResearchLauncher() {
  const t = useT();
  const { locale } = useLocale();
  const navigate = useNavigate();
  const location = useLocation();

  const items = useMemo<MenuItemDef[]>(() => {
    // Suites open embedded in the workbench central canvas (right panel shows
    // the suite introduction); the standalone /studio page stays available
    // from the right-panel "open standalone" action and via deep links.
    const open = (id: string) => {
      if (!getTool(id)) return;
      openToolEmbedded(navigate, id, location.pathname);
    };

    const richItem = (id: string, badge?: string, keyPrefix = ''): MenuItemDef => {
      const toolDef = getTool(id)!;
      const title = t(toolDef.titleKey);
      const desc = t(toolDef.descKey);
      return {
        key: `${keyPrefix}${id}`,
        icon: <ToolIcon kind={toolDef.icon} size={18} />,
        label: title,
        description: desc,
        badge: badge ? <span className="menu-item-tag">{badge}</span> : undefined,
        searchText: `${id} ${title} ${desc}`,
        onClick: () => open(id),
      };
    };

    const list: MenuItemDef[] = [];
    // Recent entries follow the same rule as the groups below: the toolbox
    // (utils) is sidebar-only, so its tools never appear in this dropdown.
    const recent = getRecentTools(3).filter((id) => {
      const tool = GRID_TOOLS.find((x) => x.id === id);
      return tool && tool.group !== 'utils';
    });
    if (recent.length > 0) {
      list.push({ key: 'hdr-recent', header: true, label: t('launcher.recent_group') });
      recent.forEach((id) => list.push(richItem(id, t('launcher.recent'), 'recent-')));
      list.push({ key: 'separator', label: '' });
    }

    // The 工具箱 (utils) group lives in the workbench sidebar only — it is
    // not a research discipline, so it stays out of this dropdown.
    for (const group of GRID_GROUPS) {
      if (group === 'utils') continue;
      const groupTools = GRID_TOOLS.filter((x) => x.group === (group as ResearchGroupId));
      if (groupTools.length === 0) continue;
      list.push({ key: `hdr-${group}`, header: true, label: t(`tool.group.${group}`) });
      groupTools.forEach((toolDef) => list.push(richItem(toolDef.id)));
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, navigate, locale, location.pathname]);

  return (
    <Dropdown
      ariaLabel={t('research.menu')}
      triggerClassName="cluster-btn launcher-trigger"
      align="left"
      panelClassName="launcher-menu"
      filterable
      filterPlaceholder={t('launcher.search')}
      emptyText={t('launcher.empty')}
      trigger={
        <span className="launcher-trigger-inner">
          <FlaskIcon size={15} />
          {t('research.menu')}
          <ChevronDownIcon size={13} />
        </span>
      }
      items={items}
    />
  );
}
