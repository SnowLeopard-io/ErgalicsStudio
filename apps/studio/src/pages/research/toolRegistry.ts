// ==========================================================================
// Ergalics Studio — research tool registry (v2.8: capability view)
//
// This module used to own the suite table. The table now lives in
// `core/capabilities/builtins.ts`; everything here is a *view* over the
// shared capabilityRegistry, so a suite descriptor registered anywhere
// (built-in, plugin or suite) is automatically visible to the launcher,
// route table and embedded workbench.
// ==========================================================================

import type { NavigateFunction } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import type { ToolIconKind } from '@/components/icons';
import { capabilityRegistry } from '@/core/capabilities/registry';
import { ensureBuiltinCapabilities } from '@/core/capabilities/builtins';
import { recordTool } from '@/core/recentTools';
import {
  GRID_GROUPS,
  INDUSTRIAL_GROUPS,
  type CapabilityDescriptor,
  type CapabilityUi,
  type Domain,
  type IndustrialGroupId,
  type ResearchGroupId,
  type ToolGroupId,
} from '@/core/capabilities/types';

export type { ResearchGroupId, IndustrialGroupId, ToolGroupId };
export { GRID_GROUPS, INDUSTRIAL_GROUPS };

/** Backwards-compatible shape consumed by the launcher, routes and panels. */
export interface ResearchTool {
  id: string;
  path: string;
  legacyPath: string;
  icon: ToolIconKind;
  titleKey: string;
  descKey: string;
  group: ToolGroupId;
  domains: Domain[];
  kind?: CapabilityUi['kind'];
  rightPanel?: CapabilityUi['rightPanel'];
  inGrid: boolean;
  requireProject: boolean;
  component: CapabilityUi['loader'];
}

ensureBuiltinCapabilities();

function project(desc: CapabilityDescriptor): ResearchTool {
  const ui = desc.ui!;
  return {
    id: desc.id,
    path: ui.path ?? `/studio/${desc.id}`,
    legacyPath: desc.legacyPath ?? `/${desc.id}`,
    icon: desc.icon as ToolIconKind,
    titleKey: desc.titleKey ?? desc.name,
    descKey: desc.descKey ?? desc.descriptionKey ?? `tool.${desc.id}.desc`,
    group: (ui.group as ToolGroupId) ?? 'data',
    domains: desc.domains ?? ['research'],
    ...(ui.kind ? { kind: ui.kind } : {}),
    ...(ui.rightPanel ? { rightPanel: ui.rightPanel } : {}),
    inGrid: ui.inGrid ?? true,
    requireProject: ui.requireProject ?? false,
    component: ui.loader,
  };
}

/** Every capability that publishes a UI facet, projected to the legacy shape. */
export const RESEARCH_TOOLS: ResearchTool[] = capabilityRegistry.filterUi().map(project);

const BY_ID = new Map(RESEARCH_TOOLS.map((x) => [x.id, x]));

export function getTool(id: string | undefined): ResearchTool | undefined {
  return id ? BY_ID.get(id) : undefined;
}

/** Research-domain tool list (legacy name kept for existing imports). */
export const GRID_TOOLS = RESEARCH_TOOLS.filter(
  (x) => x.inGrid && (x.domains.includes('research') || x.domains.includes('both')),
);

/** Industrial-domain tool list for the industrial sidebar. */
export const INDUSTRIAL_TOOLS = RESEARCH_TOOLS.filter(
  (x) => x.domains.includes('industrial') || x.domains.includes('both'),
);

/**
 * Open a research suite embedded in the Standard-mode central canvas instead
 * of navigating to its standalone /studio/<id> page. From outside the
 * workbench (welcome page, command palette) this first routes to /workbench;
 * the embedded state lives in appStore, so CentralArea picks it up on mount.
 */
export function openToolEmbedded(
  navigate: NavigateFunction,
  id: string,
  pathname: string,
): void {
  if (!getTool(id)) return;
  // Record at click time, not only when ToolShell mounts. Lazy page loading,
  // HMR closures and project gates must not delay the sidebar update.
  recordTool(id);
  const app = useAppStore.getState();
  app.setMode('standard');
  app.setEmbeddedTool(id);
  // The pipeline editor hosts its node inspector / actions in the global
  // right sidebar; make sure it is visible when entering the tool.
  if (id === 'pipeline') app.setRightPanelOpen(true);
  if (pathname !== '/workbench') navigate('/workbench');
}
