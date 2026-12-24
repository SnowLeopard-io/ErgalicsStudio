//! Additional CPU solvers: Jacobi-preconditioned CG, restarted GMRES for
//! non-symmetric systems, and Lanczos dominant eigenvalue estimation.

use super::sparse::CsrMatrix;
use super::{NumericError, SolveResult};

fn dot(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b.iter()).map(|(x, y)| x * y).sum()
}

fn norm2(a: &[f64]) -> f64 {
    dot(a, a).sqrt()
}

fn relative_residual(a: &CsrMatrix<f64>, b: &[f64], x: &[f64]) -> Result<f64, NumericError> {
    let b_scale = b.iter().map(|v| v.abs()).fold(0.0_f64, f64::max);
    if b_scale == 0.0 {
        return Err(NumericError::ZeroRightHandSide);
    }
    Ok(a.residual(x, b)? / b_scale)
}

/// Jacobi-preconditioned conjugate gradient for SPD CSR systems.
pub fn pcg_jacobi_f64(
    a: &CsrMatrix<f64>,
    b: &[f64],
    tol: f64,
    max_iter: usize,
) -> Result<SolveResult<f64>, NumericError> {
    if a.rows == 0 || a.rows != a.cols || b.len() != a.rows || tol <= 0.0 {
        return Err(NumericError::DimensionMismatch);
    }
    let n = a.rows;
    let mut diag_inv = vec![1.0; n];
    for row in 0..n {
        let mut d = 0.0;
        for idx in a.row_ptr[row]..a.row_ptr[row + 1] {
            if a.col_idx[idx] == row {
                d = a.values[idx];
            }
        }
        if d == 0.0 {
            return Err(NumericError::NotPositiveDefinite);
        }
        diag_inv[row] = 1.0 / d;
    }
    let mut x = vec![0.0; n];
    let mut r = b.to_vec();
    let mut z: Vec<f64> = r.iter().zip(diag_inv.iter()).map(|(v, d)| v * d).collect();
    let mut p = z.clone();
    let mut rz = dot(&r, &z);
    let mut iterations = 0;
    for step in 0..max_iter {
        iterations = step + 1;
        let ap = a.matvec(&p)?;
        let pap = dot(&p, &ap);
        if pap <= 0.0 {
            return Err(NumericError::NotPositiveDefinite);
        }
        let alpha = rz / pap;
        for i in 0..n {
            x[i] += alpha * p[i];
            r[i] -= alpha * ap[i];
        }
        if relative_residual(a, b, &x)? <= tol {
            let residual = a.residual(&x, b)?;
            return Ok(SolveResult {
                solution: x,
                iterations,
                residual,
                converged: true,
            });
        }
        for i in 0..n {
            z[i] = r[i] * diag_inv[i];
        }
        let rz_new = dot(&r, &z);
        let beta = rz_new / rz;
        for i in 0..n {
            p[i] = z[i] + beta * p[i];
        }
        rz = rz_new;
    }
    let residual = a.residual(&x, b)?;
    Ok(SolveResult {
        solution: x,
        iterations,
        residual,
        converged: false,
    })
}

/// Restarted GMRES(m) for general (possibly non-symmetric) square CSR systems.
pub fn gmres_f64(
    a: &CsrMatrix<f64>,
    b: &[f64],
    tol: f64,
    restart: usize,
    max_iter: usize,
) -> Result<SolveResult<f64>, NumericError> {
    if a.rows == 0 || a.rows != a.cols || b.len() != a.rows || tol <= 0.0 || restart == 0 {
        return Err(NumericError::DimensionMismatch);
    }
    let n = a.rows;
    let b_norm = norm2(b);
    if b_norm == 0.0 {
        return Err(NumericError::ZeroRightHandSide);
    }
    let mut x = vec![0.0; n];
    let mut iterations = 0;

    while iterations < max_iter {
        let ax0 = a.matvec(&x)?;
        let mut r: Vec<f64> = b.iter().zip(ax0.iter()).map(|(v, u)| v - u).collect();
        let beta = norm2(&r);
        if beta / b_norm <= tol {
            return Ok(SolveResult {
                solution: x,
                iterations,
                residual: beta,
                converged: true,
            });
        }
        for v in &mut r {
            *v /= beta;
        }
        let m = restart.min(max_iter - iterations);
        let mut basis: Vec<Vec<f64>> = Vec::with_capacity(m + 1);
        basis.push(r);
        let mut h = vec![0.0; (m + 1) * m];
        let mut g = vec![0.0; m + 1];
        g[0] = beta;
        let mut cs = vec![0.0; m];
        let mut sn = vec![0.0; m];
        let mut breakdown = false;
        let mut steps_done = 0;

        for j in 0..m {
            iterations += 1;
            steps_done = j + 1;
            let mut w = a.matvec(&basis[j])?;
            for i in 0..=j {
                let hij = dot(&basis[i], &w);
                h[i * m + j] = hij;
                for k in 0..n {
                    w[k] -= hij * basis[i][k];
                }
            }
            let h_next = norm2(&w);
            h[(j + 1) * m + j] = h_next;
            if h_next > 1e-14 {
                basis.push(w.iter().map(|v| v / h_next).collect());
            } else {
                breakdown = true;
            }

            for i in 0..j {
                let t = cs[i] * h[i * m + j] + sn[i] * h[(i + 1) * m + j];
                h[(i + 1) * m + j] = -sn[i] * h[i * m + j] + cs[i] * h[(i + 1) * m + j];
                h[i * m + j] = t;
            }
            let hjj = h[j * m + j];
            let hj1 = h[(j + 1) * m + j];
            let denom = (hjj * hjj + hj1 * hj1).sqrt();
            if denom == 0.0 {
                break;
            }
            cs[j] = hjj / denom;
            sn[j] = hj1 / denom;
            h[j * m + j] = denom;
            h[(j + 1) * m + j] = 0.0;
            g[j + 1] = -sn[j] * g[j];
            g[j] *= cs[j];

            if g[j + 1].abs() / b_norm <= tol || breakdown {
                break;
            }
        }
        let dim = (0..steps_done)
            .rev()
            .find(|&i| g[i] != 0.0)
            .map(|i| i + 1)
            .unwrap_or(0);
        let mut y = vec![0.0; dim];
        for i in (0..dim).rev() {
            let mut sum = g[i];
            for j in (i + 1)..dim {
                sum -= h[i * m + j] * y[j];
            }
            y[i] = sum / h[i * m + i];
        }
        for i in 0..dim {
            for k in 0..n {
                x[k] += y[i] * basis[i][k];
            }
        }
        let residual = a.residual(&x, b)?;
        if residual / b.iter().map(|v| v.abs()).fold(0.0_f64, f64::max) <= tol {
            return Ok(SolveResult {
                solution: x,
                iterations,
                residual,
                converged: true,
            });
        }
    }
    let residual = a.residual(&x, b)?;
    Ok(SolveResult {
        solution: x,
        iterations,
        residual,
        converged: false,
    })
}

/// Dominant eigenvalue of a symmetric CSR matrix via Lanczos tridiagonalization
/// followed by Sturm-sequence bisection on the resulting tridiagonal matrix.
pub fn dominant_eigenvalue_f64(a: &CsrMatrix<f64>, seed: u64) -> Result<f64, NumericError> {
    if a.rows == 0 || a.rows != a.cols {
        return Err(NumericError::EmptyMatrix);
    }
    let n = a.rows;
    let steps = n.min(64);
    let mut state = seed | 1;
    let mut q = Vec::with_capacity(n);
    for _ in 0..n {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        q.push(((state >> 11) as f64) / ((1u64 << 53) as f64) - 0.5);
    }
    let q0 = norm2(&q);
    if q0 == 0.0 {
        return Err(NumericError::NotPositiveDefinite);
    }
    for v in &mut q {
        *v /= q0;
    }
    let mut prev = vec![0.0; n];
    let mut alphas = Vec::with_capacity(steps);
    let mut betas = Vec::with_capacity(steps);
    let mut beta_prev = 0.0;
    for j in 0..steps {
        let w = a.matvec(&q)?;
        let alpha = dot(&q, &w);
        alphas.push(alpha);
        let mut v: Vec<f64> = w
            .iter()
            .zip(q.iter().zip(prev.iter()))
            .map(|(wi, (qi, pi))| wi - alpha * qi - beta_prev * pi)
            .collect();
        let beta = norm2(&v);
        if beta < 1e-14 || j + 1 == steps {
            break;
        }
        betas.push(beta);
        for x in &mut v {
            *x /= beta;
        }
        prev = std::mem::replace(&mut q, v);
        beta_prev = beta;
    }

    // Sturm sequence count: number of eigenvalues of the tridiagonal T strictly below lambda.
    let m = alphas.len();
    let sturm_below = |lambda: f64| -> usize {
        let mut d = alphas[0] - lambda;
        let mut count = usize::from(d < 0.0);
        for i in 1..m {
            if d == 0.0 {
                d = -f64::MIN_POSITIVE;
            }
            d = alphas[i] - lambda - betas[i - 1] * betas[i - 1] / d;
            if d < 0.0 {
                count += 1;
            }
        }
        count
    };
    // Gershgorin bounds on T.
    let mut lo = f64::INFINITY;
    let mut hi = f64::NEG_INFINITY;
    for (i, &alpha) in alphas.iter().enumerate() {
        let off = betas.get(i.wrapping_sub(1)).copied().unwrap_or(0.0).abs()
            + betas.get(i).copied().unwrap_or(0.0).abs();
        lo = lo.min(alpha - off);
        hi = hi.max(alpha + off);
    }
    // Bisect for the smallest lambda where all m eigenvalues are below lambda.
    for _ in 0..200 {
        let mid = 0.5 * (lo + hi);
        if mid == lo || mid == hi {
            break;
        }
        if sturm_below(mid) == m {
            hi = mid;
        } else {
            lo = mid;
        }
    }
    Ok(hi)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::numeric::cholesky::cholesky_solve_f64;
    use crate::numeric::dense::lu_solve_f64;
    use crate::numeric::sparse::{spd_tridiagonal, to_dense};

    #[test]
    fn pcg_matches_cholesky() {
        let n = 128;
        let a: CsrMatrix<f64> = spd_tridiagonal(n, 10.0, |x| x);
        let b: Vec<f64> = (0..n).map(|i| ((i * 7) % 31) as f64 - 15.0).collect();
        let expected = cholesky_solve_f64(&to_dense(&a), &b).unwrap();
        let actual = pcg_jacobi_f64(&a, &b, 1e-11, 4 * n).unwrap();
        assert!(actual.converged);
        for (x, y) in actual.solution.iter().zip(expected.iter()) {
            assert!((x - y).abs() < 1e-8);
        }
    }

    #[test]
    fn gmres_solves_nonsymmetric_system() {
        let n = 24;
        let mut dense = vec![0.0; n * n];
        for i in 0..n {
            dense[i * n + i] = 4.0;
            if i > 0 {
                dense[i * n + i - 1] = -1.2;
            }
            if i + 1 < n {
                dense[i * n + i + 1] = 0.8;
            }
        }
        let b: Vec<f64> = (0..n).map(|i| (i as f64 * 0.3).sin()).collect();
        let expected = lu_solve_f64(&dense, &b).unwrap();
        let mut row_ptr = Vec::with_capacity(n + 1);
        let mut col_idx = Vec::new();
        let mut values = Vec::new();
        for i in 0..n {
            row_ptr.push(col_idx.len());
            for j in 0..n {
                if dense[i * n + j] != 0.0 {
                    col_idx.push(j);
                    values.push(dense[i * n + j]);
                }
            }
        }
        row_ptr.push(col_idx.len());
        let a = CsrMatrix {
            rows: n,
            cols: n,
            row_ptr,
            col_idx,
            values,
        };
        let actual = gmres_f64(&a, &b, 1e-10, 10, 200).unwrap();
        assert!(actual.converged);
        for (x, y) in actual.solution.iter().zip(expected.iter()) {
            assert!((x - y).abs() < 1e-8);
        }
    }

    #[test]
    fn lanczos_finds_dominant_eigenvalue() {
        let n = 64;
        let a: CsrMatrix<f64> = spd_tridiagonal(n, 10.0, |x| x);
        let expected = 12.0 + 2.0 * (std::f64::consts::PI / (n as f64 + 1.0)).cos();
        let actual = dominant_eigenvalue_f64(&a, 42).unwrap();
        assert!(
            (actual - expected).abs() < 1e-6,
            "actual={actual}, expected={expected}"
        );
    }
}
