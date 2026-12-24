//! GPU conjugate-gradient driver on top of the sparse layer.
//!
//! Runs the CG iteration on the GPU: one command submit per kernel step
//! (SpMV, dual dot-product reduction, vector updates) and one small
//! partial-sum readback per iteration for the convergence test, so host
//! traffic is O(workgroups) floats per step, independent of problem size.
//!
//! Precision contract: everything runs in `f32`. Convergence and the final
//! residual use the same relative terms as the CPU kernel
//! (`‖b − A·x‖` after max-|b| RHS scaling). For f64-grade results use this
//! solver as a fast first guess and refine on the CPU kernel (iterative
//! refinement): one round lifts an f32 solution to near-f64 accuracy for
//! SPD FEM systems.

use crate::buffer::GpuBuffer;
use crate::compute::{BindingDescriptor, ComputeKernel, KernelDescriptor};
use crate::sparse::{bytes_to_f32, f32_slice, GpuCsrMatrix};
use wasm_bindgen::prelude::*;
use web_sys::GpuDevice;

/// Vector-update kernel (three CG recurrences through one pipeline).
///
/// Bindings:
/// - 0 `a`      read_write storage, f32 (the updated vector)
/// - 1 `b`      read-only storage, f32 (the driving vector)
/// - 2 uniform  struct { alpha: f32, beta: f32, mode: u32, n: u32 }
///
/// Modes:
/// - 0 `x += alpha·p`   (a = x,  b = p)
/// - 1 `r -= alpha·Ap`  (a = r,  b = Ap)
/// - 2 `p = r + beta·p` (a = p,  b = r)
const VEC_UPDATE_WGSL: &str = r#"
struct Params {
  alpha: f32,
  beta: f32,
  mode: u32,
  n: u32,
};

@group(0) @binding(0) var<storage, read_write> a: array<f32>;
@group(0) @binding(1) var<storage, read> b: array<f32>;
@group(0) @binding(2) var<uniform> params: Params;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.n) { return; }
  if (params.mode == 0u) {
    a[i] = a[i] + params.alpha * b[i];
  } else if (params.mode == 1u) {
    a[i] = a[i] - params.alpha * b[i];
  } else {
    a[i] = b[i] + params.beta * a[i];
  }
}
"#;

/// Final state of a GPU CG run.
#[wasm_bindgen]
#[derive(Debug, Clone)]
pub struct GpuCgResult {
    solution: Vec<f32>,
    iterations: u32,
    residual: f32,
    converged: bool,
}

#[wasm_bindgen]
impl GpuCgResult {
    /// Solution vector (f32, length = rows).
    pub fn solution(&self) -> Vec<f32> {
        self.solution.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn iterations(&self) -> u32 {
        self.iterations
    }

    /// Final absolute residual ‖b − A·x‖ (max-|b| scaled like the CPU kernel).
    #[wasm_bindgen(getter)]
    pub fn residual(&self) -> f32 {
        self.residual
    }

    #[wasm_bindgen(getter)]
    pub fn converged(&self) -> bool {
        self.converged
    }
}

/// A conjugate-gradient solver bound to a CSR matrix resident on the GPU.
#[wasm_bindgen]
pub struct GpuConjugateGradient {
    device: GpuDevice,
    matrix: GpuCsrMatrix,
    spmv_params: GpuBuffer,
    dot_params: GpuBuffer,
    vec_params: GpuBuffer,
    partials: GpuBuffer,
    vec_kernel: ComputeKernel,
    dot_kernel: ComputeKernel,
    b_scale: f32,
    b_norm: f32,
    x: GpuBuffer,
    r: GpuBuffer,
    p: GpuBuffer,
    ap: GpuBuffer,
    rows: u32,
    workgroups: u32,
    zero_rhs: bool,
}

#[wasm_bindgen]
impl GpuConjugateGradient {
    /// Prepare the solver: scale `b` by max|b|, set up the vector work
    /// buffers, uniform blocks and the vector-update kernel.
    ///
    /// Non-finite entries of `b` abort preparation (mirrors the CPU kernel);
    /// a zero RHS marks the solve trivially convergent.
    #[wasm_bindgen(constructor)]
    pub fn new(matrix: GpuCsrMatrix, b: &[f32]) -> Result<GpuConjugateGradient, JsValue> {
        let device = matrix.device();
        let rows = matrix.rows();
        if b.len() != rows as usize {
            return Err(JsValue::from_str(
                "b length must equal the matrix row count",
            ));
        }
        let mut b_scale: f32 = 0.0;
        for value in b {
            if !value.is_finite() {
                return Err(JsValue::from_str("b contains a non-finite value"));
            }
            b_scale = b_scale.max(value.abs());
        }
        let zero_rhs = b_scale == 0.0;
        if zero_rhs {
            b_scale = 1.0; // arbitrary: nothing will be scaled anyway
        }
        let b_scaled: Vec<f32> = b.iter().map(|value| value / b_scale).collect();
        let mut b_norm_sq = 0.0f32;
        for value in &b_scaled {
            b_norm_sq += value * value;
        }
        let b_norm = b_norm_sq.sqrt();

        let queue = device.queue();
        let n_bytes = rows * 4;
        let zero = vec![0.0f32; rows as usize];

        let x = GpuBuffer::create_storage(device.clone(), n_bytes)?;
        x.write(&queue, f32_slice(&zero), 0)?;
        let r = GpuBuffer::create_storage(device.clone(), n_bytes)?;
        r.write(&queue, f32_slice(&b_scaled), 0)?;
        let p = GpuBuffer::create_storage(device.clone(), n_bytes)?;
        p.write(&queue, f32_slice(&b_scaled), 0)?;
        let ap = GpuBuffer::create_storage(device.clone(), n_bytes)?;
        ap.write(&queue, f32_slice(&zero), 0)?;

        // Workgroup geometry: 64 threads per workgroup (matches the kernels).
        let workgroups = rows.div_ceil(64);
        let partials = GpuBuffer::create_storage(device.clone(), workgroups * 2 * 4)?;

        // Uniform blocks. `vec_params` is rewritten before every vector
        // update; `queue.writeBuffer` is ordered on the GPU queue timeline,
        // so write → dispatch → write → dispatch reuse of one buffer is safe.
        let mut spmv_bytes = [0u8; 16];
        spmv_bytes[0..4].copy_from_slice(&rows.to_le_bytes());
        let spmv_params = GpuBuffer::create_uniform(device.clone(), 16)?;
        spmv_params.write(&queue, &spmv_bytes, 0)?;
        let mut dot_bytes = [0u8; 16];
        dot_bytes[0..4].copy_from_slice(&rows.to_le_bytes());
        dot_bytes[4..8].copy_from_slice(&workgroups.to_le_bytes());
        let dot_params = GpuBuffer::create_uniform(device.clone(), 16)?;
        dot_params.write(&queue, &dot_bytes, 0)?;
        let vec_params = GpuBuffer::create_uniform(device.clone(), 16)?;

        let vec_kernel = ComputeKernel::compile(
            device.clone(),
            KernelDescriptor::new(
                "cg-vec-update".to_string(),
                VEC_UPDATE_WGSL.to_string(),
                "main".to_string(),
                vec![64],
                vec![
                    BindingDescriptor::new(0, "storage".to_string()),
                    BindingDescriptor::new(1, "read-only-storage".to_string()),
                    BindingDescriptor::new(2, "uniform".to_string()),
                ],
            ),
        )?;
        let dot_kernel = GpuCsrMatrix::compile_dot_kernel(device.clone())?;

        Ok(GpuConjugateGradient {
            device,
            matrix,
            spmv_params,
            dot_params,
            vec_params,
            partials,
            vec_kernel,
            dot_kernel,
            b_scale,
            b_norm,
            x,
            r,
            p,
            ap,
            rows,
            workgroups,
            zero_rhs,
        })
    }

    /// Solve `A·x = b` and read the solution back.
    ///
    /// `tol` is the relative residual target, `max_iter` the iteration cap.
    /// Non-positive / non-finite `tol` falls back to 1e-6 (f32-appropriate).
    pub async fn solve(&self, tol: f32, max_iter: u32) -> Result<GpuCgResult, JsValue> {
        if self.zero_rhs {
            return Ok(GpuCgResult {
                solution: vec![0.0; self.rows as usize],
                iterations: 0,
                residual: 0.0,
                converged: true,
            });
        }
        let tol = if tol > 0.0 && tol.is_finite() {
            tol
        } else {
            1e-6
        };
        let mut rr = self.dot_rr().await?;
        let mut iterations: u32 = 0;
        let mut converged = (rr as f64).sqrt() <= (tol * self.b_norm) as f64;

        while !converged && iterations < max_iter {
            // SpMV: p → Ap, then (p·Ap, r·r) in one dual-dot dispatch.
            let (p_ap, rr_new) = self.dispatch_iteration().await?;
            if p_ap == 0.0 {
                break; // breakdown (singular or inconsistent system)
            }
            if !p_ap.is_finite() || !rr_new.is_finite() {
                // Broken iterate: fail fast instead of spinning to max_iter.
                let solution = self.read_solution().await?;
                return Ok(GpuCgResult {
                    solution,
                    iterations,
                    residual: f32::NAN,
                    converged: false,
                });
            }
            let alpha = rr / p_ap;
            let beta = rr_new / rr;
            // r -= alpha·Ap; x += alpha·p; p = r + beta·p
            self.vec_update(1, alpha, 0.0, &self.r, &self.ap)?;
            self.vec_update(0, alpha, 0.0, &self.x, &self.p)?;
            self.vec_update(2, 0.0, beta, &self.p, &self.r)?;
            rr = rr_new;
            iterations += 1;
            converged = (rr as f64).sqrt() <= (tol * self.b_norm) as f64;
        }

        let solution = self.read_solution().await?;
        Ok(GpuCgResult {
            solution,
            iterations,
            residual: rr.sqrt() * self.b_scale,
            converged,
        })
    }

    #[wasm_bindgen(getter)]
    pub fn matrix(&self) -> GpuCsrMatrix {
        self.matrix.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn rows(&self) -> u32 {
        self.rows
    }

    /// Max-|b| scaling used for the internal residual normalization.
    #[wasm_bindgen(getter)]
    pub fn b_scale(&self) -> f32 {
        self.b_scale
    }

    /// The solution buffer (for host-managed pipelines).
    #[wasm_bindgen(getter)]
    pub fn x_buffer(&self) -> GpuBuffer {
        self.x.clone()
    }
}

impl GpuConjugateGradient {
    /// SpMV (p → Ap) + dual dot (p·Ap, r·r) + one partial readback.
    async fn dispatch_iteration(&self) -> Result<(f32, f32), JsValue> {
        let spmv_bind = self.matrix.spmv_kernel().bind_group(&js_array(&[
            self.matrix.values_buffer().into(),
            self.matrix.col_idx_buffer().into(),
            self.matrix.row_ptr_buffer().into(),
            self.p.buffer().into(),
            self.ap.buffer().into(),
            self.spmv_params.buffer().into(),
        ]))?;
        self.matrix.spmv_kernel().dispatch(
            &self.device.queue(),
            spmv_bind,
            self.workgroups,
            1,
            1,
        )?;

        let dot_bind = self.dot_kernel.bind_group(&js_array(&[
            self.p.buffer().into(),
            self.ap.buffer().into(),
            self.r.buffer().into(),
            self.r.buffer().into(),
            self.partials.buffer().into(),
            self.dot_params.buffer().into(),
        ]))?;
        self.dot_kernel
            .dispatch(&self.device.queue(), dot_bind, self.workgroups, 1, 1)?;

        self.sum_partials().await
    }

    /// (p·Ap, r·r) from the last partials readback, summed on the host.
    async fn sum_partials(&self) -> Result<(f32, f32), JsValue> {
        let bytes = self.partials.read().await?;
        let partials = bytes_to_f32(&bytes);
        let nw = self.workgroups as usize;
        let mut sum_ab = 0.0f32;
        let mut sum_rr = 0.0f32;
        for (i, value) in partials.iter().enumerate() {
            if i < nw {
                sum_ab += value;
            } else {
                sum_rr += value;
            }
        }
        Ok((sum_ab, sum_rr))
    }

    /// Initial ‖r‖² (r = b at construction) via one dispatch + one readback.
    async fn dot_rr(&self) -> Result<f32, JsValue> {
        // Bind (r, r) into the a·b half; the c·d half mirrors it (unused).
        let dot_bind = self.dot_kernel.bind_group(&js_array(&[
            self.r.buffer().into(),
            self.r.buffer().into(),
            self.r.buffer().into(),
            self.r.buffer().into(),
            self.partials.buffer().into(),
            self.dot_params.buffer().into(),
        ]))?;
        self.dot_kernel
            .dispatch(&self.device.queue(), dot_bind, self.workgroups, 1, 1)?;
        let (ab, _) = self.sum_partials().await?;
        Ok(ab)
    }

    /// Encode one vector-update dispatch (submits eagerly, like SpMV/dot).
    fn vec_update(
        &self,
        mode: u32,
        alpha: f32,
        beta: f32,
        a: &GpuBuffer,
        b: &GpuBuffer,
    ) -> Result<(), JsValue> {
        let mut params = [0u8; 16];
        params[0..4].copy_from_slice(&alpha.to_le_bytes());
        params[4..8].copy_from_slice(&beta.to_le_bytes());
        params[8..12].copy_from_slice(&mode.to_le_bytes());
        params[12..16].copy_from_slice(&self.rows.to_le_bytes());
        self.vec_params.write(&self.device.queue(), &params, 0)?;
        let bind = self.vec_kernel.bind_group(&js_array(&[
            a.buffer().into(),
            b.buffer().into(),
            self.vec_params.buffer().into(),
        ]))?;
        self.vec_kernel
            .dispatch(&self.device.queue(), bind, self.workgroups, 1, 1)?;
        Ok(())
    }

    async fn read_solution(&self) -> Result<Vec<f32>, JsValue> {
        let bytes = self.x.read().await?;
        Ok(bytes_to_f32(&bytes))
    }
}

/// Build a `js_sys::Array` from a list of JS values (bind-group inputs).
fn js_array(values: &[JsValue]) -> js_sys::Array {
    values.iter().collect()
}

/// Public helper: readback bytes → f32 vector (TS-layer convenience).
#[wasm_bindgen]
pub fn readback_to_f32(bytes: &[u8]) -> Vec<f32> {
    bytes_to_f32(bytes)
}

/// Public helper: f32 slice → little-endian bytes (for manual uploads).
#[wasm_bindgen]
pub fn f32_to_bytes(values: &[f32]) -> Vec<u8> {
    values
        .iter()
        .flat_map(|value| value.to_le_bytes())
        .collect()
}

/// Public helper: u32 slice → little-endian bytes.
#[wasm_bindgen]
pub fn u32_to_bytes(values: &[u32]) -> Vec<u8> {
    values
        .iter()
        .flat_map(|value| value.to_le_bytes())
        .collect()
}
