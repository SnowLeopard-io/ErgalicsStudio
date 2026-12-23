// ==========================================================================
// Ergalics Studio — opaque-origin plugin isolation (M4 / FR-05)
//
// A Web Worker isolates the JS global scope but still shares the host origin's
// IndexedDB, localStorage and cookie jar. Third-party packages therefore run
// in an opaque-origin `<iframe sandbox="allow-scripts">` (no
// `allow-same-origin`): the browser assigns `origin: null`, so any attempt to
// open the host's origin-scoped storage raises SecurityError even if the
// package's code is malicious. The only channel back to the host is a
// postMessage RPC bridge with an explicit API allowlist.
// ==========================================================================

import type { PluginManifest } from '@ergalics/plugin-sdk/types';

export type IsolationMode = 'opaque-origin' | 'worker' | 'trusted';

export interface IsolationPolicy {
  mode: IsolationMode;
  reasons: string[];
  /** Host API methods forwarded over the RPC bridge in this mode. */
  allowedApi: readonly string[];
}

/** Host API allowlist for opaque-origin third-party packages. */
export const OPAQUE_ORIGIN_API_ALLOWLIST = [
  'readText', 'readBinary', 'notify', 't', 'locale', 'onLocaleChange',
  'publishMetrics', 'publishArtifact', 'setProgress', 'compute',
  'getSupportedFormats', 'getTheme', 'getLocale',
] as const;

/**
 * Decide the execution boundary for a package. Unsigned or third-party
 * packages can never downgrade to `trusted`; a key explicitly authorized for
 * trusted mode is the only exception.
 */
export function isolationPolicyFor(
  manifest: PluginManifest,
  signature: { ok: boolean; fingerprint?: string },
  options: { trustedKeyFingerprints?: readonly string[] } = {},
): IsolationPolicy {
  const reasons: string[] = [];
  const trustedKey = signature.ok && signature.fingerprint !== undefined
    && (options.trustedKeyFingerprints ?? []).includes(signature.fingerprint);
  if (manifest.sandbox === 'trusted' && trustedKey) {
    reasons.push('trusted execution explicitly authorized for signing key');
    return { mode: 'trusted', reasons, allowedApi: ['*'] };
  }
  if (manifest.sandbox === 'trusted') {
    reasons.push('trusted execution refused: signing key not authorized');
  }
  if (!signature.ok) {
    reasons.push('unsigned / untrusted package: cannot use shared-origin worker storage');
  }
  reasons.push('opaque-origin sandbox assigns origin=null; host IndexedDB/localStorage unreachable');
  return { mode: 'opaque-origin', reasons, allowedApi: OPAQUE_ORIGIN_API_ALLOWLIST };
}

/** Enforce the isolation gate before installing a third-party package. */
export function assertThirdPartyIsolation(
  manifest: PluginManifest,
  signature: { ok: boolean; fingerprint?: string },
  options: { trustedKeyFingerprints?: readonly string[] } = {},
): IsolationPolicy {
  const policy = isolationPolicyFor(manifest, signature, options);
  if ((policy.mode === 'trusted' || manifest.sandbox === 'trusted') && !signature.ok) {
    throw new Error('isolation gate: trusted mode requires a valid trusted signature');
  }
  return policy;
}

/**
 * Build the sandboxed iframe document. `sandbox="allow-scripts"` without
 * `allow-same-origin` is what creates the opaque origin; CSP additionally
 * blocks network egress and storage-adjacent globals cannot reach the host.
 */
export function buildOpaqueSandboxDocument(entrySrc: string, channelId: string): string {
  const channel = JSON.stringify(channelId);
  // Inline the entry as a normal script block rather than eval(): CSP
  // `script-src 'unsafe-inline'` permits inline scripts but not `eval`.
  const safeEntry = entrySrc.replace(/<\/script/gi, '<\\/script');
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; connect-src \'none\'; img-src data: blob:; style-src \'unsafe-inline\'">',
    '</head><body><script>',
    '(function(){',
    '  var CHANNEL = ' + channel + ';',
    '  var callId = 1; var pending = {};',
    '  function send(msg){ parent.postMessage({ __ergalicsSandbox: CHANNEL, payload: msg }, "*"); }',
    '  var api = new Proxy({}, { get: function(_t, method){',
    '    return function(){',
    '      var args = Array.prototype.slice.call(arguments);',
    '      var id = callId++;',
    '      return new Promise(function(resolve, reject){',
    '        pending[id] = { resolve: resolve, reject: reject };',
    '        send({ event: "api", callId: id, method: String(method), args: args });',
    '      });',
    '    };',
    '  }});',
    '  window.__ERGALICS_API__ = api;',
    '  window.addEventListener("message", function(e){',
    '    var d = e.data; if (!d || d.__ergalicsHost !== CHANNEL) return;',
    '    if (d.event === "api-reply" && pending[d.callId]) {',
    '      var p = pending[d.callId]; delete pending[d.callId];',
    '      if (d.ok) p.resolve(d.result); else p.reject(new Error(d.error || "api error"));',
    '    }',
    '  });',
    '})();',
    '</script><script>',
    safeEntry,
    '</script><script>',
    'parent.postMessage({ __ergalicsSandbox: ' + channel + ', payload: { event: "ready", ok: true } }, "*");',
    '</script></body></html>',
  ].join('');
}

export interface OpaqueOriginHostOptions {
  allowedApi?: readonly string[];
  channelId?: string;
  /** Whitelisted API implementation on the host side. */
  handleApi?: (method: string, args: unknown[]) => Promise<unknown> | unknown;
}

/** Host-side opaque-origin iframe runtime. Never falls back to shared-origin execution. */
export class OpaqueOriginHost {
  private frame: HTMLIFrameElement | null = null;
  private readonly channelId: string;
  private readonly allowed: Set<string>;
  private readonly handleApi?: (method: string, args: unknown[]) => Promise<unknown> | unknown;
  private readyResolve: (() => void) | null = null;
  private readyReject: ((err: Error) => void) | null = null;

  constructor(
    private readonly entrySrc: string,
    options: OpaqueOriginHostOptions = {},
  ) {
    this.channelId = options.channelId ?? `sbx-${Math.random().toString(36).slice(2)}`;
    this.allowed = new Set(options.allowedApi ?? OPAQUE_ORIGIN_API_ALLOWLIST);
    this.handleApi = options.handleApi;
  }

  get active(): boolean {
    return this.frame !== null;
  }

  async start(container: HTMLElement): Promise<void> {
    if (typeof document === 'undefined') {
      throw new Error('opaque-origin sandbox requires a DOM host');
    }
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.display = 'none';
    frame.srcdoc = buildOpaqueSandboxDocument(this.entrySrc, this.channelId);
    const ready = new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
    });
    window.addEventListener('message', this.onMessage);
    container.appendChild(frame);
    this.frame = frame;
    await ready;
  }

  private readonly onMessage = (event: MessageEvent): void => {
    const data = event.data as {
      __ergalicsSandbox?: string;
      payload?: {
        event: 'ready' | 'api';
        ok?: boolean;
        error?: string;
        callId?: number;
        method?: string;
        args?: unknown[];
      };
    } | null;
    if (data?.__ergalicsSandbox !== this.channelId || !data.payload) return;
    const msg = data.payload;
    if (msg.event === 'ready') {
      if (msg.ok) this.readyResolve?.();
      else this.readyReject?.(new Error(msg.error ?? 'sandbox failed to boot'));
      return;
    }
    if (msg.event === 'api' && msg.callId !== undefined) {
      const reply = (ok: boolean, result?: unknown, error?: string) => {
        this.frame?.contentWindow?.postMessage({
          __ergalicsHost: this.channelId,
          event: 'api-reply',
          callId: msg.callId,
          ok,
          result,
          error,
        }, '*');
      };
      if (!msg.method || !this.allowed.has(msg.method)) {
        reply(false, undefined, `api "${msg.method ?? ''}" is not allowed in opaque-origin sandbox`);
        return;
      }
      Promise.resolve()
        .then(() => this.handleApi?.(msg.method!, msg.args ?? []))
        .then((result) => reply(true, result), (err) => reply(false, undefined, String(err)));
    }
  };

  terminate(): void {
    window.removeEventListener('message', this.onMessage);
    this.frame?.remove();
    this.frame = null;
  }
}
