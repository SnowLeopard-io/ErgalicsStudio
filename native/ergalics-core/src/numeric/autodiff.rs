//! Reverse-mode automatic differentiation over a scalar computation tape.
//!
//! Enables gradient-based parameter fitting, ODE/PDE inversion and sensitivity
//! analysis on the same deterministic f64 kernels used by the rest of the core.

use super::NumericError;

#[derive(Debug, Clone, Copy)]
enum Op {
    Input,
    Add(usize, usize),
    Sub(usize, usize),
    Mul(usize, usize),
    Div(usize, usize),
    Neg(usize),
    Sin(usize),
    Cos(usize),
    Exp(usize),
    Ln(usize),
    Pow(usize, f64),
}

#[derive(Debug, Clone)]
struct Node {
    value: f64,
    op: Op,
}

/// Tape holding forward values and reverse differentiation graph.
#[derive(Debug, Clone)]
pub struct Tape {
    nodes: Vec<Node>,
}

impl Default for Tape {
    fn default() -> Self {
        Self::new()
    }
}

impl Tape {
    pub fn new() -> Self {
        Self { nodes: Vec::new() }
    }

    pub fn constant(&mut self, value: f64) -> usize {
        let id = self.nodes.len();
        self.nodes.push(Node {
            value,
            op: Op::Input,
        });
        id
    }

    pub fn var(&mut self, value: f64) -> usize {
        self.constant(value)
    }

    pub fn value(&self, id: usize) -> f64 {
        self.nodes[id].value
    }

    fn push(&mut self, value: f64, op: Op) -> usize {
        let id = self.nodes.len();
        self.nodes.push(Node { value, op });
        id
    }

    pub fn add(&mut self, a: usize, b: usize) -> usize {
        self.push(self.value(a) + self.value(b), Op::Add(a, b))
    }
    pub fn sub(&mut self, a: usize, b: usize) -> usize {
        self.push(self.value(a) - self.value(b), Op::Sub(a, b))
    }
    pub fn mul(&mut self, a: usize, b: usize) -> usize {
        self.push(self.value(a) * self.value(b), Op::Mul(a, b))
    }
    pub fn div(&mut self, a: usize, b: usize) -> Result<usize, NumericError> {
        let denom = self.value(b);
        if denom == 0.0 {
            return Err(NumericError::NotPositiveDefinite);
        }
        Ok(self.push(self.value(a) / denom, Op::Div(a, b)))
    }
    pub fn neg(&mut self, a: usize) -> usize {
        self.push(-self.value(a), Op::Neg(a))
    }
    pub fn sin(&mut self, a: usize) -> usize {
        self.push(self.value(a).sin(), Op::Sin(a))
    }
    pub fn cos(&mut self, a: usize) -> usize {
        self.push(self.value(a).cos(), Op::Cos(a))
    }
    pub fn exp(&mut self, a: usize) -> usize {
        self.push(self.value(a).exp(), Op::Exp(a))
    }
    pub fn ln(&mut self, a: usize) -> Result<usize, NumericError> {
        if self.value(a) <= 0.0 {
            return Err(NumericError::NotPositiveDefinite);
        }
        Ok(self.push(self.value(a).ln(), Op::Ln(a)))
    }
    pub fn pow(&mut self, a: usize, exponent: f64) -> Result<usize, NumericError> {
        let x = self.value(a);
        if x < 0.0 && exponent.fract() != 0.0 {
            return Err(NumericError::NotPositiveDefinite);
        }
        Ok(self.push(x.powf(exponent), Op::Pow(a, exponent)))
    }

    /// Reverse accumulation: gradient of `output` with respect to every tape node.
    pub fn backward(&self, output: usize) -> Vec<f64> {
        let n = self.nodes.len();
        let mut grad = vec![0.0; n];
        grad[output] = 1.0;
        for id in (0..n).rev() {
            let g = grad[id];
            if g == 0.0 {
                continue;
            }
            match self.nodes[id].op {
                Op::Input => {}
                Op::Add(a, b) | Op::Sub(a, b) => {
                    grad[a] += g;
                    grad[b] += if matches!(self.nodes[id].op, Op::Add(_, _)) {
                        g
                    } else {
                        -g
                    };
                }
                Op::Mul(a, b) => {
                    grad[a] += g * self.value(b);
                    grad[b] += g * self.value(a);
                }
                Op::Div(a, b) => {
                    let denom = self.value(b);
                    grad[a] += g / denom;
                    grad[b] -= g * self.value(a) / (denom * denom);
                }
                Op::Neg(a) => grad[a] -= g,
                Op::Sin(a) => grad[a] += g * self.value(a).cos(),
                Op::Cos(a) => grad[a] -= g * self.value(a).sin(),
                Op::Exp(a) => grad[a] += g * self.nodes[id].value,
                Op::Ln(a) => grad[a] += g / self.value(a),
                Op::Pow(a, p) => grad[a] += g * p * self.value(a).powf(p - 1.0),
            }
        }
        grad
    }

    /// Gradient of `output` with respect to the given input variables.
    pub fn gradient(&self, output: usize, vars: &[usize]) -> Result<Vec<f64>, NumericError> {
        let grad = self.backward(output);
        vars.iter()
            .map(|&id| {
                if !matches!(self.nodes.get(id).map(|n| n.op), Some(Op::Input)) {
                    return Err(NumericError::DimensionMismatch);
                }
                Ok(grad[id])
            })
            .collect()
    }
}

/// Gradient descent step on a scalar objective built with `Tape`.
pub fn gradient_descent_step(
    tape: &Tape,
    output: usize,
    vars: &[usize],
    learning_rate: f64,
) -> Result<Vec<f64>, NumericError> {
    let grad = tape.gradient(output, vars)?;
    Ok(vars
        .iter()
        .zip(grad)
        .map(|(&id, g)| tape.value(id) - learning_rate * g)
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn finite_diff(f: impl Fn(f64, f64) -> f64, x: f64, y: f64) -> (f64, f64) {
        let h = 1e-6;
        (
            (f(x + h, y) - f(x - h, y)) / (2.0 * h),
            (f(x, y + h) - f(x, y - h)) / (2.0 * h),
        )
    }

    #[test]
    fn matches_finite_differences_on_composite_function() {
        let f = |x: f64, y: f64| (x * x + y).sin().exp() + x.ln() * y.powf(2.5);
        let (x, y) = (1.7, 0.9);
        let mut tape = Tape::new();
        let vx = tape.var(x);
        let vy = tape.var(y);
        let x2 = tape.mul(vx, vx);
        let sum = tape.add(x2, vy);
        let s = tape.sin(sum);
        let e = tape.exp(s);
        let lx = tape.ln(vx).unwrap();
        let yp = tape.pow(vy, 2.5).unwrap();
        let term = tape.mul(lx, yp);
        let out = tape.add(e, term);
        let grad = tape.gradient(out, &[vx, vy]).unwrap();
        let (fdx, fdy) = finite_diff(f, x, y);
        assert!((grad[0] - fdx).abs() / fdx.abs() < 1e-5);
        assert!((grad[1] - fdy).abs() / fdy.abs() < 1e-5);
    }

    #[test]
    fn gradient_descent_minimizes_quadratic() {
        let mut tape = Tape::new();
        let x = tape.var(4.0);
        let target = tape.constant(1.5);
        let d = tape.sub(x, target);
        let loss = tape.mul(d, d);
        let next = gradient_descent_step(&tape, loss, &[x], 0.1).unwrap();
        assert!((next[0] - 3.5).abs() < 1e-12);
    }

    #[test]
    fn validates_domain_errors() {
        let mut tape = Tape::new();
        let z = tape.constant(0.0);
        assert_eq!(tape.div(z, z), Err(NumericError::NotPositiveDefinite));
        assert_eq!(tape.ln(z), Err(NumericError::NotPositiveDefinite));
        assert_eq!(
            {
                let neg = tape.constant(-1.0);
                tape.pow(neg, 0.5)
            },
            Err(NumericError::NotPositiveDefinite)
        );
    }
}
