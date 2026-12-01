<div align="center">

<img src="apps/studio/public/ico.ico" alt="Ergalics Studio logo" width="88" />

<h1>Ergalics Studio</h1>

<p><b>An in-browser scientific computing workstation</b><br/>
No install · works offline · every computation runs in your browser</p>

[![CI](https://github.com/SnowLeopard-io/ErgalicsStudio/actions/workflows/ci.yml/badge.svg)](https://github.com/SnowLeopard-io/ErgalicsStudio/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-live-0891b2?style=flat-square)](https://snowleopard-io.github.io/ErgalicsStudio/app/docs/)
[![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![Gitee](https://img.shields.io/badge/mirror-Gitee-c71d23?style=flat-square)](https://gitee.com/cnt-code/ergalics-studio)

<a href="https://snowleopard-io.github.io/ErgalicsStudio/app/"><b>▶ Open the live workstation</b></a> ·
<a href="https://snowleopard-io.github.io/ErgalicsStudio/app/docs/">Documentation</a> ·
<a href="https://snowleopard-io.github.io/ErgalicsStudio/">Official website</a>

</div>

![Standard workbench — drag in data, see the result](apps/docs/assets/screenshots/platform/mode-standard-welcome.png)

---

## Overview

Ergalics Studio is a research workstation that runs entirely in the browser.
Open a URL and you get a full workbench: file tree, tabbed canvas, parameter
panel, terminal, Git panel and four interchangeable ways to build an analysis —
drag-and-drop, flow graphs, Blockly blocks, or Python / R / JavaScript code.

There is no server-side compute and no data upload. Numerical work runs on
WebGPU or the CPU; Python executes as real CPython through a Pyodide worker,
R through a bundled webR runtime. Projects, files and results live in
IndexedDB, so the same install works offline and on an air-gapped machine.

Everything is reproducible by design: each result carries a result id, the
SHA-256 of the exact input bytes, a full parameter snapshot and export
reconciliation data — not just a number on a canvas.

---

## Awards & Recognition 🏆

| Award | Competition | Awarded for |
| --- | --- | --- |
| **Innovation Software Award** | 4th OpenAtom Competition · 2026 Open-Source Industry Solutions Innovation Contest<br/>OpenAtom Foundation · Beijing Municipal Bureau of Economy and Information Technology | The Ergalics Studio platform itself |
| **Best Exploration Award** | 2026 Shanghai Open-Source Software Application Innovation Contest (OSCHINA)<br/>COMAC fluid-CFD topic | The Fluid 1D/3D bidirectional coupling solver built on Ergalics |

The OpenAtom track scores technical innovation, real-world deployment,
open-source governance and long-term maintainability (30 / 30 / 20 / 20).
Official winners lists:
[OpenAtom 2026](https://www.oschina.net/oa2026/winners) ·
[Shanghai 2026](https://www.oschina.net/os2026/winners).

---

## By the numbers

| | |
| --- | --- |
| **165 built-in plugins** | 155 scientific/analysis plugins load at startup, 10 fun tools on demand, across **19 discipline groups** |
| **4 workbench modes** | Standard · Flow · Block · Code, sharing one intermediate representation |
| **63 flow blocks** | DAG editor with incremental execution and content-addressed caching |
| **14 WGSL kernels** | Particles, N-body, LBM, FFT, k-means, sparse SpMV, matrix multiply, … |
| **4,500+ tests** | Vitest unit/integration suite plus 14 Playwright E2E scripts |
| **Web · Windows · Linux · Android** | One renderer, four distribution targets |

The plugin totals and the discipline list are generated from
`packages/plugins/src` — see the [plugin catalog](apps/docs/technical/12-plugin-catalog.md).
A test fails if the README or the welcome screen quotes a stale number.

---

## What's inside

### Four workbench modes

| Mode | What it is | Under the hood |
| --- | --- | --- |
| **Standard** | Drag files in, pick a plugin, tune parameters, export publication-ready figures | Plugin canvas, per-plugin CSV export, analysis overlays, central PNG export |
| **Flow** | Visual DAG of data sources, transforms, statistics and plots | 63-node catalog, topological execution, per-node hash cache, partial recompute |
| **Block** | Scratch-style Blockly editor for the same computation | Blockly 13, shared IR, bidirectional conversion to Flow and Code |
| **Code** | Monaco editor with Python / R / JavaScript and a translation preview | Real CPython in a Pyodide worker, full webR runtime, JS on the IR engine |

Switching modes translates the current graph through the shared IR, so an
analysis started as blocks can be finished as code and re-exported as a flow.
Details: [Flow](apps/docs/guide/flow-mode.md) ·
[Block](apps/docs/guide/block-mode.md).

![Flow mode — normalize, histogram, scatter](apps/docs/assets/screenshots/platform/mode-flow.png)

### Research modules

| Module | What it does |
| --- | --- |
| **Uncertainty** | Error propagation and confidence intervals for derived quantities |
| **Units** | Dimension-checked quantities across unit systems |
| **Run records** | Wet-lab and simulation runs with bench context, instruments and notes |
| **Lineage** | Every derived artifact links back to its inputs and parameters |
| **Figure Studio** | Publication-grade figure composition with panel-level provenance |
| **Notebook** | Cell-based narrative reports that re-execute against the live project |
| **Sweeps** | Parameter grids, response surfaces and batch re-runs |
| **SQL** | Query project datasets without leaving the workspace |
| **Reports** | One-click PDF/HTML reports with embedded methods and citations |
| **Repro lock** | Pins data hashes, parameters and environment for an exact re-run |
| **Inference / Causal** | Bayesian inference, d-separation, back-door adjustment, IPW, DiD |

Also included: 35 standalone research tools in 7 groups, a signal-processing
lab, a profiler, model management and a content-addressed build engine.
Overview: [research toolset](apps/docs/technical/05-research-toolset.md).

### Plugin ecosystem

165 built-in plugins across 19 disciplines — charts, mathematics &
statistics, physics, chemistry, biology, medicine, geography, environmental
science, astronomy, materials, engineering, economics, psychology, social
science, music & art science, computer science, data & AI, visual FX, and fun
tools.

- Third-party plugins ship as `.cspkg` packages with a manifest and an
  optional Ed25519 signature gate.
- Plugins run inside a dedicated Worker sandbox with a proxied host API.
- A marketplace catalog drives discovery and one-click installation.

Contract and lifecycle: [plugin system](apps/docs/technical/03-plugin-system.md) ·
[plugin guide](apps/docs/guide/plugins.md).

![N-body gravity — 4096 particles, fully on WebGPU](apps/docs/assets/screenshots/plugins/nbody-3d.png)

### Data, provenance and builds

Every result is a **trusted computation unit**: result id, `input.dataHash`
(SHA-256 of the ingested bytes), canonical `params` and `seed`, the real
execution backend (`webgpu` vs `cpu`), metrics, artifacts and benchmark
verdicts. Exports carry a JSON sidecar with the same record plus the export
file's own SHA-256, and a standalone `reproduce.py` rechecks the key numbers.

The build engine handles 10,000-node DAGs with cross-session IndexedDB
caching, partial recompute, per-step provenance and verifiable attestations.
Projects are Git-backed (branch, commit, clone, remote sync, auto-commit,
diff viewer) when a repository is enabled; otherwise they simply live in the
workspace.

### Deployment and engineering

The same React renderer ships as a web app, a Windows installer, a Linux
package and an Android APK. GitHub Actions covers CI, benchmarks, deployment,
release, security scanning and per-platform packaging. A report-only CSP is
served as a response header (plugins use `new Function` by design), the plugin
sandbox boundary is documented rather than implied, and the L4 acceptance
suite publishes an honest baseline: **8 PASS / 22 FAIL**, with every failure
reason written down in [`bench/l4-report.md`](bench/l4-report.md).

---

## Quick start

Prereqs: **Node.js ≥ 22** + **pnpm 12** (pinned by `packageManager`; install
with `npm install -g pnpm@12.18.0`, or `corepack enable pnpm` on Node 20/22).
The repository is a pnpm + Turborepo workspace — app workspaces live under
`apps/`, shared packages under `packages/` — so install and run scripts from
the repository root. A **Rust toolchain** (`wasm32-unknown-unknown` target +
`wasm-bindgen-cli`) is optional — `pnpm run build:web` ships a generated WASM
stub, and at runtime all compute runs on the browser-native WebGPU/CPU paths.

```bash
pnpm install        # install every workspace from the repository root
pnpm dev            # dev run (welcome page hardware self-check: WebGPU/WASM/IndexedDB)

pnpm run build      # wasm → typecheck → vite build → docs
pnpm run build:web  # frontend only (generates the WASM stub and the bundled docs copy, no Rust needed)
pnpm run build:wasm # compile the Rust core (needs the Rust toolchain)

pnpm run docs:dev   # docs site (apps/docs)
pnpm run build:docs # docs site → apps/docs/.vitepress/dist
```

Production builds output to `apps/studio/dist/`; the in-app docs copy lands in
`apps/studio/dist/docs/`. The desktop and mobile wrappers under `deploy/` keep
their own `package.json` and npm lockfiles.

---

## Repository layout

| Path | Contents |
| --- | --- |
| `apps/studio/` | The workstation — React UI, core engines, plugin host, tests |
| `apps/docs/` | VitePress documentation (English + 简体中文) |
| `apps/website/` | Official website: gallery, theme and plugin marketplaces |
| `packages/sci-kernels/` | Pure statistics / science kernels shared by plugins |
| `packages/plugin-sdk/` | Plugin contract, host API types, result records |
| `packages/plugins/` | The 165 built-in plugins and the catalog |
| `packages/plugin-signing/` | Ed25519 signing and verification |
| `native/ergalics-core/` | Rust → WASM core (source-delivered) |
| `deploy/` | Windows / Linux / Android packaging |
| `tests/` | Vitest suites, acceptance checks and L4 evidence |
| `bench/` | Performance baselines and the L4 report |

---

## Documentation and community

- **Documentation site** — [live docs](https://snowleopard-io.github.io/ErgalicsStudio/app/docs/),
  sources in [`apps/docs/`](apps/docs/)
  ([getting started](apps/docs/guide/getting-started.md),
  [architecture](apps/docs/guide/architecture.md),
  [plugin SDK](apps/docs/sdk/v1-contract.md),
  [testing](apps/docs/guide/testing.md))
- **Official website** — [gallery and marketplaces](https://snowleopard-io.github.io/ErgalicsStudio/)
- **Gitee mirror** — [gitee.com/cnt-code/ergalics-studio](https://gitee.com/cnt-code/ergalics-studio)
- **Roadmap** — [what is done and what is next](apps/docs/guide/roadmap.md)

---

## Contributing

1. Fork, branch, and keep changes small and test-covered.
2. `pnpm run verify` (typecheck + unit tests) must stay green; add E2E checks
   for new plugin or UI work.
3. Run `pnpm run test:e2e` before opening a pull request.
4. Re-run `pnpm run build:wasm` after touching `native/ergalics-core`, and
   `node apps/docs/scripts/gen-plugin-catalog.mjs` after adding a plugin.

Bug reports and feature requests: [GitHub Issues](https://github.com/SnowLeopard-io/ErgalicsStudio/issues).
Security issues: see [`SECURITY.md`](SECURITY.md).

---

## License and citation

[MIT](LICENSE) © 2026 [SnowLeopard-io](https://github.com/SnowLeopard-io).
If you use Ergalics Studio in academic work, please cite it as described in
[`CITATION.cff`](CITATION.cff).
