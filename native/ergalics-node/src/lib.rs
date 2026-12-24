//! napi-rs host bindings for `ergalics-core` (Electron main process / Node CLI).
//!
//! The numerical kernels are identical to the browser WASM build; the native
//! host additionally has direct access to local multi-core CPU and memory.

use ergalics_core::numeric::{
    cg_solve_f64,
    dense::matmul_dense_f64,
    fft::fft_forward,
    io::{detect_format, parse_csv_columnar, DataFormat, ParseOptions},
    kmeans::kmeans,
    solvers::{dominant_eigenvalue_f64, gmres_f64, pcg_jacobi_f64},
    stats::{chi_square_sf, f_sf, log_gamma, normal_cdf, student_t_cdf},
    CsrMatrix, NumericError,
};
use napi::bindgen_prelude::*;
use napi_derive::napi;

fn to_napi(err: NumericError) -> napi::Error {
    napi::Error::from_reason(err.to_string())
}

fn csr(row_ptr: Vec<u32>, col_idx: Vec<u32>, values: Vec<f64>, n: usize) -> Result<CsrMatrix<f64>> {
    if row_ptr.len() != n + 1 || col_idx.len() != values.len() {
        return Err(to_napi(NumericError::DimensionMismatch));
    }
    Ok(CsrMatrix {
        rows: n,
        cols: n,
        row_ptr: row_ptr.into_iter().map(|v| v as usize).collect(),
        col_idx: col_idx.into_iter().map(|v| v as usize).collect(),
        values,
    })
}

#[napi(object)]
pub struct SolveResultJs {
    pub solution: Vec<f64>,
    pub iterations: u32,
    pub residual: f64,
    pub converged: bool,
}

fn to_js_result(sol: ergalics_core::numeric::SolveResult<f64>) -> SolveResultJs {
    SolveResultJs {
        solution: sol.solution,
        iterations: sol.iterations as u32,
        residual: sol.residual,
        converged: sol.converged,
    }
}

#[napi(object)]
pub struct ColumnJs {
    pub name: String,
    pub kind: String,
    /// JSON-encoded contiguous column values (`number[]` for float, `string[]` for text).
    pub data_json: String,
}

#[napi(object)]
pub struct ColumnarTableJs {
    pub rows: u32,
    pub source_hash: String,
    pub columns: Vec<ColumnJs>,
    pub diagnostics: Vec<String>,
}

#[napi]
pub fn core_version() -> String {
    ergalics_core::core_version()
}

#[napi]
pub fn blake3_hash(input: Buffer) -> String {
    blake3::hash(&input).to_hex().to_string()
}

#[napi]
pub fn detect_data_format(prefix: Buffer) -> String {
    match detect_format(&prefix) {
        DataFormat::Csv => "csv",
        DataFormat::Json => "json",
        DataFormat::Arrow => "arrow",
        DataFormat::Parquet => "parquet",
        DataFormat::Unknown => "unknown",
    }
    .to_string()
}

#[napi]
pub fn csv_columnar(input: Buffer, delimiter: u8, has_header: bool) -> Result<ColumnarTableJs> {
    let table = parse_csv_columnar(
        &input,
        &ParseOptions {
            delimiter,
            has_header,
            chunk_rows: 65_536,
        },
        None,
    )
    .map_err(to_napi)?;
    Ok(ColumnarTableJs {
        rows: table.rows as u32,
        source_hash: table.source_hash,
        columns: table
            .columns
            .into_iter()
            .map(|c| ColumnJs {
                name: c.name,
                kind: match c.kind {
                    ergalics_core::numeric::io::ColumnKind::Float => "float".into(),
                    ergalics_core::numeric::io::ColumnKind::Text => "text".into(),
                },
                data_json: match c.kind {
                    ergalics_core::numeric::io::ColumnKind::Float => {
                        serde_json::to_string(&c.numeric).unwrap_or_default()
                    }
                    ergalics_core::numeric::io::ColumnKind::Text => {
                        serde_json::to_string(&c.text).unwrap_or_default()
                    }
                },
            })
            .collect(),
        diagnostics: table.diagnostics,
    })
}

#[napi]
pub fn matmul_f64(a: Vec<f64>, b: Vec<f64>, n: u32) -> Result<Vec<f64>> {
    matmul_dense_f64(&a, &b, n as usize).map_err(to_napi)
}

#[napi]
pub fn fft_forward_f64(real: Vec<f64>, imag: Vec<f64>) -> Result<Vec<f64>> {
    let (re, im) = fft_forward(&real, &imag).map_err(to_napi)?;
    Ok(re.into_iter().zip(im).flat_map(|(r, i)| [r, i]).collect())
}

#[napi]
pub fn cg_solve_f64_js(
    row_ptr: Vec<u32>,
    col_idx: Vec<u32>,
    values: Vec<f64>,
    b: Vec<f64>,
    tol: f64,
    max_iter: u32,
) -> Result<SolveResultJs> {
    let a = csr(row_ptr, col_idx, values, b.len())?;
    cg_solve_f64(&a, &b, tol, max_iter as usize)
        .map(to_js_result)
        .map_err(to_napi)
}

#[napi]
pub fn pcg_solve_f64_js(
    row_ptr: Vec<u32>,
    col_idx: Vec<u32>,
    values: Vec<f64>,
    b: Vec<f64>,
    tol: f64,
    max_iter: u32,
) -> Result<SolveResultJs> {
    let a = csr(row_ptr, col_idx, values, b.len())?;
    pcg_jacobi_f64(&a, &b, tol, max_iter as usize)
        .map(to_js_result)
        .map_err(to_napi)
}

#[napi]
pub fn gmres_solve_f64_js(
    row_ptr: Vec<u32>,
    col_idx: Vec<u32>,
    values: Vec<f64>,
    b: Vec<f64>,
    tol: f64,
    restart: u32,
    max_iter: u32,
) -> Result<SolveResultJs> {
    let a = csr(row_ptr, col_idx, values, b.len())?;
    gmres_f64(&a, &b, tol, restart as usize, max_iter as usize)
        .map(to_js_result)
        .map_err(to_napi)
}

#[napi]
pub fn dominant_eigenvalue_f64_js(
    row_ptr: Vec<u32>,
    col_idx: Vec<u32>,
    values: Vec<f64>,
    rows: u32,
    seed: u32,
) -> Result<f64> {
    let a = csr(row_ptr, col_idx, values, rows as usize)?;
    dominant_eigenvalue_f64(&a, seed as u64).map_err(to_napi)
}

#[napi(object)]
pub struct KMeansResultJs {
    pub centers: Vec<f64>,
    pub labels: Vec<u32>,
    pub inertia: f64,
    pub iterations: u32,
}

#[napi]
pub fn kmeans_f64(
    points: Vec<f64>,
    n: u32,
    dim: u32,
    k: u32,
    max_iter: u32,
    seed: u32,
) -> Result<KMeansResultJs> {
    let res = kmeans(
        &points,
        n as usize,
        dim as usize,
        k as usize,
        max_iter as usize,
        seed as u64,
    )
    .map_err(to_napi)?;
    Ok(KMeansResultJs {
        centers: res.centers,
        labels: res.labels.into_iter().map(|v| v as u32).collect(),
        inertia: res.inertia,
        iterations: res.iterations as u32,
    })
}

#[napi]
pub fn stat_log_gamma(x: f64) -> f64 {
    log_gamma(x)
}

#[napi]
pub fn stat_normal_cdf(x: f64, mu: f64, sigma: f64) -> f64 {
    normal_cdf(x, mu, sigma)
}

#[napi]
pub fn stat_student_t_cdf(t: f64, df: f64) -> f64 {
    student_t_cdf(t, df)
}

#[napi]
pub fn stat_chi_square_sf(x: f64, k: f64) -> f64 {
    chi_square_sf(x, k)
}

#[napi]
pub fn stat_f_sf(x: f64, d1: f64, d2: f64) -> f64 {
    f_sf(x, d1, d2)
}
