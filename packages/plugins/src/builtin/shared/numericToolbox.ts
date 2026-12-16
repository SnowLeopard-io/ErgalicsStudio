/* Shared numerical toolbox for the research-plugin kernels. */
// Pure TypeScript — no DOM, no randomness. Small, well-understood routines so
// each plugin can state a reproducible algorithm without copying plumbing.

export type Matrix = number[][];

export function zeros(n: number, m: number): Matrix {
  return Array.from({ length: n }, () => new Array<number>(m).fill(0));
}

/** Solve A·x = b by Gaussian elimination with partial pivoting; null if singular. */
export function solveLinear(A: Matrix, b: number[]): number[] | null {
  const n = A.length;
  if (n === 0 || A[0]!.length !== n || b.length !== n) return null;
  const m = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c += 1) {
    let pivot = c;
    for (let r = c + 1; r < n; r += 1) if (Math.abs(m[r]![c]!) > Math.abs(m[pivot]![c]!)) pivot = r;
    if (Math.abs(m[pivot]![c]!) < 1e-14) return null;
    [m[c], m[pivot]] = [m[pivot]!, m[c]!];
    for (let r = c + 1; r < n; r += 1) {
      const f = m[r]![c]! / m[c]![c]!;
      for (let j = c; j <= n; j += 1) m[r]![j] = m[r]![j]! - f * m[c]![j]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r -= 1) {
    x[r] = (m[r]![n]! - m[r]!.slice(r + 1, n).reduce((s, v, i) => s + v * x[r + 1 + i]!, 0)) / m[r]![r]!;
  }
  return x.every(Number.isFinite) ? x : null;
}

/** Invert a small square matrix; null when singular. */
export function invertMatrix(A: Matrix): Matrix | null {
  const n = A.length;
  const m = A.map((row, i) => [...row.map((_, j) => (i === j ? 1 : 0)), ...row]);
  const wide = 2 * n;
  for (let c = 0; c < n; c += 1) {
    let pivot = c;
    for (let r = c + 1; r < n; r += 1) if (Math.abs(m[r]![c]!) > Math.abs(m[pivot]![c]!)) pivot = r;
    if (Math.abs(m[pivot]![c]!) < 1e-14) return null;
    [m[c], m[pivot]] = [m[pivot]!, m[c]!];
    const d = m[c]![c]!;
    for (let j = 0; j < wide; j += 1) m[c]![j] = m[c]![j]! / d;
    for (let r = 0; r < n; r += 1) {
      if (r === c) continue;
      const f = m[r]![c]!;
      for (let j = 0; j < wide; j += 1) m[r]![j] = m[r]![j]! - f * m[c]![j]!;
    }
  }
  return m.map((row) => row.slice(0, n));
}

/** Bisection root of f on [lo, hi]; null when the bracket is invalid. */
export function bisect(f: (x: number) => number, lo: number, hi: number, iterations = 100): number | null {
  let a = lo; let b = hi;
  let fa = f(a); const fb = f(b);
  if (!Number.isFinite(fa) || !Number.isFinite(fb)) return null;
  if (Math.abs(fa) < 1e-12) return a;
  if (Math.abs(fb) < 1e-12) return b;
  if (fa * fb > 0) return null;
  for (let i = 0; i < iterations; i += 1) {
    const mid = (a + b) / 2;
    const fm = f(mid);
    if (fa * fm <= 0) { b = mid; } else { a = mid; fa = fm; }
  }
  return (a + b) / 2;
}

/** Trapezoidal integral over evenly spaced samples. */
export function trapezoid(y: ArrayLike<number>, dx: number): number {
  let s = 0;
  for (let i = 1; i < y.length; i += 1) s += (y[i - 1]! + y[i]!) / 2;
  return s * dx;
}

/** Simpson's rule over an even number of intervals. */
export function simpson(y: ArrayLike<number>, dx: number): number {
  const n = y.length - 1;
  if (n < 2) return trapezoid(y, dx);
  let s = y[0]! + y[n]!;
  for (let i = 1; i < n; i += 1) s += (i % 2 === 0 ? 2 : 4) * y[i]!;
  return (s * dx) / 3;
}

/** Fixed-step Runge–Kutta 4 for y' = f(t, y). */
export function rk4(
  f: (t: number, y: number[]) => number[],
  t0: number,
  y0: number[],
  dt: number,
  steps: number,
): Array<{ t: number; y: number[] }> {
  const out = [{ t: t0, y: [...y0] }];
  let t = t0; let y = [...y0];
  for (let s = 0; s < steps; s += 1) {
    const k1 = f(t, y);
    const k2 = f(t + dt / 2, y.map((v, i) => v + (dt / 2) * k1[i]!));
    const k3 = f(t + dt / 2, y.map((v, i) => v + (dt / 2) * k2[i]!));
    const k4 = f(t + dt, y.map((v, i) => v + dt * k3[i]!));
    y = y.map((v, i) => v + (dt / 6) * (k1[i]! + 2 * k2[i]! + 2 * k3[i]! + k4[i]!));
    t += dt;
    out.push({ t, y: [...y] });
  }
  return out;
}

/** Batch (full-batch) gradient descent on a scalar loss of a parameter vector. */
export function gradientDescent(
  grad: (w: number[]) => number[],
  initial: number[],
  rate: number,
  iterations: number,
): number[] {
  let w = [...initial];
  for (let it = 0; it < iterations; it += 1) {
    const g = grad(w);
    const norm = Math.hypot(...g);
    if (!Number.isFinite(norm) || norm < 1e-12) break;
    const step = rate / Math.max(1, norm);
    w = w.map((v, i) => v - step * g[i]!);
  }
  return w;
}

/** Principal axis / Jacobi eigen-decomposition for small symmetric matrices. */
export function eigenSymmetric(A: Matrix): { values: number[]; vectors: Matrix } {
  const n = A.length;
  const a = A.map((row) => [...row]);
  const v = zeros(n, n);
  for (let i = 0; i < n; i += 1) v[i]![i] = 1;
  for (let sweep = 0; sweep < 100; sweep += 1) {
    let off = 0;
    for (let p = 0; p < n; p += 1) for (let q = p + 1; q < n; q += 1) off += a[p]![q]! ** 2;
    if (off < 1e-20) break;
    for (let p = 0; p < n; p += 1) {
      for (let q = p + 1; q < n; q += 1) {
        if (Math.abs(a[p]![q]!) < 1e-15) continue;
        const theta = (a[q]![q]! - a[p]![p]!) / (2 * a[p]![q]!);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k += 1) {
          const akp = a[k]![p]!; const akq = a[k]![q]!;
          a[k]![p] = c * akp - s * akq;
          a[k]![q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k += 1) {
          const apk = a[p]![k]!; const aqk = a[q]![k]!;
          a[p]![k] = c * apk - s * aqk;
          a[q]![k] = s * apk + c * aqk;
          const vkp = v[k]![p]!; const vkq = v[k]![q]!;
          v[k]![p] = c * vkp - s * vkq;
          v[k]![q] = s * vkp + c * vkq;
        }
      }
    }
  }
  return { values: a.map((row, i) => row[i]!), vectors: v };
}

/** Pearson correlation (0 when either series is constant). */
export function pearsonR(x: number[], y: number[]): number {
  const n = Math.min(x.length, y.length);
  if (n < 2) return 0;
  const mx = x.slice(0, n).reduce((s, v) => s + v, 0) / n;
  const my = y.slice(0, n).reduce((s, v) => s + v, 0) / n;
  let sxy = 0; let sxx = 0; let syy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = x[i]! - mx; const dy = y[i]! - my;
    sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
}

/** Min–max normalised 0..1. */
export function normalize(values: number[]): number[] {
  const lo = Math.min(...values); const hi = Math.max(...values);
  const span = hi - lo || 1;
  return values.map((v) => (v - lo) / span);
}
