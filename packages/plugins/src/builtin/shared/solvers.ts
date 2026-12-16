// ==========================================================================
// solvers — iterative solvers that REPORT their convergence.
//
// A numerical method that stops because it ran out of iterations looks
// exactly like one that found the answer, unless the solver says otherwise.
// These wrappers return the iteration count, the final residual and whether
// the tolerance was actually met, so a kernel can publish the difference
// instead of hiding it.
//
// Pure TypeScript — deterministic, no randomness, no clock.
// ==========================================================================

export interface SolverOutcome<T> {
  /** The value the solver converged to (or its last iterate). */
  value: T;
  /** Iterations actually performed. */
  iterations: number;
  /** True when the stopping tolerance was met. */
  converged: boolean;
  /** The residual / gradient norm / step size at termination. */
  finalNorm: number;
  /** The tolerance that was demanded. */
  tolerance: number;
  /** Why the solver stopped. */
  reason: 'tolerance' | 'max-iterations' | 'flat' | 'no-bracket' | 'diverged';
}

export interface SolverOptions {
  /** Maximum number of iterations. */
  maxIterations?: number;
  /** Stopping tolerance on the gradient norm / step size. */
  tolerance?: number;
  /**
   * How the step size is computed.
   *
   * `normalized` divides the gradient by its norm, so every step has the
   * same length — robust, but it can land exactly on the optimum and hide
   * how hard the problem was. `plain` uses the raw gradient, which makes the
   * iteration count meaningful and the learning rate consequential.
   */
  stepMode?: 'normalized' | 'plain';
}

/**
 * Gradient descent with a normalised step, tracking convergence.
 *
 * The normalised step (w ← w − η·∇f/‖∇f‖) makes the iteration size
 * independent of the gradient's magnitude, which is what the research
 * plugins have always used.
 */
export function gradientDescentTracked(
  grad: (w: number[]) => number[],
  initial: number[],
  rate: number,
  options: SolverOptions = {},
): SolverOutcome<number[]> {
  const maxIterations = Math.max(1, Math.floor(options.maxIterations ?? 400));
  const tolerance = Math.max(1e-16, options.tolerance ?? 1e-10);
  let w = [...initial];
  let norm = Infinity;
  for (let it = 0; it < maxIterations; it += 1) {
    const g = grad(w);
    if (!g.every(Number.isFinite)) {
      return { value: w, iterations: it, converged: false, finalNorm: NaN, tolerance, reason: 'diverged' };
    }
    norm = Math.hypot(...g);
    if (!Number.isFinite(norm)) {
      return { value: w, iterations: it, converged: false, finalNorm: NaN, tolerance, reason: 'diverged' };
    }
    if (norm < 1e-12) {
      return { value: w, iterations: it, converged: true, finalNorm: norm, tolerance, reason: 'flat' };
    }
    if (norm <= tolerance) {
      return { value: w, iterations: it, converged: true, finalNorm: norm, tolerance, reason: 'tolerance' };
    }
    const step = options.stepMode === 'plain'
      ? rate
      : rate / Math.max(1, norm);
    w = w.map((v, i) => v - step * g[i]!);
  }
  return { value: w, iterations: maxIterations, converged: false, finalNorm: norm, tolerance, reason: 'max-iterations' };
}

/**
 * Find a sign change of `f` inside [lo, hi] by scanning, then bisect it.
 *
 * A plain bisection over the whole interval fails whenever the function has
 * the same sign at both ends — which is the normal case for a parabola with
 * two roots inside the interval. Scanning for a bracket first makes the root
 * finder usable on the problems it is actually pointed at.
 */
export function bracketAndBisect(
  f: (x: number) => number,
  lo: number,
  hi: number,
  options: SolverOptions & { scanSteps?: number } = {},
): SolverOutcome<number> {
  const steps = Math.max(8, Math.floor(options.scanSteps ?? 64));
  const a0 = Math.min(lo, hi);
  const b0 = Math.max(lo, hi);
  let prevX = a0;
  let prevY = f(prevX);
  if (!Number.isFinite(prevY)) {
    return { value: NaN, iterations: 0, converged: false, finalNorm: NaN, tolerance: options.tolerance ?? 1e-12, reason: 'no-bracket' };
  }
  for (let i = 1; i <= steps; i += 1) {
    const x = a0 + ((b0 - a0) * i) / steps;
    const y = f(x);
    if (!Number.isFinite(y)) continue;
    if (y === 0) {
      return { value: x, iterations: i, converged: true, finalNorm: 0, tolerance: options.tolerance ?? 1e-12, reason: 'tolerance' };
    }
    if (prevY * y < 0) {
      return bisectTracked(f, prevX, x, options);
    }
    prevX = x;
    prevY = y;
  }
  return {
    value: NaN,
    iterations: steps,
    converged: false,
    finalNorm: NaN,
    tolerance: options.tolerance ?? 1e-12,
    reason: 'no-bracket',
  };
}

/**
 * Bisection on a sign change, tracking convergence.
 *
 * Stops when the bracket is narrower than the tolerance or when the
 * function value at the midpoint is small enough.
 */
export function bisectTracked(
  f: (x: number) => number,
  lo: number,
  hi: number,
  options: SolverOptions = {},
): SolverOutcome<number> {
  const maxIterations = Math.max(1, Math.floor(options.maxIterations ?? 100));
  const tolerance = Math.max(1e-16, options.tolerance ?? 1e-12);
  let a = lo;
  let b = hi;
  let fa = f(a);
  const fb = f(b);
  if (!Number.isFinite(fa) || !Number.isFinite(fb)) {
    return { value: NaN, iterations: 0, converged: false, finalNorm: NaN, tolerance, reason: 'no-bracket' };
  }
  if (Math.abs(fa) <= tolerance) {
    return { value: a, iterations: 0, converged: true, finalNorm: Math.abs(fa), tolerance, reason: 'tolerance' };
  }
  if (Math.abs(fb) <= tolerance) {
    return { value: b, iterations: 0, converged: true, finalNorm: Math.abs(fb), tolerance, reason: 'tolerance' };
  }
  if (fa * fb > 0) {
    return { value: NaN, iterations: 0, converged: false, finalNorm: NaN, tolerance, reason: 'no-bracket' };
  }
  for (let i = 0; i < maxIterations; i += 1) {
    const mid = (a + b) / 2;
    const fm = f(mid);
    if (!Number.isFinite(fm)) {
      return { value: mid, iterations: i, converged: false, finalNorm: NaN, tolerance, reason: 'diverged' };
    }
    if (Math.abs(fm) <= tolerance || (b - a) / 2 <= tolerance) {
      return { value: mid, iterations: i + 1, converged: true, finalNorm: Math.abs(fm), tolerance, reason: 'tolerance' };
    }
    if (fa * fm <= 0) { b = mid; } else { a = mid; fa = fm; }
  }
  return {
    value: (a + b) / 2,
    iterations: maxIterations,
    converged: false,
    finalNorm: Math.abs(f((a + b) / 2)),
    tolerance,
    reason: 'max-iterations',
  };
}

/**
 * Newton's method with a bisection safeguard, tracking convergence.
 */
export function newtonTracked(
  f: (x: number) => number,
  df: (x: number) => number,
  x0: number,
  options: SolverOptions & { bracket?: [number, number] } = {},
): SolverOutcome<number> {
  const maxIterations = Math.max(1, Math.floor(options.maxIterations ?? 50));
  const tolerance = Math.max(1e-16, options.tolerance ?? 1e-12);
  let x = x0;
  let norm = Infinity;
  for (let i = 0; i < maxIterations; i += 1) {
    const fx = f(x);
    if (!Number.isFinite(fx)) {
      return { value: x, iterations: i, converged: false, finalNorm: NaN, tolerance, reason: 'diverged' };
    }
    norm = Math.abs(fx);
    if (norm <= tolerance) {
      return { value: x, iterations: i, converged: true, finalNorm: norm, tolerance, reason: 'tolerance' };
    }
    const d = df(x);
    if (!Number.isFinite(d) || Math.abs(d) < 1e-14) {
      return { value: x, iterations: i, converged: false, finalNorm: norm, tolerance, reason: 'diverged' };
    }
    const next = x - fx / d;
    if (!Number.isFinite(next)) {
      return { value: x, iterations: i, converged: false, finalNorm: norm, tolerance, reason: 'diverged' };
    }
    // Keep the iterate inside the bracket when one is given.
    let candidate = next;
    const bracket = options.bracket;
    if (bracket) {
      const [blo, bhi] = bracket;
      if (candidate < Math.min(blo, bhi) || candidate > Math.max(blo, bhi)) {
        candidate = (Math.min(blo, bhi) + Math.max(blo, bhi)) / 2;
      }
    }
    const step = Math.abs(candidate - x);
    x = candidate;
    if (step <= tolerance) {
      return { value: x, iterations: i + 1, converged: true, finalNorm: Math.abs(f(x)), tolerance, reason: 'tolerance' };
    }
  }
  return { value: x, iterations: maxIterations, converged: false, finalNorm: Math.abs(f(x)), tolerance, reason: 'max-iterations' };
}

/**
 * Fixed-step Runge–Kutta 4, tracking whether the solution stayed finite and
 * how large the step-induced change was.
 */
export function rk4Tracked(
  f: (t: number, y: number[]) => number[],
  t0: number,
  y0: number[],
  dt: number,
  steps: number,
  options: SolverOptions = {},
): SolverOutcome<Array<{ t: number; y: number[] }>> {
  const maxSteps = Math.max(1, Math.floor(options.maxIterations ?? steps));
  const tolerance = Math.max(1e-16, options.tolerance ?? 1e-12);
  const out = [{ t: t0, y: [...y0] }];
  let t = t0;
  let y = [...y0];
  let norm = Infinity;
  for (let s = 0; s < maxSteps; s += 1) {
    const k1 = f(t, y);
    const k2 = f(t + dt / 2, y.map((v, i) => v + (dt / 2) * k1[i]!));
    const k3 = f(t + dt / 2, y.map((v, i) => v + (dt / 2) * k2[i]!));
    const k4 = f(t + dt, y.map((v, i) => v + dt * k3[i]!));
    const next = y.map((v, i) => v + (dt / 6) * (k1[i]! + 2 * k2[i]! + 2 * k3[i]! + k4[i]!));
    if (!next.every(Number.isFinite)) {
      return { value: out, iterations: s, converged: false, finalNorm: NaN, tolerance, reason: 'diverged' };
    }
    norm = Math.max(...next.map((v, i) => Math.abs(v - y[i]!)));
    y = next;
    t += dt;
    out.push({ t, y: [...y] });
    if (norm <= tolerance) {
      return { value: out, iterations: s + 1, converged: true, finalNorm: norm, tolerance, reason: 'tolerance' };
    }
  }
  return { value: out, iterations: maxSteps, converged: false, finalNorm: norm, tolerance, reason: 'max-iterations' };
}

/** Human-readable reason, bilingual. */
export function solverReasonText(reason: SolverOutcome<unknown>['reason']): [string, string] {
  switch (reason) {
    case 'tolerance':
      return ['Converged: the stopping tolerance was met.', '已收敛：达到停止容差。'];
    case 'flat':
      return ['Stopped early: the gradient vanished.', '提前停止：梯度已消失。'];
    case 'max-iterations':
      return ['Stopped at the iteration limit without meeting the tolerance.', '达到迭代上限但未满足容差。'];
    case 'no-bracket':
      return ['The interval does not bracket a root.', '该区间内没有变号，无法界定根。'];
    case 'diverged':
      return ['The iteration diverged (a non-finite value appeared).', '迭代发散（出现非有限数值）。'];
  }
}
