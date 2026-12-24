//! Shared numerical accuracy contract for CPU and GPU backends.

use super::{NumericError, Precision};

/// Configuration shared by every solver in the crate.
#[derive(Debug, Clone, PartialEq)]
pub struct NumericContract {
    pub precision: Precision,
    pub tol: f64,
    pub max_iter: usize,
    pub refine_steps: usize,
    pub deterministic_reduction: bool,
}

impl Default for NumericContract {
    fn default() -> Self {
        Self {
            precision: Precision::F64,
            tol: 1e-9,
            max_iter: 10_000,
            refine_steps: 0,
            deterministic_reduction: true,
        }
    }
}

impl NumericContract {
    /// Fast f32 GPU/CPU contract with one f64 iterative-refinement pass.
    pub fn accelerated() -> Self {
        Self {
            precision: Precision::F32,
            tol: 1e-6,
            max_iter: 10_000,
            refine_steps: 1,
            deterministic_reduction: true,
        }
    }

    pub fn validate(&self) -> Result<(), NumericError> {
        if !self.tol.is_finite() || self.tol <= 0.0 || self.max_iter == 0 {
            return Err(NumericError::DimensionMismatch);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn contracts_validate() {
        assert!(NumericContract::default().validate().is_ok());
        assert!(NumericContract::accelerated().validate().is_ok());
        assert_eq!(
            NumericContract {
                tol: 0.0,
                ..Default::default()
            }
            .validate(),
            Err(NumericError::DimensionMismatch)
        );
        assert_eq!(
            NumericContract {
                max_iter: 0,
                ..Default::default()
            }
            .validate(),
            Err(NumericError::DimensionMismatch)
        );
    }
}
