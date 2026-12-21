# Third-party code vendored into the repository

This file records code and assets copied into the repository rather than
installed through the package manager. Keeping the list here makes upstream
security fixes trackable and explains why some files are excluded from lint or
type checking.

| Path | Upstream | Version / source | Local changes | Notes |
|---|---|---|---|---|
| `apps/studio/src/core/engineering/earcut.ts` | [mapbox/earcut](https://github.com/mapbox/earcut) (via three.js) | v3.0.2 | none | Kept byte-for-byte; `@ts-nocheck` and a scoped ESLint disable are intentional. |
| `apps/studio/public/blockly/` | [Google Blockly](https://github.com/google/blockly) | see the bundled `blockly_compressed.js` header | media assets only | Served same-origin; no runtime CDN access. |
| `apps/studio/public/draco/` | [google/draco](https://github.com/google/draco) | see decoder banner | none | Decoder + WASM wrapper for model viewer. |
| `apps/studio/public/pyodide/` | [pyodide/pyodide](https://github.com/pyodide/pyodide) | pinned by `PYODIDE_VERSION` in `apps/studio/src/core/pyodide/protocol.ts` (currently `314.0.7`) | wheel set curated by `scripts/copy-pyodide.mjs` | Same-origin; a marker file records the installed version. |
| `apps/studio/public/webr/` | [r-wasm/webr](https://github.com/r-wasm/webr) | see bundled `webr.js` banner | none | Optional full R runtime; probed at boot, never an npm dependency. |
| `apps/studio/public/fonts/DroidSansFallback.ttf` | Android / Droid Sans Fallback | see `NOTICE` alongside the file | none | CJK fallback embedded into PDF exports. |

## Maintenance

- Before upgrading an entry, compare with upstream and record the new version
  in this table in the same commit.
- Do not "clean up" vendored files to satisfy lint or type rules — adjust the
  scoped suppression and document it here instead.
- Scripts that refresh these assets (`scripts/copy-pyodide.mjs`,
  `scripts/copy-webr.mjs`) are the only supported update path.
