// ==========================================================================
// Ergalics Studio — small text helpers shared by the file parsers
// ==========================================================================

/** Drop a leading UTF-8 BOM so it can't poison the first header token. */
export function stripBOM(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Shared stateless UTF-8 decoder for the scientific file parsers. */
const utf8 = new TextDecoder('utf-8');
export function decodeUtf8(bytes: Uint8Array | ArrayBuffer): string {
  return utf8.decode(bytes);
}
