// ==========================================================================
// Ergalics Studio — workspace image discovery and embedding helpers
//
// Markdown's "insert image" picker and the LaTeX editor's figure picker both
// need the same answer: which files in the project workspace are images, and
// how do we inline one into generated HTML/PDF without depending on a blob
// URL that a `srcDoc` preview or an offline export cannot resolve?
//
// The walk is bounded (depth/count) so a large workspace cannot freeze the
// picker. SVGs are sanitized before being encoded — a workspace file is data,
// not trusted markup.
// ==========================================================================

import { sanitizeSvg } from '../sanitize/sanitizeSvg';
import { getVfs, type Vfs } from '../vfs';

/** MIME types accepted by both pickers and by the LaTeX figure resolver. */
export const WORKSPACE_IMAGE_MIME: Readonly<Record<string, string>> = Object.freeze({
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  avif: 'image/avif',
  ico: 'image/x-icon',
});

/** Never inline a pathological image into a manuscript preview. */
export const MAX_INLINE_IMAGE_BYTES = 16 * 1024 * 1024;

const MAX_WALK_DEPTH = 6;
const MAX_WALK_IMAGES = 500;

export interface WorkspaceImage {
  /** Workspace-relative path, safe to write into markdown / LaTeX refs. */
  path: string;
  size: number;
}

/** MIME type for a workspace path, or null when it is not an image. */
export function imageMime(path: string): string | null {
  const dot = path.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = path.slice(dot + 1).toLowerCase();
  return WORKSPACE_IMAGE_MIME[ext] ?? null;
}

export function isImagePath(path: string): boolean {
  return imageMime(path) !== null;
}

/**
 * Bounded recursive listing of image files under `root` (workspace-relative).
 * Missing directories are fine — the VFS returns [] for them.
 */
export async function listWorkspaceImages(
  root: string,
  vfs: Vfs = getVfs(),
): Promise<WorkspaceImage[]> {
  const out: WorkspaceImage[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_WALK_DEPTH || out.length >= MAX_WALK_IMAGES) return;
    const entries = await vfs.readDir(root, dir);
    for (const entry of entries) {
      if (entry.isDir) await walk(entry.path, depth + 1);
      else if (entry.size <= MAX_INLINE_IMAGE_BYTES && imageMime(entry.name)) {
        out.push({ path: entry.path, size: entry.size });
        if (out.length >= MAX_WALK_IMAGES) return;
      }
    }
  };
  await walk('', 0);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** Base64 data URL for bytes of a known image MIME type. */
export function imageBytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

/**
 * Read a workspace image as a self-contained data URL. SVG is sanitized first;
 * raster bytes are embedded verbatim. Returns null for missing/oversize files
 * or unsupported formats so callers can show a figure placeholder.
 */
export async function readWorkspaceImage(
  root: string,
  path: string,
  vfs: Vfs = getVfs(),
): Promise<string | null> {
  const mime = imageMime(path);
  if (!mime) return null;
  let bytes: Uint8Array;
  try {
    bytes = await vfs.readFileBinary(root, path);
  } catch {
    return null;
  }
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_INLINE_IMAGE_BYTES) return null;
  if (mime === 'image/svg+xml') {
    try {
      const markup = sanitizeSvg(new TextDecoder().decode(bytes));
      return imageBytesToDataUrl(new TextEncoder().encode(markup), mime);
    } catch {
      return null;
    }
  }
  return imageBytesToDataUrl(bytes, mime);
}
