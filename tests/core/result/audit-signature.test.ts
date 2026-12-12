import { describe, expect, it } from 'vitest';
import {
  auditEnvelopeText,
  createAuditSigningKey,
  parseAuditEnvelope,
  signAuditChain,
  verifyAuditEnvelope,
} from '@/core/result/auditSignature';
import { createResultRecord } from '@/core/result/record';

const SEED = 'a1'.repeat(32);

describe('Ed25519 audit signatures', () => {
  const root = createResultRecord({
    pluginId: 'stats.t',
    params: { n: 12 },
    seed: 4,
    metrics: [{ key: 'mean', label: 'mean', value: 3.5 }],
  });
  const child = createResultRecord({
    pluginId: 'stats.derived',
    parentRecord: root,
    metrics: [{ key: 'scaled', label: 'scaled', value: 7 }],
  });

  it('round-trips a signed chain through its portable envelope', () => {
    const key = createAuditSigningKey(SEED, 'review test');
    const envelope = signAuditChain([root, child], key);
    const parsed = parseAuditEnvelope(auditEnvelopeText(envelope));

    expect(parsed).not.toBeNull();
    expect(envelope.signature?.fingerprint).toBe(key.fingerprint);
    expect(verifyAuditEnvelope(parsed!)).toMatchObject({
      ok: true,
      verified: 2,
      signature: { ok: true, fingerprint: key.fingerprint, signer: 'review test' },
    });
  });

  it('rejects an edited record even when its signature block is intact', () => {
    const key = createAuditSigningKey(SEED);
    const envelope = signAuditChain([root, child], key);
    const tampered = {
      ...envelope,
      records: envelope.records.map((record) =>
        record.resultId === root.resultId
          ? { ...record, params: { n: 99 } }
          : record,
      ),
    };

    const result = verifyAuditEnvelope(tampered);
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.reason === 'fingerprint-mismatch')).toBe(true);
    expect(result.signature.ok).toBe(false);
  });

  it('rejects a mismatched embedded public-key fingerprint', () => {
    const key = createAuditSigningKey(SEED);
    const envelope = signAuditChain([root], key);
    const forged = {
      ...envelope,
      signature: { ...envelope.signature!, fingerprint: 'ed25519:' + '0'.repeat(32) },
    };
    expect(verifyAuditEnvelope(forged).signature.reason).toBe('fingerprint-mismatch');
  });
});
