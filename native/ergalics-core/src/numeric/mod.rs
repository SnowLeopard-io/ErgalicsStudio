//! Pure-Rust numerical kernels shared by the WASM/WebGPU host, native hosts,
//! and `cargo test`. No `web_sys` / `wasm-bindgen` dependency lives here so
//! every kernel can be validated on the host target with deterministic inputs.

pub mod autodiff;
pub mod cg;
pub mod cholesky;
pub mod contract;
pub mod dag;
pub mod dense;
pub mod dispatch;
pub mod fft;
pub mod formats;
pub mod geometry;
pub mod handles;
pub mod io;
pub mod kmeans;
pub mod ops;
#[cfg(feature = "parallel")]
pub mod parallel;
pub mod provenance;
pub mod solvers;
pub mod solvers_advanced;
pub mod sparse;
pub mod stats;
pub mod store;
#[cfg(target_arch = "wasm32")]
pub mod view;

pub use cg::{cg_refine_f64, cg_solve_f32, cg_solve_f64};
pub use cholesky::cholesky_solve_f64;
pub use contract::NumericContract;
pub use kmeans::KMeansResult;
pub use sparse::{spd_tridiagonal, to_dense, CsrMatrix};

/// Floating-point scalar supported by the pure-Rust numerical kernels.
pub trait Scalar:
    Copy
    + Into<f64>
    + core::ops::Add<Output = Self>
    + core::ops::Sub<Output = Self>
    + core::ops::Mul<Output = Self>
    + core::ops::Div<Output = Self>
    + Default
    + PartialOrd
{
}

impl Scalar for f32 {}
impl Scalar for f64 {}

/// Precision used by a numerical solve.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Precision {
    F32,
    F64,
}

/// Result of an iterative or direct linear solve.
#[derive(Debug, Clone, PartialEq)]
pub struct SolveResult<T> {
    pub solution: Vec<T>,
    pub iterations: usize,
    pub residual: T,
    pub converged: bool,
}

/// Error returned by numerical kernels on invalid input or non-convergence.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NumericError {
    EmptyMatrix,
    DimensionMismatch,
    NonSquareMatrix,
    NotPositiveDefinite,
    ZeroRightHandSide,
    MaxIterationsExceeded,
    Cancelled,
}

impl core::fmt::Display for NumericError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        let msg = match self {
            Self::EmptyMatrix => "matrix has no rows",
            Self::DimensionMismatch => "matrix / vector dimensions do not match",
            Self::NonSquareMatrix => "matrix must be square",
            Self::NotPositiveDefinite => "matrix is not symmetric positive definite",
            Self::ZeroRightHandSide => "right-hand side is zero",
            Self::MaxIterationsExceeded => "solver did not converge within max_iter",
            Self::Cancelled => "execution cancelled",
        };
        f.write_str(msg)
    }
}

impl std::error::Error for NumericError {}

/// Deterministic xorshift64 PRNG used by tests and benchmarks.
pub fn deterministic_rng(seed: u64) -> impl FnMut() -> f64 {
    let mut state = seed | 1;
    move || {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        ((state >> 11) as f64) / ((1u64 << 53) as f64)
    }
}
