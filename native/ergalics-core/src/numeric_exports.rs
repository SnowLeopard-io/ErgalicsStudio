//! wasm-bindgen exports for the pure-Rust numerical kernel family.

use crate::numeric::cg::cg_solve_f64;
use crate::numeric::dense::matmul_dense_f64;
use crate::numeric::fft::{fft_forward, fft_inverse};
use crate::numeric::kmeans::kmeans;
use crate::numeric::solvers::{dominant_eigenvalue_f64, gmres_f64, pcg_jacobi_f64};
use crate::numeric::stats::{
    chi_square_sf, f_sf, log_gamma, normal_cdf, normal_inv, student_t_cdf, student_t_inv,
};
use crate::numeric::{CsrMatrix, NumericError};
use js_sys::{Array, Object, Reflect};
use wasm_bindgen::prelude::*;

fn to_js_err(err: NumericError) -> JsValue {
    JsValue::from_str(&err.to_string())
}

fn csr_from_js(
    row_ptr: Vec<u32>,
    col_idx: Vec<u32>,
    values: Vec<f64>,
    n: usize,
) -> Result<CsrMatrix<f64>, JsValue> {
    if row_ptr.len() != n + 1 || col_idx.len() != values.len() {
        return Err(to_js_err(NumericError::DimensionMismatch));
    }
    Ok(CsrMatrix {
        rows: n,
        cols: n,
        row_ptr: row_ptr.into_iter().map(|v| v as usize).collect(),
        col_idx: col_idx.into_iter().map(|v| v as usize).collect(),
        values,
    })
}

fn solve_to_object(sol: crate::numeric::SolveResult<f64>) -> JsValue {
    let obj = Object::new();
    let _ = Reflect::set(
        &obj,
        &"solution".into(),
        &Array::from_iter(sol.solution.iter().copied().map(JsValue::from)),
    );
    let _ = Reflect::set(&obj, &"iterations".into(), &(sol.iterations as f64).into());
    let _ = Reflect::set(&obj, &"residual".into(), &sol.residual.into());
    let _ = Reflect::set(&obj, &"converged".into(), &sol.converged.into());
    obj.into()
}

#[wasm_bindgen]
pub fn stat_log_gamma(x: f64) -> f64 {
    log_gamma(x)
}

#[wasm_bindgen]
pub fn stat_normal_cdf(x: f64, mu: f64, sigma: f64) -> f64 {
    normal_cdf(x, mu, sigma)
}

#[wasm_bindgen]
pub fn stat_normal_inv(p: f64, mu: f64, sigma: f64) -> f64 {
    normal_inv(p, mu, sigma)
}

#[wasm_bindgen]
pub fn stat_student_t_cdf(t: f64, df: f64) -> f64 {
    student_t_cdf(t, df)
}

#[wasm_bindgen]
pub fn stat_student_t_inv(p: f64, df: f64) -> f64 {
    student_t_inv(p, df)
}

#[wasm_bindgen]
pub fn stat_chi_square_sf(x: f64, k: f64) -> f64 {
    chi_square_sf(x, k)
}

#[wasm_bindgen]
pub fn stat_f_sf(x: f64, d1: f64, d2: f64) -> f64 {
    f_sf(x, d1, d2)
}

/// Forward FFT returning interleaved `[re0, im0, re1, im1, ...]`.
#[wasm_bindgen]
pub fn fft_forward_f64(real: Vec<f64>, imag: Vec<f64>) -> Result<Vec<f64>, JsValue> {
    let (re, im) = fft_forward(&real, &imag).map_err(to_js_err)?;
    Ok(re.into_iter().zip(im).flat_map(|(r, i)| [r, i]).collect())
}

/// Inverse FFT returning interleaved `[re0, im0, re1, im1, ...]`.
#[wasm_bindgen]
pub fn fft_inverse_f64(real: Vec<f64>, imag: Vec<f64>) -> Result<Vec<f64>, JsValue> {
    let (re, im) = fft_inverse(&real, &imag).map_err(to_js_err)?;
    Ok(re.into_iter().zip(im).flat_map(|(r, i)| [r, i]).collect())
}

#[wasm_bindgen]
pub fn matmul_f64(a: Vec<f64>, b: Vec<f64>, n: usize) -> Result<Vec<f64>, JsValue> {
    matmul_dense_f64(&a, &b, n).map_err(to_js_err)
}

#[wasm_bindgen]
pub fn kmeans_f64(
    points: Vec<f64>,
    n: usize,
    dim: usize,
    k: usize,
    max_iter: usize,
    seed: u64,
) -> Result<JsValue, JsValue> {
    let res = kmeans(&points, n, dim, k, max_iter, seed).map_err(to_js_err)?;
    let obj = Object::new();
    let _ = Reflect::set(
        &obj,
        &"centers".into(),
        &Array::from_iter(res.centers.into_iter().map(JsValue::from)),
    );
    let _ = Reflect::set(
        &obj,
        &"labels".into(),
        &Array::from_iter(res.labels.into_iter().map(|v| JsValue::from(v as f64))),
    );
    let _ = Reflect::set(&obj, &"inertia".into(), &res.inertia.into());
    let _ = Reflect::set(&obj, &"iterations".into(), &(res.iterations as f64).into());
    Ok(obj.into())
}

#[wasm_bindgen]
pub fn cg_solve_f64_js(
    row_ptr: Vec<u32>,
    col_idx: Vec<u32>,
    values: Vec<f64>,
    b: Vec<f64>,
    tol: f64,
    max_iter: usize,
) -> Result<JsValue, JsValue> {
    let a = csr_from_js(row_ptr, col_idx, values, b.len())?;
    Ok(solve_to_object(
        cg_solve_f64(&a, &b, tol, max_iter).map_err(to_js_err)?,
    ))
}

#[wasm_bindgen]
pub fn pcg_solve_f64_js(
    row_ptr: Vec<u32>,
    col_idx: Vec<u32>,
    values: Vec<f64>,
    b: Vec<f64>,
    tol: f64,
    max_iter: usize,
) -> Result<JsValue, JsValue> {
    let a = csr_from_js(row_ptr, col_idx, values, b.len())?;
    Ok(solve_to_object(
        pcg_jacobi_f64(&a, &b, tol, max_iter).map_err(to_js_err)?,
    ))
}

#[wasm_bindgen]
pub fn gmres_solve_f64_js(
    row_ptr: Vec<u32>,
    col_idx: Vec<u32>,
    values: Vec<f64>,
    b: Vec<f64>,
    tol: f64,
    restart: usize,
    max_iter: usize,
) -> Result<JsValue, JsValue> {
    let a = csr_from_js(row_ptr, col_idx, values, b.len())?;
    Ok(solve_to_object(
        gmres_f64(&a, &b, tol, restart, max_iter).map_err(to_js_err)?,
    ))
}

#[wasm_bindgen]
pub fn dominant_eigenvalue_f64_js(
    row_ptr: Vec<u32>,
    col_idx: Vec<u32>,
    values: Vec<f64>,
    rows: usize,
    seed: u64,
) -> Result<f64, JsValue> {
    let a = csr_from_js(row_ptr, col_idx, values, rows)?;
    dominant_eigenvalue_f64(&a, seed).map_err(to_js_err)
}
