//! Compressed Sparse Row (CSR) matrix and matvec on the host target.

use super::{NumericError, Scalar};

/// CSR matrix with deterministic row-major storage.
#[derive(Debug, Clone, PartialEq)]
pub struct CsrMatrix<T> {
    pub rows: usize,
    pub cols: usize,
    pub row_ptr: Vec<usize>,
    pub col_idx: Vec<usize>,
    pub values: Vec<T>,
}

impl<T: Scalar> CsrMatrix<T> {
    /// Sparse matrix-vector product `y = A · x`.
    pub fn matvec(&self, x: &[T]) -> Result<Vec<T>, NumericError> {
        if self.rows == 0 || self.row_ptr.len() != self.rows + 1 {
            return Err(NumericError::EmptyMatrix);
        }
        if x.len() != self.cols || self.col_idx.len() != self.values.len() {
            return Err(NumericError::DimensionMismatch);
        }
        let mut y = vec![T::default(); self.rows];
        for row in 0..self.rows {
            let mut sum = T::default();
            for idx in self.row_ptr[row]..self.row_ptr[row + 1] {
                sum = sum + self.values[idx] * x[self.col_idx[idx]];
            }
            y[row] = sum;
        }
        Ok(y)
    }

    /// Maximum absolute residual `‖b − A·x‖∞` (matching the GPU contract's
    /// max-|b| scaled relative form when divided by `max_abs(b)`).
    pub fn residual(&self, x: &[T], b: &[T]) -> Result<f64, NumericError> {
        let ax = self.matvec(x)?;
        if ax.len() != b.len() {
            return Err(NumericError::DimensionMismatch);
        }
        Ok(ax
            .iter()
            .zip(b.iter())
            .map(|(a, rhs)| ((*rhs).into() - (*a).into()).abs())
            .fold(0.0_f64, f64::max))
    }
}

/// Build a symmetric positive definite, diagonally dominant CSR tridiagonal
/// matrix `A = diag + off · (off-diagonal ones)` with condition number tuning.
///
/// `diag = 2 + cond_shift`, `off = -1`; larger `cond_shift` improves conditioning.
pub fn spd_tridiagonal<T: Copy>(
    n: usize,
    cond_shift: f64,
    to_t: impl Fn(f64) -> T,
) -> CsrMatrix<T> {
    let mut row_ptr = Vec::with_capacity(n + 1);
    let mut col_idx = Vec::with_capacity(3 * n);
    let mut values = Vec::with_capacity(3 * n);
    let diag = to_t(2.0 + cond_shift);
    let off = to_t(-1.0);
    for row in 0..n {
        row_ptr.push(col_idx.len());
        if row > 0 {
            col_idx.push(row - 1);
            values.push(off);
        }
        col_idx.push(row);
        values.push(diag);
        if row + 1 < n {
            col_idx.push(row + 1);
            values.push(off);
        }
    }
    row_ptr.push(col_idx.len());
    CsrMatrix {
        rows: n,
        cols: n,
        row_ptr,
        col_idx,
        values,
    }
}

/// Build a dense row-major vector converted from CSR for direct-solve checks.
pub fn to_dense<T: Copy + Default>(a: &CsrMatrix<T>) -> Vec<T> {
    let mut dense = vec![T::default(); a.rows * a.cols];
    for row in 0..a.rows {
        for idx in a.row_ptr[row]..a.row_ptr[row + 1] {
            dense[row * a.cols + a.col_idx[idx]] = a.values[idx];
        }
    }
    dense
}
