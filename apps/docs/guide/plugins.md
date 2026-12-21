# Plugin Development

## The Plugin interface

Every plugin implements the `Plugin` contract (`src/types/plugin.ts`):

```ts
interface Plugin {
  readonly manifest: PluginManifest;
  init(api: PluginApi): Promise<void> | void;      // required
  getParams(): ParamDefinition[] | Promise<...>;   // required
  destroy?(): Promise<void> | void;
  activate?(context: PluginRenderContext): Promise<void> | void;
  deactivate?(): Promise<void> | void;
  render?(container: ContainerCapabilities): Promise<void> | void;
  updateParams?(params: Record<string, unknown>): Promise<void> | void;
  compute?(input, onProgress?): Promise<ComputeResult>;
  loadData?(file: File): Promise<void> | void;
  loadValidatedData?(payload: ValidatedDataPayload): Promise<void> | void;
  getSupportedFormats?(): SupportedFormat[] | Promise<SupportedFormat[]>;
  renderToScene?(scene: Scene3DHandle): Promise<void> | void;
  onProjectSave?(): Promise<void> | void;
  onProjectLoad?(): Promise<void> | void;
}
```

Only `manifest`, `init` and `getParams` are required — the host cannot
register, wire, or configure a plugin without them. Everything else is
optional and probed with `?.` before being called, which is what lets a
minimal third-party package implement just `render`.

The host drives the lifecycle:

1. **load** — the module factory runs, then `init(api)` is called with the
   host `PluginApi`.
2. **activate** — the plugin receives `{ container, api }` and renders into
   the container (2D canvas, DOM, or the Three.js scene).
3. **params** — `getParams()` is resolved (possibly asynchronously — e.g. a
   sandboxed plugin answers over RPC) and shown in the right panel;
   user edits arrive via `updateParams`.
4. **deactivate / destroy** — `deactivate()` runs when the plugin stops
   being the active one (stop timers and animation loops, keep state);
   `destroy()` runs on unload and must release everything. Unloading an
   *active* plugin calls both, in that order.
5. **project hooks** — `onProjectSave()` fires after the project has been
   durably persisted; `onProjectLoad()` fires after a project's plugin state
   has been restored. Both are best-effort: a throwing hook is logged and
   never aborts the save/load that triggered it.

## Manifest

```jsonc
{
  "id": "com.example.analyzer",
  "name": "Analyzer",
  "version": "1.2.0",
  "author": "Example Corp",
  "description": "…",
  "license": "MIT",
  "entry": "dist/index.js",
  "sandbox": "isolated",            // "isolated" (default) | "trusted"
  "formats": [{ "extension": ".csv", "mimeTypes": ["text/csv"] }],
  "dataSchema": { "preset": "ergalics:tabular/xy-series" }, // or inline JSON Schema
  "nameI18n": { "zh-CN": "分析器" }
}
```

The `sandbox` field decides where the entry code executes (see below).
Built-in plugins always run in the host context.

## Data Contracts (`dataSchema`) & Online Data Editing

Declaring `formats` alone only tells the host which file extensions are accepted — users cannot immediately see the expected columns or constraints, and malformed CSVs risk throwing raw parser errors. Plugins can declare an optional **`dataSchema`** (`src/types/dataSchema.ts`) in their manifest so **one declaration powers five host capabilities**:

1. **Right-Panel Data Contract Card** — displays required/optional columns, data types, physical units, and value ranges right above parameters, with 4 direct actions (**Edit Data / Project Data / Upload / Template**).
2. **Zod v4 Pre-Validation & Pinpointed Diagnostics** — the host compiles the schema into a Zod validator before loading. Instead of throwing raw exceptions, violations open a row/column diagnostics table with one-click jump into the online editor or "Skip Invalid Rows & Load".
3. **Smart Column Mapping** — when incoming CSV headers differ from schema keys (e.g. `days, status` vs `time, event`), the host scores matches via exact keys, aliases, type inference, and column order, opening an interactive **Column Mapping** modal whenever confirmation is needed.
4. **Dual-Mode Online Data Editor** — users can enter and edit datasets directly inside the workbench without switching to Excel or an external editor. Opening **Edit Data** from a plugin launches a resizable **bottom drawer** with 300ms debounced **Live Sync** (canvas & `ScienceOutputStrip` update as you edit) and a one-click **Expand** button to switch to a full modal without losing drafts. Tabular schemas get a spreadsheet editor (Excel/CSV `Ctrl+V` block paste, Undo/Redo, per-cell Zod highlighting); JSON schemas get Monaco with JSON Schema autocomplete and diagnostics. Edits can be saved back to global project data (overwrite or save-as) and synced to workspace `data/` and other linked plugins.
5. **Cross-Plugin Reuse & Compatibility Badges** — the global **Data** modal annotates project files against the active plugin (`✓ Compatible` / `⇄ Map Cols` / `✕ Mismatch`).

### Option 1: Reference a Shared Semantic Preset (Recommended)

For standard scientific shapes, reference a built-in preset from `src/core/data-schema/presets.ts` and optionally override `title`, `minRows`, or `liveSync` (set `liveSync: false` for compute-heavy solvers):

```jsonc
{
  "dataSchema": {
    "preset": "ergalics:tabular/xy-series",
    "overrides": { "minRows": 3, "liveSync": true }
  }
}
```

Available presets include `ergalics:tabular/xy-series`, `xyz-points`, `xy-error`, `category-value`, `grouped-values`, `univariate`, `time-series`, `edge-list`, `survival-table`, `meta-analysis`, `doe-table`, `multi-numeric`, `geo-points`, `ergalics:json/node-link-graph`, `grid-2d`, `geojson`, and more. Plugins referencing the same preset automatically share dataset compatibility.

### Option 2: Inline JSON Schema (Draft 2020-12)

Custom datasets can declare pure JSON Schema directly (`kind`: `'tabular' | 'json' | 'text' | 'binary'`) with `x-ergalics` annotations for localized labels, column aliases, and physical units:

```jsonc
{
  "dataSchema": {
    "id": "primary",
    "kind": "tabular",
    "title": "Calibration Curve",
    "titleI18n": { "zh-CN": "校准曲线表" },
    "extensions": [".csv", ".tsv"],
    "minRows": 2,
    "allowExtraColumns": true,
    "rowSchema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "type": "object",
      "properties": {
        "conc": {
          "type": "number",
          "minimum": 0,
          "x-ergalics": { "labelI18n": { "zh-CN": "浓度" }, "aliases": ["c", "concentration"], "unit": "mg/L", "order": 1 }
        },
        "abs": {
          "type": "number",
          "x-ergalics": { "labelI18n": { "zh-CN": "吸光度" }, "aliases": ["a", "signal"], "order": 2 }
        }
      },
      "required": ["conc", "abs"]
    },
    "sampleRows": [
      { "conc": 0, "abs": 0.01 },
      { "conc": 5, "abs": 0.48 },
      { "conc": 10, "abs": 0.95 }
    ]
  }
}
```

> **Security guard (`.cspkg` install validation)**: `dataSchema` in third-party packages must be pure JSON. `validateManifest` rejects external `$ref`, nesting deeper than 12 levels, prototype-pollution keys, and nested-quantifier ReDoS regexes.

### Bidirectional JSON Schema ↔ Zod v4 & `loadValidatedData`

- **Bidirectional bridge** (`src/core/data-schema/`):
  - **Forward (Zod → JSON Schema)**: TypeScript authors can write Zod v4 models with `col(z.number().positive(), { unit: 'd', aliases: [...] })` and emit pure JSON via `defineTabularSchemaFromZod` / `defineJsonSchemaFromZod` (keeping `z.infer` type safety). Keep static `manifest.ts` files pure JSON without importing `zod` directly so the first-screen bundle stays lean.
  - **Reverse (JSON Schema → Zod)**: The host lazily compiles pure JSON Schemas via `compileJsonSchemaToZod` / `compileTabularRowToZod` (using Zod v4's native `z.fromJSONSchema()` plus strict scientific tabular cell coercion — empty cells and `NA` never silently turn into `0`).
- **Backwards-compatible delivery**:
  - Implement optional `loadValidatedData(payload)` to receive strongly typed, already-validated `payload.data` directly.
  - Legacy plugins that only implement `loadData(file)` require **zero code changes**: the host serializes the validated/mapped/edited data into a normalized `File` and passes it to `loadData(file)`.

## Container capabilities

```ts
interface ContainerCapabilities {
  three?: Scene3DHandle;        // host-managed Three.js scene (3D plugins)
  canvas2d?: HTMLCanvasElement; // shared 2D canvas
  dom?: HTMLDivElement;         // generic DOM container
  reportDataScale(n: number): void; // feed the perf panel
}
```

Declaring `renderToScene` makes the host materialize the Three.js scene for
your plugin — the 2D canvas and the scene are mutually exclusive by design,
and the host toggles visibility for you.

**Camera controls come from the host, so plugins need no input code.**

- **3D viewport** — drag to orbit, right-drag to pan, scroll to zoom;
  arrow keys pan, **WASD** moves along the view axes (hold **Shift** to
  boost), and **Q/E** yaw the camera around the target.
- **2D viewport** — drag to pan and scroll to zoom the shared canvas;
  double-click resets the view.

## PluginApi

Plugins interact with the host through a small, capability-limited API:
locale (`locale`, `t`, `onLocaleChange`), status/perf (`setStatus`,
`reportGpuTime`, `reportDataScale`), notifications (`notify`), **logging**
(`log`), **result export** (`exportFile`), **intermediate-result caching**
(`cache`), files (`openFile`, `readText`, `readBinary`), project-scoped
persistence (`getParam`, `setParam`), cancellation/foreground probes
(`onCancel`, `isActive`) with an optional self-reload (`reload`), and — when
a WebGPU device is available — GPU compute (`gpu`, see
[Native Core & WebGPU](native-core)).

### Logging (`api.log`)

```ts
api.log('info', 'loaded 4096 bodies', { file: file.name, ms: 12.4 });
```

Every line is recorded under the `plugin:<id>` scope into a bounded host
buffer and ships with **导出运行日志** (Top Bar → project dropdown), together
with the parameter snapshot and the run history. Use it instead of `console.*`:
console output is lost on reload and never reaches a bug report.

| level   | when to use                                              |
| ------- | -------------------------------------------------------- |
| `debug` | per-step detail, normally hidden                         |
| `info`  | lifecycle and data milestones                            |
| `warn`  | recovered problems (skipped rows, clamped parameters)    |
| `error` | failures the user must see                               |

Inside the isolated sandbox `log` is delivered over the RPC bridge, so it is
fire-and-forget — it never throws and never blocks the caller.

### Result export (`api.exportFile`)

```ts
api.exportFile('cleaned-series.csv', csvText, 'text/csv');
```

Hands a string, `ArrayBuffer`, or `Blob` to the host, which triggers a
download and releases the object URL. This is the sanctioned way to get
derived data out of a plugin (cleaned tables, fitted parameters, metrics).

### Intermediate-result cache (`api.cache`)

```ts
const key = `${file.name}:${file.size}`;
const cached = await api.cache.get<Float64Array>(key);
if (cached) return cached;
const parsed = parseExpensive(file);
await api.cache.set(key, parsed, 60 * 60 * 1000); // 1 h
```

A plugin-scoped, LRU-bounded (32 entries by default) scratch space for
results that are expensive to recompute but must not be persisted. Every
method is async because inside the sandbox the cache lives on the host.
It is dropped automatically when the plugin is unloaded — anything that must
survive a reload belongs in `setParam`.

### Sandbox caveat: promise-returning members

`getParam`, `setParam` and `cache.*` cross the RPC bridge inside the isolated
worker, so they resolve as promises there even though the host signatures are
synchronous. Always `await` them and never rely on a synchronous return
value if your package is meant to run in both contexts.

### GPU compute

`api.gpu` is present only when WebGPU is available (and inside the Worker
sandbox it is always absent), so always guard with `available`:

```ts
const gpu = api.gpu;
if (!gpu?.available) {
  // CPU fallback — same math, no GPU.
}

const data = gpu.createBuffer(
  bytes,
  GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
  'data',
);
const kernel = gpu.compileKernel({
  label: 'my.kernel',
  wgsl: myWgsl,                    // or a template from packages/sci-kernels/src/gpu/wgsl.ts
  workgroupSize: [64, 1, 1],
  bindings: [{ binding: 0, bufferType: 'storage' }],
});
data.write(particles);
gpu.run(kernel, [data], workgroups, 1, 1);   // bind group + dispatch + submit
const result = await data.read();            // readback copy (read() handles it)
```

> **Buffer usage note** — WebGPU only allows `MAP_READ` alongside `COPY_DST`,
> so a compute storage buffer cannot be mapped directly. Create it with
> `STORAGE | COPY_DST | COPY_SRC`; `read()` copies the results into a separate
> `MAP_READ | COPY_DST` readback buffer internally.

## Traceability: runs, parameters and logs

Reproducibility is a first-class concern, so the host records what happened
without any plugin code:

| Record | Details |
| --- | --- |
| **Run history** | Every host-driven data import is recorded with the plugin id, plugin version, file name, byte count, duration and outcome via `pluginStore.beginRun()` / `finishRun()`. |
| **Parameter snapshot** | `exportParameterSnapshot()` freezes each loaded plugin's *live* parameters next to its version, so a result can be attributed to the exact configuration that produced it. |
| **Log buffer** | The host logger keeps a bounded ring (500 records by default, tunable with `configureLogger({ bufferSize })`) of every `logger` / `api.log` line. |

**导出运行日志** (Top Bar → project dropdown) bundles all three into one JSON file:

```jsonc
{
  "generatedAt": "2026-09-12T11:30:00.000Z",
  "plugins":     [{ "id": "example.scatter", "version": "1.0.0", "active": true }],
  "parameters":  { "example.scatter": { "version": "1.0.0", "params": { "size": 3 } } },
  "runs":        [{ "id": "run-1", "pluginId": "example.scatter",
                    "kind": "data-import", "label": "clusters.csv",
                    "startedAt": 1757681400000, "durationMs": 42, "ok": true }],
  "logs":        [{ "at": "...", "level": "info", "scope": "plugin:example.scatter",
                    "message": "loaded 4096 points" }]
}
```

## Built-in plugin conventions

Built-in plugins share framework-level helpers through `src/core/` only:

| Convention | Rule |
| --- | --- |
| **Shared tooling** | Button factories, notifications, PNG/CSV export and the empty-state canvas live in `@/core/plugin-tools/` (`enhance.ts`, `table.ts`, `locale.ts`). Data-driven parsing helpers (`parseDelimited`, `stripHeaderIfNonNumeric`) are in `@/core/plugin-tools/table.ts`. |
| **No plugin-to-plugin imports** | A built-in must never import another built-in's module. Shared logic that several plugins need belongs in `src/core/` first; if it is plugin-specific enough to stay in `packages/plugins/src/`, put it in a shared file inside the plugin's own suite directory and have the suite's plugins import it there. |
| **Manifest naming** | Each plugin's manifest file is named after the plugin entry file (`scatter.ts` → `scatterManifest.ts`), and the entry imports it once without re-exporting it. |

## Built-in example plugins

234 scientific/core plugins (plus a further 11 `fun.*` toys
declaring `autoload: false` — 245 built-ins in total) ship in
`packages/plugins/src/builtin/` and cover the full plugin contract surface — 2D
canvas, host Three.js scene, `loadData`, `compute`, and the `api.gpu`
accelerated path. The table below is a representative cross-section; the
complete registry is `BUILTIN_PLUGINS` in `packages/plugins/src/builtin/index.ts`
(and the sidebar discipline mapping in `packages/plugins/src/categories.ts`); a generated
per-plugin table is published in [12 · Plugin Catalog](../technical/12-plugin-catalog):

| Plugin id           | Data                 | Capability                                        |
| ------------------- | -------------------- | ------------------------------------------------- |
| `example.point-cloud`   | `.xyz`           | 2D canvas point cloud                             |
| `example.point-cloud-3d`| `.xyz`, `.dat`   | Three.js `Points`, height ramp, auto-fit          |
| `example.particles`     | `.dat`           | 2D simulation + real WGSL integration kernel      |
| `example.timeseries`    | `.csv`           | 2D multi-series line chart                        |
| `example.histogram`     | `.dat`           | binning + log scale                               |
| `example.heatmap`       | `.json` (grid)   | viridis ramp                                      |
| `example.image`         | `.png`           | base64 image viewer                               |
| `example.contour`       | `.json` (grid)   | color ramp + marching-squares isolines            |
| `example.scatter`       | `.dat/.csv/.xyz` | 2D scatter with color channel                     |
| `example.nbody`         | `.json` (bodies) | 3-D all-pairs gravity, GPU + CPU                  |
| `example.protein`       | `.json` (network)| force-directed layout + component metrics         |
| `example.bar_chart`     | `.csv`           | grouped bars, orientation & palette               |
| `example.polar`         | `.csv`           | multi-series radar plot                           |
| `example.network`       | `.csv` (edges)   | force-directed layout, degree sizing              |
| `example.bubble`        | `.csv`           | bubble size + color channels                      |
| `example.violin`        | `.csv`           | kernel density + box overlay                      |
| `example.sankey`        | `.csv` (edges)   | proportional flow ribbons                         |
| `example.boxplot`       | `.csv`           | quartiles, whiskers, outliers                     |
| `example.parallel`      | `.csv`           | parallel coordinates, categorical coloring        |
| `example.errorband`     | `.csv`           | shaded confidence band around a line              |
| `example.treemap`       | `.csv`           | hierarchical rectangle layout (flat or nested)    |
| `example.qqplot`        | `.csv/.dat`      | normal quantile comparison + reference line       |
| `example.ai-training`   | `.csv`, `.json`  | 4 models (linear / non-linear NN / logistic / MNIST CNN), live loss curve, scatter+fit / decision boundary / digit grid |
| `example.fluid`         | `.json` (obstacle mask) | 2-D lattice-Boltzmann channel flow (D2Q9), WGSL collide + stream kernels, Kármán vortex street |
| `example.wave`          | `.json` (u / drive grids) | 2-D finite-difference wave equation (pulse / twin-source / double-slit), WGSL leapfrog kernel |
| `example.pendulum`      | `.json` (initial conditions) | RK4 double pendulum with a chaos ghost twin offset by 0.001 rad |
| `example.geomap`        | `.geojson`, `.json` | offline vector map with choropleth shading; Albers (China) / Web Mercator / equirectangular |
| `example.surface-3d` | `.json` (grid) | three-dimensional surface with height-ramped coloration and OrbitControls |
| `example.voxel-3d` | `.json` (field) | voxel volume/solid rendering with opacity and slicing |
| `example.electromag` | `.json` (charges / field) | interactive electromagnetic field & force visualization |
| `example.optics` | `.json` (rays / media) | ray-tracing optics lab with lenses, mirrors, media & focal readouts |
| `example.structure` | `.json` (truss members) | pin-jointed truss: axial-force coloring, utilization readouts & overload collapse |
| `example.em-eigensolver` | `.npz`, `.npy`, `.mtx` | sparse Hermitian eigenvalue solver (thick-restart Lanczos / LOBPCG / Jacobi-Davidson + MINRES shift-invert), 2-D spectrum report & 3-D mode fields, Pyodide worker |
| `example.fluid-cfd-coupler` | `.json` (network + 3-D field) | 1D pipeline–3D field bidirectional coupling with multi-rate time-step coordination, coarse–fine subcycling and millisecond valve control |
| `example.geo-solar` | `.json` (site) | solar elevation & day-length curves |
| `example.geo-climograph` | `.csv`/`.txt` (month,temp,precip) | climatograph of monthly normals |
| `example.geo-pop-pyramid` | `.csv` | population pyramid |
| `example.geo-interp` | `.csv` (points) | spatial interpolation |
| `example.geo-measure` | `.json` | distance & area measure |
| `example.geo-tissot` | `.json` (GeoJSON) | projection distortion (Tissot indicatrices) |
| `example.geo-terrain` | `.asc` | DEM terrain analysis |
| `example.geo-gpx` | `.gpx` | GPX track analysis |
| `example.geo-globe` | `.json` (GeoJSON) | interactive 3-D globe |
| `example.chem-crystal` | `.cif`, `.poscar`/`.vasp` | 3-D crystal unit cell |
| `example.chem-reaction` | `.json` (reaction scene) | 3-D reaction mechanism viewer |
| `example.bio-enzyme` | `.csv`/`.tsv`/`.json` (substrate,v₀) | enzyme kinetics (Michaelis–Menten) |
| `example.bio-epidemic` | `.json`/`.csv`/`.tsv` | epidemic modeling from daily case counts |
| `example.bio-seqalign` | `.fasta`/`.fa`/`.txt` | sequence alignment |
| `example.bio-popgen` | `.csv`/`.tsv`/`.json` (genotype counts) | population genetics |
| `example.env-aqi` | `.csv`/`.txt` (pollutant rows) | air quality index |
| `example.env-water` | `.csv`/`.txt` (site rows) | water quality |
| `example.env-greenhouse` | — | greenhouse effect |
| `example.env-carbon` | `.csv`/`.txt` (pools + fluxes) | carbon cycle |
| `example.env-biodiversity` | `.csv`/`.txt` (abundance matrix) | biodiversity indices |
| `example.env-plume` | — | pollutant dispersion |
| `example.env-earth3d` | — | 3-D global environment |
| `fx.ocean` | `.json` (sea-state preset) | Gerstner wave trains from a discretised Pierson–Moskowitz spectrum, Fresnel water body & marine haze |
| `fx.misty` | `.json` (scene preset) | layered misty-peaks renderer — ridged-noise ridge stack, sun-lit, aerial perspective & Koschmieder-visibility haze |

Ten additional **fun / utility** plugins (`fun.*`, e.g. Mandelbrot, Game of
Life, Koch Snowflake, Fireworks) declare `autoload: false` and are loaded on
demand from the built-in panel or the marketplace tab.

### Contour (`example.contour`)

![Contour — twin gaussian peaks with wavy ridge, viridis ramp + isolines](../assets/screenshots/plugins/contour.png)

*A 64×64 scalar field rendered as a viridis ramp plus marching-squares isolines — the sample twin-peak field. Demonstrates data-driven loading with the host auto-routing a `.json` grid to the plugin.*

A 64×64 scalar-field viewer: viridis color ramp plus marching-squares
isolines. Its grid normalization logic is covered by `builtinPlugins.test.ts`,
and the bundled sample (`field.json`) renders the twin-peak field above.

### AI Trainer (`example.ai-training`)

![AI Trainer — MNIST CNN trained for 10 epochs on a 200-image synthetic digit set, grid shows predictions (green) vs. ground truth (red)](../assets/screenshots/plugins/ai-mnist.png)

*In-browser model training: the MNIST CNN grid shows prediction (green) vs. ground truth (red) per digit after 10 epochs, alongside the live-updating loss curve.*

A drop-in for "train a small model in the browser without writing code".
Four model kinds — `linear`, `nonlinear-nn`, `logistic`, `mnist` — share the
same `Train` / `Stop` / `Export Weights` button surface and the same
live-updating loss curve. A handy reference for plugin authors because it
exercises several host features at once:

- **`loadData(file)`** parses tabular CSV through a single helper and
  accepts the MNIST 785-column `label,p0..p783` layout. The host router
  picks the right plugin from the file's extension, so dropping a CSV onto
  the canvas is enough to start training.
- **`button` parameters + `updateParams`** drive the training flow. The
  plugin publishes three buttons; each carries an `action` string
  (`train` / `stop` / `export`), and `updateParams` reads it back and
  dispatches. No custom `api.*` calls are required.
- **A long-running `compute` callback** streams progress via the
  `onProgress` hook so the loss curve and the lower panel repaint during
  training without blocking the UI.
- **Dynamic imports for heavy deps.** TensorFlow.js is ~2 MB and is
  *not* loaded by the auto-load step — `loadTf()` does
  `await import('@tensorflow/tfjs')` on first use, then prefers the WebGL
  backend and falls back to CPU. Plugin authors shipping a heavy native
  dep can follow the same pattern.
- **Bundled sample data lives in `examples/data/ai/`** (linear, non-linear,
  logistic, MNIST) and is exposed through the global **示例** dialog rather
  than a per-plugin "Load Sample" button, so the dialog stays the single
  entry point for one-click data.

### N-Body Gravity (`example.nbody`)

![N-Body Gravity — a 4096-body torus ring orbiting a central mass (3D, WGSL all-pairs)](../assets/screenshots/plugins/nbody-3d.png)

*4096-body torus ring orbiting a central mass: direct-summation gravity rendered as THREE.Points via the host Three.js scene, physics advancing on the device with the WGSL all-pairs kernel.*

A 3-D astrophysics demo: direct-summation gravity where every body feels the
pull of every other body — **O(N²) per step**. It declares `renderToScene`,
so the host materializes the Three.js scene and the plugin renders the bodies
as `THREE.Points` (colored by speed, camera auto-fit).

- **Data** — JSON initial conditions. Either an array of `[x, y, z, vx, vy,
  vz, mass]` tuples or objects with those keys:
  ```json
  { "bodies": [[0, 0, 0, 0, 0, 0, 50], [0.9, 0.18, 0.0, 0.01, 0, -1.56, 1]] }
  ```
  The bundled sample (`nbody.json`) is a 4096-body **torus ring** orbiting a
  central mass.
- **Compute** — the `GPU all-pairs` button (or `compute()`) uploads the
  bodies to an interleaved `[x,y,z,vx,vy,vz,mass]` storage buffer and
  dispatches a WGSL all-pairs kernel. Two buffers are used in **ping-pong** so
  every integration step stays on the device with no per-step read-back. On
  CPUs (or when `api.gpu` is absent) the identical integrator
  (`advanceNBodyCPU` in `packages/sci-kernels/src/gpu/wgsl.ts`) runs as a fallback.
- **Parameters** — `Bodies` (resample count), `Gravity G`, `Softening`,
  `Timestep`, `Compute steps`, a `Run` toggle (live animation), and the GPU
  compute button.
- The plugin is **data-driven**: it renders an empty scene until a `.json`
  file or sample data is loaded, and it never fabricates a dataset.

### Protein Interactions (`example.protein`)

![Protein Interactions — a force-directed layout of a 560-protein / ~1700-interaction network, colored and sized by degree](../assets/screenshots/plugins/protein-network.png)

*Force-directed (Fruchterman-Reingold) layout of the 560-protein PPI network, nodes colored and sized by degree; the layout anneals to convergence and reports connected components.*

A systems-biology demo. Loads a protein-protein interaction (PPI) network and
computes a **force-directed layout** (Fruchterman-Reingold spring-electrical
model) — O(V²) repulsion + O(E) attraction per iteration, annealed to
convergence — then reports biology-relevant metrics.

- **Data** — JSON with `proteins` (`{id, name}`) and `interactions`
  (`{source, target, weight}` or `[sourceIdx, targetIdx, weight]`):
  ```json
  {
    "proteins": [{ "id": "P0", "name": "Protein-0" }],
    "interactions": [{ "source": "P0", "target": "P1", "weight": 0.8 }]
  }
  ```
  The bundled sample (`protein.json`) is a 560-protein / ~1700-interaction
  modular network.
- **Compute** — the `Compute layout` button runs `Iterations` steps of the
  layout with simulated-annealing temperature decay, then reports the number
  of **connected components** (putative complexes/modules) and the largest
  component size via the `ComputeResult.output`.
- **Parameters** — `Proteins`, `Iterations`, `Repulsion (k)`, a `Run` toggle
  (live relaxation), and the compute button. The live animation anneals its
  temperature and auto-stops once settled, so nodes do not jitter.
- Nodes are colored by degree and sized by degree; edges are weighted.

### LBM Fluid (`example.fluid`)

![LBM Fluid — lattice-Boltzmann flow past an airfoil obstacle, Wind Flow view](../assets/screenshots/plugins/lbm-fluid.png)

*Lattice-Boltzmann (D2Q9) channel flow past an airfoil mask in the Wind Flow view; collide and stream run as WGSL kernels and develop a Kármán vortex street.*

A 2-D lattice-Boltzmann channel flow (D2Q9) around a user-supplied obstacle
mask. Collide and stream steps run as **WGSL kernels** (with a matching
`fluidStepCPU` fallback pinned by tests), and long obstacles develop a
Kármán vortex street.

- **Data** — JSON obstacle mask where `1` marks solid cells. The bundled
  sample (`fluid-obstacle.json`) is an airfoil profile.
- **Parameters** — `Inflow Speed`, `Relaxation (1/viscosity)`, `Lattice
  Detail`, `Steps / Frame`, a `View` selector (`Wind Flow` / vorticity and
  friends), plus `Run` / `Stop` and `Reset Flow`.
- Like every simulation plugin it is strictly data-driven: it starts empty
  and never fabricates a default scene.

### Wave Equation (`example.wave`)

![Wave Equation — twin-source interference pattern, orange/blue amplitude field](../assets/screenshots/plugins/wave-interference.png)

*2-D finite-difference wave equation (leapfrog WGSL kernel): the twin-source sample shows two circular waves interfering into the characteristic orange/blue amplitude lattice.*

A 2-D finite-difference wave equation on a grid, integrated by a **WGSL
leapfrog kernel** (`waveStepCPU` as tested CPU fallback).

- **Data** — JSON with a `u` grid and an optional drive grid (`< 0`
  barrier, `> 0` source amplitude). Three bundled samples cover the
  scenarios: `wave-pulse.json`, `wave-twin.json` (two-source interference),
  and `wave-slit.json` (double slit).
- **Parameters** — `Wave Speed`, `Damping`, `Steps / Frame`, `Run`/`Stop`,
  and `Reset Field`.

### Double Pendulum (`example.pendulum`)

![Double Pendulum — two trajectories diverging, HUD reads Ghost divergence: 137.42°](../assets/screenshots/plugins/double-pendulum.png)

*Two RK4-integrated double pendulums whose initial angles differ by only 0.001 rad; the HUD shows the live ghost divergence (137.42°) as the trajectories peel apart — a direct visual of chaos.*

A chaos demonstration: two double pendulums integrated with **RK4**, the
ghost twin starting at an angle offset of just **0.001 rad**. The HUD reads
out the live ghost divergence so sensitive dependence on initial conditions
is directly visible as the trajectories peel apart.

- **Data** — JSON initial conditions (angles + angular velocities). Bundled
  samples: `pendulum-chaos.json` and `pendulum-flip.json`.
- **Parameters** — `Mass 1/2`, `Length 1/2`, `Gravity`, `Speed`, a trail
  toggle, the `Chaos Ghost` toggle, and `Run`/`Stop`.

### GeoJSON Map (`example.geomap`)

![GeoJSON Map — China provinces choropleth in the Albers (China) projection](../assets/screenshots/plugins/geojson-map.png)

*Offline GeoJSON choropleth of China's provinces shaded by a property in the Albers (China) projection — no tile server, no network.*

An **offline** vector map: loads a GeoJSON FeatureCollection and shades each
feature by a chosen property (choropleth) — no tile server, no network.

- **Data** — `.geojson` (or `.json`) files. Bundled samples:
  `china-provinces.geojson` (province polygons with `adcode`) and
  `choropleth-sample.geojson`.
- **Parameters** — `Choropleth Property`, `Projection` (Albers (China) /
  Web Mercator / equirectangular), `Fill Opacity`, and a graticule toggle.
- `parseGeoJSON` — geometry and property extraction — is unit-tested in
  `geoPhysicsPlugins.test.ts` alongside the fluid / wave / pendulum logic.

All built-ins register via `BUILTIN_PLUGINS` in `packages/plugins/src/builtin/index.ts`
and their sample data via `BUILTIN_EXAMPLES` in `src/core/examples.ts`.

## Building a `.cspkg` package

A package is a ZIP with `manifest.json` + entry + assets:

```
my-plugin.cspkg
├── manifest.json
└── dist/
    └── index.js        # module whose default export is the plugin factory
```

The entry source is a function body that receives the (sandboxed) `api` and
returns a `Plugin` object.

### Signing & trust

The install pipeline verifies an **ed25519** signature embedded in the
manifest (`signature.fingerprint` / `sig` / `signer` / `signedAt`, optional
`pub`). Unsigned or unknown-key packages install only after an explicit
"trust this source" confirmation; tampered packages are always rejected.
A signing key may also be registry-restricted to sandboxed (`isolated`)
packages only — a `trusted` manifest signed by such a key is refused.

## Sandboxing

- **`isolated` (default)** — the entry runs inside a **Web Worker** with a
  postMessage RPC bridge (`src/core/sandbox.ts`). It has no access to the
  host page's globals, DOM, `window`, or stores. Canvas rendering works via
  an `OffscreenCanvas` transferred into the worker; `dom`/`three` handles
  are intentionally unavailable.
- **`trusted`** — executes directly in the host context with full DOM
  access. Use only for packages you control.

If Workers are unavailable, the loader falls back to a best-effort strict
`new Function` with shadowed globals and **warns the user** that this is not
a security boundary.

> **Honest limits**: workers share the origin's IndexedDB, so a malicious
> package could still read app data through it. Treat the sandbox as
> isolation from the page context, not from the origin's storage.
