# Roadmap & Status

The project is under **active development** — every item marked **Done** here is
in the codebase and covered by the test suites. This table reflects the actual
state, not aspirational designs.

## Module status

| Module        | Features                                                       | Status       |
| ------------- | -------------------------------------------------------------- | ------------ |
| Welcome page  | hardware self-checks, language/theme switcher, enter workbench | Done      |
| Workbench     | top bar + activity bar + multi-view sidebar (Files / Git / Plugins), tabbed central area (plugin canvas / file previews / editors / embedded tools), file explorer + file info panel, drag & drop, status bar | Done      |
| File editors  | per-file editors: `.py`/`.js`/`.r` → Monaco, `*.flow.json` → Flow DAG, `*.block.json` → Blockly; open-in-mode bridge, dirty state, save back to workspace | Done      |
| Workspace VFS | `src/core/vfs/` — LightningFS (browser) / memory (Node/tests) file system shared by the explorer, editors and Git working tree | Done      |
| Git-backed projects | `src/core/git/` adapter (isomorphic-git browser / simple-git Node), sidebar Git panel (branch / commit / clone / pull-push-fetch, CORS proxy), auto-commit, preinstalled hooks + CI template | Done |
| Plugin system | load/activate/unload, registry, built-ins, cspkg + sandbox     | Done      |
| Projects      | create/save/open/autosave/share `.clproj`                      | Done      |
| Data loading  | file picker / drag & drop / format detection / routing         | Done      |
| Rendering     | 2D canvas + host Three.js scene (lazy, visibility-managed)     | Done      |
| Flow mode     | compiler (validate/topology) + executor (content-addressed incremental cache) + 63 built-in block types + Flow canvas + result preview + sample pipelines | Done      |
| Build system  | content-addressed step keys (code + inputs + params + environment), IndexedDB + memory cache, parallel wavefront scheduling, partial recompute, per-step provenance, 10,000-node DAG scale test (`src/core/build/`) | Done      |
| Block mode    | shared IR + Blockly 13 (lazy-loaded) + interpreter + JS / Python codegen + 40 built-in blocks + 5 sample programs + `studio.*` API reusing Flow ops + i18n via `BKY_*` | Done      |
| i18n          | zh-CN / en-US, detection, reactive switching, Blockly `BKY_*`  | Done      |
| Theming       | 13 JSON themes, day/night ambience, CSS variables, motion preferences and immersive switching | Done |
| Settings      | general / preferences / workspace / system / about; account, achievements, experience and ambience on separate pages | Done |
| Perf monitor  | FPS / frame / GPU / memory / data-scale + warnings             | Done      |
| Sharing       | link generation, project export                                | Done      |
| Native core   | device mgmt, `GpuBuffer`, compute kernel (compile/bind-group/dispatch/run/diagnostics); Rust compute takeover — table/tensor handles, 16 native pipeline operators, Rust DAG execution with BLAKE3 caching, explicit backend routing and fallback ledger, `rayon` deterministic parallelism, AMG/Newton/Newmark/HHT solvers, FITS/EDF/NetCDF3/mzML/HDF5 readers, WASM size and E2E performance budgets | Core done |
| GPU compute   | `api.gpu` compute surface, WGSL templates, particles / 3-D N-body / LBM fluid / wave equation / histogram / heatmap / point-cloud kernels accelerated (CPU fallback), real-device E2E verification; a `gpu.*` block family (matmul / FFT / k-means / binning / SpMV) with per-kernel telemetry in the perf panel | Done      |
| Statistics    | descriptive stats, special functions, t-tests / ANOVA / Mann–Whitney / chi-square, effect sizes, Bonferroni & BH corrections, power analysis; surfaced as 14 Flow-mode `stats.*` blocks | Done      |
| Experiment tracking | per-project run records (IndexedDB `runs` store), run-history dialog with A/B parameter diff (`src/stores/experimentStore.ts`, `src/core/experiment/record.ts`) | Done      |
| Uncertainty suite | bootstrap CI, Monte-Carlo sampling, MCMC (normal likelihood, uninformative prior) with cancellation — `src/core/uncertainty/` + `/studio/uncertainty` page (CPU or WGSL GPU engine) | Done      |
| Unit system | typed `Quantity` with SI parsing, dimensional algebra + `units.convert`/`units.check` blocks + QuantityInput (`src/core/units/`) | Done      |
| Data lineage  | file→run DAG rebuilt from run records + ingestion, layered layout (`src/core/lineage/`), LineageCanvas dialog | Done      |
| Chunked ingestion | async row-window reader for large delimited files, preview + fingerprint (`src/core/chunked/`) | Done      |
| Research toolset | 37 standalone research tools under `/studio/<id>` (plus 14 industrial capability suites), grouped in seven categories (measurement & uncertainty, model & inference, data & graphs, signal & records, deliver & reproduce, publish, utilities; the analysis page is excluded from the welcome grid), also embeddable as workbench tabs (`src/pages/research/toolRegistry.ts`) | Done      |
| Figure Studio | multi-panel publication figures on journal templates (IEEE/Elsevier), SVG/PDF/PNG-600dpi export, `/studio/figures` route (`src/core/figure/`) | Done      |
| Supplement packaging | paper-ready zip with manifest.json (runs + lineage + contents: data/code/files + optional repro.lock) (`src/core/package/supplement.ts`) | Done      |
| Notebook      | mixed markdown/code cells in the project, dedicated Pyodide runtime, runs feed the experiment history — `/studio/notebook` route (`src/core/notebook/`) | Done      |
| Scientific I/O| HDF5 / h5ad (AnnData, dense + sparse X) / NetCDF / FITS / Zarr / Parquet / **mzML** (mass spectrometry) / **NWB 2.x** (neuroscience) / **FASTA-FASTQ** (sequences + Phred quality) / **Newick** (phylogenetic trees) / **JCAMP-DX** (spectra) / **EDF-EDF+** (EEG/ECG) / **GFF3-GTF** (genome annotations) / **CIF-mmCIF** (atom sites) import via a single dispatcher (`src/core/io/`). mzML decodes base64 + zlib/raw-deflate spectrum & chromatogram arrays; NWB reuses the HDF5 loader; the six newer readers are zero-dependency with extension/magic detection. | Done (above formats) · GeoTIFF / Shapefile / LAS / STL / OBJ / GLTF: Planned |
| Cross-plugin pipelines | `src/core/pipeline/` — JSON-serializable port/edge specs, static contract & cycle validation, artifact compatibility checks, failures located to step + port, deterministic SHA-256 replay fingerprints, parameter sweeps, and two executable reference chains (clean → stats → chart → export; field → solver → chart → export). The workbench dialog reuses the shared data-file picker, VFS workspace (`runs/` specs, `results/` exports) and File Explorer refresh; custom specs load/save as JSON. | Done (two reference chains + JSON specs) · Visual step-graph editor: Next |
| DICOM imaging | Teaching-level DICOM Part-10 reader (explicit/implicit VR little endian), HU conversion, window/level, threshold isosurface, ROI/volume statistics and CSV export (`med/imaging`) | Partial (uncompressed syntaxes only) |
| Plot engine   | pure-TS SVG renderer with scales/ticks, SVG + PDF export (`src/core/plot/`) | Done      |
| Reproducibility| seeded RNG, run manifests, DAG-to-Python export (`src/core/repro/`) | Done      |
| Physics labs  | electromagnetism, optics (ray tracing with dispersion), structural mechanics (truss with collapse) — interactive, data-driven | Done      |
| Code mode     | Monaco + Pyodide (Python) + REPL + 9 sample programs on the existing IR; three-mode conversion (Block ↔ Flow ↔ Code via IR) done; **R ships as a full webR runtime** (vendored in `public/webr/`, auto-copied by `scripts/copy-webr.mjs`, missing bundle falls back to the IR engine) | Done |
| Scientific solvers | sparse Hermitian eigensolver (thick-restart Lanczos / LOBPCG / Jacobi-Davidson + MINRES shift-invert, 2-D spectrum report + 3-D mode fields) and 1D–3D fluid-network bidirectional coupler (multi-rate time-step coordination + coarse–fine subcycling), both run in Pyodide workers — `em-eigensolver`, `fluid-cfd-coupler` | Done |
| Marketplace   | plugin registry UI & remote install; `.cspkg` package-signing gate (ed25519, FR-05) live | Signing gate: Done · registry/install: Next |
| CI            | GitHub Actions — 8 workflows: ci / bench / deploy / release / security / windows / linux / android | Done |
| Trusted computation units | immutable `ResultRecord` per run, single-source metric strip and AI answers, provenance cards, export sidecars, paper packages, standalone reproduction scripts, L4 acceptance cards and release gate (`/l4`) | Done (30/30 L4 evidence) |
| Error handling | error boundaries (app / top bar / workspace / terminal / dialogs), boot recovery, lazy-chunk retry, plugin-crash banners, Worker restart and WASM-missing fallback | Done |

## Milestones

| Milestone | Status | Delivered / remaining |
| --- | --- | --- |
| **M1 — Solidify the foundations** | complete | Plugin lifecycle, sandbox and signing gate, test suites and the docs site are all landed. |
| **M2 — Real GPU compute** | complete | The native core exposes `GpuBuffer` + `ComputeKernel::run`, the plugin API ships an `api.gpu` compute surface, and reusable WGSL templates live in `packages/sci-kernels/src/gpu/wgsl.ts`. GPU acceleration now spans Particles (single-buffer integration), N-Body Gravity (3-D all-pairs with ping-pong buffers), the D2Q9 LBM fluid (collide + stream), the wave-equation leapfrog, the histogram / heatmap / point-cloud kernels, the matmul / FFT / k-means / binning compute kernels, and the sparse matrix–vector multiply (SpMV) kernel — each with a matching CPU fallback. The `gpu.*` block family exposes matmul / FFT / k-means / binning / SpMV in Blockly with an engine selector (auto / GPU / CPU) and CPU fallback, and the perf panel records per-kernel engine, duration and memory. `pnpm run test:e2e` drives the real WebGPU path in headless Edge (SwiftShader): a numeric harness compares the GPU result against the CPU integrator (passing within ~2e-6), and an app integration step clicks through the Particles plugin and asserts a `wasm`-engine GPU toast. |
| **M3 — Code mode** | complete | Python (Pyodide) is complete — Monaco editor, CPython Worker runtime with importable `studio` module, REPL + variable snapshots, worker interrupt, and 9 sample programs under `examples/code/`. R is complete too — a full webR runtime is vendored in `public/webr/` (auto-copied by `scripts/copy-webr.mjs` and verified by `verify-r-runtime.mjs`), falling back to the IR engine when the bundle is absent. The three-mode conversion (Block ↔ Flow ↔ Code round-trip through the shared IR) is done and pinned by a `sync-threeway` unit test. |
| **M4 — Marketplace** | signing gate Done · registry/install Next | Package registry, versioning, and in-app install/update flows. The `.cspkg` package-signing gate (ed25519, FR-05) already shipped with the security work — see `SECURITY.md`. |
| **M5 — CI + release** | all complete | GitHub Actions pipeline, artifact publishing, and the docs site deployed to Pages (see `.github/workflows/`). |
| **M6 — Rust compute takeover** | core paths complete | `ergalics-core` owns resident table/tensor handles, a 16-operator vertical slice, Rust DAG execution with content-addressed caching and checkpoint resume, explicit backend routing with a visible fallback reason, a sealed `ExecutionRecord` provenance ledger, deterministic `rayon` parallelism, advanced solvers and scientific format readers. The WASM core is feature-gated under a 260 KB gzip budget and an end-to-end `normalize → OLS` benchmark is enforced in CI. See [Native core & WebGPU](native-core.md) and `native/REQUIREMENTS.md`. |

## Known limitations (honest)

| Limitation | Details |
| --- | --- |
| DICOM transfer syntaxes | `med/imaging` is a teaching-level Part-10 reader: explicit/implicit VR little endian only. No JPEG / RLE / deflated transfer syntaxes, no nested sequence traversal beyond delimiter skipping, no palette / multi-frame handling. Bundled data are seeded simulated phantoms, not clinical images; the viewer is not for clinical diagnosis. |
| Scientific I/O format coverage | The dispatcher (`src/core/io/`) covers HDF5/h5ad/NetCDF/FITS/Zarr/Parquet/mzML/NWB/FASTA-FASTQ/Newick/JCAMP-DX/EDF/GFF-GTF/CIF. Discipline-specific formats still **planned**: GeoTIFF / Shapefile / LAS (earth & environment), STL / OBJ / GLTF (materials & engineering). Plugins with such inputs currently parse them in their own `loadData()` rather than through the shared dispatcher. There is no dedicated scientific-format catalog UI; all supported extensions are listed in the unsupported-format hint and files enter through drag & drop or the shared data-file picker. |
| Cross-plugin pipeline editing | The workbench Pipelines dialog runs the two reference chains, binds workspace/project/example data via the shared file picker, saves specs to `runs/` and exports artifacts to `results/`, verifies replay fingerprints and parameter sweeps. A visual node/edge editor for authoring arbitrary chains is not yet implemented; custom chains are authored as JSON specs. |
| Sandbox isolation scope | The plugin sandbox isolates the page context (globals, DOM, stores) but workers share the origin's IndexedDB — a malicious package could still read app data. The `.cspkg` package-signing gate (ed25519, FR-05) is live (see `SECURITY.md`); the missing piece is a self-service third-party submit & install pipeline. |
| `new Function` fallback | The legacy fallback (when Workers are unavailable) is not a security boundary; the UI warns when it is used. |
| WebGPU availability | The WebGPU compute path requires a WebGPU-capable browser; without one the app runs in CPU-fallback mode. |
| Rust compute coverage | Rust currently owns 16 native pipeline operators and the Rust DAG path; the rest of the 245 plugins still execute on TypeScript, Pyodide or webR. When a native kernel is unavailable or fails, the workbench falls back explicitly and shows the backend and reason. |
| Local WASM build | The deployed web build embeds the compiled WASM core, but CI `verify` and local builds without the Rust toolchain use a stub module and run the TypeScript/WebGPU paths. Rebuilding the native WASM core requires `wasm32-unknown-unknown` and `wasm-bindgen-cli`. |
| Cross-device GPU parity | WGSL sources are shared with hash checks, but ≤ 1 LSB pixel equality between browser WebGPU and native `ergalics-gpu` still requires verification on real GPU hardware. |
| `studio.load` resolution | Block / Code mode resolves `studio.load(...)` via the project files registry (`setProjectFiles` + `resolveDataFile`) so project-owned files, bundled examples, and Code-mode `_FILES` share a single loader. |
| Shared-origin storage | Workers still share the origin's IndexedDB; isolating app data from third-party plugin workers requires a separate origin (planned with the marketplace). |
