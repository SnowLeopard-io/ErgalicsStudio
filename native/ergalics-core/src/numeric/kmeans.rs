//! Deterministic k-means++ clustering (f64) on flat row-major points.

use super::NumericError;

#[derive(Debug, Clone, PartialEq)]
pub struct KMeansResult {
    /// `k × dim` row-major centers.
    pub centers: Vec<f64>,
    pub labels: Vec<usize>,
    pub inertia: f64,
    pub iterations: usize,
}

fn xorshift(state: &mut u64) -> u64 {
    *state ^= *state << 13;
    *state ^= *state >> 7;
    *state ^= *state << 17;
    *state
}

fn sq_dist(a: &[f64], a_off: usize, b: &[f64], b_off: usize, dim: usize) -> f64 {
    (0..dim)
        .map(|j| (a[a_off + j] - b[b_off + j]).powi(2))
        .sum()
}

/// Lloyd's algorithm with deterministic k-means++ initialization.
pub fn kmeans(
    points: &[f64],
    n: usize,
    dim: usize,
    k: usize,
    max_iter: usize,
    seed: u64,
) -> Result<KMeansResult, NumericError> {
    if n == 0 || dim == 0 || k == 0 || max_iter == 0 {
        return Err(NumericError::EmptyMatrix);
    }
    if points.len() != n * dim || k > n {
        return Err(NumericError::DimensionMismatch);
    }

    let mut state = seed | 1;
    let mut centers = Vec::with_capacity(k * dim);
    let first = (xorshift(&mut state) % n as u64) as usize;
    centers.extend_from_slice(&points[first * dim..(first + 1) * dim]);

    let mut min_d2 = vec![f64::INFINITY; n];
    for _ in 1..k {
        let mut total = 0.0;
        let last_center = (centers.len() / dim - 1) * dim;
        for (i, d2) in min_d2.iter_mut().enumerate() {
            let d = sq_dist(points, i * dim, &centers, last_center, dim);
            *d2 = (*d2).min(d);
            total += *d2;
        }
        let mut target = (xorshift(&mut state) as f64 / u64::MAX as f64) * total;
        let mut pick = n - 1;
        for (i, d2) in min_d2.iter().enumerate() {
            target -= d2;
            if target <= 0.0 {
                pick = i;
                break;
            }
        }
        centers.extend_from_slice(&points[pick * dim..(pick + 1) * dim]);
    }

    let mut labels = vec![0usize; n];
    let mut iterations = 0;
    for step in 0..max_iter {
        iterations = step + 1;
        let mut changed = false;
        for (i, point) in points.chunks_exact(dim).enumerate() {
            let mut best = 0;
            let mut best_d = f64::INFINITY;
            for c in 0..k {
                let d = sq_dist(point, 0, &centers, c * dim, dim);
                if d < best_d {
                    best_d = d;
                    best = c;
                }
            }
            if labels[i] != best {
                labels[i] = best;
                changed = true;
            }
        }
        let mut sums = vec![0.0; k * dim];
        let mut counts = vec![0usize; k];
        for (i, &label) in labels.iter().enumerate() {
            counts[label] += 1;
            for j in 0..dim {
                sums[label * dim + j] += points[i * dim + j];
            }
        }
        for c in 0..k {
            if counts[c] > 0 {
                let inv = 1.0 / (counts[c] as f64);
                for j in 0..dim {
                    centers[c * dim + j] = sums[c * dim + j] * inv;
                }
            }
        }
        if !changed {
            break;
        }
    }

    let mut inertia = 0.0;
    for (i, point) in points.chunks_exact(dim).enumerate() {
        inertia += sq_dist(point, 0, &centers, labels[i] * dim, dim);
    }
    Ok(KMeansResult {
        centers,
        labels,
        inertia,
        iterations,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::numeric::deterministic_rng;

    #[test]
    fn separates_well_defined_clusters() {
        let mut rng = deterministic_rng(23);
        let expected = [(-10.0, -10.0), (0.0, 10.0), (10.0, -10.0)];
        let mut points = Vec::new();
        for &(cx, cy) in &expected {
            for _ in 0..100 {
                points.push(cx + (rng() - 0.5) * 0.5);
                points.push(cy + (rng() - 0.5) * 0.5);
            }
        }
        let result = kmeans(&points, 300, 2, 3, 50, 23).unwrap();
        assert!(result.inertia < 20.0, "inertia={}", result.inertia);
        let mut centers: Vec<(f64, f64)> = result
            .centers
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| (c[0], c[1]))
            .collect();
        centers.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
        for (actual, exp) in centers.iter().zip(expected.iter()) {
            assert!((actual.0 - exp.0).abs() < 0.2 && (actual.1 - exp.1).abs() < 0.2);
        }
    }

    #[test]
    fn deterministic_and_validates_inputs() {
        let points = vec![0.0, 0.0, 1.0, 1.0, 10.0, 10.0, 11.0, 11.0];
        assert_eq!(
            kmeans(&points, 4, 2, 2, 20, 7),
            kmeans(&points, 4, 2, 2, 20, 7)
        );
        assert_eq!(kmeans(&[], 0, 2, 2, 20, 7), Err(NumericError::EmptyMatrix));
        assert_eq!(
            kmeans(&points, 4, 2, 5, 20, 7),
            Err(NumericError::DimensionMismatch)
        );
    }
}
