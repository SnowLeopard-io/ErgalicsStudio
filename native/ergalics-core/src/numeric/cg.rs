//! Conjugate gradient solver on CSR matrices (f64 + f32) and iterative
//! refinement. These pure-Rust kernels are the host-side reference and the
//! CPU backend for the GPU CG driver in `solver.rs`.

use super::sparse::CsrMatrix;
use super::{NumericError, Scalar, SolveResult};

fn dot<T: Scalar>(a: &[T], b: &[T]) -> f64 {
    a.iter()
        .zip(b.iter())
        .map(|(x, y)| (*x).into() * (*y).into())
        .sum()
}

fn relative_residual<T: Scalar>(
    a: &CsrMatrix<T>,
    x: &[T],
    b: &[T],
) -> Result<(f64, f64), NumericError> {
    if x.len() != b.len() {
        return Err(NumericError::DimensionMismatch);
    }
    let b_scale = b.iter().map(|v| (*v).into().abs()).fold(0.0_f64, f64::max);
    if b_scale == 0.0 {
        return Err(NumericError::ZeroRightHandSide);
    }
    let ax = a.matvec(x)?;
    let res = ax
        .iter()
        .zip(b.iter())
        .map(|(v, rhs)| (*rhs).into() - (*v).into())
        .fold(0.0_f64, |acc, v| acc.max(v.abs()));
    Ok((res / b_scale, b_scale))
}

macro_rules! impl_cg {
    ($fn_name:ident, $t:ty) => {
        /// Solve `A · x = b` for an SPD CSR matrix `A` using conjugate gradients.
        /// Convergence uses the same max-|b| scaled relative residual as the GPU
        /// driver so CPU and GPU paths share one accuracy contract.
        pub fn $fn_name(
            a: &CsrMatrix<$t>,
            b: &[$t],
            tol: $t,
            max_iter: usize,
        ) -> Result<SolveResult<$t>, NumericError> {
            if a.rows == 0 || a.cols == 0 {
                return Err(NumericError::EmptyMatrix);
            }
            if a.rows != a.cols || b.len() != a.rows {
                return Err(NumericError::DimensionMismatch);
            }
            if tol <= 0.0 {
                return Err(NumericError::DimensionMismatch);
            }
            let (initial_res, b_scale) = relative_residual(a, &vec![0.0 as $t; a.rows], b)?;

            let mut x = vec![0.0 as $t; a.rows];
            let mut r = b.to_vec();
            let mut p = r.clone();
            let mut rsold = dot(&r, &r);
            if initial_res <= tol as f64 {
                return Ok(SolveResult {
                    solution: x,
                    iterations: 0,
                    residual: initial_res as $t,
                    converged: true,
                });
            }

            let mut iterations = 0;
            let mut converged = false;
            for step in 0..max_iter {
                iterations = step + 1;
                let ap = a.matvec(&p)?;
                let pap = dot(&p, &ap);
                if pap <= 0.0 {
                    return Err(NumericError::NotPositiveDefinite);
                }
                let alpha = (rsold / pap) as $t;
                for i in 0..x.len() {
                    x[i] += alpha * p[i];
                    r[i] -= alpha * ap[i];
                }
                let rsnew = dot(&r, &r);
                let (rel, _) = relative_residual(a, &x, b)?;
                if rel <= tol as f64 || rsnew == 0.0 {
                    converged = true;
                    return Ok(SolveResult {
                        solution: x,
                        iterations,
                        residual: (rel * b_scale) as $t,
                        converged,
                    });
                }
                let beta = (rsnew / rsold) as $t;
                for i in 0..p.len() {
                    p[i] = r[i] + beta * p[i];
                }
                rsold = rsnew;
            }
            let (rel, _) = relative_residual(a, &x, b)?;
            Ok(SolveResult {
                solution: x,
                iterations,
                residual: (rel * b_scale) as $t,
                converged,
            })
        }
    };
}

impl_cg!(cg_solve_f64, f64);
impl_cg!(cg_solve_f32, f32);

/// Lift an f32 (GPU) solution to near-f64 accuracy with one round of residual
/// correction: solve `A · δ = b − A·x` in f64 and return `x + δ`.
pub fn cg_refine_f64(
    a: &CsrMatrix<f64>,
    b: &[f64],
    initial: &[f64],
    tol: f64,
    max_iter: usize,
) -> Result<SolveResult<f64>, NumericError> {
    if initial.len() != a.rows || b.len() != a.rows {
        return Err(NumericError::DimensionMismatch);
    }
    let ax = a.matvec(initial)?;
    let residual: Vec<f64> = b.iter().zip(ax.iter()).map(|(rhs, v)| rhs - v).collect();
    let corr = cg_solve_f64(a, &residual, tol, max_iter)?;
    let mut x = initial.to_vec();
    for i in 0..x.len() {
        x[i] += corr.solution[i];
    }
    let (rel, b_scale) = relative_residual(a, &x, b)?;
    Ok(SolveResult {
        solution: x,
        iterations: corr.iterations,
        residual: (rel * b_scale),
        converged: corr.converged,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::numeric::cholesky::cholesky_solve_f64;
    use crate::numeric::deterministic_rng;
    use crate::numeric::sparse::{spd_tridiagonal, to_dense};

    fn rhs(n: usize, seed: u64) -> Vec<f64> {
        let mut rng = deterministic_rng(seed);
        (0..n).map(|_| rng() * 2.0 - 1.0).collect()
    }

    fn max_abs_diff(a: &[f64], b: &[f64]) -> f64 {
        a.iter()
            .zip(b.iter())
            .map(|(x, y)| (x - y).abs())
            .fold(0.0, f64::max)
    }

    #[test]
    fn cg_f64_matches_cholesky_across_sizes_and_conditioning() {
        for &n in &[16, 128, 512] {
            for &shift in &[0.0, 10.0, 1000.0] {
                let a: CsrMatrix<f64> = spd_tridiagonal(n, shift, |x| x);
                let b = rhs(n, 42 + n as u64);
                let expected = cholesky_solve_f64(&to_dense(&a), &b).unwrap();
                let actual = cg_solve_f64(&a, &b, 1e-10, 8 * n).unwrap();
                assert!(actual.converged, "n={n}, shift={shift}");
                // Ill-conditioned cases (shift=0, κ ≈ 4n²/π²) amplify residual
                // into solution error by roughly κ; well-conditioned cases stay tight.
                let tolerance = if shift == 0.0 { 1e-5 } else { 1e-8 };
                assert!(
                    max_abs_diff(&actual.solution, &expected) < tolerance,
                    "n={n}, shift={shift}, diff={}",
                    max_abs_diff(&actual.solution, &expected)
                );
                let res = a.residual(&actual.solution, &b).unwrap();
                assert!(res / b.iter().map(|v| v.abs()).fold(0.0, f64::max) < 1e-9);
            }
        }
    }

    #[test]
    fn cg_f32_matches_cholesky_within_contract() {
        let n = 128;
        let a64: CsrMatrix<f64> = spd_tridiagonal(n, 10.0, |x| x);
        let b64 = rhs(n, 7);
        let expected = cholesky_solve_f64(&to_dense(&a64), &b64).unwrap();
        let a32: CsrMatrix<f32> = spd_tridiagonal(n, 10.0, |x| x as f32);
        let b32: Vec<f32> = b64.iter().map(|&v| v as f32).collect();
        let actual = cg_solve_f32(&a32, &b32, 1e-6, 4 * n).unwrap();
        assert!(actual.converged);
        let diff = max_abs_diff(
            &actual
                .solution
                .iter()
                .map(|&v| v as f64)
                .collect::<Vec<_>>(),
            &expected,
        );
        assert!(diff < 1e-4, "f32 diff={diff}");
    }

    #[test]
    fn cg_refine_lifts_f32_solution_to_f64_accuracy() {
        let n = 256;
        let a64: CsrMatrix<f64> = spd_tridiagonal(n, 10.0, |x| x);
        let b64 = rhs(n, 99);
        let expected = cholesky_solve_f64(&to_dense(&a64), &b64).unwrap();
        let a32: CsrMatrix<f32> = spd_tridiagonal(n, 10.0, |x| x as f32);
        let b32: Vec<f32> = b64.iter().map(|&v| v as f32).collect();
        let coarse = cg_solve_f32(&a32, &b32, 1e-4, 4 * n).unwrap();
        let initial: Vec<f64> = coarse.solution.iter().map(|&v| v as f64).collect();
        let refined = cg_refine_f64(&a64, &b64, &initial, 1e-12, n).unwrap();
        assert!(
            max_abs_diff(&refined.solution, &expected) < 1e-9,
            "refined diff={}",
            max_abs_diff(&refined.solution, &expected)
        );
    }

    #[test]
    fn cg_rejects_invalid_inputs_and_non_convergence() {
        let a: CsrMatrix<f64> = spd_tridiagonal(4, 0.0, |x| x);
        assert_eq!(
            cg_solve_f64(&a, &[0.0; 4], 1e-9, 10).unwrap_err(),
            NumericError::ZeroRightHandSide
        );
        assert_eq!(
            cg_solve_f64(&a, &[1.0; 3], 1e-9, 10).unwrap_err(),
            NumericError::DimensionMismatch
        );
        assert!(!cg_solve_f64(&a, &[1.0; 4], 1e-9, 0).unwrap().converged);
        let empty = CsrMatrix::<f64> {
            rows: 0,
            cols: 0,
            row_ptr: vec![0],
            col_idx: vec![],
            values: vec![],
        };
        assert_eq!(
            cg_solve_f64(&empty, &[], 1e-9, 10).unwrap_err(),
            NumericError::EmptyMatrix
        );
    }

    #[test]
    fn cg_is_deterministic() {
        let a: CsrMatrix<f64> = spd_tridiagonal(64, 1.0, |x| x);
        let b = rhs(64, 1234);
        let first = cg_solve_f64(&a, &b, 1e-11, 256).unwrap();
        let second = cg_solve_f64(&a, &b, 1e-11, 256).unwrap();
        assert_eq!(first, second);
    }
}
