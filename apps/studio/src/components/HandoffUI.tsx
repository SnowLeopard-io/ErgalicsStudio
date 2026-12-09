// ==========================================================================
// Typed handoff UI (v2.8 R4.2)
//   HandoffMenu  — "send to…" on a result card, filtered by accepts
//   HandoffBanner— reception banner + artifact inbox for the open project
// ==========================================================================

import { useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { capabilityRegistry } from '@/core/capabilities/registry';
import type { ArtifactKind } from '@/core/capabilities/types';
import {
  archiveHandoff,
  deleteHandoff,
  listHandoffs,
  sendTo,
  stageHandoff,
  type HandoffPayload,
} from '@/core/labHandoff';
import { openToolEmbedded } from '@/pages/research/toolRegistry';
import { useAppStore } from '@/stores/appStore';
import { useT } from '@/i18n';

export function HandoffMenu({
  kind,
  name,
  producer,
  resultId,
  vfsPath,
}: {
  kind: ArtifactKind;
  name: string;
  producer: string;
  resultId?: string;
  vfsPath?: string;
}) {
  const t = useT();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const targets = useMemo(
    () => capabilityRegistry.targetsFor(kind).filter((d) => d.id !== producer),
    [kind, producer],
  );
  if (targets.length === 0) return null;

  const deliver = (target: string) => {
    stageHandoff({
      kind,
      name,
      producer,
      target,
      ref: resultId
        ? { kind: 'resultId', value: resultId }
        : { kind: 'vfsPath', value: vfsPath ?? name },
    });
    setOpen(false);
    if (targets.find((d) => d.id === target)?.ui) openToolEmbedded(navigate, target, pathname);
  };

  return (
    <span className="handoff-menu" style={{ position: 'relative' }}>
      <button type="button" className="btn btn-sm" onClick={() => setOpen((v) => !v)}>
        {t('handoff.send_to')}
      </button>
      {open && (
        <span className="handoff-menu-list" role="menu" style={{ display: 'flex', flexDirection: 'column' }}>
          {targets.map((target) => (
            <button
              key={target.id}
              type="button"
              role="menuitem"
              className="btn btn-sm"
              onClick={() => deliver(target.id)}
            >
              {target.name}
            </button>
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
          <button type="button" className="btn btn-sm btn-primary" onClick={() => advance(received)}>
            {t('handoff.confirm_apply')}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => { deleteHandoff(received.id); refresh(); }}>
            {t('handoff.clear')}
          </button>
        </div>
      )}
      {inbox.length > 0 && (
        <div className="handoff-inbox" style={{ padding: '6px 14px' }}>
          <strong>{t('handoff.inbox')}</strong>
          {inbox.map((item) => (
            <span key={item.id} style={{ display: 'inline-flex', gap: 6, marginLeft: 10 }}>
              <code>{item.name}</code>
              <button type="button" className="btn btn-sm" onClick={() => advance(item)}>
                {t('handoff.send')}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => { archiveHandoff(item.id); refresh(); }}>
                {t('handoff.archive')}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => { deleteHandoff(item.id); refresh(); }}>
                {t('handoff.delete')}
              </button>
            </span>
          ))}
        </div>
      )}
    </>
  );
}
