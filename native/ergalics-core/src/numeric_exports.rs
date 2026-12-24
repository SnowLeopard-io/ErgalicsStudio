//! wasm-bindgen exports for the pure-Rust numerical kernel family.

use crate::numeric::cg::cg_solve_f64;
use crate::numeric::dag::{validate_dag, DagSpec};
use crate::numeric::dense::matmul_dense_f64;
use crate::numeric::fft::{fft_forward, fft_inverse};
use crate::numeric::io::{detect_format, parse_csv_columnar, ParseOptions};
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

/// BLAKE3 hex digest of arbitrary bytes (content-addressed artifact key).
#[wasm_bindgen]
pub fn blake3_hash_js(input: &[u8]) -> String {
    blake3::hash(input).to_hex().to_string()
}

/// Detect scientific data format from a byte prefix.
/// Returns `"csv" | "json" | "arrow" | "parquet" | "unknown"`.
#[wasm_bindgen]
pub fn detect_data_format_js(prefix: &[u8]) -> String {
    match detect_format(prefix) {
        crate::numeric::io::DataFormat::Csv => "csv",
        crate::numeric::io::DataFormat::Json => "json",
        crate::numeric::io::DataFormat::Arrow => "arrow",
        crate::numeric::io::DataFormat::Parquet => "parquet",
        crate::numeric::io::DataFormat::Unknown => "unknown",
    }
    .to_string()
}

/// Parse CSV/TSV into columnar TypedArray-friendly buffers.
/// Returns `{ rows, sourceHash, diagnostics, columns: [{ name, kind, data }] }`.
#[wasm_bindgen]
pub fn csv_columnar_js(
    input: Vec<u8>,
    delimiter: u8,
    has_header: bool,
) -> Result<JsValue, JsValue> {
    let table = parse_csv_columnar(
        &input,
        &ParseOptions {
            delimiter,
            has_header,
            chunk_rows: 65_536,
        },
        None,
    )
    .map_err(to_js_err)?;
    let obj = Object::new();
    let _ = Reflect::set(&obj, &"rows".into(), &(table.rows as f64).into());
    let _ = Reflect::set(&obj, &"sourceHash".into(), &table.source_hash.into());
    let _ = Reflect::set(
        &obj,
        &"diagnostics".into(),
        &Array::from_iter(table.diagnostics.into_iter().map(JsValue::from)),
    );
    let columns = Array::new();
    for col in table.columns {
        let c = Object::new();
        let _ = Reflect::set(&c, &"name".into(), &col.name.into());
        let _ = Reflect::set(
            &c,
            &"kind".into(),
            &match col.kind {
                crate::numeric::io::ColumnKind::Float => "float",
                crate::numeric::io::ColumnKind::Text => "text",
            }
            .into(),
        );
        let data = match col.kind {
            crate::numeric::io::ColumnKind::Float => {
                Array::from_iter(col.numeric.into_iter().map(JsValue::from))
            }
            crate::numeric::io::ColumnKind::Text => {
                Array::from_iter(col.text.into_iter().map(JsValue::from))
            }
        };
        let _ = Reflect::set(&c, &"data".into(), &data);
        columns.push(&c);
    }
    let _ = Reflect::set(&obj, &"columns".into(), &columns);
    Ok(obj.into())
}

/// Validate a pipeline DAG JSON spec; returns the topological order as JSON.
#[wasm_bindgen]
pub fn dag_validate_js(spec_json: &str) -> Result<String, JsValue> {
    let spec: DagSpec =
        serde_json::from_str(spec_json).map_err(|_| to_js_err(NumericError::DimensionMismatch))?;
    let order = validate_dag(&spec).map_err(to_js_err)?;
    serde_json::to_string(&order).map_err(|_| to_js_err(NumericError::DimensionMismatch))
}

// --- RS-10.1: handle-based table / tensor arena -----------------------------

fn table_info_to_js(info: crate::numeric::handles::TableHandleInfo) -> JsValue {
    let obj = Object::new();
    let _ = Reflect::set(&obj, &"handleId".into(), &(info.handle_id as f64).into());
    let _ = Reflect::set(&obj, &"rows".into(), &(info.rows as f64).into());
    let _ = Reflect::set(&obj, &"sourceHash".into(), &info.source_hash.into());
    let _ = Reflect::set(
        &obj,
        &"diagnostics".into(),
        &Array::from_iter(info.diagnostics.into_iter().map(JsValue::from)),
    );
    let cols = Array::new();
    for col in info.columns {
        let c = Object::new();
        let _ = Reflect::set(&c, &"name".into(), &col.name.into());
        let _ = Reflect::set(&c, &"kind".into(), &col.kind.into());
        let _ = Reflect::set(&c, &"rows".into(), &(col.rows as f64).into());
        cols.push(&c);
    }
    let _ = Reflect::set(&obj, &"columns".into(), &cols);
    obj.into()
}

fn view_to_js(view: crate::numeric::handles::ColumnView) -> JsValue {
    let obj = Object::new();
    let _ = Reflect::set(&obj, &"ptr".into(), &(view.ptr as f64).into());
    let _ = Reflect::set(&obj, &"len".into(), &(view.len as f64).into());
    let _ = Reflect::set(&obj, &"offset".into(), &(view.offset as f64).into());
    let _ = Reflect::set(&obj, &"stride".into(), &(view.stride as f64).into());
    let _ = Reflect::set(&obj, &"dtype".into(), &view.dtype.into());
    obj.into()
}

/// Parse CSV into the Rust handle arena; returns a table descriptor without
/// copying whole columns into JS values.
#[wasm_bindgen]
pub fn csv_table_handle_js(
    input: Vec<u8>,
    delimiter: u8,
    has_header: bool,
) -> Result<JsValue, JsValue> {
    let opts = ParseOptions {
        delimiter,
        has_header,
        chunk_rows: 65_536,
    };
    let table = parse_csv_columnar(&input, &opts, None).map_err(to_js_err)?;
    Ok(table_info_to_js(crate::numeric::handles::register_table(
        table,
    )))
}

/// Parse JSON records into the Rust handle arena.
#[wasm_bindgen]
pub fn json_table_handle_js(input: Vec<u8>) -> Result<JsValue, JsValue> {
    let table = crate::numeric::io::parse_json_columnar(&input, None).map_err(to_js_err)?;
    Ok(table_info_to_js(crate::numeric::handles::register_table(
        table,
    )))
}

/// Parse a dedicated scientific format (FITS/EDF/NetCDF3/mzML) into the handle arena.
#[wasm_bindgen]
pub fn scientific_table_handle_js(input: Vec<u8>) -> Result<JsValue, JsValue> {
    let table = crate::numeric::formats::parse_scientific(&input).map_err(to_js_err)?;
    Ok(table_info_to_js(crate::numeric::handles::register_table(
        table,
    )))
}

/// Zero-copy descriptor of a numeric column or strided tensor column.
#[wasm_bindgen]
pub fn table_column_view_js(handle: u64, column: usize) -> Result<JsValue, JsValue> {
    crate::numeric::handles::column_view(handle, column)
        .map(view_to_js)
        .map_err(to_js_err)
}

/// Bounded numeric column slice for grid rendering (offset + limit rows).
#[wasm_bindgen]
pub fn table_column_slice_js(
    handle: u64,
    column: usize,
    offset: usize,
    limit: Option<usize>,
) -> Result<JsValue, JsValue> {
    let vals = crate::numeric::handles::column_slice_f64(handle, column, offset, limit)
        .map_err(to_js_err)?;
    Ok(Array::from_iter(vals.into_iter().map(JsValue::from)).into())
}

#[wasm_bindgen]
pub fn table_text_slice_js(
    handle: u64,
    column: usize,
    offset: usize,
    limit: Option<usize>,
) -> Result<JsValue, JsValue> {
    let vals = crate::numeric::handles::column_slice_text(handle, column, offset, limit)
        .map_err(to_js_err)?;
    Ok(Array::from_iter(vals.into_iter().map(JsValue::from)).into())
}

#[wasm_bindgen]
pub fn tensor_register_f64_js(values: Vec<f64>, rows: usize, cols: usize) -> Result<u64, JsValue> {
    crate::numeric::handles::register_tensor_f64(values, vec![rows, cols]).map_err(to_js_err)
}

#[wasm_bindgen]
pub fn tensor_column_view_js(handle: u64, column: usize) -> Result<JsValue, JsValue> {
    crate::numeric::handles::column_view(handle, column)
        .map(view_to_js)
        .map_err(to_js_err)
}

#[wasm_bindgen]
pub fn handle_drop_js(handle: u64) -> bool {
    crate::numeric::handles::drop_handle(handle)
}

#[wasm_bindgen]
pub fn handle_count_js() -> usize {
    crate::numeric::handles::handle_count()
}

// --- RS-10.2 / 10.3 / 10.7: native DAG execution ----------------------------

/// Execute a native-supported DAG entirely in Rust, returning JSON
/// `{ artifacts, trace, resumed, checkpoint, record }`.
#[wasm_bindgen]
pub fn dag_execute_json_js(spec_json: &str, checkpoint_json: &str) -> Result<String, JsValue> {
    let spec: DagSpec =
        serde_json::from_str(spec_json).map_err(|_| to_js_err(NumericError::DimensionMismatch))?;
    let mut checkpoint: crate::numeric::dag::DagCheckpoint =
        if checkpoint_json.is_empty() || checkpoint_json == "null" {
            Default::default()
        } else {
            serde_json::from_str(checkpoint_json)
                .map_err(|_| to_js_err(NumericError::DimensionMismatch))?
        };
    let seed = 42;
    let record = crate::numeric::provenance::ExecutionRecord::new(seed, "wasm", "f64", 1, "");
    let report = crate::numeric::dag::execute_dag_ports(
        &spec,
        &mut checkpoint,
        |node, inputs| crate::numeric::ops::execute_kernel_ports(&node.kind, &node.params, inputs),
        || false,
        record,
    )
    .map_err(to_js_err)?;
    serde_json::to_string(&report).map_err(|_| to_js_err(NumericError::DimensionMismatch))
}

/// Execute one native kernel with JSON artifact inputs; returns JSON port map.
#[wasm_bindgen]
pub fn kernel_execute_js(
    kind: &str,
    params_json: &str,
    inputs_json: &str,
) -> Result<String, JsValue> {
    let params: serde_json::Value =
        serde_json::from_str(params_json).unwrap_or(serde_json::Value::Object(Default::default()));
    let inputs: std::collections::BTreeMap<String, String> = serde_json::from_str(inputs_json)
        .map_err(|_| to_js_err(NumericError::DimensionMismatch))?;
    let out =
        crate::numeric::ops::execute_kernel_ports(kind, &params, &inputs).map_err(to_js_err)?;
    serde_json::to_string(&out).map_err(|_| to_js_err(NumericError::DimensionMismatch))
}

#[wasm_bindgen]
pub fn native_kernel_list_js() -> String {
    serde_json::to_string(crate::numeric::ops::NATIVE_KERNELS).unwrap_or_else(|_| "[]".into())
}

#[wasm_bindgen]
pub fn kernel_manifest_hash_js() -> String {
    crate::numeric::provenance::kernel_manifest_hash()
}

#[wasm_bindgen]
pub fn execution_record_verify_js(record_json: &str) -> bool {
    serde_json::from_str::<crate::numeric::provenance::ExecutionRecord>(record_json)
        .map(|r| r.verify())
        .unwrap_or(false)
}

// --- RS-10.4 / 10.6: backend decision --------------------------------------

#[wasm_bindgen]
pub fn choose_backend_js(
    kernel_id: &str,
    rows: usize,
    cols: usize,
    has_gpu: bool,
    has_native: bool,
    preference: &str,
) -> Result<String, JsValue> {
    let pref = match preference {
        "native" => crate::numeric::dispatch::BackendPreference::Native,
        "wasm" => crate::numeric::dispatch::BackendPreference::Wasm,
        "gpu" => crate::numeric::dispatch::BackendPreference::Gpu,
        "cpu" => crate::numeric::dispatch::BackendPreference::Cpu,
        "ts" => crate::numeric::dispatch::BackendPreference::Ts,
        _ => crate::numeric::dispatch::BackendPreference::Auto,
    };
    let decision =
        crate::numeric::dispatch::choose_backend(kernel_id, rows, cols, has_gpu, has_native, pref);
    serde_json::to_string(&decision).map_err(|_| to_js_err(NumericError::DimensionMismatch))
}
