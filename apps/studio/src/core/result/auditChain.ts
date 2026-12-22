// ==========================================================================
// Ergalics Studio — verifiable ResultRecord audit chain (v2.5 R2.1)
//
// A record fingerprint is SHA-256 over the canonical JSON of its auditable
// fields (parameters, inputs, outputs, seed, environment, lineage). Unlike the
// legacy stable-serialized string, it is fixed-width and cryptographically
// bound. Each child also carries its parent's fingerprint, so a record chain
// becomes a Merkle-style chain: changing one old record breaks every link
// below it, and the verifier reports the exact broken edge.
//
// Legacy records are never rewritten. They either keep their old canonical
// string in `legacyFingerprint`, or carry no fingerprint at all (pre-v2.5)
// and are reported as unverifiable rather than forged.
// ==========================================================================

import { canonicalJSON } from './canonical';
import { sha256Hex } from './hash';
import type { ResultRecord } from './types';

export const FINGERPRINT_ALGORITHM = 'sha256' as const;
export const FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/;

/** Deterministic payload; excludes non-semantic ids/timestamps and the fingerprint itself. */
export function fingerprintPayload(record: ResultRecord): Record<string, unknown> {
  return {
    schema: 'ergalics.result-fingerprint/1',
    pluginId: record.pluginId,
    pluginVersion: record.pluginVersion,
    ...(record.kernelVersion ? { kernelVersion: record.kernelVersion } : {}),
    input: record.input,
    params: record.params,
    ...(record.seed !== undefined ? { seed: record.seed } : {}),
    environment: {
      appVersion: record.environment.appVersion,
      locale: record.environment.locale,
      backend: record.environment.backend,
    },
    metrics: record.metrics.map((metric) => ({
      key: metric.key,
      value: metric.value,
      ...(metric.unit ? { unit: metric.unit } : {}),
      ...(metric.methodology ? { methodology: metric.methodology } : {}),
    })),
    artifacts: record.artifacts.map((artifact) => ({
      kind: artifact.kind,
      name: artifact.name,
      hash: artifact.hash,
      ...(artifact.dpi !== undefined ? { dpi: artifact.dpi } : {}),
    })),
    ...(record.parentResultId ? { parentResultId: record.parentResultId } : {}),
    ...(record.parentFingerprint ? { parentFingerprint: record.parentFingerprint } : {}),
    ...(record.benchmarks ? { benchmarks: record.benchmarks } : {}),
  };
}

/** SHA-256 hex of the canonical auditable payload. */
export function calculateFingerprint(record: ResultRecord): string {
  return sha256Hex(new TextEncoder().encode(canonicalJSON(fingerprintPayload(record))));
}

/** The v2.4 stable serialized string, retained only for legacy comparison. */
export function legacyFingerprintPayload(record: ResultRecord): Record<string, unknown> {
  return {
    pluginId: record.pluginId,
    params: record.params,
    input: record.input,
    seed: record.seed,
    metrics: record.metrics.map((m) => ({ key: m.key, value: m.value })),
  };
}

export function legacyFingerprint(record: ResultRecord): string {
  return canonicalJSON(legacyFingerprintPayload(record));
}

export function isSha256Fingerprint(value: unknown): value is string {
  return typeof value === 'string' && FINGERPRINT_PATTERN.test(value);
}

/** True when the record was minted with the v2.5 SHA-256 fingerprint format. */
export function hasModernFingerprint(record: ResultRecord): boolean {
  return isSha256Fingerprint(record.fingerprint);
}

export interface AuditChainIssue {
  resultId: string;
  reason: 'fingerprint-mismatch' | 'parent-missing' | 'parent-mismatch' | 'legacy-record';
  message: string;
  expected?: string;
  actual?: string;
  parentResultId?: string;
}

export interface AuditChainVerification {
  ok: boolean;
  /** Number of records with a verified SHA-256 fingerprint. */
  verified: number;
  /** Legacy records are readable but cannot be cryptographically verified. */
  legacy: string[];
  issues: AuditChainIssue[];
  /** First broken record id, in traversal order; undefined when the chain holds. */
  brokenAt?: string;
}

/**
 * Verify every modern record's self-fingerprint and parent link.
 *
 * Verification is read-only and independent of the host: callers supply both
 * the records and their stored fingerprints. No global registry is consulted,
 * so an imported package can be checked in a clean browser instance.
 */
export function verifyAuditChain(records: readonly ResultRecord[]): AuditChainVerification {
  const byId = new Map(records.map((record) => [record.resultId, record]));
  const issues: AuditChainIssue[] = [];
  const legacy: string[] = [];
  let verified = 0;
  let brokenAt: string | undefined;

  const addIssue = (issue: AuditChainIssue): void => {
    issues.push(issue);
    brokenAt ??= issue.resultId;
  };

  for (const record of records) {
    if (!hasModernFingerprint(record)) {
      legacy.push(record.resultId);
      addIssue({
        resultId: record.resultId,
        reason: 'legacy-record',
        message: `Result ${record.resultId} predates SHA-256 fingerprints; kept for compatibility but not cryptographically verifiable.`,
      });
      continue;
    }

    const expected = calculateFingerprint(record);
    if (expected !== record.fingerprint) {
      addIssue({
        resultId: record.resultId,
        reason: 'fingerprint-mismatch',
        message: `Result ${record.resultId} content does not match its stored fingerprint (tampered parameter, output or seed).`,
        expected,
        actual: record.fingerprint,
      });
      continue;
    }

    if (record.parentResultId) {
      const parent = byId.get(record.parentResultId);
      if (!parent) {
        addIssue({
          resultId: record.resultId,
          reason: 'parent-missing',
          message: `Result ${record.resultId} points at a missing parent ${record.parentResultId}.`,
          parentResultId: record.parentResultId,
        });
        continue;
      }
      if (!hasModernFingerprint(parent)) {
        addIssue({
          resultId: record.resultId,
          reason: 'parent-mismatch',
          message: `Parent ${parent.resultId} has no SHA-256 fingerprint; the chain cannot be verified.`,
          expected: record.parentFingerprint,
          actual: parent.fingerprint,
          parentResultId: parent.resultId,
        });
        continue;
      }
      // Compare against the recomputed fingerprint, not the parent's stored
      // claim: a forged parent with an unchanged self-fingerprint must still
      // break the child link.
      const parentActual = calculateFingerprint(parent);
      if (record.parentFingerprint !== parentActual) {
        addIssue({
          resultId: record.resultId,
          reason: 'parent-mismatch',
          message: `Result ${record.resultId} records a parent fingerprint that does not match ${parent.resultId}.`,
          expected: parentActual,
          actual: record.parentFingerprint,
          parentResultId: parent.resultId,
        });
        continue;
      }
    }
    verified += 1;
  }

  return { ok: issues.length === 0, verified, legacy, issues, ...(brokenAt ? { brokenAt } : {}) };
}

/** Portable representation stored in audit-enabled supplement/`.ergalics` packages. */
export interface AuditChainEnvelope {
  schema: 'ergalics.audit-chain/1';
  algorithm: 'sha256';
  records: ResultRecord[];
  tailFingerprint?: string;
  signature?: {
    alg: 'ed25519';
    sig: string;
    pub: string;
    fingerprint: string;
    signer: string;
    signedAt: string;
  };
}

export function tailFingerprint(records: readonly ResultRecord[]): string | undefined {
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const fingerprint = records[i]?.fingerprint;
    if (isSha256Fingerprint(fingerprint)) return fingerprint;
  }
  return undefined;
}
