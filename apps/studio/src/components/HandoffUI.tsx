// ==========================================================================
// Typed handoff UI (v2.8 R4.2)
//   HandoffMenu  — "send to…" on a result card, filtered by accepts
//   HandoffBanner— reception banner + artifact inbox for the open project
//
// The menu is driven by the *artifact* the producer published, not by a
// coarse kind: each candidate tool is checked against the artifact's own
// contract, and an incompatible tool is hidden rather than offered as a
// broken action.
// ==========================================================================

import { Button } from '@ergalics/ui';
import { useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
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
import { openToolEmbedded } from '@/pages/research/toolRegistry';
import { useAppStore } from '@/stores/appStore';
import { useT } from '@/i18n';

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

export function HandoffMenu({
  kind,
  name,
  producer,
  resultId,
  vfsPath,
  artifact,
}: {
  kind: ArtifactKind;
  name: string;
  producer: string;
  resultId?: string;
  vfsPath?: string;
  /** The full research artifact, when the producer published one. */
  artifact?: ResearchArtifact;
}) {
  const t = useT();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);

  const targets = useMemo(() => {
    if (artifact) return handoffTargets(artifact, producer);
    // Without an artifact the coarse kind is all we know: offer every tool
    // that declares the kind, with no extra requirement.
    return capabilityRegistry
      .targetsFor(kind)
      .filter((d) => d.id !== producer)
      .map((descriptor) => ({
        descriptor,
        compatibility: { compatible: true, reasons: [] },
      }));
  }, [artifact, kind, producer]);

  if (targets.length === 0) return null;

  const deliver = (target: string) => {
    if (artifact) {
      // Carry the artifact (semantics + provenance) together with the CSV
      // transport, so a receiving tool can act on the result directly.
      stageArtifactHandoff(artifact, target, artifactToCsv(artifact));
    } else {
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
    setOpen(false);
    if (targets.find((entry) => entry.descriptor.id === target)?.descriptor.ui) {
      openToolEmbedded(navigate, target, pathname);
    }
  };

  return (
    <span className="handoff-menu" style={{ position: 'relative' }}>
      <Button size="sm" onClick={() => setOpen((v) => !v)}>
        {t('handoff.send_to')}
      </Button>
      {open && (
        <span className="handoff-menu-list" role="menu" style={{ display: 'flex', flexDirection: 'column' }}>
          {targets.map(({ descriptor }) => (
            <Button
              key={descriptor.id}
              role="menuitem"
              size="sm"
              onClick={() => deliver(descriptor.id)}
            >
              {descriptor.name}
            </Button>
          ))}
        </span>
      )}
    </span>
  );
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
