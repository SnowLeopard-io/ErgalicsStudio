// ==========================================================================
// V2 / R4.2 — third-party tool registry and plugin validation contract.
//
// Covered:
//   1. registration / duplicate rejection / capability discovery,
//   2. semantic API-version compatibility (major / minor policy),
//   3. trusted-sandbox policy (unsigned and non-trusted keys are rejected),
//   4. manifest validation (namespace, semver, formats, domains),
//   5. PluginRegistryEntry adaptation for the existing runtime store.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import {
  checkToolCompatibility,
  createToolRegistry,
  declarePostProcessor,
  declareSolverKernel,
  declareTool,
  ToolRegistryError,
} from '@ergalics/plugin-sdk/v2/pluginRegistry';
import {
  toPluginRegistryEntry,
  validateThirdPartyPlugin,
} from '@ergalics/plugin-sdk/v2/validatePlugin';
import type { Domain, PluginManifest } from '@ergalics/plugin-sdk/types';
import type { ToolRegistryHost } from '@ergalics/plugin-sdk/v2/pluginRegistry';

const HOST: ToolRegistryHost = {
  apiVersion: '1.4.0',
  trustedKeys: [{ fingerprint: 'trusted-key-1', allowTrustedMode: true }],
};

const solver = declareSolverKernel({
  id: 'vendor.kernel',
  name: 'Vendor kernel',
  version: '1.0.0',
  apiVersion: '1.3.0',
  entry: 'dist/kernel.js',
  capabilities: ['solve-3d', 'mesh-tet'],
  sandbox: 'isolated',
});

const post = declarePostProcessor({
  id: 'vendor.post',
  name: 'Vendor post',
  version: '1.0.0',
  apiVersion: '1.4.0',
  entry: 'dist/post.js',
  capabilities: ['stress-report'],
  sandbox: 'isolated',
});

const tool = declareTool({
  id: 'vendor.tool',
  name: 'Vendor tool',
  version: '1.0.0',
  apiVersion: '1.4.0',
  entry: 'dist/tool.js',
  sandbox: 'isolated',
});

function makeManifest(overrides: Partial<PluginManifest> = {}): PluginManifest {
  return {
    id: 'vendor.plugin',
    name: 'Vendor plugin',
    version: '1.0.0',
    author: 'Vendor',
    description: 'Third-party plugin',
    entry: 'dist/index.js',
    ...overrides,
  };
}

describe('v2 tool registry', () => {
  it('registers tools, rejects duplicates and finds by capability', () => {
    const registry = createToolRegistry(HOST);
    registry.register(solver);
    registry.register(post);
    registry.register(tool);
    expect(registry.get('vendor.kernel')?.descriptor.name).toBe('Vendor kernel');
    expect(() => registry.register(solver)).toThrow(ToolRegistryError);
    expect(registry.list().map((record) => record.descriptor.id)).toEqual([
      'vendor.kernel',
      'vendor.post',
      'vendor.tool',
    ]);
    expect(registry.findByCapability('solve-3d').map((record) => record.descriptor.id)).toEqual(['vendor.kernel']);
    expect(registry.findByCapability('stress-report').map((record) => record.descriptor.id)).toEqual(['vendor.post']);
    expect(registry.unregister('vendor.tool')).toBe(true);
    expect(registry.get('vendor.tool')).toBeUndefined();
  });

  it('enforces semantic version compatibility', () => {
    const registry = createToolRegistry(HOST);
    expect(() => registry.register(solver)).not.toThrow();
    const olderMajor = { ...solver, id: 'vendor.old', apiVersion: '2.0.0' };
    expect(() => registry.register(olderMajor)).toThrow(/major version mismatch/);
    const newerMinor = { ...solver, id: 'vendor.new', apiVersion: '1.5.0' };
    expect(() => registry.register(newerMinor)).toThrow(/newer than host minor/);
    expect(checkToolCompatibility('1.4.0', '1.5.0', { allowNewerMinor: true }).compatible).toBe(true);
    expect(checkToolCompatibility('1.4.0', 'not-semver').compatible).toBe(false);
  });

  it('rejects malformed ids and sandbox declarations', () => {
    const registry = createToolRegistry(HOST);
    const badId = { ...tool, id: 'nonspaced' };
    expect(() => registry.register(badId)).toThrow(/namespaced/);
    const badSandbox = { ...tool, id: 'vendor.bad', sandbox: 'trusted' as const, signature: undefined };
    expect(() => registry.register(badSandbox)).toThrow(/trusted key|signature|not allowed/);
  });
});

describe('v2 third-party plugin validation', () => {
  it('accepts a well-formed isolated plugin', () => {
    const registry = createToolRegistry(HOST);
    registry.register(solver);
    const result = validateThirdPartyPlugin(makeManifest(), registry, HOST, { signatureOk: true });
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it('rejects a non-namespaced id and missing manifest fields', () => {
    const registry = createToolRegistry(HOST);
    const result = validateThirdPartyPlugin(
      makeManifest({ id: 'plugin' } as PluginManifest),
      registry,
      HOST,
    );
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.code === 'id-namespace')).toBe(true);
    const missing = validateThirdPartyPlugin(
      makeManifest({ description: '' } as PluginManifest),
      registry,
      HOST,
    );
    expect(missing.ok).toBe(false);
    expect(missing.issues.some((issue) => issue.code === 'manifest-field')).toBe(true);
  });

  it('rejects trusted sandbox without a trusted key', () => {
    const registry = createToolRegistry(HOST);
    const unsigned = validateThirdPartyPlugin(makeManifest({ sandbox: 'trusted' }), registry, HOST);
    expect(unsigned.ok).toBe(false);
    expect(unsigned.issues.some((issue) => issue.code === 'sandbox-trusted-unsigned')).toBe(true);

    const notAllowed = validateThirdPartyPlugin(
      makeManifest({ sandbox: 'trusted' }),
      registry,
      { ...HOST, trustedKeys: [{ fingerprint: 'trusted-key-1', allowTrustedMode: false }] },
      {
        signatureOk: true,
        descriptor: { ...tool, sandbox: 'trusted', signature: { ok: true, fingerprint: 'trusted-key-1' } },
      },
    );
    expect(notAllowed.ok).toBe(false);
    expect(notAllowed.issues.some((issue) => issue.code === 'sandbox-trusted-key')).toBe(true);
  });

  it('validates formats, domains and data schema shape', () => {
    const registry = createToolRegistry(HOST);
    const result = validateThirdPartyPlugin(
      makeManifest({
        formats: [{ extension: 'xyz', mimeTypes: [] }],
        domains: ['research' as Domain, 'unknown' as Domain],
        dataSchema: null as never,
      }),
      registry,
      HOST,
    );
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.code === 'format-extension')).toBe(true);
    expect(result.issues.some((issue) => issue.code === 'format-mime')).toBe(true);
    expect(result.issues.some((issue) => issue.code === 'domain-unknown')).toBe(true);
    expect(result.issues.some((issue) => issue.code === 'data-schema-shape')).toBe(true);
  });

  it('adapts a descriptor to the runtime registry entry', () => {
    const entry = toPluginRegistryEntry({
      ...tool,
      manifest: makeManifest({ id: 'vendor.plugin', formats: [{ extension: '.xyz', mimeTypes: ['chemical/x-xyz'] }] }),
    });
    expect(entry.id).toBe('vendor.tool');
    expect(entry.loaded).toBe(false);
    expect(entry.active).toBe(false);
    expect(entry.formats).toHaveLength(1);
    expect(entry.plugin).toBeNull();
  });
});
