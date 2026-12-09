import { useEffect, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useT } from '@/i18n';
import { decodeSharePayload } from '@/core/share/link';
import { useProjectStore } from '@/stores/projectStore';

/**
 * `crypto.randomUUID` only exists in a secure context (https / localhost).
 * Shared links get opened from file:// copies and plain-http intranet hosts,
 * where the previous direct call threw and the catch silently bounced the
 * user back to the welcome page with no explanation.
 */
function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // RFC 4122 v4-shaped fallback from getRandomValues (also secure-context only,
  // but available in every browser that matters; Math.random as last resort).
  if (typeof crypto?.getRandomValues === 'function') {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `shared-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function ShareLinkPage() {
  const t = useT();
  const { payload } = useParams<{ payload: string }>();
  const navigate = useNavigate();
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current || !payload) return;
    ran.current = true;
    try {
      const share = decodeSharePayload(payload);
      if (!share) throw new Error('bad share payload');
      const project = {
        id: makeId(),
        name: share.name,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        data: share.data,
        state: {
          activePlugin: share.activePlugin,
          parameters: share.params,
          camera: (share.scene as { camera?: unknown } | null)?.camera ?? null,
          scene: share.scene,
          results: share.results,
          figureSheets: share.figureSheets,
          notebook: share.notebook,
          editorSessions: share.editorSessions,
          activeEditorSession: share.activeEditorSession,
          workbenchMode: share.workbenchMode,
        },
        metadata: { version: '1.0', description: null, tags: [] },
      };
      void useProjectStore.getState().loadProjectFromText(JSON.stringify(project)).then(() => {
        navigate('/workbench', { replace: true });
      }).catch(() => {
        // A failed load previously left this page stuck on the spinner
        // forever (unhandled rejection after the try/catch already ran).
        navigate('/', { replace: true });
      });
    } catch {
      navigate('/', { replace: true });
    }
  }, [payload, navigate, t]);

  return (
    <div className="share-loading">
      <span className="spinner" />
      <span>{t('status.loading')}</span>
    </div>
  );
}