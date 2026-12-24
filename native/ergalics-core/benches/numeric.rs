//! Rust numerical kernel benchmarks (criterion).
//!
//! Workloads mirror `bench/baseline.json` so host-native numbers can be
//! compared against the TypeScript baseline on identical problem sizes.

use criterion::{black_box, criterion_group, criterion_main, Criterion};
use ergalics_core::numeric::{
    cg_solve_f64, cholesky_solve_f64, deterministic_rng, spd_tridiagonal, to_dense, CsrMatrix,
};

fn matmul_256(c: &mut Criterion) {
    const N: usize = 256;
    let mut rng = deterministic_rng(7);
    let a: Vec<f64> = (0..N * N).map(|_| rng()).collect();
    let b: Vec<f64> = (0..N * N).map(|_| rng()).collect();
    c.bench_function("matmul_256x256x256_f64", |bench| {
        bench.iter(|| {
            let mut out = vec![0.0_f64; N * N];
            for i in 0..N {
                for k in 0..N {
                    let aik = a[i * N + k];
                    for j in 0..N {
                        out[i * N + j] += aik * b[k * N + j];
                    }
                }
            }
            black_box(out)
        })
    });
}

fn csr_matvec_65536(c: &mut Criterion) {
    const N: usize = 65_536;
    let a: CsrMatrix<f64> = spd_tridiagonal(N, 10.0, |x| x);
    let mut rng = deterministic_rng(11);
    let x: Vec<f64> = (0..N).map(|_| rng()).collect();
    c.bench_function("csr_matvec_65536_f64", |bench| {
        bench.iter(|| black_box(a.matvec(black_box(&x)).unwrap()))
    });
}

fn cg_f64_65536(c: &mut Criterion) {
    const N: usize = 65_536;
    let a: CsrMatrix<f64> = spd_tridiagonal(N, 10.0, |x| x);
    let mut rng = deterministic_rng(17);
    let b: Vec<f64> = (0..N).map(|_| rng() * 2.0 - 1.0).collect();
    c.bench_function("cg_65536_f64_tol1e-9", |bench| {
        bench.iter(|| black_box(cg_solve_f64(&a, &b, 1e-9, N).unwrap()))
    });
}

fn cholesky_256(c: &mut Criterion) {
    const N: usize = 256;
    let a: CsrMatrix<f64> = spd_tridiagonal(N, 10.0, |x| x);
    let dense = to_dense(&a);
    let mut rng = deterministic_rng(23);
    let b: Vec<f64> = (0..N).map(|_| rng()).collect();
    c.bench_function("cholesky_256_f64", |bench| {
        bench.iter(|| black_box(cholesky_solve_f64(&dense, &b).unwrap()))
    });
}

criterion_group!(
    benches,
    matmul_256,
    csr_matvec_65536,
    cg_f64_65536,
    cholesky_256
);
criterion_main!(benches);
