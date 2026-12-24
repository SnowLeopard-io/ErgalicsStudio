//! Dense Cholesky factorization (f64) used as an independent reference for
//! validating iterative solvers against a direct method.

use super::NumericError;

/// Solve `A · x = b` for a symmetric positive definite dense row-major `A`.
pub fn cholesky_solve_f64(a: &[f64], b: &[f64]) -> Result<Vec<f64>, NumericError> {
    let n = b.len();
    if n == 0 || a.is_empty() {
        return Err(NumericError::EmptyMatrix);
    }
    if a.len() != n * n {
        return Err(NumericError::DimensionMismatch);
    }

    // Lower triangular L in row-major form.
    let mut l = vec![0.0; n * n];
    for i in 0..n {
        for j in 0..=i {
            let mut sum = a[i * n + j];
            for k in 0..j {
                sum -= l[i * n + k] * l[j * n + k];
            }
            if i == j {
                if sum <= 0.0 {
                    return Err(NumericError::NotPositiveDefinite);
                }
                l[i * n + j] = sum.sqrt();
            } else {
                l[i * n + j] = sum / l[j * n + j];
            }
        }
    }

    // Forward substitution: L · y = b.
    let mut y = vec![0.0; n];
    for i in 0..n {
        let mut sum = b[i];
        for k in 0..i {
            sum -= l[i * n + k] * y[k];
        }
        y[i] = sum / l[i * n + i];
    }

    // Back substitution: Lᵀ · x = y.
    let mut x = vec![0.0; n];
    for i in (0..n).rev() {
        let mut sum = y[i];
        for k in (i + 1)..n {
            sum -= l[k * n + i] * x[k];
        }
        x[i] = sum / l[i * n + i];
    }
    Ok(x)
}
