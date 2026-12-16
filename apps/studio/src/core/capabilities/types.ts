// ==========================================================================
// Ergalics Studio — unified capability descriptors (v2.8 R1.1)
//
// One descriptor is the single source of truth for a capability no matter
// where it is rendered: launcher / command palette / `studio.` completion /
// agent tools all project the same id, name, icon and schema summary.
//
// A descriptor may publish three independent facets:
//   ui     — a navigable surface (suite page, embedded panel)
//   invoke — a callable host function (schema-validated, effect-annotated)
//   handoff— typed artifacts it accepts or emits
// ==========================================================================

import type { ComponentType, LazyExoticComponent } from 'react';
import type { ToolIconKind } from '@/components/icons';
import type { Domain } from '@ergalics/plugin-sdk/types';
import type { JsonSchema, ToolResult } from '@/core/ai/tools/types';

export type { Domain } from '@ergalics/plugin-sdk/types';

export type ResearchGroupId =
  | 'measure'
  | 'model'
  | 'data'
  | 'signal'
  | 'deliver'
  | 'publish'
  | 'utils';

/** Industrial workbench groups: geometry → mesh → material → case → solve → post. */
export type IndustrialGroupId =
  | 'geometry'
  | 'mesh'
  | 'materials'
  | 'cases'
  | 'solve'
  | 'post';

export type ToolGroupId = ResearchGroupId | IndustrialGroupId;

export const GRID_GROUPS: readonly ResearchGroupId[] = [
  'measure', 'model', 'data', 'signal', 'deliver', 'publish', 'utils',
];

export const INDUSTRIAL_GROUPS: readonly IndustrialGroupId[] = [
  'geometry', 'mesh', 'materials', 'cases', 'solve', 'post',
];

/**
 * Typed product of a computation, used by the handoff protocol (R4.1).
 *
 * The list lives in the plugin SDK so plugins, the capability registry and
 * the handoff bus always agree on the vocabulary. Re-exported here for the
 * convenience of every capability consumer.
 */
export type { ArtifactKind, ArtifactColumnRole } from '@ergalics/plugin-sdk/types';
export { ARTIFACT_KINDS, isArtifactKind } from '@ergalics/plugin-sdk/types';

import type { ArtifactKind } from '@ergalics/plugin-sdk/types';

/** How a capability came into existence. */
export type CapabilitySource = 'builtin' | 'plugin' | 'suite';

/** Effect annotation shown as a badge in completion and authorisation UI. */
export type CapabilityEffect = 'read' | 'mutate';

export interface CapabilityInvoke {
  /** Parameter schema (JSON Schema subset shared with the agent tools). */
  params: JsonSchema;
  /** Result schema, used for hover cards and code completion. */
  returns: JsonSchema;
  effect: CapabilityEffect;
  /** Hard timeout in milliseconds; callers may pass a shorter one. */
  timeout?: number;
  /** Agent-facing handler (MCP-shaped ToolResult). */
  handler?: (params: Record<string, unknown>) => Promise<ToolResult> | ToolResult;
  /** `studio.invoke`-facing handler returning a plain value plus resultId.
   *  Suites use this facet; the agent registry keeps using `handler`. */
  call?: (params: Record<string, unknown>) => Promise<unknown> | unknown;
  /** Human title used where the bare id would be unreadable. */
  title?: string;
  /** MCP-style description of the capability. */
  description?: string;
  /** Registrar view compatibility: host tools vs external MCP tools. */
  origin?: 'host' | 'mcp';
}

export interface CapabilityUi {
  /** Lazy page component, shared by the route and the embedded launcher. */
  loader: LazyExoticComponent<ComponentType>;
  /** Route suffix (capabilities live at `/studio/<id>`). */
  path?: string;
  /** Launcher grouping. */
  group?: string;
  /** Whether the launcher shows this capability in the grid. */
  inGrid?: boolean;
  /** Project-bound capabilities show EmptyProject until one is open. */
  requireProject?: boolean;
  /** Viewer / editor / solver classification for the right panel. */
  kind?: 'viewer' | 'editor' | 'solver';
  rightPanel?: 'intro' | 'params' | 'engineering';
}

export interface CapabilityHandoff {
  /** Artifact kinds this capability can consume. */
  accepts?: ArtifactKind[];
  /** Artifact kinds this capability produces. */
  emits?: ArtifactKind[];
}

export interface CapabilityDescriptor {
  /** Stable dotted id, also used by `studio.invoke` (e.g. `fem.solve`). */
  id: string;
  /** Single display name used in every surface. */
  name: string;
  /** i18n key for the display name (resolved by the consumer). */
  titleKey?: string;
  /** i18n key for the description, as used by the launcher grid. */
  descKey?: string;
  descriptionKey?: string;
  /** Legacy pre-/studio route preserved as a redirect. */
  legacyPath?: string;
  icon?: ToolIconKind;
  source: CapabilitySource;
  domains?: Domain[];
  ui?: CapabilityUi;
  invoke?: CapabilityInvoke;
  handoff?: CapabilityHandoff;
  /** Set when the capability is currently unavailable (disabled plugin…). */
  disabled?: boolean;
}

/** A descriptor that publishes a UI facet. */
export interface UiCapability extends CapabilityDescriptor {
  ui: CapabilityUi;
}

/** A descriptor that publishes an invoke facet. */
export interface InvokeCapability extends CapabilityDescriptor {
  invoke: CapabilityInvoke;
}

export function hasUi(d: CapabilityDescriptor): d is UiCapability {
  return Boolean(d.ui);
}

export function hasInvoke(d: CapabilityDescriptor): d is InvokeCapability {
  return Boolean(d.invoke);
}

export function hasHandoff(d: CapabilityDescriptor): boolean {
  return Boolean(d.handoff && ((d.handoff.accepts?.length ?? 0) > 0 || (d.handoff.emits?.length ?? 0) > 0));
}
