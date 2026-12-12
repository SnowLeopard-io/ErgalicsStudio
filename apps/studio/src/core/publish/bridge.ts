// ==========================================================================
// Ergalics Studio — bridges from publishing to Figure Studio / Git / VFS
//
// Manuscripts reference figures by the name of the SVG file they *will* be
// exported as. This module owns that naming and the reverse mapping, so the
// LaTeX editor, the arXiv packager and the preview all agree on which
// FigureSheet a `figures/<slug>.svg` include refers to.
// ==========================================================================

import { composeFigure } from '@/core/figure/compose';
import { sanitizeSvg } from '@/core/sanitize/sanitizeSvg';
import { imageMime } from '@/core/workspace/images';
import { figureIncludeFile } from './latex';
import type { FigureSheet } from '@/types/project';

/** File-name-safe slug shared by figure export and LaTeX includes. */
export function figureSlug(name: string, fallback = 'figure'): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || fallback;
}

/**
 * Repo-relative path used by `\includesvg{...}` for a FigureSheet.
 *
 * The id suffix keeps two sheets with the SAME name apart — a name-only
 * path made both write to `figures/<slug>.svg`, so the second sheet
 * silently replaced the first in the export bundle.
 */
export function figureSheetPath(sheet: FigureSheet): string {
  return `figures/${figureSlug(sheet.name, 'figure')}-${sheet.id.slice(0, 8)}.svg`;
}

/**
 * Render a FigureSheet to one standalone, sanitized SVG. The caption is left
 * out by default because LaTeX supplies its own `\caption{}`.
 */
export function figureSheetSvg(sheet: FigureSheet, includeCaption = false): string {
  const composed = composeFigure({
    panels: sheet.panels,
    templateId: sheet.templateId,
    caption: includeCaption ? sheet.caption : undefined,
  });
  return sanitizeSvg(composed.markup);
}

const FIGURE_INCLUDE_RE =
  /\\(?:includesvg|includegraphics)(?:\[[^\]]*\])?\{(?:\\detokenize\{)?[^{}]+(?:\})?\}/g;

/** Figure files referenced by a `.tex` source (legacy, figures/-relative form). */
export function referencedFigures(source: string): string[] {
  const names = new Set<string>();
  for (const match of source.matchAll(FIGURE_INCLUDE_RE)) {
    const file = figureIncludeFile(match[0]).replace(/^figures\//, '');
    if (file) names.add(file);
  }
  return [...names];
}

/**
 * Workspace image paths referenced by `\includegraphics{\detokenize{...}}`.
 * Kept separate from `referencedFigures` because image paths are already
 * workspace-relative and must not lose their directory component.
 */
export function referencedImages(source: string): string[] {
  const names = new Set<string>();
  for (const match of source.matchAll(FIGURE_INCLUDE_RE)) {
    const file = figureIncludeFile(match[0]).replace(/^\.\//, '');
    if (file && imageMime(file)) names.add(file);
  }
  return [...names];
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/**
 * Resolve a `.tex` figure include to inline markup for the HTML preview and
 * PDF exporter. Figure sheets win by exported path, then slug/id; otherwise a
 * workspace image (preloaded as a data URL) is embedded as `<img>`. Returns
 * null when neither exists, so the renderer shows a named placeholder.
 */
export function makeFigureResolver(
  sheets: FigureSheet[],
  images: Readonly<Record<string, string>> = {},
): (file: string) => string | null {
  const byPath = new Map<string, FigureSheet>();
  const bySlug = new Map<string, FigureSheet>();
  for (const sheet of sheets) {
    byPath.set(figureSheetPath(sheet).replace(/^figures\//, ''), sheet);
    bySlug.set(figureSlug(sheet.name, sheet.id.slice(0, 8)), sheet);
    bySlug.set(figureSlug(sheet.name, sheet.id.slice(0, 8)) + '.svg', sheet);
    bySlug.set(sheet.id, sheet);
  }
  const byImage = new Map<string, string>();
  for (const [path, dataUrl] of Object.entries(images)) {
    const clean = path.replace(/^\.\//, '');
    byImage.set(clean, dataUrl);
    byImage.set(clean.replace(/^figures\//, ''), dataUrl);
    byImage.set(clean.slice(clean.lastIndexOf('/') + 1), dataUrl);
  }
  return (file: string) => {
    const name = file.trim().replace(/^figures\//, '').replace(/\.svg$/i, '');
    const sheet = byPath.get(name) ?? byPath.get(`${name}.svg`) ?? bySlug.get(name);
    if (sheet) {
      try {
        return figureSheetSvg(sheet);
      } catch {
        return null;
      }
    }
    const image = byImage.get(file.trim().replace(/^\.\//, '')) ?? byImage.get(name);
    return image
      ? `<img src="${escapeAttr(image)}" data-figure-file="${escapeAttr(file.trim())}" alt="" />`
      : null;
  };
}
