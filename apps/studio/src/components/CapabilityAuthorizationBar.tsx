// ==========================================================================
// Inline (non-modal) authorization for mutating `studio.invoke` calls.
// v2.8 R3.3: grants are per project and revocable from Settings.
// ==========================================================================

import { Button } from '@ergalics/ui';
import { useMemo, useState } from 'react';
import { capabilityRegistry } from '@/core/capabilities/registry';
import { ensureSuiteCapabilities } from '@/core/capabilities/suites';
import { grantCapability, isAuthorized } from '@/core/capabilities/authorization';
import { useEditorStore } from '@/stores/editorStore';
import { useT } from '@/i18n';

export function CapabilityAuthorizationBar() {
  const t = useT();
  const code = useEditorStore((s) =>
    s.sessions.find((session) => session.id === s.activeSessionId)?.lastCode ?? '',
  );
  const [revision, setRevision] = useState(0);
  const pending = useMemo(() => {
    void revision; // recompute after a grant
    ensureSuiteCapabilities();
    const ids = [...code.matchAll(/studio\.invoke\(\s*['"]([\w.]+)['"]/g)].map((m) => m[1]!);
    return [...new Set(ids)].filter((id) =>
      capabilityRegistry.get(id)?.invoke?.effect === 'mutate' && !isAuthorized(id),
    );
  }, [code, revision]);

  if (pending.length === 0) return null;
  return (
    <div className="cap-auth-bar" role="status" style={{
      display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px',
      borderTop: '1px solid var(--border, #444)', fontSize: 12,
    }}>
      <strong>{t('capability.auth.title', { count: pending.length })}</strong>
      {pending.map((id) => (
        <Button
          key={id}
          size="sm" variant="primary"
          onClick={() => {
            grantCapability(id);
            setRevision((value) => value + 1);
          }}
        >
          {t('capability.auth.allow', { id })}
        </Button>
      ))}
    </div>
  );
}
