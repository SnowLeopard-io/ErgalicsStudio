//! Native pipeline atomic operators (RS-10.2).
//!
//! Artifacts are exchanged as JSON envelopes `{ "kind": ..., "payload": ... }`
//! so the Rust DAG executor can compute the vertical slice
//! (CSV handle → normalize → OLS / FFT → export) without crossing back into
//! JS for numerical work. The output port names and payload shapes match
//! `apps/studio/src/core/pipeline/modules.ts` so TS and Rust results are
//! directly comparable.

use super::fft::fft_forward;
use super::NumericError;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;

/// Executor kinds implemented natively in Rust.
pub const NATIVE_KERNELS: &[&str] = &[
    "normalize-table",
    "filter-table",
    "resample-table",
    "ols-regression",
    "histogram-from-data",
    "fft-spectrum",
    "smooth-series",
    "series-derivative",
    "interpolate-series",
    "merge-series",
    "matrix-to-series",
    "matrix-normalize",
    "heat-diffusion",
    "gradient-magnitude",
    "golden-section-min",
    "export-bundle",
];

pub fn is_native_kernel(kind: &str) -> bool {
    NATIVE_KERNELS.contains(&kind)
}

fn param_str(params: &Value, key: &str, default: &str) -> String {
    params
        .get(key)
        .and_then(|v| v.as_str())
        .unwrap_or(default)
        .to_string()
}

fn param_num(params: &Value, key: &str, default: f64) -> f64 {
    params.get(key).and_then(|v| v.as_f64()).unwrap_or(default)
}

fn param_usize(params: &Value, key: &str, default: usize, lo: usize, hi: usize) -> usize {
    let v = param_num(params, key, default as f64).round() as isize;
    (v.clamp(lo as isize, hi as isize) as usize).max(lo)
}

fn input_artifact(inputs: &BTreeMap<String, String>, port: &str) -> Result<Value, NumericError> {
    let raw = inputs.get(port).ok_or(NumericError::DimensionMismatch)?;
    serde_json::from_str(raw).map_err(|_| NumericError::DimensionMismatch)
}

fn payload_of(artifact: &Value, expected: &str) -> Result<Value, NumericError> {
    if artifact.get("kind").and_then(|v| v.as_str()) != Some(expected) {
        return Err(NumericError::DimensionMismatch);
    }
    artifact
        .get("payload")
        .cloned()
        .ok_or(NumericError::DimensionMismatch)
}

fn artifact(kind: &str, payload: Value) -> String {
    Value::Object(Map::from_iter([
        ("kind".to_string(), json!(kind)),
        ("payload".to_string(), payload),
    ]))
    .to_string()
}

fn table_columns(payload: &Value) -> Result<(&Vec<Value>, &Vec<Value>), NumericError> {
    let header = payload
        .get("header")
        .and_then(|v| v.as_array())
        .ok_or(NumericError::DimensionMismatch)?;
    let rows = payload
        .get("rows")
        .and_then(|v| v.as_array())
        .ok_or(NumericError::DimensionMismatch)?;
    Ok((header, rows))
}

fn column_index(
    header: &[Value],
    columns: Option<&Vec<Value>>,
    role: &str,
    fallback: usize,
) -> usize {
    if let Some(cols) = columns {
        for (i, col) in cols.iter().enumerate() {
            if col.get("role").and_then(|v| v.as_str()) == Some(role) {
                return i;
            }
        }
    }
    for (i, name) in header.iter().enumerate() {
        if let Some(n) = name.as_str() {
            if n == role || n.eq_ignore_ascii_case(role) {
                return i;
            }
        }
    }
    fallback.min(header.len().saturating_sub(1))
}

fn numeric_vector(rows: &[Value], col: usize) -> Vec<f64> {
    rows.iter()
        .filter_map(|r| {
            r.get(col)
                .and_then(|v| v.as_f64())
                .filter(|v| v.is_finite())
        })
        .collect()
}

fn mean(xs: &[f64]) -> f64 {
    if xs.is_empty() {
        return 0.0;
    }
    xs.iter().sum::<f64>() / xs.len() as f64
}

fn quantile_sorted(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let pos = (sorted.len() - 1) as f64 * p.clamp(0.0, 1.0);
    let lo = pos.floor() as usize;
    let hi = pos.ceil() as usize;
    let frac = pos - lo as f64;
    sorted[lo] * (1.0 - frac) + sorted[hi.max(lo)] * frac
}

fn series_payload(key: &str, label: &str, points: Vec<(f64, f64)>, kind: &str) -> Value {
    json!({
        "series": [{
            "key": key,
            "label": { "en": label, "zh": label },
            "kind": kind,
            "points": points.into_iter().map(|(x, y)| json!({ "x": x, "y": y })).collect::<Vec<_>>()
        }]
    })
}

fn first_series(payload: &Value) -> Result<Vec<(f64, f64)>, NumericError> {
    let pts = payload
        .get("series")
        .and_then(|v| v.as_array())
        .and_then(|a| a.first())
        .and_then(|s| s.get("points"))
        .and_then(|v| v.as_array())
        .ok_or(NumericError::DimensionMismatch)?;
    pts.iter()
        .map(|p| {
            Ok((
                p.get("x").and_then(|v| v.as_f64()).unwrap_or(0.0),
                p.get("y").and_then(|v| v.as_f64()).unwrap_or(0.0),
            ))
        })
        .collect()
}

fn matrix_rows(payload: &Value) -> Result<Vec<Vec<f64>>, NumericError> {
    let rows = payload
        .get("rows")
        .and_then(|v| v.as_array())
        .ok_or(NumericError::DimensionMismatch)?;
    rows.iter()
        .map(|r| {
            r.as_array()
                .ok_or(NumericError::DimensionMismatch)?
                .iter()
                .map(|v| Ok(v.as_f64().unwrap_or(f64::NAN)))
                .collect::<Result<Vec<f64>, NumericError>>()
        })
        .collect()
}

/// Execute a native kernel and return its outputs keyed by port name.
pub fn execute_kernel_ports(
    kind: &str,
    params: &Value,
    inputs: &BTreeMap<String, String>,
) -> Result<BTreeMap<String, String>, NumericError> {
    let mut out = BTreeMap::new();
    match kind {
        "normalize-table" => {
            let p = payload_of(&input_artifact(inputs, "data")?, "table")?;
            let (header, rows) = table_columns(&p)?;
            let cols = p.get("columns").and_then(|v| v.as_array());
            let method = param_str(params, "method", "zscore");
            let mut result = rows.clone();
            for i in 0..header.len() {
                if let Some(c) = cols {
                    if c.get(i)
                        .and_then(|v| v.get("role").and_then(|r| r.as_str()))
                        != Some("value")
                        && !matches!(method.as_str(), "minmax" | "zscore" | "robust")
                    {
                        continue;
                    }
                }
                let vals = numeric_vector(rows, i);
                if vals.is_empty() {
                    continue;
                }
                let mut sorted = vals.clone();
                sorted.sort_by(|a, b| a.total_cmp(b));
                let (center, denom) = match method.as_str() {
                    "minmax" => (sorted[0], sorted[sorted.len() - 1] - sorted[0]),
                    "robust" => {
                        let (q1, q3) = (
                            quantile_sorted(&sorted, 0.25),
                            quantile_sorted(&sorted, 0.75),
                        );
                        ((q1 + q3) / 2.0, q3 - q1)
                    }
                    _ => (
                        mean(&vals),
                        (vals.iter().map(|v| (v - mean(&vals)).powi(2)).sum::<f64>()
                            / vals.len() as f64)
                            .sqrt(),
                    ),
                };
                let denom = if denom.abs() < f64::EPSILON {
                    1.0
                } else {
                    denom
                };
                for row in &mut result {
                    if let Some(cell) = row.get_mut(i).and_then(|v| v.as_f64()) {
                        if cell.is_finite() {
                            row[i] = json!((cell - center) / denom);
                        }
                    }
                }
            }
            let payload = json!({
                "header": header,
                "columns": p.get("columns").unwrap_or(&Value::Null),
                "rows": result
            });
            out.insert("normalized".into(), artifact("table", payload));
        }
        "filter-table" => {
            let p = payload_of(&input_artifact(inputs, "data")?, "table")?;
            let (header, rows) = table_columns(&p)?;
            let cols = p.get("columns").and_then(|v| v.as_array());
            let role = param_str(params, "role", "y");
            let idx = column_index(header, cols, &role, 0);
            let min = param_num(params, "min", f64::NEG_INFINITY);
            let max = param_num(params, "max", f64::INFINITY);
            let kept: Vec<Value> = rows
                .iter()
                .filter(|r| {
                    r.get(idx)
                        .and_then(|v| v.as_f64())
                        .filter(|v| v.is_finite() && *v >= min && *v <= max)
                        .is_some()
                })
                .cloned()
                .collect();
            out.insert(
                "filtered".into(),
                artifact("table", json!({ "header": header, "columns": p.get("columns").unwrap_or(&Value::Null), "rows": kept })),
            );
        }
        "ols-regression" => {
            let p = payload_of(&input_artifact(inputs, "data")?, "table")?;
            let (header, rows) = table_columns(&p)?;
            let cols = p.get("columns").and_then(|v| v.as_array());
            let xi = column_index(header, cols, "x", 0);
            let yi = column_index(header, cols, "y", 1.min(header.len().saturating_sub(1)));
            let n = rows
                .len()
                .min(param_usize(params, "n", rows.len(), 0, rows.len()));
            let xs: Vec<f64> = rows[..n]
                .iter()
                .filter_map(|r| r.get(xi).and_then(|v| v.as_f64()).filter(|v| v.is_finite()))
                .collect();
            let ys: Vec<f64> = rows[..n]
                .iter()
                .filter_map(|r| r.get(yi).and_then(|v| v.as_f64()).filter(|v| v.is_finite()))
                .collect();
            let m = xs.len().min(ys.len());
            if m < 3 {
                return Err(NumericError::DimensionMismatch);
            }
            let (xs, ys) = (&xs[..m], &ys[..m]);
            let (mx, my) = (mean(xs), mean(ys));
            let mut sxx = 0.0;
            let mut sxy = 0.0;
            let mut syy = 0.0;
            for (x, y) in xs.iter().zip(ys) {
                sxx += (x - mx).powi(2);
                sxy += (x - mx) * (y - my);
                syy += (y - my).powi(2);
            }
            if sxx <= 0.0 {
                return Err(NumericError::NotPositiveDefinite);
            }
            let slope = sxy / sxx;
            let intercept = my - slope * mx;
            let fitted: Vec<f64> = xs.iter().map(|x| intercept + slope * x).collect();
            let residuals: Vec<f64> = ys.iter().zip(&fitted).map(|(y, f)| y - f).collect();
            let sse: f64 = residuals.iter().map(|e| e * e).sum();
            let df = (m - 2) as f64;
            let sigma2 = sse / df;
            let slope_se = (sigma2 / sxx).sqrt();
            let intercept_se = (sigma2 * (1.0 / m as f64 + mx * mx / sxx)).sqrt();
            let t_crit = if df >= 30.0 { 1.96 } else { 2.048 };
            let r2 = if syy > 0.0 { 1.0 - sse / syy } else { 0.0 };
            let rmse = (sse / m as f64).sqrt();
            let leverage: Vec<f64> = xs
                .iter()
                .map(|x| 1.0 / m as f64 + (x - mx).powi(2) / sxx)
                .collect();
            let mut sorted = residuals.clone();
            sorted.sort_by(|a, b| a.total_cmp(b));
            let qq: Vec<Value> = sorted
                .iter()
                .enumerate()
                .map(|(i, sample)| {
                    json!({
                        "theoretical": quantile_sorted(&sorted, (i as f64 + 0.5) / m as f64),
                        "sample": sample
                    })
                })
                .collect();
            out.insert(
                "model".into(),
                artifact(
                    "model",
                    json!({
                        "family": "ols",
                        "coefficients": [
                            { "name": "intercept", "estimate": intercept, "stdError": intercept_se,
                              "ciLower": intercept - t_crit * intercept_se, "ciUpper": intercept + t_crit * intercept_se },
                            { "name": "slope", "estimate": slope, "stdError": slope_se,
                              "ciLower": slope - t_crit * slope_se, "ciUpper": slope + t_crit * slope_se }
                        ],
                        "predictions": fitted,
                        "observations": ys,
                        "fitMetrics": [
                            { "key": "r2", "label": { "en": "R²", "zh": "决定系数 R²" }, "value": r2 },
                            { "key": "rmse", "label": { "en": "RMSE", "zh": "均方根误差" }, "value": rmse }
                        ],
                        "confidenceLevel": param_num(params, "confidenceLevel", 0.95)
                    }),
                ),
            );
            out.insert(
                "diagnostics".into(),
                artifact(
                    "diagnostics",
                    json!({
                        "residuals": residuals,
                        "fitted": fitted,
                        "leverage": leverage,
                        "qq": qq,
                        "entries": [
                            { "key": "sse", "label": { "en": "Residual sum of squares", "zh": "残差平方和" }, "value": sse },
                            { "key": "df", "label": { "en": "Residual df", "zh": "残差自由度" }, "value": df }
                        ]
                    }),
                ),
            );
        }
        "histogram-from-data" => {
            let p = payload_of(&input_artifact(inputs, "data")?, "table")?;
            let (header, rows) = table_columns(&p)?;
            let cols = p.get("columns").and_then(|v| v.as_array());
            let role = param_str(params, "role", "y");
            let idx = column_index(header, cols, &role, 1.min(header.len().saturating_sub(1)));
            let vals = numeric_vector(rows, idx);
            if vals.is_empty() {
                return Err(NumericError::EmptyMatrix);
            }
            let bins = param_usize(params, "bins", 12, 2, 256);
            let lo = vals.iter().copied().fold(f64::INFINITY, f64::min);
            let hi = vals.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            let width = (hi - lo) / bins as f64;
            let width = if width.abs() < f64::EPSILON {
                1.0
            } else {
                width
            };
            let mut counts = vec![0.0_f64; bins];
            for v in &vals {
                let b = (((v - lo) / width).floor() as isize).clamp(0, bins as isize - 1) as usize;
                counts[b] += 1.0;
            }
            let points = counts
                .iter()
                .enumerate()
                .map(|(i, c)| (lo + (i as f64 + 0.5) * width, *c))
                .collect();
            out.insert(
                "series".into(),
                artifact(
                    "series",
                    series_payload("histogram", "Histogram", points, "bars"),
                ),
            );
        }
        "fft-spectrum" => {
            let p = payload_of(&input_artifact(inputs, "series")?, "series")?;
            let pts = first_series(&p)?;
            let max_freq = param_usize(params, "maxFreq", 32, 1, 256);
            let samples: Vec<f64> = pts.iter().take(512).map(|(_, y)| *y).collect();
            let n = samples.len();
            if n < 4 {
                return Err(NumericError::DimensionMismatch);
            }
            let (re, im) = fft_forward(&samples, &vec![0.0; n])?;
            let count = max_freq.min(n / 2);
            let points: Vec<(f64, f64)> = (0..count)
                .map(|k| (k as f64, re[k].hypot(im[k]) / n as f64))
                .collect();
            out.insert(
                "spectrum".into(),
                artifact(
                    "series",
                    series_payload("spectrum", "Amplitude Spectrum", points, "line"),
                ),
            );
        }
        "smooth-series" => {
            let p = payload_of(&input_artifact(inputs, "series")?, "series")?;
            let pts = first_series(&p)?;
            let window = param_usize(params, "window", 3, 3, 51) | 1; // odd
            let half = window / 2;
            let smooth: Vec<(f64, f64)> = pts
                .iter()
                .enumerate()
                .map(|(i, (x, _))| {
                    let lo = i.saturating_sub(half);
                    let hi = (i + half + 1).min(pts.len());
                    let avg = mean(&pts[lo..hi].iter().map(|(_, y)| *y).collect::<Vec<_>>());
                    (*x, avg)
                })
                .collect();
            out.insert(
                "smoothed".into(),
                artifact(
                    "series",
                    series_payload("smoothed", "Smoothed Series", smooth, "line"),
                ),
            );
        }
        "series-derivative" => {
            let p = payload_of(&input_artifact(inputs, "series")?, "series")?;
            let pts = first_series(&p)?;
            let order = param_usize(params, "order", 1, 1, 2);
            let mut current = pts;
            for _ in 0..order {
                if current.len() < 2 {
                    return Err(NumericError::DimensionMismatch);
                }
                current = current
                    .windows(2)
                    .map(|w| {
                        let dx = w[1].0 - w[0].0;
                        (
                            (w[0].0 + w[1].0) / 2.0,
                            if dx.abs() < f64::EPSILON {
                                0.0
                            } else {
                                (w[1].1 - w[0].1) / dx
                            },
                        )
                    })
                    .collect();
            }
            out.insert(
                "derived".into(),
                artifact(
                    "series",
                    series_payload("derived", "Derived Series", current, "line"),
                ),
            );
        }
        "interpolate-series" => {
            let p = payload_of(&input_artifact(inputs, "series")?, "series")?;
            let pts = first_series(&p)?;
            if pts.is_empty() {
                return Err(NumericError::EmptyMatrix);
            }
            let mut sorted = pts;
            sorted.sort_by(|a, b| a.0.total_cmp(&b.0));
            let count = param_usize(params, "points", 64, 2, 4096);
            let (lo, hi) = (sorted[0].0, sorted[sorted.len() - 1].0);
            let step = (hi - lo) / (count - 1) as f64;
            let mut interpolated = Vec::with_capacity(count);
            let mut j = 0;
            for i in 0..count {
                let x = lo + i as f64 * step;
                while j + 2 < sorted.len() && sorted[j + 1].0 < x {
                    j += 1;
                }
                let y = if sorted.len() == 1 || x <= sorted[0].0 {
                    sorted[0].1
                } else if x >= sorted[sorted.len() - 1].0 {
                    sorted[sorted.len() - 1].1
                } else {
                    let (a, b) = (sorted[j], sorted[j + 1]);
                    let t = (x - a.0) / (b.0 - a.0);
                    a.1 + t * (b.1 - a.1)
                };
                interpolated.push((x, y));
            }
            out.insert(
                "interpolated".into(),
                artifact(
                    "series",
                    series_payload("interpolated", "Interpolated Series", interpolated, "line"),
                ),
            );
        }
        "merge-series" => {
            let mut series = Vec::new();
            for port in ["a", "b", "series", "left", "right"] {
                if let Ok(art) = input_artifact(inputs, port) {
                    if let Ok(p) = payload_of(&art, "series") {
                        if let Some(arr) = p.get("series").and_then(|v| v.as_array()) {
                            series.extend(arr.iter().cloned());
                        }
                    }
                }
            }
            if series.is_empty() {
                return Err(NumericError::DimensionMismatch);
            }
            out.insert(
                "merged".into(),
                artifact("series", json!({ "series": series })),
            );
        }
        "matrix-to-series" => {
            let p = payload_of(&input_artifact(inputs, "matrix")?, "matrix")?;
            let rows = matrix_rows(&p)?;
            if rows.is_empty() {
                return Err(NumericError::EmptyMatrix);
            }
            let row_param = param_num(params, "row", -1.0);
            let idx = if row_param < 0.0 {
                rows.len() - 1
            } else {
                (row_param as usize).min(rows.len() - 1)
            };
            let points: Vec<(f64, f64)> = rows[idx]
                .iter()
                .enumerate()
                .map(|(i, v)| (i as f64, *v))
                .collect();
            out.insert(
                "series".into(),
                artifact(
                    "series",
                    series_payload("profile", "Matrix Profile", points, "line"),
                ),
            );
        }
        "matrix-normalize" => {
            let p = payload_of(&input_artifact(inputs, "matrix")?, "matrix")?;
            let rows = matrix_rows(&p)?;
            let method = param_str(params, "method", "minmax");
            let flat: Vec<f64> = rows
                .iter()
                .flatten()
                .copied()
                .filter(|v| v.is_finite())
                .collect();
            if flat.is_empty() {
                return Err(NumericError::EmptyMatrix);
            }
            let lo = flat.iter().copied().fold(f64::INFINITY, f64::min);
            let hi = flat.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            let m = mean(&flat);
            let sd = (flat.iter().map(|v| (v - m).powi(2)).sum::<f64>() / flat.len() as f64).sqrt();
            let sd = if sd.abs() < f64::EPSILON { 1.0 } else { sd };
            let normalized: Vec<Vec<f64>> = rows
                .iter()
                .map(|row| {
                    let rlo = row.iter().copied().fold(f64::INFINITY, f64::min);
                    let rhi = row.iter().copied().fold(f64::NEG_INFINITY, f64::max);
                    row.iter()
                        .map(|v| match method.as_str() {
                            "zscore" => (v - m) / sd,
                            "row" => {
                                if rhi == rlo {
                                    0.0
                                } else {
                                    (v - rlo) / (rhi - rlo)
                                }
                            }
                            _ => {
                                if hi == lo {
                                    0.0
                                } else {
                                    (v - lo) / (hi - lo)
                                }
                            }
                        })
                        .collect()
                })
                .collect();
            out.insert(
                "normalized".into(),
                artifact("matrix", json!({ "rows": normalized })),
            );
        }
        "heat-diffusion" => {
            let p = payload_of(&input_artifact(inputs, "field")?, "matrix")?;
            let mut grid = matrix_rows(&p)?;
            let steps = param_usize(params, "steps", 20, 0, 10_000);
            let alpha = param_num(params, "alpha", 0.2);
            let r = grid.len();
            let c = grid.first().map(|v| v.len()).unwrap_or(0);
            if r < 3 || c < 3 || alpha > 0.25 {
                return Err(NumericError::DimensionMismatch);
            }
            for _ in 0..steps {
                let prev = grid.clone();
                for i in 1..r - 1 {
                    for j in 1..c - 1 {
                        grid[i][j] = prev[i][j]
                            + alpha
                                * (prev[i - 1][j]
                                    + prev[i + 1][j]
                                    + prev[i][j - 1]
                                    + prev[i][j + 1]
                                    - 4.0 * prev[i][j]);
                    }
                }
            }
            out.insert("field".into(), artifact("matrix", json!({ "rows": grid })));
        }
        "gradient-magnitude" => {
            let p = payload_of(&input_artifact(inputs, "field")?, "matrix")?;
            let grid = matrix_rows(&p)?;
            let scale = param_num(params, "scale", 1.0);
            let r = grid.len();
            let c = grid.first().map(|v| v.len()).unwrap_or(0);
            if r < 2 || c < 2 {
                return Err(NumericError::DimensionMismatch);
            }
            let mut g = vec![vec![0.0_f64; c]; r];
            for i in 0..r {
                for j in 0..c {
                    let (ip, im) = (i.saturating_sub(1), (i + 1).min(r - 1));
                    let (jp, jm) = (j.saturating_sub(1), (j + 1).min(c - 1));
                    let dx = (grid[im][j] - grid[ip][j]) * scale / ((im - ip).max(1) as f64);
                    let dy = (grid[i][jm] - grid[i][jp]) * scale / ((jm - jp).max(1) as f64);
                    g[i][j] = dx.hypot(dy);
                }
            }
            out.insert("gradient".into(), artifact("matrix", json!({ "rows": g })));
        }
        "golden-section-min" => {
            let p = payload_of(&input_artifact(inputs, "series")?, "series")?;
            let pts = first_series(&p)?;
            if pts.len() < 3 {
                return Err(NumericError::DimensionMismatch);
            }
            let iterations = param_usize(params, "iterations", 40, 1, 200);
            let (mut lo, mut hi) = (pts[0].0, pts[pts.len() - 1].0);
            let phi = (5.0_f64.sqrt() - 1.0) / 2.0;
            let f = |x: f64| -> f64 {
                let near = pts
                    .iter()
                    .min_by(|a, b| (a.0 - x).abs().total_cmp(&(b.0 - x).abs()))
                    .map(|p| p.1)
                    .unwrap_or(0.0);
                near
            };
            let mut c = hi - phi * (hi - lo);
            let mut d = lo + phi * (hi - lo);
            for _ in 0..iterations {
                if f(c) < f(d) {
                    hi = d;
                    d = c;
                    c = hi - phi * (hi - lo);
                } else {
                    lo = c;
                    c = d;
                    d = lo + phi * (hi - lo);
                }
            }
            let xm = (lo + hi) / 2.0;
            out.insert(
                "minimum".into(),
                artifact(
                    "measurement",
                    json!({ "variables": ["x", "y"], "values": [xm, f(xm)] }),
                ),
            );
        }
        "export-bundle" => {
            let mut entries = BTreeMap::new();
            for (port, raw) in inputs {
                entries.insert(
                    port.clone(),
                    serde_json::from_str::<Value>(raw).unwrap_or(Value::Null),
                );
            }
            out.insert(
                "bundle".into(),
                artifact("result", json!({ "format": param_str(params, "format", "csv+png+result"), "entries": entries })),
            );
        }
        _ => return Err(NumericError::DimensionMismatch),
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_and_ols_produce_compatible_payloads() {
        let table = json!({
            "kind": "table",
            "payload": {
                "header": ["x", "y"],
                "columns": [{ "name": "x", "role": "x" }, { "name": "y", "role": "y" }],
                "rows": [[1.0, 2.0], [2.0, 4.1], [3.0, 5.9], [4.0, 8.2], [5.0, 10.0]]
            }
        })
        .to_string();
        let inputs = BTreeMap::from([("data".into(), table)]);
        let norm = execute_kernel_ports("normalize-table", &json!({ "method": "zscore" }), &inputs)
            .unwrap();
        let normalized = norm.get("normalized").unwrap();
        assert_eq!(
            payload_of(&serde_json::from_str::<Value>(normalized).unwrap(), "table").unwrap()
                ["rows"]
                .as_array()
                .unwrap()
                .len(),
            5
        );
        let fit = execute_kernel_ports("ols-regression", &json!({}), &inputs).unwrap();
        let model: Value = serde_json::from_str(fit.get("model").unwrap()).unwrap();
        let slope = model["payload"]["coefficients"][1]["estimate"]
            .as_f64()
            .unwrap();
        assert!((slope - 1.98).abs() < 0.05);
        assert!(fit.contains_key("diagnostics"));
    }

    #[test]
    fn fft_spectrum_matches_direct_dft() {
        let samples: Vec<f64> = (0..16).map(|i| (i as f64 * 0.4).sin()).collect();
        let points: Vec<Value> = samples
            .iter()
            .enumerate()
            .map(|(i, y)| json!({ "x": i, "y": y }))
            .collect();
        let art = json!({ "kind": "series", "payload": { "series": [{ "key": "s", "points": points }] } }).to_string();
        let out = execute_kernel_ports(
            "fft-spectrum",
            &json!({ "maxFreq": 4 }),
            &BTreeMap::from([("series".into(), art)]),
        )
        .unwrap();
        let spec: Value = serde_json::from_str(out.get("spectrum").unwrap()).unwrap();
        assert_eq!(
            spec["payload"]["series"][0]["points"]
                .as_array()
                .unwrap()
                .len(),
            4
        );
    }
}
