//! PyO3 bindings for the pure-Rust numerical kernels.
//!
//! Exposes a `ergalics_core_py` module with the same deterministic kernels as
//! the WASM and napi-rs hosts, so scientific results match across hosts.

use core::{CsrMatrix, NumericError};
use ergalics_core::numeric as core;
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use pyo3::types::{PyDict, PyList};

fn py_err(err: NumericError) -> PyErr {
    PyValueError::new_err(err.to_string())
}

fn csr(
    row_ptr: Vec<u32>,
    col_idx: Vec<u32>,
    values: Vec<f64>,
    n: usize,
) -> PyResult<CsrMatrix<f64>> {
    if row_ptr.len() != n + 1 || col_idx.len() != values.len() {
        return Err(py_err(NumericError::DimensionMismatch));
    }
    Ok(CsrMatrix {
        rows: n,
        cols: n,
        row_ptr: row_ptr.into_iter().map(|v| v as usize).collect(),
        col_idx: col_idx.into_iter().map(|v| v as usize).collect(),
        values,
    })
}

fn solve_to_dict<'py>(
    py: Python<'py>,
    sol: core::SolveResult<f64>,
) -> PyResult<Bound<'py, PyDict>> {
    let dict = PyDict::new(py);
    dict.set_item("solution", sol.solution)?;
    dict.set_item("iterations", sol.iterations)?;
    dict.set_item("residual", sol.residual)?;
    dict.set_item("converged", sol.converged)?;
    Ok(dict)
}

#[pyfunction]
fn core_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[pyfunction]
fn blake3_hash(input: &[u8]) -> String {
    blake3::hash(input).to_hex().to_string()
}

#[pyfunction]
fn detect_data_format(prefix: &[u8]) -> &'static str {
    match core::io::detect_format(prefix) {
        core::io::DataFormat::Csv => "csv",
        core::io::DataFormat::Json => "json",
        core::io::DataFormat::Arrow => "arrow",
        core::io::DataFormat::Parquet => "parquet",
        core::io::DataFormat::Unknown => "unknown",
    }
}

#[pyfunction]
#[pyo3(signature = (input, delimiter=b',', has_header=true))]
fn csv_columnar<'py>(
    py: Python<'py>,
    input: &[u8],
    delimiter: u8,
    has_header: bool,
) -> PyResult<Bound<'py, PyDict>> {
    let table = core::io::parse_csv_columnar(
        input,
        &core::io::ParseOptions {
            delimiter,
            has_header,
            chunk_rows: 65_536,
        },
        None,
    )
    .map_err(py_err)?;
    let result = PyDict::new(py);
    result.set_item("rows", table.rows)?;
    result.set_item("source_hash", table.source_hash)?;
    result.set_item("diagnostics", table.diagnostics)?;
    let columns = PyList::empty(py);
    for col in table.columns {
        let c = PyDict::new(py);
        c.set_item("name", col.name)?;
        match col.kind {
            core::io::ColumnKind::Float => {
                c.set_item("kind", "float")?;
                c.set_item("data", col.numeric)?;
            }
            core::io::ColumnKind::Text => {
                c.set_item("kind", "text")?;
                c.set_item("data", col.text)?;
            }
        }
        columns.append(c)?;
    }
    result.set_item("columns", columns)?;
    Ok(result)
}

#[pyfunction]
fn matmul_f64(a: Vec<f64>, b: Vec<f64>, n: usize) -> PyResult<Vec<f64>> {
    core::dense::matmul_dense_f64(&a, &b, n).map_err(py_err)
}

#[pyfunction]
fn fft_forward_f64(real: Vec<f64>, imag: Vec<f64>) -> PyResult<Vec<f64>> {
    let (re, im) = core::fft::fft_forward(&real, &imag).map_err(py_err)?;
    Ok(re.into_iter().zip(im).flat_map(|(r, i)| [r, i]).collect())
}

#[pyfunction]
fn cg_solve_f64(
    py: Python<'_>,
    row_ptr: Vec<u32>,
    col_idx: Vec<u32>,
    values: Vec<f64>,
    b: Vec<f64>,
    tol: f64,
    max_iter: usize,
) -> PyResult<Py<PyDict>> {
    let a = csr(row_ptr, col_idx, values, b.len())?;
    solve_to_dict(
        py,
        core::cg_solve_f64(&a, &b, tol, max_iter).map_err(py_err)?,
    )
    .map(|d| d.unbind())
}

#[pyfunction]
fn pcg_solve_f64(
    py: Python<'_>,
    row_ptr: Vec<u32>,
    col_idx: Vec<u32>,
    values: Vec<f64>,
    b: Vec<f64>,
    tol: f64,
    max_iter: usize,
) -> PyResult<Py<PyDict>> {
    let a = csr(row_ptr, col_idx, values, b.len())?;
    solve_to_dict(
        py,
        core::solvers::pcg_jacobi_f64(&a, &b, tol, max_iter).map_err(py_err)?,
    )
    .map(|d| d.unbind())
}

#[pyfunction]
#[allow(clippy::too_many_arguments)]
fn gmres_solve_f64(
    py: Python<'_>,
    row_ptr: Vec<u32>,
    col_idx: Vec<u32>,
    values: Vec<f64>,
    b: Vec<f64>,
    tol: f64,
    restart: usize,
    max_iter: usize,
) -> PyResult<Py<PyDict>> {
    let a = csr(row_ptr, col_idx, values, b.len())?;
    solve_to_dict(
        py,
        core::solvers::gmres_f64(&a, &b, tol, restart, max_iter).map_err(py_err)?,
    )
    .map(|d| d.unbind())
}

#[pyfunction]
fn dominant_eigenvalue_f64(
    row_ptr: Vec<u32>,
    col_idx: Vec<u32>,
    values: Vec<f64>,
    rows: usize,
    seed: u64,
) -> PyResult<f64> {
    let a = csr(row_ptr, col_idx, values, rows)?;
    core::solvers::dominant_eigenvalue_f64(&a, seed).map_err(py_err)
}

#[pyfunction]
#[pyo3(signature = (points, n, dim, k, max_iter=50, seed=23))]
fn kmeans_f64<'py>(
    py: Python<'py>,
    points: Vec<f64>,
    n: usize,
    dim: usize,
    k: usize,
    max_iter: usize,
    seed: u64,
) -> PyResult<Bound<'py, PyDict>> {
    let res = core::kmeans::kmeans(&points, n, dim, k, max_iter, seed).map_err(py_err)?;
    let dict = PyDict::new(py);
    dict.set_item("centers", res.centers)?;
    dict.set_item("labels", res.labels)?;
    dict.set_item("inertia", res.inertia)?;
    dict.set_item("iterations", res.iterations)?;
    Ok(dict)
}

#[pyfunction]
fn stat_log_gamma(x: f64) -> f64 {
    core::stats::log_gamma(x)
}

#[pyfunction]
fn stat_normal_cdf(x: f64, mu: f64, sigma: f64) -> f64 {
    core::stats::normal_cdf(x, mu, sigma)
}

#[pyfunction]
fn stat_student_t_cdf(t: f64, df: f64) -> f64 {
    core::stats::student_t_cdf(t, df)
}

#[pyfunction]
fn stat_chi_square_sf(x: f64, k: f64) -> f64 {
    core::stats::chi_square_sf(x, k)
}

#[pyfunction]
fn stat_f_sf(x: f64, d1: f64, d2: f64) -> f64 {
    core::stats::f_sf(x, d1, d2)
}

#[pymodule]
fn ergalics_core_py(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(core_version, m)?)?;
    m.add_function(wrap_pyfunction!(blake3_hash, m)?)?;
    m.add_function(wrap_pyfunction!(detect_data_format, m)?)?;
    m.add_function(wrap_pyfunction!(csv_columnar, m)?)?;
    m.add_function(wrap_pyfunction!(matmul_f64, m)?)?;
    m.add_function(wrap_pyfunction!(fft_forward_f64, m)?)?;
    m.add_function(wrap_pyfunction!(cg_solve_f64, m)?)?;
    m.add_function(wrap_pyfunction!(pcg_solve_f64, m)?)?;
    m.add_function(wrap_pyfunction!(gmres_solve_f64, m)?)?;
    m.add_function(wrap_pyfunction!(dominant_eigenvalue_f64, m)?)?;
    m.add_function(wrap_pyfunction!(kmeans_f64, m)?)?;
    m.add_function(wrap_pyfunction!(stat_log_gamma, m)?)?;
    m.add_function(wrap_pyfunction!(stat_normal_cdf, m)?)?;
    m.add_function(wrap_pyfunction!(stat_student_t_cdf, m)?)?;
    m.add_function(wrap_pyfunction!(stat_chi_square_sf, m)?)?;
    m.add_function(wrap_pyfunction!(stat_f_sf, m)?)?;
    Ok(())
}
