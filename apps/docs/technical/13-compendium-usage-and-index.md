# Usage Guide and Document Index

## Chapter 9 Usage Guide

### 9.1 Stack and requirements

Ergalics Studio is a pure front-end single-page application. Its only hard dependency is a modern browser; the only optional local toolchain is Rust, used solely to compile the native core to WebAssembly.

| Layer | Choice |
| --- | --- |
| UI | React 19, react-router-dom 7, Zustand 5 |
| Language | TypeScript 5.7 (strict) |
| Build | Vite 8 + Vitest |
| Visualization | Canvas / WebGL, Three.js, WGSL compute shaders |
| Editors | Monaco Editor, Blockly 13 |
| Runtimes | Pyodide (CPython), webR, DuckDB-WASM, TensorFlow.js |
| Scientific I/O | h5wasm, netcdfjs, fitsjs, zarrita, parquet-wasm (with apache-arrow) |
| Packaging | fflate, lz-string |
| Native core | Rust (wasm32-unknown-unknown) + wasm-bindgen 0.2 |
| E2E | playwright-core driving headless Edge |
| License | MIT |

Browsers need WebGPU / WebAssembly / Web Workers / IndexedDB. WebGPU and WASM are optional: when missing, the welcome page reports it honestly and computation falls back to CPU implementations.

### 9.2 Install, run and build

```bash
pnpm install          # dependencies
pnpm run dev          # development server
pnpm run build        # full build: WASM core → typecheck → Studio → embed docs
pnpm run build:web    # front-end only (skips Rust)
pnpm run preview      # preview the production build
```

Quality gates:

```bash
pnpm test             # Vitest unit tests
pnpm run verify       # Turbo typecheck + Vitest unit tests
pnpm run test:e2e     # Playwright E2E suites (needs a local browser)
pnpm run bench        # benchmarks against baselines
```

`pnpm run build` is itself a gate: any failing step (WASM compile, Turbo typecheck, bundling, docs build) aborts it. `pnpm run lint` runs ESLint followed by `turbo run typecheck`; TypeScript strict mode is enforced in every workspace.

### 9.3 Data formats

CSV / TSV / DAT / TXT / MD; XY and XYE spectra; JSON grids and XYZ point clouds; MTX / NPY / NPZ matrices; CIF / POSCAR / VASP structures; GeoJSON / GPX / ASC geodata; FASTA / FA / VCF sequences; PNG / JPEG / WEBP / GIF images; HDF5, NetCDF, FITS, Zarr and Parquet scientific binaries; `.clproj` projects (lz-string compressed); `.cspkg` plugin packages (manifest and optional signature checked on load); `.cstheme` theme packs (declarative data only). Large files pass through chunked reading and content fingerprinting before a Worker pool parses them in parallel.

### 9.4 Sample assets

| Location | Contents |
| --- | --- |
| examples/data | Loadable sample datasets attached to built-in plugins |
| examples/projects | 11 real `.clproj` pipelines (signal analysis, binned statistics, dual-pipeline comparison, …) |
| examples/code | 9 Python sample programs (EDA pipeline, Monte Carlo π, signal smoothing, …) |
| src/editor/block/samples.ts | 5 block programs (galaxy scatter, telemetry line, random histogram, …) |
| src/core/templates | Discipline template catalog with deterministic datasets and 3–6 guided steps |

### 9.5 Contributing

Read the root README, `CONTRIBUTING.md`, `AGENT-REQUIREMENTS.md` and the relevant `PLUGIN-*-REQUIREMENTS.md` before changing code; new plugins or features need an end-to-end check; keep `pnpm run verify` green before committing. Fixed defects should become regression cases rather than one-off code edits.

### 9.6 License

MIT. Citation and archival metadata live in `CITATION.cff` (generated from package.json and checked in CI); tagged releases are archived to Zenodo with a DOI.

## Appendix: Document Index

| Document | Contents |
| --- | --- |
| 01 Product Introduction | Review-oriented overview: positioning, innovation, feature map, application scenarios, open-source governance and long-term plan |
| 02 System Architecture | Layered architecture, routing and page organisation, startup sequence, state management, rendering pipeline, directory and dependency rules |
| 03 Plugin System | Plugin contract, built-in plugins and research-grade suite plugins, marketplace and two-level loading, cspkg sandbox and Ed25519 signing, file routing |
| 04 Four Working Modes | Standard, Flow, Block and Code, and lossless round trips through one shared IR |
| 05 Research Toolset | One capability registry for research tools in seven groups plus industrial suites, per-tool responsibilities, entry points and inter-tool flow |
| 06 GPU Computing and Native Core | Native-core delivery and WebGPU / CPU fallback, the compute pipeline, reusable WGSL kernels |
| 07 Scientific Computing Subsystems | Statistics, scientific binary I/O, publication plotting and figure composition, reproducibility, uncertainty, modeling and inference |
| 08 Testing and Quality Assurance | Unit tests, E2E tests, performance baselines and size budgets, CI workflows and engineering scripts |
| Electromagnetic Resonance Eigensolver | Sparse Hermitian eigenvalues: Lanczos / LOBPCG / Jacobi-Davidson, MINRES shift-invert, certified residuals, 3D mode fields, Pyodide worker |
| Fluid Bidirectional Coupling Solver | 1D pipe network ↔ 3D field coupling: multirate stepping, coarse–fine subcycling, forward and reverse boundary coupling, millisecond valve control |
| Container Deployment Manual | One-command Docker orchestration and CLI reproduction of verification assertions and benchmarks |
| Application Scenario Library | Fine-grained scenarios, each mapped to a real plugin or research tool |
| 12 Plugin Catalog | Generated per-plugin table: id, Chinese and English names, description, discipline and autoload flag |
| 13 Usage Guide and Document Index | This page: stack, commands, data formats, sample assets, contributing and the document index |
| Ergalics Studio (this document) | Complete technical summary assembled from the chapters above |
| docs/guide (VitePress site) | User-facing documentation: introduction, architecture, mode guides, testing, roadmap, plugin development |

These documents evolve with the code: when code, configuration or tests change, verify and update the numbers and descriptions in the corresponding chapters.
