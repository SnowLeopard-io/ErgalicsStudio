// ==========================================================================
// FR-21 theme market — static marketplace catalog
//
// Ids are aligned with the official website catalog
// (website/src/data/themes.ts) so the two surfaces reference the same
// entries. Each JSON config under ./themes/ embeds a complete, schema-valid
// CsTheme payload, so "install" works fully offline; the website remains the
// discovery surface. One theme per file keeps the catalog editable without
// touching this loader — new files are picked up by the glob automatically.
//
// The `base` hint from the website catalog maps onto the orthogonal
// light/dark design: single-set themes put their vars in tokens.common
// (they restyle whichever mode is active); the app never forces a mode.
//
// Every config is re-validated with parseCsTheme() at load time, so a
// hand-edited or malformed JSON file can never smuggle unsafe CSS into the
// style layer. Errors surface at startup rather than after an install click.
// ==========================================================================

import { parseCsTheme, type CsTheme } from './schema';

export interface MarketThemeEntry {
  /** Website-aligned catalog id (also the CsTheme id once installed). */
  id: string;
  name: { zh: string; en: string };
  desc: { zh: string; en: string };
  author: string;
  version: string;
  tags: string[];
  downloads: number;
  /** Full theme data; validated by parseCsTheme at load time. */
  theme: CsTheme;
  /** When the entry duplicates a built-in official theme, its id. */
  officialId?: string;
}

/** On-disk shape: everything is a plain JSON value until parseCsTheme runs. */
type ThemeConfigFile = Omit<MarketThemeEntry, 'theme'> & { theme: unknown };

const modules = import.meta.glob<ThemeConfigFile>('./themes/*.json', {
  eager: true,
  import: 'default',
});

export const MARKET_THEMES: readonly MarketThemeEntry[] = Object.freeze(
  Object.entries(modules)
    .sort(([fileA], [fileB]) => fileA.localeCompare(fileB))
    .map(([, cfg]) => {
      if (!cfg?.id) throw new Error('Market theme config is missing an id');
      return { ...cfg, theme: parseCsTheme(cfg.theme) };
    }),
);

export function findMarketEntry(id: string): MarketThemeEntry | undefined {
  return MARKET_THEMES.find((e) => e.id === id);
}

/**
 * Deep link to the website theme page (reverse of website/src/studio-link.ts:
 * the site lives one directory above the deployed workstation, both use
 * HashRouter). Pure string builder — the UI renders it as an <a href>.
 */
export function websiteThemeLink(id?: string): string {
  const hash = id ? `#/themes?theme=${encodeURIComponent(id)}` : '#/themes';
  return `../${hash}`;
}
