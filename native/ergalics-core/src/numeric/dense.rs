//! Dense linear algebra kernels (f64): blocked matmul and LU direct solve.

use super::NumericError;

/// Row-major dense matrix-vector product `y = A · x`.
pub fn matvec_dense(a: &[f64], cols: usize, x: &[f64]) -> Result<Vec<f64>, NumericError> {
    if cols == 0 || !a.len().is_multiple_of(cols) {
        return Err(NumericError::DimensionMismatch);
    }
    let rows = a.len() / cols;
    if x.len() != cols {
        return Err(NumericError::DimensionMismatch);
    }
    let mut y = vec![0.0; rows];
    for (i, row) in a.chunks_exact(cols).enumerate() {
        y[i] = row.iter().zip(x.iter()).map(|(v, u)| v * u).sum();
    }
    Ok(y)
}

/// Blocked row-major `C = A · B` for square `n × n` matrices.
pub fn matmul_dense_f64(a: &[f64], b: &[f64], n: usize) -> Result<Vec<f64>, NumericError> {
    if n == 0 || a.len() != n * n || b.len() != n * n {
        return Err(NumericError::DimensionMismatch);
    }
    const BLOCK: usize = 32;
    let mut c = vec![0.0; n * n];
    for ii in (0..n).step_by(BLOCK) {
        for kk in (0..n).step_by(BLOCK) {
            for jj in (0..n).step_by(BLOCK) {
                for i in ii..(ii + BLOCK).min(n) {
                    for k in kk..(kk + BLOCK).min(n) {
                        let aik = a[i * n + k];
                        for j in jj..(jj + BLOCK).min(n) {
                            c[i * n + j] += aik * b[k * n + j];
                        }
                    }
                }
            }
        }
    }
    Ok(c)
}

/// Solve `A · x = b` for a general square row-major matrix using partial-pivot
/// LU factorization. Serves as an independent direct reference for non-SPD cases.
pub fn lu_solve_f64(a: &[f64], b: &[f64]) -> Result<Vec<f64>, NumericError> {
    let n = b.len();
    if n == 0 || a.is_empty() {
        return Err(NumericError::EmptyMatrix);
    }
    if a.len() != n * n {
        return Err(NumericError::DimensionMismatch);
    }
    let mut lu = a.to_vec();
    let mut perm: Vec<usize> = (0..n).collect();

    for k in 0..n {
        let mut pivot = k;
        let mut max_val = lu[k * n + k].abs();
        for i in (k + 1)..n {
            let v = lu[i * n + k].abs();
            if v > max_val {
                max_val = v;
                pivot = i;
            }
        }
        if max_val == 0.0 {
            return Err(NumericError::NotPositiveDefinite);
        }
        if pivot != k {
            perm.swap(k, pivot);
            for j in 0..n {
                lu.swap(k * n + j, pivot * n + j);
            }
        }
        for i in (k + 1)..n {
            lu[i * n + k] /= lu[k * n + k];
            let factor = lu[i * n + k];
            for j in (k + 1)..n {
                lu[i * n + j] -= factor * lu[k * n + j];
            }
        }
    }

    let mut y = vec![0.0; n];
    for i in 0..n {
        let mut sum = b[perm[i]];
        for j in 0..i {
            sum -= lu[i * n + j] * y[j];
        }
        y[i] = sum;
    }
    let mut x = vec![0.0; n];
    for i in (0..n).rev() {
        let mut sum = y[i];
        for j in (i + 1)..n {
            sum -= lu[i * n + j] * x[j];
        }
        x[i] = sum / lu[i * n + i];
    }
    Ok(x)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::numeric::deterministic_rng;

    #[test]
    fn matmul_matches_naive_reference() {
        let n = 40;
        let mut rng = deterministic_rng(7);
        let a: Vec<f64> = (0..n * n).map(|_| rng() * 2.0 - 1.0).collect();
        let b: Vec<f64> = (0..n * n).map(|_| rng() * 2.0 - 1.0).collect();
        let actual = matmul_dense_f64(&a, &b, n).unwrap();
        for i in 0..n {
            for j in 0..n {
                let expected: f64 = (0..n).map(|k| a[i * n + k] * b[k * n + j]).sum();
                assert!((actual[i * n + j] - expected).abs() < 1e-10);
            }
        }
    }

    #[test]
    fn lu_solve_matches_cholesky_on_spd() {
        let n = 32;
        let a_spd: Vec<f64> = (0..n)
            .flat_map(|i: usize| {
                (0..n).map(move |j: usize| {
                    if i == j {
                        4.0
                    } else if i.abs_diff(j) == 1 {
                        -1.0
                    } else {
                        0.0
                    }
                })
            })
            .collect();
        let mut rng = deterministic_rng(11);
        let b: Vec<f64> = (0..n).map(|_| rng() * 2.0 - 1.0).collect();
        let expected = crate::numeric::cholesky_solve_f64(&a_spd, &b).unwrap();
        let actual = lu_solve_f64(&a_spd, &b).unwrap();
        for (x, y) in actual.iter().zip(expected.iter()) {
            assert!((x - y).abs() < 1e-10);
        }
    }

    #[test]
    fn lu_solve_rejects_singular_matrix() {
        let a = [1.0, 2.0, 2.0, 4.0];
        assert_eq!(
            lu_solve_f64(&a, &[1.0, 2.0]),
            Err(NumericError::NotPositiveDefinite)
        );
    }
}
