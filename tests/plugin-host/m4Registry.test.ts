import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import type { PluginManifest } from '@ergalics/plugin-sdk/types';
import { signPackage } from '@ergalics/plugin-signing';
import { addTrustedKey, removeTrustedKey } from '@/core/plugin-signing';
import { buildDemoPackage } from '@ergalics/plugins/demo-packages';
import {
  PackageRegistry,
  parseSemver,
  compareSemver,
  satisfiesRange,
  resolveDependencies,
  checkUpdates,
  type RegistryEntry,
} from '@/core/plugin-host/registry';
import {
  reviewManifest,
  reviewSubmission,
  admitSubmission,
} from '@/core/plugin-host/submission';
import {
  isolationPolicyFor,
  assertThirdPartyIsolation,
  buildOpaqueSandboxDocument,
  OPAQUE_ORIGIN_API_ALLOWLIST,
} from '@/core/plugin-host/isolation';

function makeManifest(id: string, version: string, extra: Partial<PluginManifest> = {}): PluginManifest {
  return {
    id,
    name: id,
    version,
    author: 'Test',
    description: 'test plugin',
    entry: 'dist/index.js',
    license: 'MIT',
    ...extra,
  };
}

function entry(manifest: PluginManifest, overrides: Partial<RegistryEntry> = {}): RegistryEntry {
  return { manifest, reviewStatus: 'approved', ...overrides };
}

const DEMO_SEED = 'e9c1c6182d7f078904a950489567f734bfbcdd240ef78427767185751d583935';
const TRUSTED_DEMO_KEY = signPackage(
  { id: 'x.y', name: 'x', version: '1.0.0', author: 'a', description: 'd', entry: 'e.js', license: 'MIT' },
  new Uint8Array(),
  { seedHex: DEMO_SEED, signer: 'Test Community' },
);
const trustedKeyFingerprints = [TRUSTED_DEMO_KEY.fingerprint];

beforeAll(async () => {
  await addTrustedKey({
    fingerprint: TRUSTED_DEMO_KEY.fingerprint,
    publicKey: TRUSTED_DEMO_KEY.pub!,
    label: 'Test Community',
  });
});

afterAll(() => {
  void removeTrustedKey(TRUSTED_DEMO_KEY.fingerprint);
});

function makeSignedCspkg(manifest: PluginManifest, entrySrc: string): ArrayBuffer {
  const entryBytes = strToU8(entrySrc);
  const signedManifest = {
    ...manifest,
    signature: signPackage(manifest, entryBytes, {
      seedHex: DEMO_SEED,
      signer: 'Test Community',
    }),
  };
  const zipped = zipSync({
    'manifest.json': strToU8(JSON.stringify(signedManifest)),
    [manifest.entry]: entryBytes,
  });
  return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
}

describe('M4 / #10 — semver and package registry', () => {
  it('parses and compares semver including prerelease precedence', () => {
    expect(parseSemver('1.2.3-rc.1')).toEqual({ major: 1, minor: 2, patch: 3, prerelease: 'rc.1' });
    expect(parseSemver('v1.2.3')).toBeNull();
    expect(compareSemver('1.2.3', '1.2.10')).toBeLessThan(0);
    expect(compareSemver('2.0.0', '1.99.99')).toBeGreaterThan(0);
    expect(compareSemver('1.2.3-rc.1', '1.2.3')).toBeLessThan(0);
    expect(compareSemver('1.0.0-alpha.2', '1.0.0-alpha.10')).toBeLessThan(0);
  });

  it('evaluates semver ranges (caret, tilde, comparators, wildcards)', () => {
    expect(satisfiesRange('1.5.2', '^1.2.3')).toBe(true);
    expect(satisfiesRange('2.0.0', '^1.2.3')).toBe(false);
    expect(satisfiesRange('0.2.9', '^0.2.3')).toBe(true);
    expect(satisfiesRange('0.3.0', '^0.2.3')).toBe(false);
    expect(satisfiesRange('1.2.9', '~1.2.3')).toBe(true);
    expect(satisfiesRange('1.3.0', '~1.2.3')).toBe(false);
    expect(satisfiesRange('1.8.0', '>=1.2.0 <2.0.0')).toBe(true);
    expect(satisfiesRange('2.0.0', '>=1.2.0 <2.0.0')).toBe(false);
    expect(satisfiesRange('1.9.9', '1.x')).toBe(true);
    expect(satisfiesRange('2.0.0', '1.x')).toBe(false);
    expect(satisfiesRange('3.0.0', '*')).toBe(true);
    expect(satisfiesRange('bad', '*')).toBe(false);
  });

  it('queries by id, category, tier and search, and resolves latest matching version', () => {
    const reg = new PackageRegistry();
    reg.add(entry(makeManifest('org.a', '1.0.0'), { reviewStatus: 'rejected' }));
    reg.add(entry(makeManifest('org.a', '1.2.0'), { manifest: makeManifest('org.a', '1.2.0', { category: 'scientific' }) }));
    reg.add(entry(makeManifest('org.a', '2.0.0'), { manifest: makeManifest('org.a', '2.0.0', { category: 'scientific' }), reviewStatus: 'pending' }));
    reg.add(entry(makeManifest('org.b', '0.5.0', { category: 'utility', research: { tier: 'demonstration' } })));
    expect(reg.versions('org.a')).toEqual(['2.0.0', '1.2.0', '1.0.0']);
    expect(reg.latest('org.a')?.manifest.version).toBe('1.2.0');
    expect(reg.resolve('org.a', '^1.0.0')?.manifest.version).toBe('1.2.0');
    expect(reg.query().map((e) => e.manifest.id)).toEqual(['org.a', 'org.b']);
    expect(reg.query({ id: 'org.a' }).map((e) => e.manifest.version)).toEqual(['1.2.0']);
    expect(reg.query({ includeUnreviewed: true }).find((e) => e.manifest.id === 'org.a')?.manifest.version).toBe('2.0.0');
    expect(reg.query({ tier: 'demonstration' }).map((e) => e.manifest.id)).toEqual(['org.b']);
    expect(reg.query({ search: 'test plugin' }).length).toBe(2);
  });

  it('resolves transitive dependencies and reports missing / range / cycle / peer conflicts', () => {
    const reg = new PackageRegistry();
    reg.add(entry(makeManifest('org.core', '1.4.0')));
    reg.add(entry(makeManifest('org.helper', '2.1.0', { dependencies: { 'org.core': '^1.0.0' } })));
    const root = entry(makeManifest('org.app', '1.0.0', {
      dependencies: { 'org.helper': '^2.0.0' },
      peerDependencies: { 'org.core': '>=1.3.0' },
    }));
    const ok = resolveDependencies(root, reg);
    expect(ok.ok).toBe(true);
    expect([...ok.resolved.keys()].sort()).toEqual(['org.app', 'org.core', 'org.helper']);

    const missing = resolveDependencies(entry(makeManifest('org.x', '1.0.0', { dependencies: { 'org.nope': '^1.0.0' } })), reg);
    expect(missing.conflicts.some((c) => c.kind === 'missing')).toBe(true);

    const badRange = resolveDependencies(entry(makeManifest('org.y', '1.0.0', { dependencies: { 'org.core': '^2.0.0' } })), reg);
    expect(badRange.conflicts.some((c) => c.kind === 'range')).toBe(true);

    const peer = resolveDependencies(
      entry(makeManifest('org.z', '1.0.0'), { peerDependencies: { 'org.core': '<1.0.0' } }),
      reg,
    );
    expect(peer.conflicts.some((c) => (c.kind === 'peer' || c.kind === 'range') && c.detail.includes('org.z'))).toBe(true);

    reg.add(entry(makeManifest('org.cycA', '1.0.0', { dependencies: { 'org.cycB': '1.0.0' } })));
    reg.add(entry(makeManifest('org.cycB', '1.0.0', { dependencies: { 'org.cycA': '1.0.0' } })));
    const cyc = resolveDependencies(reg.latest('org.cycA')!, reg);
    expect(cyc.conflicts.some((c) => c.kind === 'cycle')).toBe(true);
  });

  it('detects newer registry versions for installed packages', () => {
    const reg = new PackageRegistry();
    reg.add(entry(makeManifest('org.a', '1.0.0')));
    reg.add(entry(makeManifest('org.a', '1.5.0')));
    reg.add(entry(makeManifest('org.b', '2.0.0')));
    const updates = checkUpdates([{ id: 'org.a', version: '1.2.0' }, { id: 'org.b', version: '2.0.0' }], reg);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ id: 'org.a', installedVersion: '1.2.0', latestVersion: '1.5.0' });
  });
});

describe('M4 / #11 — submission, review and admission', () => {
  it('reviews a signed, compliant .cspkg and admits it to the registry', async () => {
    const reg = new PackageRegistry();
    const manifest = makeManifest('community.clean', '1.0.0', {
      sandbox: 'isolated',
      research: { tier: 'quasi-research', reproducible: true, benchmarks: ['unit-test'] },
    });
    const buffer = makeSignedCspkg(manifest, 'var api = window.__ERGALICS_API__;');
    const sub = await reviewSubmission(buffer, reg);
    expect(sub.ok, sub.errors.join('; ')).toBe(true);
    expect(sub.signature.ok).toBe(true);
    const admitted = admitSubmission(sub, reg);
    expect(reg.latest('community.clean')?.manifest.version).toBe('1.0.0');
    expect(admitted.packageBytes).toBe(buffer);
  });

  it('rejects unsigned, untiered, tampered and host-storage-accessing submissions', () => {
    const reg = new PackageRegistry();
    const base = makeManifest('community.bad', '1.0.0', { research: { tier: 'research' } });
    const unsigned = reviewManifest(base, { ok: false, reason: 'missing' }, reg);
    expect(unsigned.ok).toBe(false);
    expect(unsigned.errors.some((e) => e.includes('signature'))).toBe(true);

    const untiered = reviewManifest(makeManifest('community.bad', '1.0.0'), { ok: true }, reg);
    expect(untiered.errors.some((e) => e.includes('research.tier'))).toBe(true);

    const storage = reviewManifest(base, { ok: true }, reg, {}, 'const db = indexedDB.open("host");');
    expect(storage.errors.some((e) => e.includes('origin_storage_scan'))).toBe(true);

    const trusted = reviewManifest(
      { ...base, sandbox: 'trusted' },
      { ok: true, fingerprint: 'ed25519:aaaa' },
      reg,
    );
    expect(trusted.errors.some((e) => e.includes('sandbox.isolation'))).toBe(true);
    expect(() => admitSubmission({ ...storage, manifest: base, signature: { ok: true }, entryBytes: new Uint8Array(), buffer: new ArrayBuffer(0) }, reg)).toThrow(/rejected/);
  });

  it('runs the real FR-05 signature gate on the bundled community demo package', async () => {
    const reg = new PackageRegistry();
    const buffer = buildDemoPackage('community.wordcloud');
    const sub = await reviewSubmission(buffer, reg);
    expect(sub.signature.ok).toBe(true);
    expect(sub.manifest.id).toBe('community.wordcloud');
    // Demo package is a community illustration, not a research tool: the review
    // correctly reports its missing tier and license rather than rubber-stamping.
    expect(sub.ok).toBe(false);
    expect(sub.errors.some((e) => e.includes('research.tier'))).toBe(true);
  });
});

describe('M4 / #12 — opaque-origin isolation', () => {
  it('forces opaque-origin for third-party / unsigned packages and gates trusted mode', () => {
    const manifest = makeManifest('community.app', '1.0.0', { sandbox: 'isolated' });
    const policy = isolationPolicyFor(manifest, { ok: false }, { trustedKeyFingerprints });
    expect(policy.mode).toBe('opaque-origin');
    expect(policy.reasons.some((r) => r.includes('IndexedDB'))).toBe(true);

    const trusted = isolationPolicyFor(
      { ...manifest, sandbox: 'trusted' },
      { ok: true, fingerprint: TRUSTED_DEMO_KEY.fingerprint },
      { trustedKeyFingerprints },
    );
    expect(trusted.mode).toBe('trusted');

    expect(() => assertThirdPartyIsolation(
      { ...manifest, sandbox: 'trusted' },
      { ok: false },
      { trustedKeyFingerprints },
    )).toThrow(/isolation gate/);
  });

  it('builds a CSP-locked, eval-free opaque-origin document that escapes script tags', () => {
    const doc = buildOpaqueSandboxDocument('var s = "</script><script>evil()";', 'sbx-1');
    expect(doc).toContain("default-src 'none'");
    expect(doc).toContain("connect-src 'none'");
    expect(doc).toContain('__ergalicsSandbox: "sbx-1"');
    expect(doc).not.toContain('eval(');
    expect(doc).not.toContain('</script><script>evil()');
    expect(doc).toContain('__ERGALICS_API__');
    expect(OPAQUE_ORIGIN_API_ALLOWLIST).not.toContain('indexedDB');
  });
});
