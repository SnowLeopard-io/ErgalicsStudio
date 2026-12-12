// ==========================================================================
// Settings view of per-project capability grants (v2.8 R3.3).
// ==========================================================================

import { Button } from '@ergalics/ui';
import { useState } from 'react';
import {
  authorizationSnapshot,
  revokeCapability,
} from '@/core/capabilities/authorization';
import { useT } from '@/i18n';

export function CapabilityGrantsPanel() {
  const t = useT();
  const [revision, setRevision] = useState(0);
  const grants = authorizationSnapshot();
  void revision; // re-render after a revoke
  return (
    <div className="settings-row" style={{ display: 'block' }}>
      <label className="settings-label">{t('capability.auth.section')}</label>
      {grants.length === 0 ? (
        <p className="settings-label">{t('capability.auth.empty')}</p>
      ) : (
        <ul>
          {grants.map((grant) => (
            <li key={grant.capabilityId} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <code>{grant.capabilityId}</code>
              <span className="settings-label">{new Date(grant.grantedAt).toLocaleString()}</span>
              <Button
                size="sm"
                onClick={() => {
                  revokeCapability(grant.capabilityId);
                  setRevision((value) => value + 1);
                }}
              >
                {t('capability.auth.revoke')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
