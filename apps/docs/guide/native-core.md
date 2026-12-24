# Native Core & WebGPU

The Rust crate `native/ergalics-core` is the native layer of the platform,
compiled to `wasm32-unknown-unknown` and bound to JS with wasm-bindgen. The
generated bindings live in `apps/studio/src/native/`.

## API surface

| Export                  | Purpose                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `core_version()`        | crate version string                                                |
| `detect_file_kind(buf)` | magic-number file detection (used by the format loader)             |
| `GpuDeviceManager`      | adapter/device acquisition, with `forceFallbackAdapter` support     |
| `GpuInfo`               | adapter name/backend snapshot                                       |
| `GpuBuffer`             | GPU buffer: `new(device, label, size, usage)`, `create_storage`, `create_readable_storage`, `create_uniform`; `write(queue, bytes, offset)` upload, `read()` copies results back through a dedicated readback buffer |
| `KernelDescriptor`      | label, WGSL source, entry point, workgroup size, bindings           |
| `BindingDescriptor`     | one buffer binding: binding index, visibility, buffer type, dynamic offset, min size |
| `ComputeKernel`         | `compile(device, descriptor)`, `bind_group(gpuBuffers)`, `run(queue, gpuBuffers, x, y, z)`, `dispatch(queue, bindGroup, x, y, z)`, `compilation_info()` |
| `ComputeQueue`          | thin submit wrapper                                                 |

`ComputeKernel::compile` builds a **real** `GPUBindGroupLayout` from the
binding descriptors before compiling the pipeline — shaders that read/write
storage buffers or uniforms can be compiled and dispatched. The kernel keeps
its layout, so `bind_group(buffers)` materializes a bind group with buffer
*i* bound at index *i*, and `run()` does bind-group + dispatch + submit in a
single call — the whole accelerated path (upload → run → read back) is now
native.

`compilation_info()` returns shader diagnostics (severity + line/column +
message) asynchronously, so WGSL errors can be surfaced to the user instead
of failing silently.

`GpuBuffer::read()` returns the buffer's bytes as a `Uint8Array`. WebGPU
forbids combining `MAP_READ` with `STORAGE`, so the buffer itself is never
mapped: `read()` copies the contents into a separate `MAP_READ | COPY_DST`
readback buffer (`copyBufferToBuffer` through a command encoder), maps that,
and returns the bytes. Storage buffers therefore carry `STORAGE | COPY_DST |
COPY_SRC` (writable from JS and copyable out) rather than `MAP_READ` —
`create_storage`/`create_readable_storage` both do this.

## web-sys calling conventions

These quirks cost real time when working on the crate — write them down:

| Quirk | Convention |
| --- | --- |
| Unstable feature gate | The GPU APIs require `--cfg=web_sys_unstable_apis` (already set in `native/.cargo/config.toml`). |
| Receiver-style free functions | web-sys 0.3 methods: `GpuDevice::create_compute_pipeline(&device, &desc)`. |
| Dictionary types use static setters | `GpuBindGroupLayoutEntry::set_buffer(&entry, &layout)`. |
| Descriptor constructors take slices, not JS arrays | `GpuBindGroupLayoutDescriptor::new(&entries)`. |
| No `Option<&T>` parameters | wasm-bindgen parameters cannot be `Option<&T>`; use owned values (`bind_group: GpuBindGroup`). |
| **`Vec<T>` of wasm-bindgen classes is destructive** | Passing `Vec<GpuBuffer>` into a method transfers ownership and `__destroy_into_raw()`s each JS wrapper, so a second call with the same buffers throws "array contains a value of the wrong type". Methods that run repeatedly must take references or `&js_sys::Array` and cast elements with `dyn_ref` (e.g. `run`/`bind_group` take an array of raw `GPUBuffer`s). |
| Deprecated entry point | `GpuProgrammableStage::entry_point` is deprecated — use `set_entry_point`. |

## Rebuilding

```bash
pnpm run build:wasm
```

Requirements: the `wasm32-unknown-unknown` target and `wasm-bindgen-cli`
(installed automatically if missing). The script regenerates
`src/native/ergalics_core.{js,wasm,d.ts}`. The `.js`/`.wasm` artifacts are
git-ignored; the `.d.ts` files are tracked so typechecking works on clean
clones.

## Host-side GPU service

`src/core/gpu.ts` owns the adapter/device lifecycle on the JS side:

- requests a high-performance adapter, with a `cpu-fallback` mode;
- listens for `uncapturederror` and flags out-of-memory;
- exposes `getGpuBackend()` / `subscribeGpu()` for the UI;
- does not measure compute time itself — plugins report real kernel time
  through `api.reportGpuTime()`, which the perf panel consumes.

## Compute service & plugin surface

`src/core/compute.ts` is the plugin-facing GPU compute service
(`PluginApi.gpu`). It resolves a backend device from `gpu.ts` and routes
through the **Rust/WASM core** (`GpuBuffer` + `ComputeKernel`) when the
module is loaded, otherwise through the **raw WebGPU API** (dev mode). Both
paths expose the same primitives:

| Primitive | Behavior |
| --- | --- |
| `createBuffer(size, usage, label)` | Upload via `write(data, offset)`, read back via `read()`. |
| `compileKernel({ wgsl, workgroupSize, bindings, ... })` | WGSL kernel handle with `compilationInfo()` diagnostics. |
| `run(kernel, buffers, x, y, z)` | Bind group + dispatch + submit. |

Plugins reach it as `api.gpu` and must check `available` — when WebGPU is
absent, `api.gpu` is `undefined` and plugins fall back to CPU. Reusable WGSL
templates live in `packages/sci-kernels/src/gpu/wgsl.ts` (particle integration, 3-D all-pairs
N-body gravity, histogram, heatmap, point-cloud projection,
lattice-Boltzmann collide/stream, wave leapfrog, matmul, FFT and k-means
kernels, each with host-side pack/unpack helpers that mirror the kernel
math for the CPU fallback).

The example Particles plugin exercises the single-buffer path: it uploads an
interleaved `[x, y, vx, vy]` storage buffer plus a uniform params buffer,
dispatches the WGSL integration kernel, reads the result back, and reports
real GPU time. The N-Body plugin exercises the heavier all-pairs path: a
`[x, y, z, vx, vy, vz, mass]` layout, a `read-only-storage` source buffer plus
a `storage` destination buffer, and **ping-pong buffers** so every integration
step stays on the device with no per-step read-back. See [Roadmap](roadmap).

## Rust compute takeover

Beyond GPU bindings, `ergalics-core` now owns data residency, pipeline operators,
DAG scheduling and execution provenance. The same crate is compiled to
`wasm32-unknown-unknown` for the browser and to native hosts through
`ergalics-node` (napi-rs), `ergalics-python` (PyO3) and `ergalics-android` (JNI).

### Table and tensor handles

| Export | Purpose |
| --- | --- |
| `csv_table_handle_js` / `json_table_handle_js` / `scientific_table_handle_js` | Parse bytes into a `u64` handle (`bigint` in JS) with column descriptors, row count, source BLAKE3 hash and diagnostics. |
| `table_column_view_js` / `tensor_column_view_js` | Return `ColumnView { ptr, len, offset, stride, dtype }` into Rust-owned memory. |
| `table_column_slice_js` / `table_text_slice_js` | Copy a bounded numeric or text slice for rendering; no full-column JS heap copy. |
| `tensor_register_f64_js` | Register a strided `f64` tensor in the handle arena. |
| `handle_drop_js` / `handle_count_js` | Explicitly release a handle / inspect arena occupancy. |

TS helpers in `apps/studio/src/core/nativeKernel.ts` wrap these exports and
validate bounds before crossing the WASM boundary.

### Native operators, DAG execution and provenance

| Export | Purpose |
| --- | --- |
| `native_kernel_list_js` / `kernel_execute_js` | List and invoke the 16 native pipeline operators (`normalize-table`, `filter-table`, `resample-table`, `ols-regression`, `histogram-from-data`, `fft-spectrum`, `smooth-series`, `series-derivative`, `interpolate-series`, `merge-series`, `matrix-to-series`, `matrix-normalize`, `heat-diffusion`, `gradient-magnitude`, `golden-section-min`, `export-bundle`). Outputs are `ResearchArtifact`-compatible payloads. |
| `dag_execute_json_js` | Execute a `DagSpec` in Rust with BLAKE3 content-addressed caching, checkpoint resume, cancellation and node-level error attribution (`execute_dag_ports` / `execute_dag_parallel_ports`). |
| `choose_backend_js` | Shared backend decision (`wasm` / `native` / `gpu-f32` / `cpu-f64` / `ts`) using row/column counts, GPU availability and `BackendPreference`. |
| `kernel_manifest_hash_js` / `execution_record_verify_js` | BLAKE3 digest over the kernel inventory and verification of a sealed `ExecutionRecord` hash chain (kernel manifest hash, precision contract, seed, backend, source hash and parameter snapshot). |

`apps/studio/src/core/runtimeRouter.ts` exposes the runtime configuration
(`preference`, `killSwitch`, `shadowCompare`, `nativeRowThreshold = 20_000`,
`gpuMinElements = 1_000_000`) and keeps a visible execution ledger.
`apps/studio/src/core/pipeline/nativeExecution.ts` compiles a `PipelineSpec` to
a `DagSpec` when all steps have native kernels, or routes native steps through
`kernel_execute_js` and keeps the rest on TypeScript. Any failure, cancellation,
kill switch or missing native module falls back explicitly with a recorded
`fallbackReason`; the Flow workbench displays the active backend and allows
switching between auto, native and TS.

### Solvers, formats, parallelism and budgets

- Advanced solvers: `amg_solve_f64`, `newton_f64`, `integrate_second_order`
  (Newmark-β and HHT-α) and `preconditioned_cg_f64`.
- Scientific readers: FITS, EDF, NetCDF3, mzML and a minimal HDF5 reader behind
  the `formats` feature; Arrow IPC and Parquet readers in `native-formats` on
  non-WASM hosts.
- Deterministic parallelism: `rayon` (`parallel` feature) backs parallel dense
  matmul, CSR SpMV and level-synchronous DAG execution with fixed reduction order.
- Budgets: `formats` and `parallel` are optional so the WASM core stays at
  roughly 234 KB gzip against a 260 KB gzip gate in `scripts/build-budget.mjs`;
  `pipeline_e2e_normalize_ols` in `native/ergalics-core/benches/numeric.rs`
  provides an end-to-end baseline enforced by `scripts/check-rust-bench.mjs`.

See [`native/REQUIREMENTS.md`](../../../native/REQUIREMENTS.md) for the full
requirement baseline and acceptance criteria.
