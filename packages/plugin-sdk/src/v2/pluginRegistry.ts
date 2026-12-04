// ==========================================================================
// V2 / R4.2 — open tool registry for third-party extensions.
//
// The built-in plugin pack remains the default source of tools; this module
// gives *external* packages a declarative registration path for solver
// kernels, post-processing modules and ordinary tools. It deliberately does
// not touch the runtime plugin store: a descriptor only becomes active once
// the host validates it (see ./validatePlugin.ts) and loads the entry.
//
// Version compatibility follows a pragmatic semver subset: the host API
// version and the descriptor API version must share the same major, and the
// descriptor minor may not be newer than the host minor unless the host
// declares `allowNewerMinor`.
// ==========================================================================

import type { PluginManifest } from '../types/plugin';

/** Execution policy copied from PluginManifest.sandbox. */
export type ToolSandboxMode = 'isolated' | 'trusted';

/** Tool kind. `tool` is the default general-purpose surface. */
export type ToolKind = 'solver' | 'postprocess' | 'tool';

/** Trusted publisher key fingerprint (may come from plugin-signing). */
export interface TrustedToolKey {
  fingerprint: string;
  allowTrustedMode?: boolean;
}

/** Host-side contract handed to createToolRegistry(). */
export interface ToolRegistryHost {
  /** Host plugin-API version, e.g. "1.4.0". */
  apiVersion: string;
  /** Publisher fingerprints allowed to run in `trusted` mode. */
  trustedKeys?: readonly TrustedToolKey[];
  /** Allow descriptors with a newer minor than the host (default false). */
  allowNewerMinor?: boolean;
}

/** Declarative descriptor for one third-party extension. */
export interface ThirdPartyToolDescriptor {
  /** Namespaced id: `vendor.name`. */
  id: string;
  name: string;
  version: string;
  /** Required host API version, e.g. "1.2.0". */
  apiVersion: string;
  kind: ToolKind;
  /** Package-relative entry path or bundled symbol id. */
  entry: string;
  /** Optional capability tags used for discovery. */
  capabilities?: readonly string[];
  sandbox: ToolSandboxMode;
  /** Optional signature metadata; trusted mode requires a trusted key. */
  signature?: {
    ok: boolean;
    fingerprint?: string;
  };
  /** Optional full manifest (kept verbatim for the runtime store). */
  manifest?: PluginManifest;
}

export interface ToolCompatibility {
  compatible: boolean;
  reason: string;
  /** Parsed semantic versions when both parse cleanly. */
  host: { major: number; minor: number; patch: number } | null;
  tool: { major: number; minor: number; patch: number } | null;
}

/** Parse "1.2.3" (optional leading "v"); returns null when malformed. */
export function parseToolVersion(version: string): { major: number; minor: number; patch: number } | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isInteger(major) || !Number.isInteger(minor) || !Number.isInteger(patch)) return null;
  return { major, minor, patch };
}

/** ToolRegistry record (descriptor + registration bookkeeping). */
export interface ToolRegistryRecord {
  descriptor: ThirdPartyToolDescriptor;
  registeredAt: string;
  compatibility: ToolCompatibility;
}

/** Errors thrown by the registry. */
export class ToolRegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolRegistryError';
  }
}

/**
 * Compare descriptor apiVersion against the host version:
 * same major, and descriptor minor <= host minor (unless allowNewerMinor).
 */
export function checkToolCompatibility(
  hostVersion: string,
  descriptorVersion: string,
  options: { allowNewerMinor?: boolean } = {},
): ToolCompatibility {
  const host = parseToolVersion(hostVersion);
  const tool = parseToolVersion(descriptorVersion);
  if (!host || !tool) {
    return {
      compatible: false,
      reason: `invalid semantic version: host=${hostVersion} tool=${descriptorVersion}`,
      host,
      tool,
    };
  }
  if (host.major !== tool.major) {
    return {
      compatible: false,
      reason: `major version mismatch: host=${host.major} tool=${tool.major}`,
      host,
      tool,
    };
  }
  if (!options.allowNewerMinor && tool.minor > host.minor) {
    return {
      compatible: false,
      reason: `tool minor ${tool.minor} is newer than host minor ${host.minor}`,
      host,
      tool,
    };
  }
  return { compatible: true, reason: 'compatible', host, tool };
}

function isNamespacedId(id: string): boolean {
  return /^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9_-]*$/.test(id);
}

function assertDescriptorShape(descriptor: ThirdPartyToolDescriptor): void {
  if (!isNamespacedId(descriptor.id)) {
    throw new ToolRegistryError(`tool id "${descriptor.id}" must be namespaced as vendor.name`);
  }
  if (typeof descriptor.name !== 'string' || descriptor.name.trim().length === 0) {
    throw new ToolRegistryError(`tool "${descriptor.id}" is missing a display name`);
  }
  if (descriptor.kind !== 'solver' && descriptor.kind !== 'postprocess' && descriptor.kind !== 'tool') {
    throw new ToolRegistryError(`tool "${descriptor.id}" has an unknown kind "${String(descriptor.kind)}"`);
  }
  if (typeof descriptor.entry !== 'string' || descriptor.entry.trim().length === 0) {
    throw new ToolRegistryError(`tool "${descriptor.id}" is missing an entry`);
  }
  if (descriptor.sandbox !== 'isolated' && descriptor.sandbox !== 'trusted') {
    throw new ToolRegistryError(`tool "${descriptor.id}" must declare sandbox 'isolated' or 'trusted'`);
  }
}

/** Registry of third-party descriptors. Registration is fail-closed. */
export class ToolRegistry {
  private readonly records = new Map<string, ToolRegistryRecord>();

  constructor(private readonly host: ToolRegistryHost) {}

  /** Register a descriptor; rejects duplicates and incompatible versions. */
  register(descriptor: ThirdPartyToolDescriptor, options: { registeredAt?: string } = {}): ToolRegistryRecord {
    assertDescriptorShape(descriptor);
    if (this.records.has(descriptor.id)) {
      throw new ToolRegistryError(`tool "${descriptor.id}" is already registered`);
    }
    const compatibility = checkToolCompatibility(
      this.host.apiVersion,
      descriptor.apiVersion,
      { allowNewerMinor: this.host.allowNewerMinor },
    );
    if (!compatibility.compatible) {
      throw new ToolRegistryError(`tool "${descriptor.id}" is incompatible: ${compatibility.reason}`);
    }
    if (!trustedToolModeAllowed(descriptor, this.host)) {
      throw new ToolRegistryError(`tool "${descriptor.id}" is not allowed to run in trusted mode`);
    }
    const record: ToolRegistryRecord = {
      descriptor,
      registeredAt: options.registeredAt ?? new Date().toISOString(),
      compatibility,
    };
    this.records.set(descriptor.id, record);
    return record;
  }

  /** Remove a descriptor. Returns true when it existed. */
  unregister(id: string): boolean {
    return this.records.delete(id);
  }

  get(id: string): ToolRegistryRecord | undefined {
    return this.records.get(id);
  }

  list(): ToolRegistryRecord[] {
    return [...this.records.values()].sort((a, b) => a.descriptor.id.localeCompare(b.descriptor.id));
  }

  /** All registered tools that declare the given capability tag. */
  findByCapability(capability: string): ToolRegistryRecord[] {
    return this.list().filter((record) => record.descriptor.capabilities?.includes(capability));
  }

  /** Compatibility of one descriptor against this host (no registration). */
  checkCompatibility(descriptor: Pick<ThirdPartyToolDescriptor, 'apiVersion'>): ToolCompatibility {
    return checkToolCompatibility(this.host.apiVersion, descriptor.apiVersion, {
      allowNewerMinor: this.host.allowNewerMinor,
    });
  }

  /** Host contract the registry was created with. */
  hostInfo(): ToolRegistryHost {
    return this.host;
  }
}

/** Trusted-mode gate: signature must be valid and its key must allow it. */
export function trustedToolModeAllowed(
  descriptor: Pick<ThirdPartyToolDescriptor, 'sandbox' | 'signature'>,
  host: ToolRegistryHost,
): boolean {
  if (descriptor.sandbox !== 'trusted') return true;
  const trustedKeys = host.trustedKeys ?? [];
  if (!descriptor.signature?.ok) return false;
  const fingerprint = descriptor.signature.fingerprint;
  if (!fingerprint) return false;
  const key = trustedKeys.find((candidate) => candidate.fingerprint === fingerprint);
  return key ? key.allowTrustedMode !== false : false;
}

/** Create a registry bound to one host. */
export function createToolRegistry(host: ToolRegistryHost): ToolRegistry {
  return new ToolRegistry(host);
}

/** Declarative constructor for a custom solver-kernel extension. */
export function declareSolverKernel(
  input: Omit<ThirdPartyToolDescriptor, 'kind'> & { kind?: 'solver' },
): ThirdPartyToolDescriptor {
  return { ...input, kind: 'solver' };
}

/** Declarative constructor for a custom post-processing module. */
export function declarePostProcessor(
  input: Omit<ThirdPartyToolDescriptor, 'kind'> & { kind?: 'postprocess' },
): ThirdPartyToolDescriptor {
  return { ...input, kind: 'postprocess' };
}

/** Declarative constructor for an ordinary tool. */
export function declareTool(
  input: Omit<ThirdPartyToolDescriptor, 'kind'> & { kind?: 'tool' },
): ThirdPartyToolDescriptor {
  return { ...input, kind: 'tool' };
}
