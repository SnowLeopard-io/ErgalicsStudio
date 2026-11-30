//! Sparse matrix (CSR) layer for the GPU compute foundation.
//!
//! Uploads a CSR matrix as three storage buffers (values / colIdx / rowPtr),
//! compiles the SpMV kernel once, and dispatches `y = A·x` for iterative
//! solvers. The CG driver in `solver.rs` builds on these primitives.
//!
//! Precision: `f32`. The FEM CPU path keeps `f64`; the GPU path is intended
//! for large well-conditioned systems or as a preconditioner-grade fast
//! first solve — see `solver.rs` for the convergence contract.

use crate::buffer::GpuBuffer;
use crate::compute::{BindingDescriptor, ComputeKernel, KernelDescriptor};
use wasm_bindgen::prelude::*;
use web_sys::GpuDevice;

/// SpMV kernel: one thread per CSR row.
///
/// Bindings (buffer index → layout):
/// - 0 `values`    read-only storage, f32 per CSR entry
/// - 1 `colIdx`    read-only storage, u32 per CSR entry
/// - 2 `rowPtr`    read-only storage, u32, length rows+1
/// - 3 `x`         read-only storage, f32, length cols
/// - 4 `y`         read_write storage, f32, length rows
/// - 5 uniform     struct { rows: u32, _pad: u32 ×3 } (16 bytes)
const SPMV_WGSL: &str = r#"
struct Params {
  rows: u32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
};

@group(0) @binding(0) var<storage, read> values: array<f32>;
@group(0) @binding(1) var<storage, read> colIdx: array<u32>;
@group(0) @binding(2) var<storage, read> rowPtr: array<u32>;
@group(0) @binding(3) var<storage, read> x: array<f32>;
@group(0) @binding(4) var<storage, read_write> y: array<f32>;
@group(0) @binding(5) var<uniform> params: Params;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let row = gid.x;
  if (row >= params.rows) { return; }
  let start = rowPtr[row];
  let end = rowPtr[row + 1u];
  var sum = 0.0;
  for (var k = start; k < end; k = k + 1u) {
    sum = sum + values[k] * x[colIdx[k]];
  }
  y[row] = sum;
}
"#;

/// Workgroup-level dot-product kernel: computes two dots in one dispatch
/// (`a·b` and `c·d`) and writes per-workgroup partial sums, so the CG
/// iteration needs a single submit + a single small readback per step.
///
/// Bindings:
/// - 0 `a`        read-only storage, f32
/// - 1 `b`        read-only storage, f32
/// - 2 `c`        read-only storage, f32
/// - 3 `d`        read-only storage, f32
/// - 4 `partials` read_write storage, f32, length 2 × workgroupCount
///                ([0..nw) = a·b, [nw..2·nw) = c·d)
/// - 5 uniform    struct { n: u32, workgroups: u32, _pad: u32 ×2 }
const DOT_WGSL: &str = r#"
struct Params {
  n: u32,
  workgroups: u32,
  _pad0: u32,
  _pad1: u32,
};

@group(0) @binding(0) var<storage, read> a: array<f32>;
@group(0) @binding(1) var<storage, read> b: array<f32>;
@group(0) @binding(2) var<storage, read> c: array<f32>;
@group(0) @binding(3) var<storage, read> d: array<f32>;
@group(0) @binding(4) var<storage, read_write> partials: array<f32>;
@group(0) @binding(5) var<uniform> params: Params;

var<workgroup> tile_ab: array<f32, 64>;
var<workgroup> tile_cd: array<f32, 64>;

@compute @workgroup_size(64)
fn main(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wid: vec3<u32>,
) {
  let i = gid.x;
  let lane = lid.x;
  tile_ab[lane] = select(0.0, a[i] * b[i], i < params.n);
  tile_cd[lane] = select(0.0, c[i] * d[i], i < params.n);
  workgroupBarrier();
  // Tree reduction over the 64-lane tile.
  var stride = 32u;
  loop {
    if (stride == 0u) { break; }
    if (lane < stride) {
      tile_ab[lane] = tile_ab[lane] + tile_ab[lane + stride];
      tile_cd[lane] = tile_cd[lane] + tile_cd[lane + stride];
    }
    workgroupBarrier();
    stride = stride / 2u;
  }
  if (lane == 0u) {
    partials[wid.x] = tile_ab[0];
    partials[params.workgroups + wid.x] = tile_cd[0];
  }
}
"#;

/// A CSR matrix resident in GPU memory with a compiled SpMV pipeline.
#[wasm_bindgen]
#[derive(Clone)]
pub struct GpuCsrMatrix {
    device: GpuDevice,
    values: GpuBuffer,
    col_idx: GpuBuffer,
    row_ptr: GpuBuffer,
    kernel: ComputeKernel,
    rows: u32,
    cols: u32,
}

#[wasm_bindgen]
impl GpuCsrMatrix {
    /// Upload a CSR matrix and compile the SpMV pipeline.
    ///
    /// `values` holds the f32 nonzeros, `colIdx` / `rowPtr` the u32 CSR index
    /// arrays (rowPtr length = rows + 1).
    #[wasm_bindgen(constructor)]
    pub fn new(
        device: GpuDevice,
        rows: u32,
        cols: u32,
        row_ptr: &[u32],
        col_idx: &[u32],
        values: &[f32],
    ) -> Result<GpuCsrMatrix, JsValue> {
        if row_ptr.len() != rows as usize + 1 {
            return Err(JsValue::from_str("rowPtr length must be rows + 1"));
        }
        if col_idx.len() != values.len() {
            return Err(JsValue::from_str("colIdx and values lengths differ"));
        }
        let queue = device.queue();
        let row_ptr_buf = GpuBuffer::create_readable_storage(
            device.clone(),
            (row_ptr.len() as u32) * 4,
        )?;
        row_ptr_buf.write(&queue, u32_slice(row_ptr), 0)?;
        let col_idx_buf =
            GpuBuffer::create_readable_storage(device.clone(), (col_idx.len() as u32) * 4)?;
        col_idx_buf.write(&queue, u32_slice(col_idx), 0)?;
        let values_buf =
            GpuBuffer::create_readable_storage(device.clone(), (values.len() as u32) * 4)?;
        values_buf.write(&queue, f32_slice(values), 0)?;

        let kernel = ComputeKernel::compile(
            device.clone(),
            KernelDescriptor::new(
                "spmv".to_string(),
                SPMV_WGSL.to_string(),
                "main".to_string(),
                vec![64],
                vec![
                    BindingDescriptor::new(0, "read-only-storage".to_string()),
                    BindingDescriptor::new(1, "read-only-storage".to_string()),
                    BindingDescriptor::new(2, "read-only-storage".to_string()),
                    BindingDescriptor::new(3, "read-only-storage".to_string()),
                    BindingDescriptor::new(4, "storage".to_string()),
                    BindingDescriptor::new(5, "uniform".to_string()),
                ],
            ),
        )?;

        Ok(GpuCsrMatrix {
            device: device.clone(),
            values: values_buf,
            col_idx: col_idx_buf,
            row_ptr: row_ptr_buf,
            kernel,
            rows,
            cols,
        })
    }

    #[wasm_bindgen(getter)]
    pub fn rows(&self) -> u32 {
        self.rows
    }

    #[wasm_bindgen(getter)]
    pub fn cols(&self) -> u32 {
        self.cols
    }

    /// The compiled SpMV kernel (for host-managed multi-dispatch encoders).
    pub fn spmv_kernel(&self) -> ComputeKernel {
        self.kernel.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn values_buffer(&self) -> GpuBuffer {
        self.values.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn col_idx_buffer(&self) -> GpuBuffer {
        self.col_idx.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn row_ptr_buffer(&self) -> GpuBuffer {
        self.row_ptr.clone()
    }

    /// The GPU device this matrix lives on.
    #[wasm_bindgen(getter)]
    pub fn device(&self) -> GpuDevice {
        self.device.clone()
    }

    /// Compile the companion dot-product kernel (shared by the CG solver).
    pub fn compile_dot_kernel(device: GpuDevice) -> Result<ComputeKernel, JsValue> {
        ComputeKernel::compile(
            device,
            KernelDescriptor::new(
                "dot2".to_string(),
                DOT_WGSL.to_string(),
                "main".to_string(),
                vec![64],
                vec![
                    BindingDescriptor::new(0, "read-only-storage".to_string()),
                    BindingDescriptor::new(1, "read-only-storage".to_string()),
                    BindingDescriptor::new(2, "read-only-storage".to_string()),
                    BindingDescriptor::new(3, "read-only-storage".to_string()),
                    BindingDescriptor::new(4, "storage".to_string()),
                    BindingDescriptor::new(5, "uniform".to_string()),
                ],
            ),
        )
    }
}

/// Byte view of a `&[u32]` for `GpuBuffer::write`.
pub(crate) fn u32_slice(slice: &[u32]) -> &[u8] {
    // little-endian on wasm32 targets — matches GPU scalar layouts.
    unsafe {
        std::slice::from_raw_parts(slice.as_ptr() as *const u8, slice.len() * 4)
    }
}

/// Byte view of a `&[f32]` for `GpuBuffer::write`.
pub(crate) fn f32_slice(slice: &[f32]) -> &[u8] {
    unsafe {
        std::slice::from_raw_parts(slice.as_ptr() as *const u8, slice.len() * 4)
    }
}

/// Parse an f32 vector out of a GPU readback byte buffer.
pub(crate) fn bytes_to_f32(bytes: &[u8]) -> Vec<f32> {
    bytes
        .chunks_exact(4)
        .map(|chunk| {
            f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]])
        })
        .collect()
}
