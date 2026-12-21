# `src/core` — layering contract

`core/` is intentionally flat on disk (one directory per concern) but **not**
flat in dependency direction. This document is the authoritative map; a
lint rule can be added later once the boundaries hold in review.

## Layers

| Layer | Modules | May import |
|---|---|---|
| **Foundation** | `errors/`, `sanitize/`, `units/`, `validation/`, `numerics/`, `data/`, `io/`, `vfs/`, `storage.ts`, `download.ts`, `platform/`, `worker-pool.ts`, `compute.ts` | Only other foundation modules and workspace packages. Never app stores, pages, or UI. |
| **Domain kernels** | `analysis/`, `causal/`, `uncertainty/`, `inference/`, `cleaning/`, `sweep/`, `stats`-adjacent helpers, `engineering/`, `figure/`, `lineage/`, `report/`, `repro/`, `result/`, `gpu*.ts`, `kernels/` | Foundation + other domain kernels. May call `@ergalics/sci-kernels` and `@ergalics/plugin-sdk`. Never app stores or pages. |
| **Host adapters** | `pyodide/`, `r/`, `git/`, `cas/`, `plugin-host/`, `plugin-worker.ts`, `pwa.ts`, `wasm.ts`, `hostApi.ts`, `ambience/`, `theme-pack/`, `settings.ts` | Foundation + domain. Own all browser/host side effects and IoC bridges. |
| **Publishing** | `publish/`, `pdf/`, `citation.ts`, `share/`, `build/`, `artifactCsv.ts`, `researchArtifacts.ts` | Foundation + domain + host adapters. This is the output boundary. |

## Rules

1. **Downward only.** A module may import from its own layer or any layer
   above it in the table (foundation → domain → host → publishing). Reverse
   imports are debt and must be justified in the PR.
2. **No host imports in pure code.** Foundation and domain modules must not
   import `@/stores/*`, `@/pages/*`, `@/components/*`, or `@/i18n/*`.
   Inject host behaviour through an interface (see
   `packages/sci-kernels/src/host-contracts.ts` for the pattern).
3. **Side effects stay in adapters.** Network, WASM boots, filesystem and
   browser globals belong in host adapters, not in domain kernels. Pure
   modules must remain importable in Node/jsdom tests.
4. **New top-level modules** must state their layer in the file header. If a
   module does not fit any layer, that is a signal to split it rather than
   add a fifth catch-all layer.

## Known exceptions

- `core/citation.ts` keeps a literal `repoUrl` because
  `scripts/check-citation.mjs` parses the object as text in CI. UI code should
  import canonical links from `@/config/links` instead.
- `core/engineering/earcut.ts` is vendored (see root `THIRD_PARTY.md`).
