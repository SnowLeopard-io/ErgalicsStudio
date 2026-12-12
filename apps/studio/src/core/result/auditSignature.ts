// ==========================================================================
// Ergalics Studio — Ed25519 audit-chain signatures (v2.5 R2.2)
//
// The chain fingerprint proves internal consistency; the signature proves who
// sealed that chain and that the exported envelope was not edited afterwards.
// A fresh keypair is generated per browser session, and the public key plus
// its fingerprint travel with the envelope, so a reviewer can verify without
// trusting the exporting host or consulting a server.
// ==========================================================================

import {
  bytesToHex,
  computeFingerprint,
  generateKeyPair,
  getPublicKey,
  hexToBytes,
  sign as ed25519Sign,
  stableStringify,
  utf8Bytes,
  verify as ed25519Verify,
} from '@ergalics/plugin-signing';
import {
  FINGERPRINT_ALGORITHM,
  tailFingerprint,
  verifyAuditChain,
  type AuditChainEnvelope,
  type AuditChainVerification,
} from './auditChain';
import type { ResultRecord } from './types';

export interface AuditSigningKey {
  /** Hex-encoded 32-byte ed25519 seed; keep this private to the session. */
  seedHex: string;
  /** Hex-encoded 32-byte public key. */
  publicKeyHex: string;
  /** `ed25519:<hex16>` */
  fingerprint: string;
  signer: string;
}

export function createAuditSigningKey(seedHex?: string, signer = 'Ergalics Studio session'): AuditSigningKey {
  const seed = seedHex ? hexToBytes(seedHex) : generateKeyPair().seed;
  const publicKey = getPublicKey(seed);
  return {
    seedHex: bytesToHex(seed),
    publicKeyHex: bytesToHex(publicKey),
    fingerprint: computeFingerprint(publicKey),
    signer,
  };
}

let sessionKey: AuditSigningKey | null = null;

/** One keypair per app session; never persisted and never sent to a service. */
export function getSessionAuditKey(): AuditSigningKey {
  if (!sessionKey) sessionKey = createAuditSigningKey();
  return sessionKey;
}

/** Reset the session key (tests / explicit user action). */
export function resetSessionAuditKey(): void {
  sessionKey = null;
}

/** Canonical bytes covered by the Ed25519 signature (signature field excluded). */
export function auditSignaturePayload(envelope: AuditChainEnvelope): Uint8Array {
  return utf8Bytes(stableStringify({
    schema: envelope.schema,
    algorithm: envelope.algorithm,
    records: envelope.records,
    ...(envelope.tailFingerprint ? { tailFingerprint: envelope.tailFingerprint } : {}),
  }));
}

/** Seal a result chain with the session key. */
export function signAuditChain(
  records: readonly ResultRecord[],
  key: AuditSigningKey = getSessionAuditKey(),
): AuditChainEnvelope {
  const snapshot = [...records];
  const envelope: AuditChainEnvelope = {
    schema: 'ergalics.audit-chain/1',
    algorithm: FINGERPRINT_ALGORITHM,
    records: snapshot,
    ...(tailFingerprint(snapshot) ? { tailFingerprint: tailFingerprint(snapshot) } : {}),
  };
  const signature = ed25519Sign(auditSignaturePayload(envelope), hexToBytes(key.seedHex));
  return {
    ...envelope,
    signature: {
      alg: 'ed25519',
      sig: bytesToHex(signature),
      pub: key.publicKeyHex,
      fingerprint: key.fingerprint,
      signer: key.signer,
      signedAt: new Date().toISOString(),
    },
  };
}

export interface AuditEnvelopeVerification extends AuditChainVerification {
  /** Signature structure, embedded-key fingerprint and Ed25519 check. */
  signature: {
    ok: boolean;
    reason?: 'missing' | 'malformed' | 'fingerprint-mismatch' | 'invalid' | 'tail-mismatch';
    fingerprint?: string;
    signer?: string;
  };
}

/** Read-only verification: chain integrity, chain tail and Ed25519 signature. */
export function verifyAuditEnvelope(envelope: AuditChainEnvelope): AuditEnvelopeVerification {
  const chain = verifyAuditChain(envelope.records);
  const signature: AuditEnvelopeVerification['signature'] = { ok: false };
  const sig = envelope.signature;

  if (!sig || sig.alg !== 'ed25519' || typeof sig.sig !== 'string' || typeof sig.pub !== 'string') {
    return { ...chain, signature: { ...signature, reason: 'missing' } };
  }
  let publicKey: Uint8Array;
  try {
    publicKey = hexToBytes(sig.pub);
    if (publicKey.length !== 32) throw new Error('public key length');
  } catch {
    return { ...chain, signature: { ...signature, reason: 'malformed' } };
  }
  if (computeFingerprint(publicKey) !== sig.fingerprint) {
    return {
      ...chain,
      signature: { ok: false, reason: 'fingerprint-mismatch', fingerprint: sig.fingerprint, signer: sig.signer },
    };
  }
  if (envelope.tailFingerprint !== tailFingerprint(envelope.records)) {
    return {
      ...chain,
      signature: { ok: false, reason: 'tail-mismatch', fingerprint: sig.fingerprint, signer: sig.signer },
    };
  }
  let ok = false;
  try {
    ok = ed25519Verify(auditSignaturePayload(envelope), hexToBytes(sig.sig), publicKey);
  } catch {
    ok = false;
  }
  return {
    ...chain,
    signature: {
      ok,
      ...(ok ? {} : { reason: 'invalid' as const }),
      fingerprint: sig.fingerprint,
      signer: sig.signer,
    },
  };
}

/** Parse a packaged `audit-chain.json` defensively. */
export function parseAuditEnvelope(text: string): AuditChainEnvelope | null {
  try {
    const parsed = JSON.parse(text) as AuditChainEnvelope;
    if (parsed?.schema !== 'ergalics.audit-chain/1' || !Array.isArray(parsed.records)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function auditEnvelopeText(envelope: AuditChainEnvelope): string {
  return `${JSON.stringify(envelope, null, 2)}\n`;
}
