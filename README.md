<div align="center">

<img src="apps/studio/public/icon-192.png" alt="Ergalics Studio" width="88" />

<h1>Ergalics Studio</h1>

<p><b>A scientific computing workstation that runs in your browser.</b></p>

<p>Interactive data exploration · 246 built-in plugins · WebGPU compute ·
Reproducible research · Journal-template figure export</p>

<p>
  <a href="https://snowleopard-io.github.io/ErgalicsStudio/app/"><b>Open the workbench</b></a> ·
  <a href="https://snowleopard-io.github.io/ErgalicsStudio/app/docs/">Documentation</a> ·
  <a href="https://snowleopard-io.github.io/ErgalicsStudio/">Website</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

<p>
  <a href="https://github.com/SnowLeopard-io/ErgalicsStudio/actions/workflows/ci.yml"><img src="https://github.com/SnowLeopard-io/ErgalicsStudio/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" /></a>
  <a href="https://gitee.com/cnt-code/ergalics-studio"><img src="https://img.shields.io/badge/mirror-Gitee-c71d23?style=flat-square" alt="Gitee mirror" /></a>
  <a href="https://snowleopard-io.github.io/ErgalicsStudio/app/docs/"><img src="https://img.shields.io/badge/docs-live-0891b2?style=flat-square" alt="Documentation" /></a>
</p>

<p>
  <a href="https://www.oschina.net/oa2026/winners"><img alt="Innovation Software Award, 4th OpenAtom Competition 2026" src="https://img.shields.io/badge/OpenAtom%202026-Innovation%20Software%20Award-a9801a?style=for-the-badge&labelColor=8a6716" /></a>
  <br/>
  <a href="https://www.oschina.net/os2026/winners"><img alt="Best Exploration Award, 2026 Shanghai Open-Source Innovation Contest, COMAC CFD" src="https://img.shields.io/badge/Shanghai%20Open%20Source%202026-Best%20Exploration%20Award%20%C2%B7%20COMAC%20CFD-1f6fb2?style=for-the-badge&labelColor=143f68" /></a>
</p>

</div>

![Standard mode — drop in a file, see the result](apps/docs/assets/screenshots/platform/mode-standard-welcome.png)

*Standard mode: drop in a dataset, pick a plugin, set parameters on the right. Visualization, statistics and export follow.*

## What Ergalics Studio is

A web page becomes a complete scientific workstation: import data, explore it interactively, build analysis pipelines, run GPU-accelerated simulations, write Python / R / JavaScript against the same project, and export figures and reports whose numbers another researcher can re-verify with one script.

Workbench computation and storage run on your device — WebGPU, a Rust/WASM core, CPython via Pyodide and webR — so author and reader share one runtime. Data lives in local IndexedDB under Git-style history, and the same static build serves online, offline and air-gapped use. The online AI agent is the only feature that requires an external endpoint.

### Four working modes, one shared IR

| Mode | Best for | What you do |
| --- | --- | --- |
| **Standard** | "I have data → I want to see it" | Drop a CSV / HDF5 / h5ad (AnnData) / NetCDF / FITS / Zarr / Parquet file onto a plugin; results render immediately. |
| **Flow** | Repeatable pipelines | Connect 74 built-in blocks into a DAG. The content-addressed build engine re-runs only the branch you changed. |
| **Block** | Learning and teaching | A Scratch-style Blockly editor with a single green "Run" hat; the same `studio.*` API underneath. |
| **Code** | Real scripting | Python / R / JavaScript in Monaco. Switching language translates the whole buffer through the shared IR. |

The shared IR lets an analysis start as blocks, become a flow and finish in code, with round-trip tests covering each conversion. The teaching version and the production version of an analysis use the same representation.

![Block mode — load telemetry, normalize, plot](apps/docs/assets/screenshots/platform/mode-block.png)

*Block mode: a "Run" hat starts a program that loads telemetry, normalizes it and plots the result.*

![Code mode — Python / R / JavaScript in Monaco](apps/docs/assets/screenshots/platform/mode-code.png)

*Code mode: a Monaco editor with a language switcher. A preview dialog shows the equivalent code before applying a switch.*

## Awards

| Award | Competition | Organizer | For |
| --- | --- | --- | --- |
| **Innovation Software Award** | 4th OpenAtom Competition · 2026 Open-Source Industry Solutions Innovation Contest | OpenAtom Foundation / Beijing Municipal Bureau of Economy and IT | The Ergalics Studio platform |
| **Best Exploration Award** | 2026 Shanghai Open-Source Software Application Innovation Contest | OSCHINA | Fluid 1D/3D bidirectional coupling solver (COMAC CFD topic) |

Official winner lists: [OpenAtom 2026](https://www.oschina.net/oa2026/winners) · [Shanghai 2026](https://www.oschina.net/os2026/winners).

![Flow mode — a compiled pipeline with per-node outputs](apps/docs/assets/screenshots/platform/mode-flow.png)

*Flow mode: Normalize → Histogram / Scatter / Summary, compiled to a DAG, executed in topological order and cached per node.*

## What you can do here

**Analyze scientific data from a file drop.** 246 built-in plugins span 19 discipline groups — statistics, physics, chemistry, biology, medicine, earth science, astronomy, materials, engineering, economics and more. Each plugin declares its expected columns, units and value constraints before a run, so format mismatches surface as readable errors. Conclusions are published as structured numbers (R², RMSE, confidence intervals) beside the plot, exportable as CSV or publication figures.

### Charts and visual analysis

Every visualization — from quick histograms to domain-colored complex surfaces — is a plugin over one data model, with analysis overlays (trendlines, density histograms, mean markers) and one-click CSV export.

| Surfaces | Distributions |
| --- | --- |
| <img src="apps/docs/assets/screenshots/plugins/surface-3d.png" alt="3D surface plot" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/heatmap.png" alt="Heatmap" height="210" /> |
| *3D surface rendering.* | *Heatmap of a two-dimensional density.* |
| <img src="apps/docs/assets/screenshots/plugins/sankey.png" alt="Sankey diagram" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/violin.png" alt="Violin plot" height="210" /> |
| *Sankey flow breakdown.* | *Violin distribution comparison.* |

### GPU computation and simulation

Fourteen reusable WGSL kernels plus a Rust core compiled to WebAssembly back particle systems, N-body and lattice-Boltzmann solvers, sparse linear algebra, FEM (elasticity, plasticity, modal analysis, transient dynamics), eigenproblems and 1D–3D fluid-network coupling. Each kernel has a host-side CPU implementation; when WebGPU is unavailable or the input is below the configured threshold, execution falls back to the CPU path. 2D canvases and Three.js scenes share one viewport; 3D scenes export as GLB/STL.

![Fluid 1D/3D coupler — coupled CFD case output](apps/docs/assets/screenshots/plugins/fluid-cfd-coupler/field-voxels-case-a.png)

*The Fluid 1D/3D bidirectional coupling solver — the COMAC CFD entry that received the Best Exploration Award — running inside the workbench.*

| N-body | Lattice-Boltzmann |
| --- | --- |
| <img src="apps/docs/assets/screenshots/plugins/nbody-3d.png" alt="N-body simulation" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/lbm-fluid.png" alt="Lattice-Boltzmann fluid" height="210" /> |
| *GPU all-pairs N-body gravitation.* | *D2Q9 lattice-Boltzmann flow with curl coloring.* |
| <img src="apps/docs/assets/screenshots/plugins/wave-interference.png" alt="Wave interference" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/terrain-3d-mesh.png" alt="3D terrain mesh" height="210" /> |
| *2D wave-equation interference.* | *Three.js terrain mesh in the shared viewport.* |

### SQL over large files

Files up to several GB stream into in-browser DuckDB as Arrow batches. A 1 GB CSV (about 5M rows × 20 columns) becomes a queryable table with a design target of a `GROUP BY` in roughly ten seconds, peak JS memory under 500 MB and a responsive UI throughout. These are design targets, not measured results on every platform. The working set stays one Arrow batch, so the practical file ceiling follows disk and DuckDB's spill budget rather than tab memory.

### Statistics, causality and Bayesian inference

Inference Forge runs HMC/NUTS sampling in WebAssembly and reports the diagnostics desktop tools provide: 94% HDI, MCSE, R-hat/ESS, WAIC/PSIS-LOO model comparison, posterior predictive checks and trace plots. Model Lab adds OLS, logistic, ridge and polynomial regression with residual diagnostics; Causal Lab computes back-door adjustment sets, IPW and difference-in-differences.

![Inference Forge — NUTS posterior in the browser](apps/docs/assets/screenshots/platform/laboratory/inferenceforge-posterior.png)

*Inference Forge: posterior summary, model comparison and trace/density plots from an in-browser NUTS run.*

### Publication figures and reproducibility

Figure Studio composes multi-panel figures on IEEE / Elsevier templates with SVG / PDF / 600-dpi PNG export, a bilingual caption drafter and a journal submission check. Each exported panel records its `sourceResultId`; the referenced run record holds the parameters, data fingerprint and backend used to produce it. The Report tool bundles narrative, charts, tables and interactive filters into one self-contained HTML.

![Figure Studio — multi-panel publication figure](apps/docs/assets/screenshots/platform/laboratory/figurestudio-em.png)

*Figure Studio on the IEEE single-column template.*

Each run writes a `ResultRecord`: plugin and version, full parameters, the SHA-256 fingerprint of input bytes, environment and export hashes. One click produces a `repro.lock`, a standalone `reproduce.py` that re-checks the reported numbers against those fingerprints, and a paper-companion supplement ZIP with lineage, code and data. The checker is included in that bundle.

### Engineering

The industrial suite parses DXF, STEP, Gmsh, Abaqus, VTK, Nastran, Ansys and OpenFOAM files into one neutral engineering study — nodes, elements, groups, materials, cases and fields — shared by downstream tools. Geometry imported once stays consistent through meshing, load cases, the 2D/3D FEM solver, post-processing, design scans and mesh-free quick calculators (pipe pressure drop, thermal stack, beam checks, fatigue, tolerance chains, safety factors).

| Structures | Circuits |
| --- | --- |
| <img src="apps/docs/assets/screenshots/plugins/eng-truss.png" alt="Engineering truss" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/eng-circuit.png" alt="Circuit analysis" height="210" /> |
| *Truss member forces and deflection.* | *Interactive circuit analysis.* |

### Research tools in the same window

Projects are Git-backed (isomorphic-git over IndexedDB) with a sidebar Git panel, Conventional-Commit history and auto-commit on runs and figures. 52 tools registered in the research surface — uncertainty propagation, signal analysis, notebooks, parameter sweeps, data lineage, LaTeX authoring, citation management — share the same project, kernels and storage, so a figure, a notebook and an exported dataset can be traced back to the same run.

![Signal Lab — Welch PSD of a vibration signal](apps/docs/assets/screenshots/platform/laboratory/signallab-psd.png)

*Signal Lab: a Welch PSD of an acceleration time series with a dominant peak, plus FFT spectra, windowing and filtering.*

![SQL Workbench — DuckDB queries over project files](apps/docs/assets/screenshots/platform/laboratory/sql-workbench.png)

*SQL Workbench: DuckDB-WASM queries — joins, aggregates, windows — over project files, with results wired into data lineage.*

![Reproducibility Lock — verified reproducibility bundles](apps/docs/assets/screenshots/platform/laboratory/reproducibility-lock.png)

*Reproducibility Lock: `repro.lock` export with drift checks, one-click reproduction and verified bundle export.*

| Notebooks | Data lineage |
| --- | --- |
| <img src="apps/docs/assets/screenshots/platform/laboratory/notebook.png" alt="Notebook" height="210" /> | <img src="apps/docs/assets/screenshots/platform/laboratory/data-lineage.png" alt="Data lineage" height="210" /> |
| *Markdown + Python cells re-executed against the live project.* | *File→run lineage DAG rebuilt from run history.* |
| <img src="apps/docs/assets/screenshots/platform/laboratory/parameter-sweeps.png" alt="Parameter sweeps" height="210" /> | <img src="apps/docs/assets/screenshots/platform/laboratory/report-builder.png" alt="Report builder" height="210" /> |
| *Grid and Latin-hypercube sweeps with response surfaces.* | *Narrative + charts + tables → one self-contained HTML.* |

### Across the disciplines

| Chemistry | Astronomy |
| --- | --- |
| <img src="apps/docs/assets/screenshots/plugins/chem-titration.png" alt="Chemistry titration plugin" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/astro-hrdiagram.png" alt="Astronomy HR diagram plugin" height="210" /> |
| *Titration curves with equivalent-point analysis.* | *An HR diagram built from a stellar catalog.* |

| Materials | Economics |
| --- | --- |
| <img src="apps/docs/assets/screenshots/plugins/mats-xrd.png" alt="Materials XRD plugin" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/econ-blackscholes.png" alt="Economics Black–Scholes plugin" height="210" /> |
| *Powder XRD pattern analysis.* | *Black–Scholes option pricing surfaces.* |

## The scientific computing core

The workbench is the surface; the capabilities above rest on shared TypeScript kernels with their own test suites, accelerated by a Rust core and WebGPU kernels. The table maps common research failure modes to the corresponding kernel.

| Research pain point | What the core ships |
| --- | --- |
| The wrong test, or skipped corrections | Statistics kernel: hypothesis tests, effect sizes, multiple-comparison corrections, statistical power, special functions — the same routines every plugin calls. |
| Unit errors that survive to publication | Typed unit system: dimension-safe `Quantity`; `units.check` rejects dimensionally inconsistent combinations before compute, `units.convert` makes conversion explicit. |
| Dirty data found by the reviewer, after submission | Pandera-style data-quality engine (contracts / profiling / quarantine) plus schema inference: column types, ranges, categorical domains, functional dependencies, JSON Schema generation and schema-drift detection. |
| Uncertainty quoted but never propagated | Uncertainty tool: bootstrap confidence intervals, Monte Carlo error propagation and MCMC on a CPU or WGSL GPU engine, with R-hat / ESS convergence diagnostics. |
| Bayesian work stranded in desktop R / Stan | Inference Forge: HMC/NUTS sampling in WebAssembly, WAIC / PSIS-LOO model comparison, posterior predictive checks. |
| Causal claims drawn from correlational data | Causal kernel: DAG d-separation, back-door path enumeration and minimal adjustment sets, IPW and difference-in-differences estimators. |
| "Where did this number come from?" six months later | Reproducibility kernel: seeded RNG, stable cross-platform hashing, run manifests and DAG→Python codegen backing `repro.lock` and the incremental build system. |
| Files too big for a browser tab | Streaming pipeline: incremental CSV parsing with O(1)-memory statistics (Welford, t-digest, HyperLogLog) and Apache Arrow ingestion into DuckDB. |
| Hand-run chemistry drifting from the notebook | Wet-lab chemistry suite: chemical formula parser with all 118 elements, equation conservation checks (elements + charge), dilution planning, acid–base and pH calculation for strong electrolytes, mixtures and buffers, yield and atom economy, concentration unit conversion — plus a wet-experiment device model recorded into run history with bench context. |
| Means and correlations drifting on cancelling data | Neumaier compensated summation in the statistics kernel. On `[1e16, 1, -1e16, 1]`, naive summation returns 1 where the correct result is 2; mean, variance and correlation consume the corrected sum. |

### Rust compute core

`native/` is a Rust workspace with a shared `ergalics-core` crate compiled to `wasm32-unknown-unknown` and bound to JS through wasm-bindgen, plus native host bindings for Node (`ergalics-node`), Python (`ergalics-python`) and Android (`ergalics-android`). The deployed web build embeds the compiled WASM core; a local build without the Rust toolchain uses a stub module and runs the TypeScript/WebGPU paths instead.

| Capability | Details |
| --- | --- |
| Resident table & tensor handles | `TableHandle` / `TensorHandle` keep parsed columns in Rust/WASM linear memory or the native heap; `ColumnView` exposes pointer, length, offset, stride and dtype so JS slices only the rows it renders, and `drop_handle` releases memory explicitly. |
| Native pipeline operators | 16 operators implemented end-to-end in Rust — `normalize-table`, `filter-table`, `resample-table`, `ols-regression`, `histogram-from-data`, `fft-spectrum`, `smooth-series`, `series-derivative`, `interpolate-series`, `merge-series`, `matrix-to-series`, `matrix-normalize`, `heat-diffusion`, `gradient-magnitude`, `golden-section-min` and `export-bundle` — emitting `ResearchArtifact`-compatible payloads. |
| Rust DAG executor | `DagSpec` with `execute_dag_ports` and `execute_dag_parallel_ports` schedules pipelines in Rust with BLAKE3 content-addressed caching, checkpoint resume, cancellation and per-node error attribution. |
| Explicit backend routing | A shared decision layer selects `wasm`, `native`, `gpu-f32` (with iterative refinement) or `ts` by data size, kernel support and hardware. Every run reports its backend and a visible `fallback_reason`; the Flow workbench shows the active backend and lets users switch between auto, native and TS. |
| Reproducibility ledger | `ExecutionRecord` seals a hash chain of kernel manifest hash, precision contract, seed, active backend, source data fingerprint and parameter snapshot; `verify` rejects tampered records. |
| Solvers & scientific formats | AMG, Newton, Newmark-β and HHT-α solvers; FITS, EDF, NetCDF3, mzML and a minimal HDF5 reader, plus Arrow IPC and Parquet readers in native hosts. |
| Deterministic parallelism & budgets | `rayon`-backed parallel matmul, CSR SpMV and level-synchronous DAG execution with fixed reduction order. The WASM core is feature-gated and held under a 260 KB gzip budget; an end-to-end `normalize → OLS` benchmark is enforced in CI. |

The FEM/solver stack consists of:

| Layer | What ships |
| --- | --- |
| Elements | P2 quadratic triangles (degree-4 quadrature), Hex8 3-D solids (2×2×2 Gauss, patch-tested elasticity), plane-strain elastoplasticity |
| Direct & iterative solvers | Sparse direct LDLᵀ with RCM and minimum-degree orderings; ILU(0)-preconditioned restarted GMRES for nonsymmetric systems; Jacobi-preconditioned CG; a GPU sparse layer (CSR upload, SpMV, dual-dot reduction) driving CG on the native core |
| Eigenproblems | Lanczos with full reorthogonalization and deflation restarts; subspace iteration; generalized modal analysis (K, M) with consistent mass matrices |
| Nonlinearity & dynamics | J2 plasticity with radial return and consistent tangent under a generic Newton driver; Newmark-beta structural dynamics with Rayleigh damping |
| Post-processing | Rainflow counting with Basquin / Goodman / Miner fatigue assessment |
| Performance contract | Counting-sort CSR assembly, solves offloaded to a dedicated worker, GPU warm start with f64 CPU refinement — baseline-enforced in `bench/` |

The WGSL kernel library — radix-2 FFT, sparse SpMV, matrix multiply, k-means, D2Q9 lattice-Boltzmann collide/stream, all-pairs N-body and wave-equation leapfrog — pairs each GPU kernel with a deterministic CPU implementation for verification and fallback. The WGSL-based FEM eigensolvers follow the same dual-path contract.

## Built-in plugin catalog

The 246 plugins split into **236 scientific plugins that auto-load with the workbench and 10 fun plugins** available on demand, organized into **19 discipline groups** in the sidebar: charts, mathematics & statistics, physics, chemistry, biology, medicine, earth science, environment, astronomy, materials, engineering, economics, psychology, social science, data, computer science, effects, music & art science, and fun.

| Mechanism | Details |
| --- | --- |
| Declared contracts | Each plugin manifest carries a research-readiness tier (`research` / `quasi-research` / `demonstration` / `educational`), declared physical units, benchmark ids and a reproducibility flag — rendered as a color-coded badge in the marketplace and detail panel. |
| Science-output bus | Plugins publish structured conclusions (R², RMSE, LOOCV, confidence intervals, convergence and conservation diagnostics) to a unified output strip under the viewport, so every plot ships with its numbers and a citable result id. |
| Curated discovery | A marketplace catalog with tags, popularity and category filters; one-click **Send to Figure Studio** is available on `research`-tier plugins and on the visualisation chart family. |

![EM eigensolver — cavity mode report inside the workbench](apps/docs/assets/screenshots/plugins/em-eigensolver/solve-report.png)

*The electromagnetic eigensolver plugin: a cavity-mode solve with its report, diagnostics and export actions.*

A sample of the catalog across groups — quantum mechanics, epidemiology, structural engineering, climatology, earth observation and statistics:

| Physics | Biology |
| --- | --- |
| <img src="apps/docs/assets/screenshots/plugins/physics-schrodinger.png" alt="Schrödinger solver" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/bio-epidemic/seir.png" alt="SEIR epidemic model" height="210" /> |
| *Schrödinger equation eigenstates.* | *SEIR epidemic dynamics.* |
| <img src="apps/docs/assets/screenshots/plugins/eng-control.png" alt="Control systems" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/climatograph.png" alt="Climatograph" height="210" /> |
| *Control system step response.* | *Climate normals as a climatograph.* |
| <img src="apps/docs/assets/screenshots/plugins/env-earth3d.png" alt="3D Earth" height="210" /> | <img src="apps/docs/assets/screenshots/plugins/stats-clt.png" alt="Central limit theorem" height="210" /> |
| *Interactive 3D Earth visualization.* | *Central limit theorem sampling.* |

## Plugin platform

One stable SDK v1 contract serves the built-in catalog and third-party packages: a plugin declares inputs, parameters, outputs and an optional 3D renderer; the host handles file routing, parameter persistence and result recording, and passes data through a proxied API.

Third-party plugins ship as `.cspkg` packages with a validated manifest and an optional **Ed25519 signature**. They run in a **Web Worker** behind a postMessage RPC bridge with transferred `OffscreenCanvas` — plugins get data and rendering, while DOM and network access stay with the host. Built-in plugins use the same contract and the same sandbox, so "installed" and "isolated" mean the same thing for first-party and third-party code.

Documentation: [plugin system](apps/docs/technical/03-plugin-system.md) · [plugin guide](apps/docs/guide/plugins.md) · [SDK contract](apps/docs/sdk/v1-contract.md).

## Workbench capabilities

| Capability | Details |
| --- | --- |
| Project shell | Multi-view sidebar (Files / Git / Plugins), tabbed central viewport, right parameter panel, status bar with GPU and performance indicators; projects autosave and restore on relaunch. |
| File explorer & editors | Workspace-wide search (case / whole-word / regex), drag-in import with format detection by magic number, Git status badges on changed files; per-extension editors — `.py` / `.js` / `.r` in Monaco, `*.flow.json` in the Flow DAG editor, `*.block.json` in Blockly — each with an open-in-mode bridge. |
| Terminal | Multi-session terminal with a Python REPL (history, block continuation) plus shell-style workspace commands (`ls`, `grep`, `tree`, `run`, …) operating directly on the project file tree. |
| Command palette | `Ctrl/Cmd+K` jumps to tools, plugins, files and actions; guided first-run tours cover the workbench and project templates. |
| 3D model viewer | GLB / GLTF / STL / OBJ / PLY import with Draco and meshopt decoding, shaded / wireframe / normal / X-ray views, clipping plane, animation playback and distance measurement. |
| Central export menu | The active canvas exports as 600-dpi PNG (transparent option), 3D scenes as GLB / STL, research tables as CSV — downloaded or written straight into the project's `figures/` and `data/` directories. |
| Editor tabs | Drag to reorder, pin frequently used tabs, middle-click to close, or right-click for *Close others* / *Close to the right*. Unsaved editors are always routed through a save-or-discard prompt first. |
| Notifications | Toasts pause their countdown while hovered or focused so an action button stays reachable; the notification center groups history by category with a two-step clear and unread counts. |

### A consistent interface across suites

Standard, Flow, Block and Code modes, the research and engineering suites, the toolbox and the settings pages all draw from the same shared component library and design tokens. Page headers, card layouts, tables and chips follow one visual language, so moving between suites never means relearning the interface.

Small interaction details are handled throughout: keyboard navigation in the command palette wraps and supports Home / End / Page Up / Page Down, the tab strip scrolls with damped wheel and drag panning and fades at overflowing edges, side panels can be resized by dragging and double-clicked to restore their default width, and long lists glide rather than jump. General settings cover the notification dwell time and whether the last project is restored on launch; both keep their previous behaviour by default.

## AI assistant

A workbench panel with two engines:

| Engine | When it answers | How |
| --- | --- | --- |
| **Online agent** | A configured OpenAI-compatible endpoint + user authorization | A tool-calling loop over declarative host tools, streaming intermediate turns and tool events, with optional canvas vision. |
| **Offline rule engine** | Default mode, and the fallback whenever a network call fails | Intent matching and code synthesis from the current project's data files. |

The agent issues structured calls through JSON-Schema tools — plugin activation and parameter setting, canvas snapshots, data-file reads and writes, schema-aware data patching with autonomous column mapping, and code execution. Numbers come back with their `resultId`, so the assistant quotes recorded results verbatim instead of re-deriving them. Mutating tools are authorized separately from read-only ones, and individual tools can be switched off in a policy panel.

## Data scale

| Size | What works |
| --- | --- |
| ≤ 24 MB | Every supported format — full-precision in-memory parsing, profiling, plots, ETL. |
| 24 MB – ~2 GB | CSV/TSV streamed into DuckDB-WASM as Arrow batches; joins, aggregates and window queries run normally. |
| ~2 – 10 GB | The same streaming import within DuckDB's memory budget, with automatic disk spill; the working set stays one Arrow batch. |

Streaming statistics (Welford, t-digest, HyperLogLog) run in the same pass, so GB-scale column profiles cost O(1) memory per column.

## Testing and quality

| Quality gate | Coverage |
| --- | --- |
| Vitest unit suite | Data & I/O, the statistics kernel, plugins & sandbox, GPU compute, the Git adapter, the workspace VFS, science-output records and the three-mode IR round-trips. |
| 11 Playwright E2E scripts | Smoke, UI, 3D, plugins, WebGPU, block/code modes, AI samples and research modules. |
| L4 acceptance gate | 30 evidence cards, each requiring default results, a non-default run, export reconciliation, refresh restoration and independent recomputation. Reconciliation binds page metrics to a result sidecar and artifact SHA-256; all 30 cards pass and `pnpm run l4:gate` also recomputes every ResultRecord fingerprint before a tagged release. |
| Performance benchmarks | Baselines live in `bench/` and `native/ergalics-core/benches/numeric.rs`, enforced in CI by `scripts/check-rust-bench.mjs` and `scripts/build-budget.mjs` (including the 260 KB gzip WASM core budget). |

## The engine underneath

| Layer | Implementation |
| --- | --- |
| Numerical kernels | 14 reusable WGSL kernels on WebGPU; Rust core (`ergalics-core`) compiled to WebAssembly with native handles, DAG execution, explicit backend routing and a reproducibility ledger |
| Python | CPython via Pyodide in a dedicated worker; scientific packages auto-install on import |
| R | webR runtime (WASM build of R) |
| JavaScript / IR | One interpreter shared by Block and Code modes |
| SQL at scale | DuckDB-WASM over Apache Arrow batches |
| Storage | IndexedDB with a VFS abstraction; Git-backed project history |
| Extension | SDK v1 plugin contract; third-party `.cspkg` packages run in a Web Worker behind an RPC bridge, gated by Ed25519 signatures |

Workbench computation executes on your device and data stays in browser storage. The same build serves online, offline and air-gapped deployment. The optional online AI agent requires a separately configured endpoint.

## Run it locally

Use **Node.js 22** (as in CI) and the pnpm version pinned in `package.json`.
Run the following commands from the repository root. Turbo selects the
workspace for each app. The **Rust toolchain** (`wasm32-unknown-unknown`
target and `wasm-bindgen-cli`) is optional for `pnpm build:web`.

```bash
pnpm install
pnpm dev           # Studio (same as pnpm dev:studio)
pnpm dev:website   # official website
pnpm dev:docs      # docs site
pnpm dev:all       # all three dev servers

pnpm build:studio  # Studio only
pnpm build:website # official website only
pnpm build:docs    # docs only
pnpm build:all     # standalone builds of all three apps
pnpm build         # WASM → typecheck → Studio → embed docs
pnpm build:web     # Studio with embedded docs, no Rust step
pnpm build:wasm    # compile the Rust core
```

Use `pnpm preview:studio`, `pnpm preview:website` or `pnpm preview:docs` to
preview a standalone build. `pnpm preview` defaults to Studio.

The production build is written to `apps/studio/dist/`. The desktop and mobile wrappers under `deploy/` keep their own npm lockfiles.

Verification:

```bash
pnpm run verify     # typecheck + unit tests
pnpm run test:e2e   # Playwright end-to-end suites
```

After building Studio, run `pnpm run test:e2e pcb` to check PCB import, clearance, DC analysis and exports in isolation. The full suite includes this test. It generates its own board and uses software WebGL by default. Set both `PCB_GERBER_ZIP` and `PCB_BOM_HTML` to include the 550W sample. Set `PCB_VERIFY_HARDWARE=1` to use hardware WebGL.

### 550W PCB hardware regression

Set `PCB_GERBER_ZIP` and `PCB_BOM_HTML` to the original 550W V3.0 Gerber ZIP and InteractiveBOM HTML, then run `pnpm --silent bench:pcb:550w` on a machine with hardware WebGL. The command verifies the two fixture hashes. Set `BROWSER_PATH` to select a Chrome or Edge binary.

The benchmark solves the +5V path from H5.1 to C17.2 at 1 A. It checks the three formerly open pitches and the default coarse-pitch fallback, then compares voltage drop, signed barrel current, and power loss across three mesh resolutions.

The hardware test keeps all 94 OBJ instances enabled at 1800 × 1125. It orbits the board with the voltage heatmap off and on, then keeps the finest heatmap enabled for a component close-up, continuous zoom, the H5 header and the underside return via. Each view runs for six seconds. The 60 fps target requires at least 59.5 fps on average in each heatmap view, with frame intervals at or below 20 ms at P95 and 25 ms at P99. The JSON report also lists the longest frame and the number of frames over 25 ms. A failed check returns a nonzero exit code.

## Repository layout

| Path | Contents |
| --- | --- |
| `apps/studio/` | The workbench: React UI, core engines, plugin host and tests |
| `apps/docs/` | VitePress documentation, English and Simplified Chinese |
| `apps/website/` | Official website, gallery and marketplaces |
| `packages/sci-kernels/` | Shared science and statistics kernels |
| `packages/plugin-sdk/` | Plugin contract, host API types and result records |
| `packages/plugins/` | Built-in plugins and the plugin catalog |
| `packages/plugin-signing/` | Ed25519 signing and verification |
| `native/` | Rust workspace: `ergalics-core` (WASM/native kernels), `ergalics-node`, `ergalics-python`, `ergalics-android`, `ergalics-sandbox`, `ergalics-gpu`; requirements in `REQUIREMENTS.md` |
| `deploy/` | Windows, Linux, Android and desktop packaging |
| `tests/` | Unit, integration and acceptance suites |
| `bench/` | Performance baselines and acceptance evidence |

## Documentation

- [Getting started](apps/docs/guide/getting-started.md)
- [Architecture](apps/docs/guide/architecture.md)
- [Four working modes](apps/docs/technical/04-four-working-modes.md)
- [Research toolset](apps/docs/technical/05-research-toolset.md)
- [Testing and quality](apps/docs/guide/testing.md)
- [Native core & WebGPU](apps/docs/guide/native-core.md)
- [Rust requirements](native/REQUIREMENTS.md)
- [Documentation site](https://snowleopard-io.github.io/ErgalicsStudio/app/docs/)

Bug reports and feature requests go to [GitHub Issues](https://github.com/SnowLeopard-io/ErgalicsStudio/issues). Security issues: see [`SECURITY.md`](SECURITY.md).

## License

[MIT](LICENSE) © 2026 [SnowLeopard-io](https://github.com/SnowLeopard-io).
If you use Ergalics Studio in academic work, cite it as described in [`CITATION.cff`](CITATION.cff).
