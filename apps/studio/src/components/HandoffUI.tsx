// ==========================================================================
// Typed handoff UI (v2.8 R4.2)
//   suiteHandoffTargets / deliverSuiteHandoff — named destinations injected
//       into the parameter panel as ordinary action buttons, immediately
//       after the existing "Send to Figure Studio" button
//   HandoffBanner — reception banner + artifact inbox for the project
//
// The list is driven by the *artifact* the producer published, not by a
// coarse kind: each candidate suite is checked against the artifact's own
// contract, and an incompatible suite is skipped rather than offered as a
// broken action. There is deliberately no second "send to…" menu: the
// Figure Studio button already exists in that spot, so it is excluded here.
// Before a result exists the whole curated group is still shown, greyed out,
// so the destinations stay discoverable instead of popping in later.
// ==========================================================================

import { Button } from '@ergalics/ui';
import { useMemo, useState } from 'react';
import { capabilityRegistry } from '@/core/capabilities/registry';
import type { ArtifactKind } from '@/core/capabilities/types';
import {
  checkArtifactCompatibility,
  type ArtifactColumnRole,
  type ResearchArtifact,
} from '@ergalics/plugin-sdk/types';
import {
  archiveHandoff,
  deleteHandoff,
  listHandoffs,
  sendTo,
  stageArtifactHandoff,
  stageHandoff,
  type HandoffPayload,
} from '@/core/labHandoff';
import { artifactToCsv } from '@/core/artifactCsv';
import { executeHandoff } from '@/core/handoffExecutor';
import { useAppStore } from '@/stores/appStore';
import { hasTranslationKey, td, useT } from '@/i18n';

/** What a target tool needs from an artifact. */
export interface HandoffRequirement {
  /** Artifact kinds the tool accepts. */
  kinds?: ArtifactKind[];
  /** Column roles the tool needs; a table must carry them. */
  requiredRoles?: ArtifactColumnRole[];
  /** Minimum number of rows the tool needs. */
  minRows?: number;
}

/**
 * Requirements declared by the suites that consume research artifacts.
 * A tool absent from this map accepts any artifact of a matching kind.
 */
export const TOOL_REQUIREMENTS: Record<string, HandoffRequirement> = {
  'model-lab': { kinds: ['table', 'csv'], requiredRoles: ['x', 'y'], minRows: 4 },
  inference: { kinds: ['table', 'csv'], requiredRoles: ['x', 'y'], minRows: 8 },
  'causal-lab': { kinds: ['table', 'csv'], requiredRoles: ['x', 'y'], minRows: 8 },
  analysis: { kinds: ['table', 'csv', 'measurement'] },
  signal: { kinds: ['table', 'csv', 'series'] },
  uncertainty: { kinds: ['table', 'csv', 'measurement', 'series'] },
  profiler: { kinds: ['table', 'csv'], minRows: 2 },
  cleaning: { kinds: ['table', 'csv'], minRows: 2 },
  etl: { kinds: ['table', 'csv'], minRows: 1 },
  sql: { kinds: ['table', 'csv'], minRows: 1 },
  schema: { kinds: ['table', 'csv'], minRows: 1 },
  sweeps: { kinds: ['table', 'csv'], minRows: 2 },
  figures: { kinds: ['series', 'figure', 'table', 'csv'] },
  report: { kinds: ['figure', 'table', 'series', 'result', 'csv'] },
  notebook: { kinds: ['table', 'csv', 'result'] },
  reprolock: { kinds: ['result', 'table'] },
};

/** Candidate targets for an artifact, with the reason each was kept or cut. */
export function handoffTargets(artifact: ResearchArtifact, producerId: string) {
  const registry = capabilityRegistry.list();
  return registry
    .filter((d) => d.id !== producerId && !d.disabled)
    .filter((d) => (d.handoff?.accepts?.length ?? 0) > 0)
    .map((d) => {
      const requirement = TOOL_REQUIREMENTS[d.id] ?? { kinds: d.handoff?.accepts };
      const compatibility = checkArtifactCompatibility(artifact, requirement);
      return { descriptor: d, compatibility };
    })
    .filter((entry) => entry.compatibility.compatible);
}

/** Host-handled action params; also selected by the panel's action-button CSS. */
export const SEND_TO_SUITE_PREFIX = 'sendToSuite:';

/** The panel's own "Send to Figure Studio" action already delivers there. */
const EXISTING_PANEL_TARGETS = new Set(['figures']);

/**
 * The curated set of research suites offered as handoff destinations.
 *
 * The capability registry declares ~20 handoff-capable capabilities, many of
 * them data-plumbing or engineering tools (ETL, schema, SQL workbench, FEA
 * solver…). Offering every one of them produced a wall of buttons that are
 * irrelevant to a plugin's analysis result. Keep this short list to the
 * suites that genuinely consume tabular / series / model results.
 */
const HANDOFF_SUITE_IDS: readonly string[] = [
  'analysis',
  'uncertainty',
  'profiler',
  'model-lab',
  'inference',
  'causal-lab',
  'signal',
  'notebook',
  'report',
];

/** A suite offered as an ordinary action button in the parameter panel. */
export interface SuiteHandoffTarget {
  id: string;
  /** Already translated display name (e.g. "不确定性套件"). */
  name: string;
  /** Whether the destination has an embeddable UI surface to open. */
  hasUi: boolean;
  /** Icon declared by the capability descriptor (works for invoke-only
   *  suites such as the FEA solver that are absent from the tool registry). */
  icon?: string;
  /** Greyed out while nothing has been computed yet; hidden only when there
   *  is no active plugin at all. */
  disabled: boolean;
}

/**
 * Destinations for the parameter panel. Figure Studio is excluded: the panel
 * already renders that action, and these entries are injected directly after
 * it so every button shares the same level and styling.
 *
 * In an empty state (no artifact yet) the same group is still returned, but
 * greyed out — the user should see that these destinations exist and become
 * available after a computation, rather than having them silently appear.
 */
export function suiteHandoffTargets(
  artifact: ResearchArtifact | undefined,
  producer: string | null,
): SuiteHandoffTarget[] {
  // No active plugin: the panel shows the welcome card, not action buttons.
  if (!producer) return [];
  const ready = Boolean(artifact);
  // With a result, offer only the curated suites that can actually consume
  // it. In the empty state show the whole curated group greyed out so the
  // destinations are discoverable without offering dead actions.
  const consuming = new Set(
    artifact
      ? handoffTargets(artifact, producer).map((entry) => entry.descriptor.id)
      : HANDOFF_SUITE_IDS,
  );
  return HANDOFF_SUITE_IDS
    .flatMap((id) => {
      const descriptor = capabilityRegistry.get(id);
      if (!descriptor || descriptor.disabled) return [];
      if (producer === id || EXISTING_PANEL_TARGETS.has(id) || !consuming.has(id)) return [];
      const key = descriptor.titleKey ?? descriptor.name;
      // Never show a raw i18n key as a button label.
      if (!hasTranslationKey(key)) return [];
      return [{
        id,
        name: td(key),
        hasUi: Boolean(descriptor.ui),
        icon: descriptor.icon,
        disabled: !ready,
      }];
    });
}

/**
 * Deliver the active result to a named suite. The caller opens the suite UI
 * only after this resolves, so a data destination has really been imported
 * before it mounts.
 */
export async function deliverSuiteHandoff({
  target,
  artifact,
  kind,
  name,
  producer,
  resultId,
  vfsPath,
}: {
  target: string;
  artifact?: ResearchArtifact;
  kind: ArtifactKind;
  name: string;
  producer: string;
  resultId?: string;
  vfsPath?: string;
}): Promise<void> {
  if (artifact) {
    // Carry the artifact (semantics + provenance) together with the CSV
    // transport, so a receiving tool can act on the result directly.
    stageArtifactHandoff(artifact, target, artifactToCsv(artifact));
    // Staging is not delivery: actually plot / import / publish at the
    // destination, otherwise the suite opens onto an empty picker.
    await executeHandoff(artifact, target);
    return;
  }
  stageHandoff({
    kind,
    name,
    producer,
    target,
    ref: resultId
      ? { kind: 'resultId', value: resultId }
      : { kind: 'vfsPath', value: vfsPath ?? name },
  });
}

/** Reception state for the active embedded suite, plus a compact inbox. */
export function HandoffBanner() {
  const t = useT();
  const activeTab = useAppStore((s) => s.activeTab);
  const embeddedTool = activeTab?.startsWith('tool:') ? activeTab.slice(5) : null;
  const [revision, setRevision] = useState(0);
  const all = useMemo(() => {
    void revision;
    return listHandoffs(true);
  }, [revision]);
  const received = all.find((item) => !item.archived && item.target === embeddedTool);
  const inbox = all.filter((item) => item.archived);

  const refresh = () => setRevision((value) => value + 1);
  const advance = (payload: HandoffPayload) => {
    sendTo(payload, embeddedTool ?? 'figure.studio');
    refresh();
  };

  return (
    <>
      {received && (
        <div className="handoff-banner" role="status" style={{
          display: 'flex', gap: 12, alignItems: 'center', padding: '8px 14px',
          borderBottom: '1px solid var(--border, #444)',
        }}>
          <strong>{t('handoff.received', { producer: received.producer, name: received.name })}</strong>
          <span>{t('handoff.confirm_hint')}</span>
          <Button size="sm" variant="primary" onClick={() => advance(received)}>
            {t('handoff.confirm_apply')}
          </Button>
          <Button size="sm" onClick={() => { deleteHandoff(received.id); refresh(); }}>
            {t('handoff.clear')}
          </Button>
        </div>
      )}
      {inbox.length > 0 && (
        <div className="handoff-inbox" style={{ padding: '6px 14px' }}>
          <strong>{t('handoff.inbox')}</strong>
          {inbox.map((item) => (
            <span key={item.id} style={{ display: 'inline-flex', gap: 6, marginLeft: 10 }}>
              <code>{item.name}</code>
              <Button size="sm" onClick={() => advance(item)}>
                {t('handoff.send')}
              </Button>
              <Button size="sm" onClick={() => { archiveHandoff(item.id); refresh(); }}>
                {t('handoff.archive')}
              </Button>
              <Button size="sm" onClick={() => { deleteHandoff(item.id); refresh(); }}>
                {t('handoff.delete')}
              </Button>
            </span>
          ))}
        </div>
      )}
    </>
  );
}
