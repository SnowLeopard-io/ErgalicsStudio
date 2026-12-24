//! Statistical special functions (f64), validated against SciPy reference values.

const LANCZOS_G: f64 = 7.0;
#[allow(clippy::excessive_precision)]
const LANCZOS_COEFF: [f64; 9] = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7,
];

/// Lanczos approximation to `ln Γ(x)` for `x > 0`.
pub fn log_gamma(x: f64) -> f64 {
    if x < 0.5 {
        let s = (std::f64::consts::PI / (std::f64::consts::PI * x).sin()).ln();
        return s - log_gamma(1.0 - x);
    }
    let z = x - 1.0;
    let mut sum = LANCZOS_COEFF[0];
    for (i, &c) in LANCZOS_COEFF.iter().enumerate().skip(1) {
        sum += c / (z + i as f64);
    }
    let t = z + LANCZOS_G + 0.5;
    0.5 * (2.0 * std::f64::consts::PI).ln() + (z + 0.5) * t.ln() - t + sum.ln()
}

fn gamma_p_series(s: f64, x: f64) -> f64 {
    let mut ap = s;
    let mut sum = 1.0 / s;
    let mut del = sum;
    for _ in 0..500 {
        ap += 1.0;
        del *= x / ap;
        sum += del;
        if del.abs() < sum.abs() * 1e-15 {
            break;
        }
    }
    sum * (-x + s * x.ln() - log_gamma(s)).exp()
}

fn gamma_q_cf(s: f64, x: f64) -> f64 {
    const FPMIN: f64 = 1e-300;
    let mut b = x + 1.0 - s;
    let mut c = 1.0 / FPMIN;
    let mut d = 1.0 / b;
    let mut h = d;
    for i in 1..=300 {
        let an = -(i as f64) * ((i as f64) - s);
        b += 2.0;
        d = an * d + b;
        if d.abs() < FPMIN {
            d = FPMIN;
        }
        c = b + an / c;
        if c.abs() < FPMIN {
            c = FPMIN;
        }
        d = 1.0 / d;
        let del = d * c;
        h *= del;
        if (del - 1.0).abs() < 1e-14 {
            break;
        }
    }
    (-x + s * x.ln() - log_gamma(s)).exp() * h
}

/// Regularized lower incomplete gamma `P(s, x)`.
pub fn regularized_incomplete_gamma_lower(s: f64, x: f64) -> f64 {
    if x <= 0.0 {
        return 0.0;
    }
    if x < s + 1.0 {
        gamma_p_series(s, x)
    } else {
        1.0 - gamma_q_cf(s, x)
    }
}

/// Regularized upper incomplete gamma `Q(s, x)`.
pub fn regularized_incomplete_gamma_upper(s: f64, x: f64) -> f64 {
    if x <= 0.0 {
        return 1.0;
    }
    if x < s + 1.0 {
        1.0 - gamma_p_series(s, x)
    } else {
        gamma_q_cf(s, x)
    }
}

fn beta_cf(a: f64, b: f64, x: f64) -> f64 {
    const FPMIN: f64 = 1e-300;
    let qab = a + b;
    let qap = a + 1.0;
    let qam = a - 1.0;
    let mut c = 1.0;
    let mut d = 1.0 - qab * x / qap;
    if d.abs() < FPMIN {
        d = FPMIN;
    }
    d = 1.0 / d;
    let mut h = d;
    for m in 1..=300 {
        let m2 = (2 * m) as f64;
        let aa = (m as f64) * (b - m as f64) * x / ((qam + m2) * (a + m2));
        d = 1.0 + aa * d;
        if d.abs() < FPMIN {
            d = FPMIN;
        }
        c = 1.0 + aa / c;
        if c.abs() < FPMIN {
            c = FPMIN;
        }
        d = 1.0 / d;
        h *= d * c;
        let aa = -(a + m as f64) * (qab + m as f64) * x / ((a + m2) * (qap + m2));
        d = 1.0 + aa * d;
        if d.abs() < FPMIN {
            d = FPMIN;
        }
        c = 1.0 + aa / c;
        if c.abs() < FPMIN {
            c = FPMIN;
        }
        d = 1.0 / d;
        let del = d * c;
        h *= del;
        if (del - 1.0).abs() < 1e-14 {
            break;
        }
    }
    h
}

/// Regularized incomplete beta `I_x(a, b)`.
pub fn regularized_incomplete_beta(x: f64, a: f64, b: f64) -> f64 {
    if x <= 0.0 {
        return 0.0;
    }
    if x >= 1.0 {
        return 1.0;
    }
    let front =
        (log_gamma(a + b) - log_gamma(a) - log_gamma(b) + a * x.ln() + b * (1.0 - x).ln()).exp();
    if x < (a + 1.0) / (a + b + 2.0) {
        front * beta_cf(a, b, x) / a
    } else {
        1.0 - front * beta_cf(b, a, 1.0 - x) / b
    }
}

/// Error function via `erf(x) = P(1/2, x²)`.
pub fn erf(x: f64) -> f64 {
    let sign = if x < 0.0 { -1.0 } else { 1.0 };
    sign * regularized_incomplete_gamma_lower(0.5, x * x)
}

pub fn normal_cdf(x: f64, mu: f64, sigma: f64) -> f64 {
    0.5 * (1.0 + erf((x - mu) / (sigma * std::f64::consts::SQRT_2)))
}

fn bisect_inverse<F: Fn(f64) -> f64>(target: f64, mut lo: f64, mut hi: f64, f: F) -> f64 {
    for _ in 0..120 {
        let mid = 0.5 * (lo + hi);
        if f(mid) < target {
            lo = mid;
        } else {
            hi = mid;
        }
        if (hi - lo).abs() < 1e-13 * (1.0 + mid.abs()) {
            break;
        }
    }
    0.5 * (lo + hi)
}

pub fn normal_inv(p: f64, mu: f64, sigma: f64) -> f64 {
    let mut lo = -40.0;
    let mut hi = 40.0;
    while normal_cdf(lo, mu, sigma) > p {
        lo *= 2.0;
    }
    while normal_cdf(hi, mu, sigma) < p {
        hi *= 2.0;
    }
    bisect_inverse(p, lo, hi, |x| normal_cdf(x, mu, sigma))
}

pub fn student_t_cdf(t: f64, df: f64) -> f64 {
    let x = df / (df + t * t);
    let tail = 0.5 * regularized_incomplete_beta(x, df / 2.0, 0.5);
    if t < 0.0 {
        tail
    } else {
        1.0 - tail
    }
}

pub fn student_t_inv(p: f64, df: f64) -> f64 {
    bisect_inverse(p, -1e4, 1e4, |t| student_t_cdf(t, df))
}

/// Survival function `P(χ²_k > x)`.
pub fn chi_square_sf(x: f64, k: f64) -> f64 {
    regularized_incomplete_gamma_upper(k / 2.0, x / 2.0)
}

pub fn chi_square_inv_sf(p: f64, k: f64) -> f64 {
    let lo = 0.0;
    let mut hi = 1.0;
    while chi_square_sf(hi, k) > p {
        hi *= 2.0;
    }
    bisect_inverse(-p, lo, hi, |x| -chi_square_sf(x, k))
}

/// Survival function `P(F(d1, d2) > x)`.
pub fn f_sf(x: f64, d1: f64, d2: f64) -> f64 {
    regularized_incomplete_beta(d2 / (d2 + d1 * x), d2 / 2.0, d1 / 2.0)
}

pub fn f_inv_sf(p: f64, d1: f64, d2: f64) -> f64 {
    let lo = 0.0;
    let mut hi = 1.0;
    while f_sf(hi, d1, d2) > p {
        hi *= 2.0;
    }
    bisect_inverse(-p, lo, hi, |x| -f_sf(x, d1, d2))
}

#[cfg(test)]
mod tests {
    use super::*;

    // Reference values generated by scripts/check-stats-reference.py
    // (scipy 1.18.1 / numpy 2.5.5).
    #[test]
    fn matches_scipy_special_reference() {
        assert!((normal_cdf(1.96, 0.0, 1.0) - 0.9750021048517795).abs() < 1e-6);
        assert!((student_t_cdf(2.262, 9.0) - 0.9749935772487727).abs() < 1e-6);
        assert!((chi_square_sf(3.841, 1.0) - 0.050013683763956804).abs() < 1e-6);
        assert!((f_sf(3.10, 3.0, 20.0) - 0.0499245330456787).abs() < 1e-6);
        assert!((student_t_inv(0.975, 9.0) - 2.262157162798205).abs() < 1e-6);
    }

    #[test]
    fn inverse_functions_round_trip() {
        assert!((normal_cdf(normal_inv(0.975, 0.0, 1.0), 0.0, 1.0) - 0.975).abs() < 1e-8);
        assert!((chi_square_sf(chi_square_inv_sf(0.05, 1.0), 1.0) - 0.05).abs() < 1e-8);
        assert!((f_sf(f_inv_sf(0.05, 3.0, 20.0), 3.0, 20.0) - 0.05).abs() < 1e-8);
        assert!((student_t_cdf(student_t_inv(0.9, 7.0), 7.0) - 0.9).abs() < 1e-8);
    }

    #[test]
    fn special_functions_handle_edges() {
        assert!((erf(0.0)).abs() < 1e-12);
        assert!((normal_cdf(0.0, 0.0, 1.0) - 0.5).abs() < 1e-12);
        assert!((regularized_incomplete_beta(0.0, 2.0, 3.0)).abs() < 1e-12);
        assert!((regularized_incomplete_beta(1.0, 2.0, 3.0) - 1.0).abs() < 1e-12);
        assert!((chi_square_sf(0.0, 3.0) - 1.0).abs() < 1e-12);
    }
}
