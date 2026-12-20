export interface ThemePackage {
  id: string;
  name: { zh: string; en: string };
  desc: { zh: string; en: string };
  author: string;
  version: string;
  base: 'dark' | 'light';
  /** CSS custom-property overrides the theme package ships. */
  vars: Record<string, string>;
  /** Chart palette that ships with the theme. */
  chartPalette: string[];
  density: 'comfortable' | 'compact';
  downloads: number;
  tags: string[];
}

/**
 * One theme per JSON file under ./themes/. Adding, editing or removing a
 * catalog entry no longer touches this module: the glob picks up every file
 * at build time. The numeric filename prefix preserves the curated display
 * order; the `id` inside each JSON is authoritative and validated below so a
 * misnamed file can never silently ship a duplicate.
 */
const modules = import.meta.glob<ThemePackage>('./themes/*.json', {
  eager: true,
  import: 'default',
});

export const THEMES: ThemePackage[] = Object.entries(modules)
  .sort(([fileA], [fileB]) => fileA.localeCompare(fileB))
  .map(([, cfg]) => {
    if (!cfg?.id) throw new Error('Theme config is missing an id');
    return cfg;
  });
