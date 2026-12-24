//! Rust numerical kernel benchmarks (criterion).
//!
//! Workloads mirror `bench/baseline.json` so host-native numbers can be
//! compared against the TypeScript baseline on identical problem sizes.

use criterion::{black_box, criterion_group, criterion_main, Criterion};
use ergalics_core::numeric::{
    cg_solve_f64, cholesky_solve_f64, deterministic_rng, handles,
    io::{parse_csv_columnar, ParseOptions},
    ops::execute_kernel_ports,
    spd_tridiagonal, to_dense, CsrMatrix,
};
use std::collections::BTreeMap;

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

/// End-to-end vertical slice: CSV handle import → normalize → OLS (RS-10.9).
fn pipeline_e2e_normalize_ols(c: &mut Criterion) {
    let mut csv = String::from("x,y\n");
    for i in 0..1_000 {
        let x = i as f64 / 100.0;
        csv.push_str(&format!(
            "{x:.3},{:.3}\n",
            2.0 * x + 0.5 * ((i % 7) as f64 - 3.0)
        ));
    }
    let raw = csv.into_bytes();
    c.bench_function("pipeline_e2e_normalize_ols", |bench| {
        bench.iter(|| {
            let table = parse_csv_columnar(&raw, &ParseOptions::default(), None).unwrap();
            let info = handles::register_table(table);
            let xs = handles::column_slice_f64(info.handle_id, 0, 0, None).unwrap();
            let ys = handles::column_slice_f64(info.handle_id, 1, 0, None).unwrap();
            let rows: Vec<serde_json::Value> = xs
                .iter()
                .zip(&ys)
                .map(|(x, y)| serde_json::json!([x, y]))
                .collect();
            let artifact = serde_json::json!({
                "kind": "table",
                "payload": {
                    "header": ["x", "y"],
                    "columns": [{ "name": "x", "role": "x" }, { "name": "y", "role": "y" }],
                    "rows": rows
                }
            })
            .to_string();
            let inputs = BTreeMap::from([("data".to_string(), artifact)]);
            let normalized = execute_kernel_ports(
                "normalize-table",
                &serde_json::json!({ "method": "zscore" }),
                &inputs,
            )
            .unwrap();
            let ols_inputs =
                BTreeMap::from([("data".to_string(), normalized["normalized"].clone())]);
            let fit = execute_kernel_ports("ols-regression", &serde_json::json!({}), &ols_inputs)
                .unwrap();
            handles::drop_handle(info.handle_id);
            black_box(fit)
        })
    });
}

criterion_group!(
    benches,
    matmul_256,
    csr_matvec_65536,
    cg_f64_65536,
    cholesky_256,
    pipeline_e2e_normalize_ols
);
criterion_main!(benches);
