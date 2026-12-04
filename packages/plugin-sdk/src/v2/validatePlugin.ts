// ==========================================================================
// V2 / R4.2 — fail-closed validation for third-party plugin manifests.
//
// The runtime plugin store already validates its own manifests; this module
// adds the extra policy layer required before a *third-party* descriptor is
// allowed to register: namespaced ids, semantic API compatibility, sandbox
// policy and a minimal shape check for formats / data contracts. It never
// executes code and never mutates the manifest.
// ==========================================================================

import type { PluginManifest, PluginRegistryEntry, SupportedFormat } from '../types/plugin';
import type { Domain } from '../types/domains';
import { parseToolVersion } from './pluginRegistry';
import type {
  ThirdPartyToolDescriptor,
  ToolRegistry,
  ToolRegistryHost,
} from './pluginRegistry';

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  /** Dotted path into the manifest/descriptor, when known. */
  path?: string;
}

export interface ThirdPartyValidationResult {
  ok: boolean;
  issues: ValidationIssue[];
}

/** Ids must be namespaced `vendor.name`; built-ins stay on the short form. */
function isNamespacedId(id: string): boolean {
  return /^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9_-]*$/.test(id);
}

function validateFormats(formats: SupportedFormat[] | undefined, issues: ValidationIssue[]): void {
  for (const format of formats ?? []) {
    if (typeof format.extension !== 'string' || !format.extension.startsWith('.')) {
      issues.push({
        severity: 'error',
        code: 'format-extension',
        message: `format extension "${String(format.extension)}" must start with "."`,
        path: 'formats',
      });
    }
    if (!Array.isArray(format.mimeTypes) || format.mimeTypes.length === 0) {
      issues.push({
        severity: 'error',
        code: 'format-mime',
        message: `format "${String(format.extension)}" must declare at least one MIME type`,
        path: `formats.${String(format.extension)}`,
      });
    }
  }
}

function validateDomains(domains: Domain[] | undefined, issues: ValidationIssue[]): void {
  const valid = new Set<Domain>(['research', 'industrial', 'both']);
  for (const domain of domains ?? []) {
    if (!valid.has(domain)) {
      issues.push({
        severity: 'error',
        code: 'domain-unknown',
        message: `unknown domain "${String(domain)}"`,
        path: 'domains',
      });
    }
  }
}

/**
 * Validate a third-party plugin manifest + descriptor against the host
 * registry contract. `signatureOk` lets the caller supply the outcome of the
 * cryptographic verification (ed25519 lives in plugin-signing).
 */
export function validateThirdPartyPlugin(
  manifest: PluginManifest,
  registry: ToolRegistry,
  host: ToolRegistryHost,
  options: {
    descriptor?: ThirdPartyToolDescriptor;
    signatureOk?: boolean;
  } = {},
): ThirdPartyValidationResult {
  const issues: ValidationIssue[] = [];
  const descriptor = options.descriptor;

  // --- identity ------------------------------------------------------------
  if (!isNamespacedId(manifest.id)) {
    issues.push({
      severity: 'error',
      code: 'id-namespace',
      message: `third-party id "${manifest.id}" must be namespaced as vendor.name`,
      path: 'id',
    });
  }
  for (const field of ['name', 'version', 'author', 'description', 'entry'] as const) {
    if (typeof manifest[field] !== 'string' || manifest[field].length === 0) {
      issues.push({
        severity: 'error',
        code: 'manifest-field',
        message: `manifest field "${field}" must be a non-empty string`,
        path: field,
      });
    }
  }
  if (!parseToolVersion(manifest.version)) {
    issues.push({
      severity: 'error',
      code: 'version-semver',
      message: `manifest version "${manifest.version}" is not semantic (major.minor.patch)`,
      path: 'version',
    });
  }

  // --- api compatibility ---------------------------------------------------
  const apiVersion = descriptor?.apiVersion ?? host.apiVersion;
  if (!parseToolVersion(apiVersion)) {
    issues.push({
      severity: 'error',
      code: 'api-version-semver',
      message: `apiVersion "${apiVersion}" is not semantic`,
      path: 'apiVersion',
    });
  } else if (registry) {
    const compatibility = registry.checkCompatibility({ apiVersion });
    if (!compatibility.compatible) {
      issues.push({
        severity: 'error',
        code: 'api-incompatible',
        message: compatibility.reason,
        path: 'apiVersion',
      });
    }
  }

  // --- sandbox policy ------------------------------------------------------
  const sandbox = manifest.sandbox ?? 'isolated';
  if (sandbox === 'trusted') {
    const signatureOk = options.signatureOk ?? descriptor?.signature?.ok ?? false;
    const fingerprint = descriptor?.signature?.fingerprint;
    if (!signatureOk) {
      issues.push({
        severity: 'error',
        code: 'sandbox-trusted-unsigned',
        message: 'trusted sandbox requires a verified signature',
        path: 'sandbox',
      });
    } else {
      const key = (host.trustedKeys ?? []).find((candidate) => candidate.fingerprint === fingerprint);
      if (!fingerprint || !key || key.allowTrustedMode === false) {
        issues.push({
          severity: 'error',
          code: 'sandbox-trusted-key',
          message: 'trusted sandbox is not allowed for this publisher key',
          path: 'sandbox',
        });
      }
    }
  }

  // --- declarative surface -------------------------------------------------
  validateFormats(manifest.formats, issues);
  validateDomains(manifest.domains, issues);
  const dataSchemas = Array.isArray(manifest.dataSchema)
    ? manifest.dataSchema
    : manifest.dataSchema !== undefined
      ? [manifest.dataSchema as unknown]
      : [];
  for (const schema of dataSchemas) {
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
      issues.push({
        severity: 'error',
        code: 'data-schema-shape',
        message: 'dataSchema entries must be objects',
        path: 'dataSchema',
      });
    }
  }

  return { ok: !issues.some((issue) => issue.severity === 'error'), issues };
}

/**
 * Adapt a validated descriptor to the runtime `PluginRegistryEntry` shape so
 * existing stores can display it without a special case. The entry starts
 * inactive: the runtime flips `loaded`/`active` after actually loading the
 * entry module.
 */
export function toPluginRegistryEntry(descriptor: ThirdPartyToolDescriptor): PluginRegistryEntry {
  const manifest = descriptor.manifest;
  return {
    id: descriptor.id,
    name: descriptor.name,
    version: descriptor.version,
    author: manifest?.author ?? 'third-party',
    description: manifest?.description ?? `${descriptor.kind} extension`,
    ...(manifest?.icon ? { icon: manifest.icon } : {}),
    ...(manifest?.nameI18n ? { nameI18n: manifest.nameI18n } : {}),
    ...(manifest?.descriptionI18n ? { descriptionI18n: manifest.descriptionI18n } : {}),
    loaded: false,
    active: false,
    formats: manifest?.formats ?? [],
    ...(manifest?.domains ? { domains: manifest.domains } : {}),
    plugin: null,
  };
}
