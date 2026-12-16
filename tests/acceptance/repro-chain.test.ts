// L4 reproduction gate: every accepted card must carry a ResultRecord whose
// canonical fingerprint can be recomputed from the evidence alone. This is
// the "clean environment" check — no host store, no browser, no live plugin.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { L4Evidence } from '@/core/acceptance/l4';
import { verifyAuditChain } from '@/core/result/auditChain';
import { createResultRecord } from '@/core/result/record';
import type { ResultRecord } from '@/core/result/types';

const ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]$/, '');

function readEvidence(): L4Evidence[] {
  const text = readFileSync(join(ROOT, 'bench', 'l4-evidence.json'), 'utf8').trim();
  const parsed: unknown = JSON.parse(text);
  return Array.isArray(parsed) ? (parsed as L4Evidence[]) : [];
}

function recordOf(card: L4Evidence): ResultRecord {
  const exp = card.export;
  if (!exp?.sha256 || !exp.fingerprint || !exp.artifact) {
    throw new Error(`${card.pluginId}: missing export hash or record fingerprint`);
  }
  return createResultRecord({
    resultId: exp.fingerprint,
    createdAt: '1970-01-01T00:00:00.000Z',
    pluginId: card.pluginId,
    pluginVersion: 'l4-evidence',
    dataHash: exp.sha256,
    params: card.params ?? card.extremeParams ?? {},
    environment: { appVersion: __APP_VERSION__, locale: 'en-US', backend: 'cpu' },
    metrics: Object.entries(card.defaultMetrics ?? {}).map(([key, value]) => ({
      key,
      label: key,
      value,
    })),
    artifacts: [{ kind: 'csv', name: exp.artifact, hash: exp.sha256 }],
  });
}

describe('L4 reproduction chain', () => {
  it('recomputes all 30 evidence fingerprints from the committed evidence', () => {
    const evidence = readEvidence();
    expect(evidence).toHaveLength(30);
    const records = evidence.map(recordOf);
    const verification = verifyAuditChain(records);
    expect(verification.issues).toEqual([]);
    expect(verification.legacy).toEqual([]);
    expect(verification.verified).toBe(30);
  });

  it('binds each sidecar hash to the exported artifact name', () => {
    for (const card of readEvidence()) {
      const record = recordOf(card);
      expect(record.artifacts).toHaveLength(1);
      expect(record.artifacts[0]!.hash).toBe(card.export!.sha256);
      expect(record.artifacts[0]!.name).toBe(card.export!.artifact);
    }
  });
});
