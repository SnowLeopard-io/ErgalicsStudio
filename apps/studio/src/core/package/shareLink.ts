// ==========================================================================
// Ergalics Studio — base64 share links for small .ergalics packages (v2.6 R3.1)
//
// Large archives belong in Release assets; small ones can travel in a URL
// fragment, which never reaches the server. The fragment form is deliberately
// capped so a browser won't choke on it.
// ==========================================================================

export const SHARE_FRAGMENT_BUDGET = 8000;

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(text: string): Uint8Array | null {
  try {
    const base64 = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
    const binary = atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** Build a URL whose fragment carries the whole archive. */
export function encodeShareLink(bytes: Uint8Array, baseUrl: string): string {
  const fragment = bytesToBase64Url(bytes);
  return `${baseUrl.replace(/#.*$/, '')}#ergalics=${fragment}`;
}

/** Read the archive from `#ergalics=…`; returns null for unrelated fragments. */
export function decodeShareLink(url: string): Uint8Array | null {
  const hash = url.includes('#') ? url.slice(url.indexOf('#') + 1) : url;
  const match = /(?:^|&)ergalics=([^&]+)/.exec(hash);
  if (!match) return null;
  const bytes = base64UrlToBytes(match[1]!);
  if (!bytes || bytes.length === 0) return null;
  return bytes.byteLength > 0 ? bytes : null;
}

export function shareLinkFits(url: string): boolean {
  return url.length <= SHARE_FRAGMENT_BUDGET;
}
