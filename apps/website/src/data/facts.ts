/** Source-derived counts for the public site.
 *
 *  Every number here mirrors the current checkout, not the previous
 *  marketing copy:
 *    - plugins / disciplines: `apps/docs/scripts/gen-plugin-catalog.mjs`
 *      over packages/plugins/src/builtin (BUILTIN_PLUGINS / catalog)
 *    - tools: research groups (measure / model / data / signal / deliver /
 *      publish / utils) in apps/studio/src/core/capabilities/builtins.ts,
 *      excluding the separate industrial suite
 *    - flow blocks: BlockDefinition arrays under apps/studio/src/blocks/catalog/
 *    - block-mode blocks: BLOCK_DEFS in apps/studio/src/editor/block/blocks.ts
 *    - WGSL kernels: @compute entry points in packages/sci-kernels/src/gpu/wgsl.ts
 *    - tests: `it(` / `test(` cases across tests/ 下的 *.test.ts(x)
 *    - sample projects / data files: examples/projects/*.clproj and the
 *      registered entries in apps/studio/src/core/examples.ts
 */
export const FACTS = {
  plugins: 245,
  disciplines: 19,
  tools: 39,
  toolGroups: 7,
  flowBlocks: 66,
  flowBlockCategories: 6,
  blockModeBlocks: 59,
  blockModeCategories: 11,
  wgslKernels: 14,
  tests: 5448,
  testFiles: 514,
  scientificFormats: 7,
  sampleProjects: 11,
  sampleDataFiles: 189,
} as const;

/** Plugin counts per discipline, sorted descending. Mirrors the authoritative
 *  plugin catalog; the ids double as i18n keys. */
export const DISCIPLINES = [
  { id: 'math', count: 31 },
  { id: 'physics', count: 23 },
  { id: 'charts', count: 22 },
  { id: 'geo', count: 22 },
  { id: 'engineering', count: 18 },
  { id: 'bio', count: 13 },
  { id: 'env', count: 13 },
  { id: 'med', count: 12 },
  { id: 'data', count: 12 },
  { id: 'chem', count: 11 },
  { id: 'socio', count: 10 },
  { id: 'fun', count: 10 },
  { id: 'astro', count: 8 },
  { id: 'materials', count: 8 },
  { id: 'econ', count: 7 },
  { id: 'cs', count: 7 },
  { id: 'fx', count: 7 },
  { id: 'psych', count: 6 },
  { id: 'artsci', count: 5 },
] as const;
