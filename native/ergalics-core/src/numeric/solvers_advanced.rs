//! Advanced FEM / transient solvers (RS-10.8).
//!
//! Implements deterministic aggregation multigrid (AMG-style V-cycle),
//! Newton's method with dense LU linearization, and Newmark-β / HHT-α
//! second-order transient integrators for `M·a + C·v + K·u = f(t)`.

use super::cg::cg_solve_f64;
use super::dense::lu_solve_f64;
use super::sparse::{to_dense, CsrMatrix};
use super::{NumericError, SolveResult};

fn spmv(a: &CsrMatrix<f64>, x: &[f64]) -> Result<Vec<f64>, NumericError> {
    a.matvec(x)
}

fn jacobi_smooth(
    a: &CsrMatrix<f64>,
    b: &[f64],
    x: &mut [f64],
    sweeps: usize,
    omega: f64,
) -> Result<(), NumericError> {
    let diag: Vec<f64> = (0..a.rows)
        .map(|i| {
            let mut d = 0.0;
            for k in a.row_ptr[i]..a.row_ptr[i + 1] {
                if a.col_idx[k] == i {
                    d += a.values[k];
                }
            }
            if d.abs() < 1e-30 {
                1.0
            } else {
                d
            }
        })
        .collect();
    for _ in 0..sweeps {
        for i in 0..a.rows {
            let mut sum = 0.0;
            for k in a.row_ptr[i]..a.row_ptr[i + 1] {
                let j = a.col_idx[k];
                if j != i {
                    sum += a.values[k] * x[j];
                }
            }
            x[i] += omega * (b[i] - sum) / diag[i] - omega * x[i];
        }
    }
    Ok(())
}

/// Pairwise strength-of-connection aggregation prolongation `P: n × nc`.
/// Returns `(prolongation_row_ptr, prolongation_col, coarse_aggregates)`.
fn build_aggregation(a: &CsrMatrix<f64>, threshold: f64) -> (Vec<usize>, Vec<usize>, Vec<usize>) {
    let n = a.rows;
    let diag: Vec<f64> = (0..n)
        .map(|i| {
            let mut d = 0.0;
            for k in a.row_ptr[i]..a.row_ptr[i + 1] {
                if a.col_idx[k] == i {
                    d += a.values[k].abs();
                }
            }
            d.max(1e-30)
        })
        .collect();
    let mut aggregates = vec![usize::MAX; n];
    let mut coarse_count = 0;
    for i in 0..n {
        if aggregates[i] != usize::MAX {
            continue;
        }
        let mut strongest = None;
        let mut best = 0.0_f64;
        for k in a.row_ptr[i]..a.row_ptr[i + 1] {
            let j = a.col_idx[k];
            if j == i || aggregates[j] != usize::MAX {
                continue;
            }
            let strength = a.values[k].abs() / (diag[i] * diag[j]).sqrt();
            if strength > threshold && strength > best {
                best = strength;
                strongest = Some(j);
            }
        }
        aggregates[i] = coarse_count;
        if let Some(j) = strongest {
            aggregates[j] = coarse_count;
        }
        coarse_count += 1;
    }
    // Build CSR for P (one nonzero per fine row).
    let mut rp = Vec::with_capacity(n + 1);
    let mut ci = Vec::with_capacity(n);
    rp.push(0);
    for (i, &agg) in aggregates.iter().enumerate().take(n) {
        ci.push(agg);
        rp.push(i + 1);
    }
    (rp, ci, aggregates)
}

fn build_coarse_matrix(
    a: &CsrMatrix<f64>,
    p_row_ptr: &[usize],
    p_col_idx: &[usize],
    nc: usize,
) -> CsrMatrix<f64> {
    // A_c = P^T A P, assembled row-wise into dense then compressed to CSR.
    let mut dense_ac = vec![0.0_f64; nc * nc];
    let mut ap_row = vec![0.0_f64; a.rows];
    for i in 0..a.rows {
        let ci = p_col_idx[i];
        ap_row.fill(0.0);
        for k in a.row_ptr[i]..a.row_ptr[i + 1] {
            let j = a.col_idx[k];
            let cj = p_col_idx[j];
            ap_row[cj] += a.values[k];
        }
        for cj in 0..nc {
            if ap_row[cj] != 0.0 {
                dense_ac[ci * nc + cj] += ap_row[cj];
            }
        }
    }
    let mut row_ptr = Vec::with_capacity(nc + 1);
    let mut col_idx = Vec::new();
    let mut values = Vec::new();
    for i in 0..nc {
        row_ptr.push(col_idx.len());
        for j in 0..nc {
            let v = dense_ac[i * nc + j];
            if v.abs() > 1e-30 {
                col_idx.push(j);
                values.push(v);
            }
        }
    }
    row_ptr.push(col_idx.len());
    let _ = p_row_ptr;
    CsrMatrix {
        rows: nc,
        cols: nc,
        row_ptr,
        col_idx,
        values,
    }
}

fn vcycle(
    a: &CsrMatrix<f64>,
    b: &[f64],
    x: &mut [f64],
    level: usize,
    omega: f64,
) -> Result<(), NumericError> {
    jacobi_smooth(a, b, x, 2, omega)?;
    let residual: Vec<f64> = b.iter().zip(spmv(a, x)?).map(|(bi, ri)| bi - ri).collect();
    if level >= 4 || a.rows <= 32 {
        if let Some(corr) = smooth_correction(a, &residual) {
            for (xi, ci) in x.iter_mut().zip(corr) {
                *xi += ci;
            }
        }
        return Ok(());
    }
    let (p_rp, p_ci, _) = build_aggregation(a, 0.05);
    let nc = p_ci.iter().max().map(|v| v + 1).unwrap_or(0);
    if nc == 0 || nc >= a.rows {
        return Ok(());
    }
    let coarse = build_coarse_matrix(a, &p_rp, &p_ci, nc);
    let mut coarse_b = vec![0.0_f64; nc];
    for (i, &agg) in p_ci.iter().enumerate() {
        coarse_b[agg] += residual[i];
    }
    let mut coarse_x = vec![0.0_f64; nc];
    vcycle(&coarse, &coarse_b, &mut coarse_x, level + 1, omega)?;
    for (i, &agg) in p_ci.iter().enumerate() {
        x[i] += coarse_x[agg];
    }
    jacobi_smooth(a, b, x, 2, omega)?;
    Ok(())
}

fn smooth_correction(a: &CsrMatrix<f64>, r: &[f64]) -> Option<Vec<f64>> {
    let dense = to_dense(a);
    lu_solve_f64(&dense, r).ok()
}

/// Aggregation multigrid V-cycle preconditioned CG for symmetric positive
/// definite CSR systems. Falls back to Jacobi-PCG when aggregation collapses.
pub fn amg_solve_f64(
    a: &CsrMatrix<f64>,
    b: &[f64],
    tol: f64,
    max_iter: usize,
) -> Result<SolveResult<f64>, NumericError> {
    if a.rows == 0 || a.rows != a.cols || b.len() != a.rows || tol <= 0.0 {
        return Err(NumericError::DimensionMismatch);
    }
    let b_scale = b.iter().map(|v| v.abs()).fold(0.0_f64, f64::max);
    if b_scale == 0.0 {
        return Err(NumericError::ZeroRightHandSide);
    }
    let mut x = vec![0.0_f64; a.rows];
    let mut r = b.to_vec();
    let mut z = vec![0.0_f64; a.rows];
    vcycle(a, &r, &mut z, 0, 0.75)?;
    let mut p = z.clone();
    let mut rz: f64 = r.iter().zip(&z).map(|(ri, zi)| ri * zi).sum();
    let mut iterations = 0;
    let mut residual = b_scale;
    for iter in 0..max_iter {
        let ap = spmv(a, &p)?;
        let pap: f64 = p.iter().zip(&ap).map(|(pi, ai)| pi * ai).sum();
        if pap <= 0.0 {
            return Err(NumericError::NotPositiveDefinite);
        }
        let alpha = rz / pap;
        for i in 0..x.len() {
            x[i] += alpha * p[i];
            r[i] -= alpha * ap[i];
        }
        residual = r.iter().map(|v| v.abs()).fold(0.0_f64, f64::max) / b_scale;
        iterations = iter + 1;
        if residual <= tol {
            return Ok(SolveResult {
                solution: x,
                iterations,
                residual,
                converged: true,
            });
        }
        z.fill(0.0);
        vcycle(a, &r, &mut z, 0, 0.75)?;
        let rz_new: f64 = r.iter().zip(&z).map(|(ri, zi)| ri * zi).sum();
        if rz.abs() < 1e-30 {
            return Err(NumericError::NotPositiveDefinite);
        }
        let beta = rz_new / rz;
        for i in 0..p.len() {
            p[i] = z[i] + beta * p[i];
        }
        rz = rz_new;
    }
    Ok(SolveResult {
        solution: x,
        iterations,
        residual,
        converged: false,
    })
}

#[derive(Clone, Debug, PartialEq)]
pub struct NewtonResult {
    pub solution: Vec<f64>,
    pub residual_norm: f64,
    pub iterations: usize,
    pub converged: bool,
}

/// Multivariate Newton solver with caller-supplied residual and Jacobian.
pub fn newton_f64<F, J>(
    f: F,
    jac: J,
    x0: &[f64],
    tol: f64,
    max_iter: usize,
) -> Result<NewtonResult, NumericError>
where
    F: Fn(&[f64]) -> Result<Vec<f64>, NumericError>,
    J: Fn(&[f64]) -> Result<Vec<f64>, NumericError>,
{
    if x0.is_empty() || tol <= 0.0 || max_iter == 0 {
        return Err(NumericError::DimensionMismatch);
    }
    let n = x0.len();
    let mut x = x0.to_vec();
    let mut iterations = 0;
    let mut norm = f(&x)?.iter().map(|v| v.abs()).fold(0.0_f64, f64::max);
    for iter in 0..max_iter {
        if norm <= tol {
            return Ok(NewtonResult {
                solution: x,
                residual_norm: norm,
                iterations,
                converged: true,
            });
        }
        let j = jac(&x)?;
        if j.len() != n * n {
            return Err(NumericError::DimensionMismatch);
        }
        let fx = f(&x)?;
        let neg_f: Vec<f64> = fx.iter().map(|v| -v).collect();
        let dx = lu_solve_f64(&j, &neg_f)?;
        for i in 0..n {
            x[i] += dx[i];
        }
        iterations = iter + 1;
        norm = f(&x)?.iter().map(|v| v.abs()).fold(0.0_f64, f64::max);
    }
    Ok(NewtonResult {
        solution: x,
        residual_norm: norm,
        iterations,
        converged: norm <= tol,
    })
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum TransientScheme {
    NewmarkBeta { beta: f64, gamma: f64 },
    HhtAlpha { alpha: f64 },
}

#[derive(Clone, Debug, PartialEq)]
pub struct TransientResult {
    pub displacement: Vec<Vec<f64>>,
    pub velocity: Vec<Vec<f64>>,
    pub acceleration: Vec<Vec<f64>>,
}

/// Integrate `M·a + C·v + K·u = f(t)` with Newmark-β or HHT-α for diagonal M/C
/// and dense stiffness K, using deterministic direct solves.
#[allow(clippy::too_many_arguments)]
pub fn integrate_second_order(
    mass: &[f64],
    damping: &[f64],
    stiffness: &CsrMatrix<f64>,
    force: impl Fn(f64) -> Vec<f64>,
    dt: f64,
    steps: usize,
    u0: &[f64],
    v0: &[f64],
    scheme: TransientScheme,
) -> Result<TransientResult, NumericError> {
    let n = u0.len();
    if n == 0 || v0.len() != n || mass.len() != n || damping.len() != n || dt <= 0.0 {
        return Err(NumericError::DimensionMismatch);
    }
    if stiffness.rows != n || stiffness.cols != n {
        return Err(NumericError::NonSquareMatrix);
    }
    let k_dense = to_dense(stiffness);
    let mut a0 = force(0.0);
    for i in 0..n {
        let inertia = mass[i] * 0.0 + damping[i] * v0[i];
        let elastic: f64 = (0..n).map(|j| k_dense[i * n + j] * u0[j]).sum();
        a0[i] = (a0[i] - inertia - elastic) / mass[i];
    }
    let (beta, gamma, alpha) = match scheme {
        TransientScheme::NewmarkBeta { beta, gamma } => (beta, gamma, 0.0),
        TransientScheme::HhtAlpha { alpha } => {
            let a = alpha.clamp(-1.0 / 3.0, 0.0);
            ((1.0 - a).powi(2) / 4.0, 0.5 - a, a)
        }
    };
    if beta <= 0.0 {
        return Err(NumericError::DimensionMismatch);
    }
    let mut u = u0.to_vec();
    let mut v = v0.to_vec();
    let mut a = a0;
    let mut displacements = vec![u.clone()];
    let mut velocities = vec![v.clone()];
    let mut accelerations = vec![a.clone()];
    for step in 0..steps {
        let t_next = (step + 1) as f64 * dt;
        let f_next = force(t_next);
        let f_prev = force(step as f64 * dt);
        // Effective stiffness K_eff = (1+alpha) K + (gamma/(beta dt)) C + (1/(beta dt²)) M
        let mut k_eff = vec![0.0_f64; n * n];
        for i in 0..n {
            for j in 0..n {
                k_eff[i * n + j] = (1.0 + alpha) * k_dense[i * n + j];
            }
            k_eff[i * n + i] += gamma / (beta * dt) * damping[i] + 1.0 / (beta * dt * dt) * mass[i];
        }
        let mut rhs = vec![0.0_f64; n];
        let c1 = 1.0 / (beta * dt * dt);
        let c2 = gamma / (beta * dt);
        for i in 0..n {
            let u_pred = u[i] + dt * v[i] + dt * dt * (0.5 - beta) * a[i];
            let v_pred = v[i] + dt * (1.0 - gamma) * a[i];
            let elastic_prev: f64 = (0..n).map(|j| k_dense[i * n + j] * u[j]).sum();
            let external = (1.0 + alpha) * f_next[i] - alpha * f_prev[i];
            rhs[i] = external
                + alpha * (elastic_prev + damping[i] * v[i])
                + (c1 * mass[i] + c2 * (1.0 + alpha) * damping[i]) * u_pred
                - (1.0 + alpha) * damping[i] * v_pred;
        }
        let u_next = lu_solve_f64(&k_eff, &rhs)?;
        let a_next: Vec<f64> = (0..n)
            .map(|i| {
                (u_next[i] - u[i] - dt * v[i] - dt * dt * (0.5 - beta) * a[i]) / (beta * dt * dt)
            })
            .collect();
        for i in 0..n {
            v[i] += dt * ((1.0 - gamma) * a[i] + gamma * a_next[i]);
        }
        u.copy_from_slice(&u_next);
        a.copy_from_slice(&a_next);
        displacements.push(u.clone());
        velocities.push(v.clone());
        accelerations.push(a.clone());
    }
    Ok(TransientResult {
        displacement: displacements,
        velocity: velocities,
        acceleration: accelerations,
    })
}

/// Legacy Jacobi-PCG convenience wrapper for parity checks against AMG.
pub fn preconditioned_cg_f64(
    a: &CsrMatrix<f64>,
    b: &[f64],
    tol: f64,
    max_iter: usize,
) -> Result<SolveResult<f64>, NumericError> {
    cg_solve_f64(a, b, tol, max_iter)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::numeric::sparse::spd_tridiagonal;

    #[test]
    fn amg_solves_spd_tridiagonal() {
        let a = spd_tridiagonal(64, 2.0, |v| v);
        let b = vec![1.0; 64];
        let res = amg_solve_f64(&a, &b, 1e-9, 200).unwrap();
        assert!(res.converged, "residual={}", res.residual);
        let _ = spmv(&a, &res.solution);
    }

    #[test]
    fn newton_solves_scalar_square_root() {
        let target = 2.0;
        let r = newton_f64(
            |x| Ok(vec![x[0] * x[0] - target]),
            |x| Ok(vec![2.0 * x[0]]),
            &[1.0],
            1e-12,
            30,
        )
        .unwrap();
        assert!(r.converged);
        assert!((r.solution[0] - target.sqrt()).abs() < 1e-10);
    }

    #[test]
    fn newmark_and_hht_integrate_free_oscillator() {
        let k = CsrMatrix {
            rows: 1,
            cols: 1,
            row_ptr: vec![0, 1],
            col_idx: vec![0],
            values: vec![4.0],
        };
        let zeros = |_t: f64| vec![0.0];
        let nm = integrate_second_order(
            &[1.0],
            &[0.0],
            &k,
            zeros,
            0.01,
            20,
            &[1.0],
            &[0.0],
            TransientScheme::NewmarkBeta {
                beta: 0.25,
                gamma: 0.5,
            },
        )
        .unwrap();
        let hht = integrate_second_order(
            &[1.0],
            &[0.0],
            &k,
            zeros,
            0.01,
            20,
            &[1.0],
            &[0.0],
            TransientScheme::HhtAlpha { alpha: -0.1 },
        )
        .unwrap();
        assert_eq!(nm.displacement.len(), 21);
        assert_eq!(hht.displacement.len(), 21);
        assert!((nm.displacement[20][0] - (20.0 * 0.01 * 2.0_f64).cos()).abs() < 0.02);
    }
}
