//! Backend selection and precision fallback (RS-10.4, RS-10.6).
//!
//! A single deterministic decision layer chooses between CPU f64, GPU f32 with
//! iterative refinement, and TS fallback. The decision, including fallback
//! reasons, is returned so it can be attached to the execution ledger.

use super::cg::cg_solve_f64;
use super::contract::NumericContract;
use super::sparse::CsrMatrix;
use super::{NumericError, SolveResult};
use serde::{Deserialize, Serialize};

/// Rows above which the native/WASM path is preferred over small-task TS.
pub const NATIVE_ROW_THRESHOLD: usize = 20_000;
/// Elements above which GPU dispatch is considered (otherwise transfer cost dominates).
pub const GPU_MIN_ELEMENTS: usize = 1_000_000;
/// Bytes above which columnar buffers must stay in the Rust handle arena.
pub const HANDLE_ARENA_THRESHOLD_BYTES: usize = 1_000_000;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum BackendPreference {
    #[default]
    Auto,
    Native,
    Wasm,
    Gpu,
    Cpu,
    Ts,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackendDecision {
    pub backend: String,
    pub precision: String,
    pub refine_steps: usize,
    pub reason: String,
    pub fallback_reason: Option<String>,
}

pub fn should_use_handle_arena(bytes: usize) -> bool {
    bytes >= HANDLE_ARENA_THRESHOLD_BYTES
}

/// Choose a backend for a kernel invocation without executing it.
pub fn choose_backend(
    kernel_id: &str,
    rows: usize,
    cols: usize,
    has_gpu: bool,
    has_native: bool,
    preference: BackendPreference,
) -> BackendDecision {
    let elements = rows.saturating_mul(cols.max(1));
    let gpu_eligible = matches!(kernel_id, "matmul" | "cg" | "fft" | "spmv");
    let base_backend = match preference {
        BackendPreference::Ts => "ts",
        BackendPreference::Cpu => "cpu-f64",
        BackendPreference::Gpu => "gpu-f32",
        BackendPreference::Wasm => "wasm-f64",
        BackendPreference::Native => "native-f64",
        BackendPreference::Auto => {
            if has_gpu && gpu_eligible && elements >= GPU_MIN_ELEMENTS {
                "gpu-f32"
            } else if has_native && rows >= NATIVE_ROW_THRESHOLD {
                "native-f64"
            } else if rows >= NATIVE_ROW_THRESHOLD {
                "wasm-f64"
            } else {
                "ts"
            }
        }
    };
    let (backend, precision, refine_steps, fallback_reason) =
        if base_backend == "gpu-f32" && !has_gpu {
            (
                "cpu-f64",
                "f64",
                0,
                Some("gpu adapter unavailable".to_string()),
            )
        } else if base_backend == "gpu-f32" {
            ("gpu-f32", "f32", 1, None)
        } else if base_backend == "ts" {
            ("ts", "f64", 0, None)
        } else {
            (base_backend, "f64", 0, None)
        };
    BackendDecision {
        backend: backend.to_string(),
        precision: precision.to_string(),
        refine_steps,
        reason: format!(
            "kernel={kernel_id} rows={rows} elements={elements} preference={preference:?}"
        ),
        fallback_reason,
    }
}

/// Execute CG using the requested backend policy. `gpu_solve` receives the
/// f32 CSR/ rhs representation and returns an f32 iterate; one f64 residual
/// refinement step is applied afterwards to satisfy `NumericContract`.
pub fn dispatch_cg<F>(
    csr: &CsrMatrix<f64>,
    b: &[f64],
    contract: NumericContract,
    decision: &BackendDecision,
    gpu_solve: Option<F>,
) -> Result<(SolveResult<f64>, BackendDecision), NumericError>
where
    F: Fn(&[u32], &[u32], &[f32], &[f32], f32, usize) -> Result<Vec<f32>, String>,
{
    if decision.backend == "gpu-f32" {
        if let Some(gpu) = gpu_solve {
            let row_ptr: Vec<u32> = csr.row_ptr.iter().map(|&v| v as u32).collect();
            let col_idx: Vec<u32> = csr.col_idx.iter().map(|&v| v as u32).collect();
            let values: Vec<f32> = csr.values.iter().map(|&v| v as f32).collect();
            let rhs: Vec<f32> = b.iter().map(|&v| v as f32).collect();
            match gpu(
                &row_ptr,
                &col_idx,
                &values,
                &rhs,
                contract.tol as f32,
                contract.max_iter,
            ) {
                Ok(initial) if initial.len() == csr.rows => {
                    let mut x: Vec<f64> = initial.into_iter().map(|v| v as f64).collect();
                    let b_scale = b.iter().map(|v| v.abs()).fold(0.0_f64, f64::max);
                    if b_scale == 0.0 {
                        return Err(NumericError::ZeroRightHandSide);
                    }
                    let mut residual = csr.residual(&x, b)? / b_scale;
                    for _ in 0..decision.refine_steps.max(1) {
                        let r = csr.matvec(&x)?;
                        let dr: Vec<f64> = b.iter().zip(r).map(|(bi, ri)| bi - ri).collect();
                        let corr = cg_solve_f64(csr, &dr, contract.tol, contract.max_iter)?;
                        for (xi, ci) in x.iter_mut().zip(corr.solution) {
                            *xi += ci;
                        }
                        residual = csr.residual(&x, b)? / b_scale;
                    }
                    return Ok((
                        SolveResult {
                            solution: x,
                            iterations: decision.refine_steps.max(1),
                            residual,
                            converged: residual <= contract.tol,
                        },
                        decision.clone(),
                    ));
                }
                Ok(_) => {
                    let mut fallback = decision.clone();
                    fallback.backend = "cpu-f64".into();
                    fallback.precision = "f64".into();
                    fallback.refine_steps = 0;
                    fallback.fallback_reason = Some("gpu output length mismatch".into());
                    let sol = cg_solve_f64(csr, b, contract.tol, contract.max_iter)?;
                    return Ok((sol, fallback));
                }
                Err(reason) => {
                    let mut fallback = decision.clone();
                    fallback.backend = "cpu-f64".into();
                    fallback.precision = "f64".into();
                    fallback.refine_steps = 0;
                    fallback.fallback_reason = Some(reason);
                    let sol = cg_solve_f64(csr, b, contract.tol, contract.max_iter)?;
                    return Ok((sol, fallback));
                }
            }
        }
        let mut fallback = decision.clone();
        fallback.backend = "cpu-f64".into();
        fallback.precision = "f64".into();
        fallback.fallback_reason = Some("gpu kernel unavailable".into());
        let sol = cg_solve_f64(csr, b, contract.tol, contract.max_iter)?;
        return Ok((sol, fallback));
    }
    let sol = cg_solve_f64(csr, b, contract.tol, contract.max_iter)?;
    Ok((sol, decision.clone()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::numeric::sparse::spd_tridiagonal;

    #[test]
    fn decision_thresholds_and_gpu_fallback() {
        let auto_small = choose_backend("matmul", 10, 10, true, true, BackendPreference::Auto);
        assert_eq!(auto_small.backend, "ts");
        let auto_big = choose_backend("matmul", 2_000, 1_000, true, true, BackendPreference::Auto);
        assert_eq!(auto_big.backend, "gpu-f32");
        assert_eq!(auto_big.refine_steps, 1);
        let no_gpu = choose_backend("matmul", 2_000, 1_000, false, true, BackendPreference::Gpu);
        assert_eq!(no_gpu.backend, "cpu-f64");
        assert!(no_gpu.fallback_reason.is_some());
    }

    #[test]
    fn gpu_precision_refinement_meets_contract_and_falls_back_on_error() {
        let n = 16;
        let csr = spd_tridiagonal(n, 2.0, |v| v);
        let b = vec![1.0; n];
        let contract = NumericContract::default();
        let decision = choose_backend("cg", n, n, true, true, BackendPreference::Gpu);
        let fake_gpu =
            |_rp: &[u32], _ci: &[u32], _v: &[f32], rhs: &[f32], _tol: f32, _it: usize| {
                Ok(rhs.to_vec()) // deliberately poor f32 initial guess
            };
        let (sol, used) =
            dispatch_cg(&csr, &b, contract.clone(), &decision, Some(fake_gpu)).unwrap();
        assert_eq!(used.backend, "gpu-f32");
        assert!(sol.residual < 1e-9);
        let failing_gpu =
            |_rp: &[u32], _ci: &[u32], _v: &[f32], _rhs: &[f32], _tol: f32, _it: usize| {
                Err::<Vec<f32>, String>("device lost".into())
            };
        let (sol2, used2) = dispatch_cg(&csr, &b, contract, &decision, Some(failing_gpu)).unwrap();
        assert_eq!(used2.backend, "cpu-f64");
        assert_eq!(used2.fallback_reason.as_deref(), Some("device lost"));
        assert!(sol2.residual < 1e-9);
    }
}
