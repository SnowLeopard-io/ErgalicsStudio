// ==========================================================================
// Ergalics Studio — third-party package submission & review pipeline (M4)
//
// submission bytes → parse + signature gate → manifest / dependency / safety
// review → registry entry → install / update. Review is deliberately pure so
// it can run in CI and in the marketplace UI with identical verdicts.
// ==========================================================================

import type { PluginManifest } from '@ergalics/plugin-sdk/types';
import { inspectCspkg } from '../cspkg';
import {
  parseSemver,
  resolveDependencies,
  type PackageRegistry,
  type RegistryEntry,
} from './registry';

export interface ReviewCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface ReviewResult {
  ok: boolean;
  checks: ReviewCheck[];
  errors: string[];
  warnings: string[];
}

export interface SubmissionOptions {
  /** Require a valid signature from a trusted key (default true). */
  requireSignature?: boolean;
  /** Allow `sandbox: "trusted"` only for keys explicitly authorized by the host. */
  trustedSandboxAllowed?: boolean;
}

const FORBIDDEN_HOST_APIS: Array<[RegExp, string]> = [
  [/\bindexedDB\b/, 'direct IndexedDB access (shares the host origin)'],
  [/\blocalStorage\b/, 'direct localStorage access (shares the host origin)'],
  [/\bsessionStorage\b/, 'direct sessionStorage access (shares the host origin)'],
  [/\bdocument\.cookie\b/, 'cookie access'],
  [/\bnavigator\.serviceWorker\b/, 'service worker registration'],
];

/** Pure review of a parsed manifest + signature + optional entry source. */
export function reviewManifest(
  manifest: PluginManifest,
  signature: { ok: boolean; reason?: string; fingerprint?: string; signer?: string },
  registry: PackageRegistry,
  options: SubmissionOptions = {},
  entrySrc = '',
): ReviewResult {
  const checks: ReviewCheck[] = [];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });

  const idOk = /^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)+$/i.test(manifest.id);
  add('manifest.id', idOk, idOk ? manifest.id : `malformed id "${manifest.id}"`);
  const versionOk = parseSemver(manifest.version) !== null;
  add('manifest.version', versionOk, versionOk ? manifest.version : `invalid semver "${manifest.version}"`);
  const fieldsOk = Boolean(manifest.name && manifest.author && manifest.description && manifest.entry && manifest.license);
  add('manifest.required_fields', fieldsOk, fieldsOk ? 'all required fields present' : 'missing name/author/description/entry/license');

  const requireSignature = options.requireSignature ?? true;
  const signatureDetail = signature.ok
    ? `signed by ${signature.signer ?? signature.fingerprint ?? 'trusted key'}`
    : signature.reason === 'tampered'
      ? 'package bytes do not match signature — rejected unconditionally'
      : 'unsigned or untrusted key';
  add('signature', signature.ok || !requireSignature, signatureDetail);

  const tier = manifest.research?.tier;
  add('research.tier', Boolean(tier), tier ? `tier=${tier}` : 'undeclared research tier');
  add('sandbox.isolation', manifest.sandbox !== 'trusted' || Boolean(options.trustedSandboxAllowed),
    manifest.sandbox === 'trusted'
      ? (options.trustedSandboxAllowed ? 'trusted execution authorized for this key' : 'trusted execution not authorized for third-party packages')
      : 'isolated execution');

  const entry = {
    manifest,
    dependencies: manifest.dependencies,
    peerDependencies: undefined,
    signature: { ok: signature.ok, fingerprint: signature.fingerprint, signer: signature.signer },
  };
  const resolution = resolveDependencies(entry, registry);
  add('dependencies', resolution.ok,
    resolution.ok ? 'all dependencies resolved' : resolution.conflicts.map((c) => c.detail).join('; '));

  const violations = FORBIDDEN_HOST_APIS.filter(([re]) => re.test(entrySrc)).map(([, label]) => label);
  add('origin_storage_scan', violations.length === 0,
    violations.length ? `forbidden host-origin API usage: ${violations.join(', ')}` : 'no direct host-origin storage access');

  const errors = checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`);
  const warnings = signature.ok ? [] : ['package is unsigned; requires explicit user trust confirmation'];
  return { ok: errors.length === 0, checks, errors, warnings };
}

export interface SubmissionReview extends ReviewResult {
  manifest: PluginManifest;
  signature: {
    ok: boolean;
    reason?: string;
    fingerprint?: string;
    signer?: string;
  };
  entryBytes: Uint8Array;
  buffer: ArrayBuffer;
}

/** Parse a `.cspkg`, run the FR-05 signature gate and review it for registry admission. */
export async function reviewSubmission(
  buffer: ArrayBuffer,
  registry: PackageRegistry,
  options: SubmissionOptions = {},
): Promise<SubmissionReview> {
  const { manifest, entryBytes, signature } = await inspectCspkg(buffer);
  const review = reviewManifest(
    manifest,
    signature,
    registry,
    options,
    new TextDecoder().decode(entryBytes),
  );
  return { ...review, manifest, signature, entryBytes, buffer };
}

/** Admit a reviewed submission into the registry only when all gates pass. */
export function admitSubmission(
  submission: SubmissionReview,
  registry: PackageRegistry,
  status: RegistryEntry['reviewStatus'] = 'approved',
): RegistryEntry {
  if (!submission.ok) {
    throw new Error(`submission rejected: ${submission.errors.join('; ')}`);
  }
  if (submission.signature.reason === 'tampered') {
    throw new Error('submission rejected: tampered package');
  }
  const entry: RegistryEntry = {
    manifest: submission.manifest,
    dependencies: submission.manifest.dependencies,
    reviewStatus: status,
    signature: {
      ok: submission.signature.ok,
      fingerprint: submission.signature.fingerprint,
      signer: submission.signature.signer,
    },
    publishedAt: Date.now(),
    packageBytes: submission.buffer,
  };
  registry.add(entry);
  return entry;
}
