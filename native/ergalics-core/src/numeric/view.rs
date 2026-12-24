//! Zero-copy WASM linear-memory views shared with JS TypedArrays.
//!
//! `wasm_memory()` exposes the linear memory so JS can construct
//! `new Float64Array(memory.buffer, ptr, len)` over memory allocated here.
//! Allocations must be released via the matching `dealloc_*` call.

use super::cg_solve_f64;
use super::sparse::CsrMatrix;
use wasm_bindgen::prelude::*;

/// Return the WASM module's linear memory for zero-copy TypedArray views.
#[wasm_bindgen]
pub fn wasm_memory() -> JsValue {
    wasm_bindgen::memory()
}

fn alloc<T: Default + Clone>(len: usize) -> usize {
    let vec = vec![T::default(); len];
    let ptr = vec.as_ptr() as usize;
    core::mem::forget(vec);
    ptr
}

unsafe fn dealloc<T>(ptr: usize, len: usize) {
    if ptr != 0 && len > 0 {
        drop(Vec::from_raw_parts(ptr as *mut T, len, len));
    }
}

/// Allocate `len` f64 values in WASM linear memory and return the byte offset.
#[wasm_bindgen]
pub fn alloc_f64(len: usize) -> usize {
    alloc::<f64>(len)
}

/// Allocate `len` f32 values in WASM linear memory and return the byte offset.
#[wasm_bindgen]
pub fn alloc_f32(len: usize) -> usize {
    alloc::<f32>(len)
}

/// Release an allocation made by `alloc_f64`.
///
/// # Safety
/// `ptr` must come from `alloc_f64` with exactly `len` elements and must not
/// be released more than once.
#[wasm_bindgen]
pub unsafe fn dealloc_f64(ptr: usize, len: usize) {
    dealloc::<f64>(ptr, len);
}

/// Release an allocation made by `alloc_f32`.
///
/// # Safety
/// `ptr` must come from `alloc_f32` with exactly `len` elements and must not
/// be released more than once.
#[wasm_bindgen]
pub unsafe fn dealloc_f32(ptr: usize, len: usize) {
    dealloc::<f32>(ptr, len);
}

/// Solve `A · x = b` directly on shared WASM memory views (no JS↔WASM copies).
///
/// Layout: `row_ptr` and `col_idx` are `u32` arrays of lengths `rows + 1` and
/// `nnz`; `values`, `b`, `x` are `f64` arrays of lengths `nnz`, `rows`, `rows`.
/// Returns the number of iterations, or 0 on error / non-convergence.
///
/// # Safety
/// All five pointers must be valid, aligned for their element types, and point
/// to readable (or writable for `x_addr`) regions of the declared lengths for
/// the duration of this call.
#[allow(clippy::too_many_arguments)]
#[wasm_bindgen]
pub unsafe fn solve_csr_f64_view(
    row_ptr_addr: usize,
    col_idx_addr: usize,
    values_addr: usize,
    b_addr: usize,
    x_addr: usize,
    rows: usize,
    nnz: usize,
    tol: f64,
    max_iter: usize,
) -> usize {
    if rows == 0
        || row_ptr_addr == 0
        || col_idx_addr == 0
        || values_addr == 0
        || b_addr == 0
        || x_addr == 0
    {
        return 0;
    }
    let row_ptr_u32 = std::slice::from_raw_parts(row_ptr_addr as *const u32, rows + 1);
    let col_idx_u32 = std::slice::from_raw_parts(col_idx_addr as *const u32, nnz);
    let values = std::slice::from_raw_parts(values_addr as *const f64, nnz);
    let b = std::slice::from_raw_parts(b_addr as *const f64, rows);
    let x = std::slice::from_raw_parts_mut(x_addr as *mut f64, rows);

    let a = CsrMatrix {
        rows,
        cols: rows,
        row_ptr: row_ptr_u32.iter().map(|&v| v as usize).collect(),
        col_idx: col_idx_u32.iter().map(|&v| v as usize).collect(),
        values: values.to_vec(),
    };
    match cg_solve_f64(&a, b, tol, max_iter) {
        Ok(result) if result.converged => {
            x.copy_from_slice(&result.solution);
            result.iterations
        }
        _ => 0,
    }
}
