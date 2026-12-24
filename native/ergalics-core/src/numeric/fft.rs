//! Radix-2 Cooley–Tukey FFT (f64, in-place iterative).

use super::NumericError;

fn check_power_of_two(n: usize) -> Result<(), NumericError> {
    if n == 0 || !n.is_power_of_two() {
        return Err(NumericError::DimensionMismatch);
    }
    Ok(())
}

fn transform(
    real: &[f64],
    imag: &[f64],
    inverse: bool,
) -> Result<(Vec<f64>, Vec<f64>), NumericError> {
    let n = real.len();
    check_power_of_two(n)?;
    if imag.len() != n {
        return Err(NumericError::DimensionMismatch);
    }
    let mut re = real.to_vec();
    let mut im = imag.to_vec();

    // Bit-reversal permutation.
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }

    let sign = if inverse { 1.0 } else { -1.0 };
    let mut len = 2;
    while len <= n {
        let angle = sign * 2.0 * std::f64::consts::PI / (len as f64);
        let w_re = angle.cos();
        let w_im = angle.sin();
        let half = len / 2;
        for start in (0..n).step_by(len) {
            let mut cur_re = 1.0;
            let mut cur_im = 0.0;
            for k in 0..half {
                let u_re = re[start + k];
                let u_im = im[start + k];
                let v_re = re[start + k + half] * cur_re - im[start + k + half] * cur_im;
                let v_im = re[start + k + half] * cur_im + im[start + k + half] * cur_re;
                re[start + k] = u_re + v_re;
                im[start + k] = u_im + v_im;
                re[start + k + half] = u_re - v_re;
                im[start + k + half] = u_im - v_im;
                let next_re = cur_re * w_re - cur_im * w_im;
                cur_im = cur_re * w_im + cur_im * w_re;
                cur_re = next_re;
            }
        }
        len <<= 1;
    }

    if inverse {
        let inv_n = 1.0 / (n as f64);
        for v in &mut re {
            *v *= inv_n;
        }
        for v in &mut im {
            *v *= inv_n;
        }
    }
    Ok((re, im))
}

/// Forward DFT: `X[k] = Σ x[n] · exp(-2πi kn / N)`.
pub fn fft_forward(real: &[f64], imag: &[f64]) -> Result<(Vec<f64>, Vec<f64>), NumericError> {
    transform(real, imag, false)
}

/// Inverse DFT normalized by `1/N`.
pub fn fft_inverse(real: &[f64], imag: &[f64]) -> Result<(Vec<f64>, Vec<f64>), NumericError> {
    transform(real, imag, true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::numeric::deterministic_rng;

    #[test]
    fn matches_direct_dft_on_selected_bins() {
        let n = 64;
        let mut rng = deterministic_rng(11);
        let real: Vec<f64> = (0..n).map(|_| rng() * 2.0 - 1.0).collect();
        let imag = vec![0.0; n];
        let (freq_re, freq_im) = fft_forward(&real, &imag).unwrap();
        for &k in &[0, 1, 7, 16, 31, 63] {
            let mut exp_re = 0.0;
            let mut exp_im = 0.0;
            for (t, &x) in real.iter().enumerate() {
                let angle = -2.0 * std::f64::consts::PI * (k as f64) * (t as f64) / (n as f64);
                exp_re += x * angle.cos();
                exp_im += x * angle.sin();
            }
            assert!((freq_re[k] - exp_re).abs() < 1e-9, "bin {k} re");
            assert!((freq_im[k] - exp_im).abs() < 1e-9, "bin {k} im");
        }
    }

    #[test]
    fn inverse_round_trip_and_parseval() {
        let n = 4096;
        let mut rng = deterministic_rng(11);
        let real: Vec<f64> = (0..n).map(|_| rng() * 2.0 - 1.0).collect();
        let imag = vec![0.0; n];
        let (freq_re, freq_im) = fft_forward(&real, &imag).unwrap();
        let (back_re, back_im) = fft_inverse(&freq_re, &freq_im).unwrap();
        for i in 0..n {
            assert!((back_re[i] - real[i]).abs() < 1e-9);
            assert!(back_im[i].abs() < 1e-9);
        }
        let time_energy: f64 = real.iter().map(|v| v * v).sum();
        let freq_energy: f64 = freq_re
            .iter()
            .zip(freq_im.iter())
            .map(|(r, i)| r * r + i * i)
            .sum::<f64>()
            / (n as f64);
        assert!((time_energy - freq_energy).abs() < 1e-7);
    }

    #[test]
    fn rejects_non_power_of_two() {
        assert_eq!(
            fft_forward(&[1.0, 2.0, 3.0], &[0.0; 3]),
            Err(NumericError::DimensionMismatch)
        );
    }
}
