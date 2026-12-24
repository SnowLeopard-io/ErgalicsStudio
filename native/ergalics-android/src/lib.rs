//! JNI bindings for `ergalics-core` (Android Capacitor host).
//!
//! Kotlin/Java calls `NativeCore` with primitive arrays / byte arrays and
//! receives JSON-encoded results, sharing the exact same numerical kernels as
//! WASM, napi-rs and PyO3.

use ergalics_core::numeric as core;
use jni::objects::{JByteArray, JClass, JDoubleArray, JIntArray, JString};
use jni::sys::{jboolean, jdouble, jint, jstring};
use jni::JNIEnv;

fn throw_error(env: &mut JNIEnv, msg: &str) {
    let _ = env.throw_new("java/lang/IllegalArgumentException", msg);
}

fn read_int_array(env: &mut JNIEnv, array: JIntArray) -> Option<Vec<jint>> {
    let len = env.get_array_length(&array).ok()? as usize;
    let mut buf = vec![0 as jint; len];
    env.get_int_array_region(&array, 0, &mut buf).ok()?;
    Some(buf)
}

fn read_double_array(env: &mut JNIEnv, array: JDoubleArray) -> Option<Vec<jdouble>> {
    let len = env.get_array_length(&array).ok()? as usize;
    let mut buf = vec![0.0 as jdouble; len];
    env.get_double_array_region(&array, 0, &mut buf).ok()?;
    Some(buf)
}

#[no_mangle]
pub extern "system" fn Java_io_github_snowleopard_ergalics_NativeCore_coreVersion(
    env: JNIEnv,
    _class: JClass,
) -> jstring {
    match env.new_string(ergalics_core::core_version()) {
        Ok(s) => s.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

#[no_mangle]
pub extern "system" fn Java_io_github_snowleopard_ergalics_NativeCore_blake3Hash(
    env: JNIEnv,
    _class: JClass,
    input: JByteArray,
) -> jstring {
    let bytes = match env.convert_byte_array(input) {
        Ok(b) => b,
        Err(_) => return std::ptr::null_mut(),
    };
    let hex = blake3::hash(&bytes).to_hex().to_string();
    match env.new_string(hex) {
        Ok(s) => s.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

#[no_mangle]
pub extern "system" fn Java_io_github_snowleopard_ergalics_NativeCore_statNormalCdf(
    _env: JNIEnv,
    _class: JClass,
    x: jdouble,
    mu: jdouble,
    sigma: jdouble,
) -> jdouble {
    core::stats::normal_cdf(x, mu, sigma)
}

/// Solve `A · x = b` where `A` is CSR described by `row_ptr` (i32), `col_idx`
/// (i32), `values` (f64) and `b` (f64). Returns a JSON `SolveResult` string.
#[no_mangle]
pub extern "system" fn Java_io_github_snowleopard_ergalics_NativeCore_cgSolveF64(
    mut env: JNIEnv,
    _class: JClass,
    row_ptr: JIntArray,
    col_idx: JIntArray,
    values: JDoubleArray,
    b: JDoubleArray,
    tol: jdouble,
    max_iter: jint,
) -> jstring {
    let Some(rp) = read_int_array(&mut env, row_ptr) else {
        return std::ptr::null_mut();
    };
    let Some(ci) = read_int_array(&mut env, col_idx) else {
        return std::ptr::null_mut();
    };
    let Some(vals) = read_double_array(&mut env, values) else {
        return std::ptr::null_mut();
    };
    let Some(rhs) = read_double_array(&mut env, b) else {
        return std::ptr::null_mut();
    };
    let n = rhs.len();
    if rp.is_empty() || rp.len() != n + 1 || ci.len() != vals.len() {
        throw_error(&mut env, "CSR / rhs dimensions do not match");
        return std::ptr::null_mut();
    }
    let a = core::CsrMatrix {
        rows: n,
        cols: n,
        row_ptr: rp.iter().map(|&v| v as usize).collect(),
        col_idx: ci.iter().map(|&v| v as usize).collect(),
        values: vals.to_vec(),
    };
    match core::cg_solve_f64(&a, &rhs, tol, max_iter as usize) {
        Ok(sol) => {
            let json = serde_json::json!({
                "solution": sol.solution,
                "iterations": sol.iterations,
                "residual": sol.residual,
                "converged": sol.converged,
            })
            .to_string();
            match env.new_string(json) {
                Ok(s) => s.into_raw(),
                Err(_) => std::ptr::null_mut(),
            }
        }
        Err(err) => {
            throw_error(&mut env, &err.to_string());
            std::ptr::null_mut()
        }
    }
}

#[allow(non_snake_case)]
#[no_mangle]
pub extern "system" fn Java_io_github_snowleopard_ergalics_NativeCore_parseCsvColumnarJson(
    mut env: JNIEnv,
    _class: JClass,
    input: JByteArray,
    delimiter: jint,
    has_header: jboolean,
) -> jstring {
    let bytes = match env.convert_byte_array(input) {
        Ok(b) => b,
        Err(_) => return std::ptr::null_mut(),
    };
    let opts = core::io::ParseOptions {
        delimiter: delimiter as u8,
        has_header: has_header != 0,
        chunk_rows: 65_536,
    };
    match core::io::parse_csv_columnar(&bytes, &opts, None) {
        Ok(table) => {
            let json = serde_json::json!({
                "rows": table.rows,
                "sourceHash": table.source_hash,
                "diagnostics": table.diagnostics,
                "columns": table.columns.iter().map(|c| serde_json::json!({
                    "name": c.name,
                    "kind": match c.kind {
                        core::io::ColumnKind::Float => "float",
                        core::io::ColumnKind::Text => "text",
                    },
                    "data": match c.kind {
                        core::io::ColumnKind::Float => serde_json::json!(c.numeric),
                        core::io::ColumnKind::Text => serde_json::json!(c.text),
                    }
                })).collect::<Vec<_>>()
            })
            .to_string();
            match env.new_string(json) {
                Ok(s) => s.into_raw(),
                Err(_) => std::ptr::null_mut(),
            }
        }
        Err(err) => {
            throw_error(&mut env, &err.to_string());
            std::ptr::null_mut()
        }
    }
}

// Keep the JString import used to validate the JNI signature surface.
#[allow(dead_code)]
fn _jstring_type(_: JString) {}
