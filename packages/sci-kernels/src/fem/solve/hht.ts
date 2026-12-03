// ==========================================================================
// FEM core — HHT-α structural dynamics integrator with adaptive time step.
//
// Chung–Hulbert generalized-α single-step form of the semi-discrete equation
// of motion M·ü + C·u̇ + K·u = f(t):
//
//   M·a_{n+1} + (1+α)·C·v_{n+1} − α·C·v_n
//   + (1+α)·K·u_{n+1} − α·K·u_n = (1+α)·f_{n+1} − α·f_n
//
// with the Newmark kinematics (β = (1−α)²/4, γ = ½−α, α ∈ [−⅓, 0]):
//   u_{n+1} = u_n + Δt·v_n + Δt²·[(½−β)·a_n + β·a_{n+1}]
//   v_{n+1} = v_n + Δt·[(1−γ)·a_n + γ·a_{n+1}]
//
// Each step reduces to a linear solve with the effective stiffness
//   Â = a₀·M + (1+α)·(K + a₁·C),   a₀ = 1/(β·Δt²),  a₁ = γ/(β·Δt),
// which only changes when Δt changes. α = 0 recovers the average-acceleration
// Newmark scheme exactly; α < 0 adds numerical dissipation that damps the
// high-frequency response.
//
// Adaptive time stepping: after each accepted step the acceleration-jump
// indicator ‖a_{n+1} − a_n‖ / max(‖a_{n+1}‖, eps) is compared against a
// target. Below target the step grows (×growth); above it the step is
// rejected, shrunk (×shrink) and retried, so load transients are resolved
// while quiet stretches advance quickly. Dirichlet supports are imposed on
// Â exactly (rows/columns eliminated) and held constant in time.
// ==========================================================================

import { CsrMatrix, csrMulVec } from '../assemble/stiffness';
import { CgOptions, conjugateGradient } from './cg';
import { combineSparse } from './newmark';
import { DofValue, applyDirichlet, enforceDirichletValues } from '../bc/dirichlet';

export interface HhtOptions {
  /** HHT α parameter in [−⅓, 0] (default −0.05). */
  alpha?: number;
  /** Initial time step (must be > 0). */
  dt: number;
  /** Final time (with `steps` omitted the integration runs until tEnd). */
  tEnd?: number;
  /** Fixed number of steps (alternative to `tEnd`). */
  steps?: number;
  /** External load vector at time t. Zero when omitted. */
  loadAt?: (t: number) => Float64Array | null;
  /** Displacement supports (fixed value, constant in time). */
  dirichlet?: DofValue[];
  /** Initial displacement field (default zero). */
  initialDisplacement?: ArrayLike<number>;
  /** Initial velocity field (default zero). */
  initialVelocity?: ArrayLike<number>;
  /** Adaptive time-step controller (omitted → fixed Δt). */
  adaptive?: {
    /** Target acceleration-jump indicator (default 0.2). */
    target?: number;
    /** Step growth factor after an easy step (default 1.3). */
    growth?: number;
    /** Step shrink factor after a rejected step (default 0.5). */
    shrink?: number;
    /** Minimum allowed Δt (default dt/64). */
    minDt?: number;
    /** Maximum allowed Δt (default dt·32). */
    maxDt?: number;
  };
  /** Called after each accepted step with (u, v, a, t). */
  onStep?: (u: Float64Array, v: Float64Array, a: Float64Array, t: number) => void;
  /** CG options for the per-step effective-stiffness solve. */
  cg?: CgOptions;
}

export interface HhtResult {
  displacement: Float64Array;
  velocity: Float64Array;
  acceleration: Float64Array;
  /** Total accepted steps. */
  steps: number;
  /** Rejected (shrunk-and-retried) steps. */
  rejections: number;
  /** Total CG iterations across all solves. */
  iterations: number;
  /** Residual of the last linear solve. */
  residual: number;
  /** Time after the last accepted step. */
  time: number;
  /** Time step after the last accepted step (≈ final adaptive Δt). */
  dt: number;
}

/** Effective system Â and Dirichlet metadata for a given Δt. */
interface EffectiveSystem {
  A: CsrMatrix;
  f0: Float64Array;
  dofValues: DofValue[];
  a0: number;
  a1: number;
  alpha: number;
}

/**
 * Build Â = a₀·M + (1+α)·(K + a₁·C) and apply the Dirichlet elimination.
 * `dirichletFixed` receives the eliminated RHS placeholder (the support
 * displacement correction is applied per step through dirichletCorrection
 * semantics of applyDirichlet on the fresh copy).
 */
function buildEffective(
  K: CsrMatrix,
  M: CsrMatrix,
  C: CsrMatrix | null,
  dt: number,
  alpha: number,
  f: Float64Array,
  dirichlet: DofValue[] | undefined,
): EffectiveSystem {
  const beta = ((1 - alpha) * (1 - alpha)) / 4;
  const gamma = 0.5 - alpha;
  const a0 = 1 / (beta * dt * dt);
  const a1 = gamma / (beta * dt);
  const terms: Array<{ A: CsrMatrix; scale: number }> = [
    { A: M, scale: a0 },
    { A: K, scale: 1 + alpha },
  ];
  if (C) terms.push({ A: C, scale: (1 + alpha) * a1 });
  const A = combineSparse(terms, K.rows);
  // Fresh copies: applyDirichlet mutates in place, and a Δt change rebuilds.
  const Acopy: CsrMatrix = { rows: A.rows, cols: A.cols, rowPtr: A.rowPtr, colIdx: A.colIdx, values: Float64Array.from(A.values) };
  const fCopy = Float64Array.from(f);
  if (dirichlet && dirichlet.length > 0) applyDirichlet(Acopy, fCopy, dirichlet);
  return { A: Acopy, f0: fCopy, dofValues: dirichlet ?? [], a0, a1, alpha };
}

/**
 * HHT-α integration with optional adaptive time stepping. `K` must be
 * positive definite after constraint (constrain rigid-body modes first).
 */
export function hhtAlphaIntegrate(
  K: CsrMatrix,
  M: CsrMatrix,
  C: CsrMatrix | null,
  options: HhtOptions,
): HhtResult {
  const n = K.rows;
  if (M.rows !== n) throw new Error('fem: K and M must have the same size for HHT-α integration');
  if (C && C.rows !== n) throw new Error('fem: C must have the same size as K for HHT-α integration');
  const alpha = options.alpha ?? -0.05;
  if (alpha > 0 || alpha < -1 / 3) throw new Error('fem: HHT α must lie in [−1/3, 0]');
  const beta = ((1 - alpha) * (1 - alpha)) / 4;
  const gamma = 0.5 - alpha;

  const adaptive = options.adaptive;
  const target = adaptive?.target ?? 0.2;
  const growth = adaptive?.growth ?? 1.3;
  const shrink = adaptive?.shrink ?? 0.5;
  const minDt = adaptive?.minDt ?? options.dt / 64;
  const maxDt = adaptive?.maxDt ?? options.dt * 32;

  const totalSteps = options.steps;
  const tEnd = options.tEnd;
  if ((totalSteps === undefined) === (tEnd === undefined)) {
    throw new Error('fem: HHT-α needs exactly one of steps or tEnd');
  }

  // State (u, v, a). Dirichlet DOFs are held at their prescribed displacement
  // with zero velocity/acceleration (fixed-support convention).
  const u = new Float64Array(n);
  const v = new Float64Array(n);
  const a = new Float64Array(n);
  if (options.initialDisplacement) u.set(options.initialDisplacement);
  if (options.initialVelocity) v.set(options.initialVelocity);
  for (const { dof, value } of options.dirichlet ?? []) {
    if (dof >= 0 && dof < n) {
      u[dof] = value;
      v[dof] = 0;
      a[dof] = 0;
    }
  }

  const loadAt = options.loadAt;

  // Consistent initial acceleration: M·a₀ = f(0) − C·v₀ − K·u₀. Starting
  // from a = 0 would make the state inconsistent with the equation of motion
  // and degrade the integration to first order.
  {
    const load0 = loadAt ? loadAt(0) : null;
    const rhs0 = new Float64Array(n);
    if (load0) rhs0.set(load0);
    const ku = new Float64Array(n);
    csrMulVec(K, u, ku);
    for (let i = 0; i < n; i += 1) rhs0[i] = rhs0[i]! - ku[i]!;
    if (C) {
      const cv = new Float64Array(n);
      csrMulVec(C, v, cv);
      for (let i = 0; i < n; i += 1) rhs0[i] = rhs0[i]! - cv[i]!;
    }
    const a0solve = conjugateGradient(M, rhs0, { tol: 1e-12, maxIter: 4 * n + 1000 });
    if (a0solve.converged) {
      a.set(a0solve.solution);
      for (const { dof } of options.dirichlet ?? []) {
        if (dof >= 0 && dof < n) a[dof] = 0;
      }
    }
  }

  let dt = options.dt;
  let t = 0;
  let iterations = 0;
  let residual = 0;
  let accepted = 0;
  let rejections = 0;

  // Cached effective system keyed by Δt (rebuilt only when Δt changes).
  let cachedDt = -1;
  let eff: EffectiveSystem | null = null;

  const fn = new Float64Array(n);
  const fn1 = new Float64Array(n);
  const uhat = new Float64Array(n);
  const vhat = new Float64Array(n);
  const rhs = new Float64Array(n);
  const un = new Float64Array(n);
  const vn = new Float64Array(n);
  const an = new Float64Array(n);
  const kUn = new Float64Array(n);
  const cVn = new Float64Array(n);
  const mTerm = new Float64Array(n);
  const cTerm = new Float64Array(n);

  const load = (time: number, out: Float64Array): void => {
    const provided = loadAt ? loadAt(time) : null;
    if (provided) out.set(provided);
    else out.fill(0);
  };

  const done = (): boolean => {
    if (totalSteps !== undefined) return accepted >= totalSteps;
    return t >= tEnd! - 1e-12;
  };

  let cgFailures = 0;
  while (!done()) {
    // Clamp dt so a fixed-step run or tEnd lands exactly on the target.
    if (totalSteps !== undefined) dt = Math.min(dt, options.dt);
    if (tEnd !== undefined && t + dt > tEnd) dt = tEnd - t;
    if (dt < 1e-15) break;

    if (cachedDt !== dt) {
      eff = buildEffective(K, M, C, dt, alpha, new Float64Array(n), options.dirichlet);
      cachedDt = dt;
    }
    const system = eff!;

    // Snapshot the state at t_n and evaluate the loads at t_n and t_{n+1}.
    un.set(u);
    vn.set(v);
    an.set(a);
    load(t, fn);
    load(t + dt, fn1);

    // Kinematic predictors.
    for (let i = 0; i < n; i += 1) {
      uhat[i] = u[i]! + dt * v[i]! + dt * dt * (0.5 - beta) * a[i]!;
      vhat[i] = v[i]! + dt * (1 - gamma) * a[i]!;
    }

    // RHS assembly:
    //   (1+α)f_{n+1} − αf_n + αK·u_n + αC·v_n
    //   + M·a₀·û − (1+α)C·(v̂ − a₁·û)
    csrMulVec(K, un, kUn);
    if (C) csrMulVec(C, vn, cVn);
    for (let i = 0; i < n; i += 1) {
      rhs[i] =
        (1 + alpha) * fn1[i]! - alpha * fn[i]! +
        alpha * kUn[i]! + (C ? alpha * cVn[i]! : 0);
    }
    // M·a₀·û
    for (let i = 0; i < n; i += 1) mTerm[i] = system.a0 * uhat[i]!;
    csrMulVec(M, mTerm, cTerm);
    for (let i = 0; i < n; i += 1) rhs[i] = rhs[i]! + cTerm[i]!;
    // + (1+α)·C·(v̂ + a₁·û)
    if (C) {
      for (let i = 0; i < n; i += 1) cTerm[i] = vhat[i]! + system.a1 * uhat[i]!;
      const cVhat = new Float64Array(n);
      csrMulVec(C, cTerm, cVhat);
      for (let i = 0; i < n; i += 1) rhs[i] = rhs[i]! + (1 + alpha) * cVhat[i]!;
    }

    const result = conjugateGradient(system.A, rhs, options.cg ?? {});
    iterations += result.iterations;
    residual = result.residual;
    if (!result.converged) {
      // Non-converged linear solve: shrink Δt (changes Â) and retry rather
      // than propagating a broken state.
      cgFailures += 1;
      if (cgFailures > 20 || dt <= minDt * 1.0000001) {
        throw new Error(
          `fem: HHT-α linear solve did not converge after ${result.iterations} iterations (residual ${result.residual})`,
        );
      }
      rejections += 1;
      dt = Math.max(minDt, dt * shrink);
      cachedDt = -1; // force rebuild
      continue;
    }

    const uNext = result.solution;
    // Recover v_{n+1}, a_{n+1} from the Newmark kinematics.
    const vNext = new Float64Array(n);
    const aNext = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      aNext[i] = (uNext[i]! - uhat[i]!) / (beta * dt * dt);
      vNext[i] = vhat[i]! + gamma * dt * aNext[i]!;
    }
    enforceDirichletValues(uNext, system.dofValues);
    for (const { dof } of system.dofValues) {
      if (dof >= 0 && dof < n) {
        vNext[dof] = 0;
        aNext[dof] = 0;
      }
    }

    // Adaptive control on the acceleration-jump indicator. Constrained DOFs
    // (zero by construction) are excluded from the indicator.
    if (adaptive) {
      let jump = 0;
      let scale = 0;
      let active = 0;
      for (let i = 0; i < n; i += 1) {
        if (system.dofValues.some((d) => d.dof === i)) continue;
        const d = aNext[i]! - a[i]!;
        jump += d * d;
        scale += aNext[i]! * aNext[i]!;
        active += 1;
      }
      if (active > 0) {
        const indicator = Math.sqrt(jump) / Math.max(Math.sqrt(scale), 1e-30);
        if (indicator > target) {
          if (dt <= minDt * 1.0000001) {
            // Cannot shrink further: accept the step to keep advancing.
          } else {
            rejections += 1;
            dt = Math.max(minDt, dt * shrink);
            cachedDt = -1;
            continue; // retry the same instant with a smaller Δt
          }
        } else if (indicator < 0.3 * target) {
          dt = Math.min(maxDt, dt * growth);
        }
      }
    }

    // Accept the step (re-clamp after adaptive growth so tEnd is not
    // overshoot by a grown Δt).
    if (tEnd !== undefined && t + dt > tEnd) dt = tEnd - t;
    u.set(uNext);
    v.set(vNext);
    a.set(aNext);
    t += dt;
    accepted += 1;
    options.onStep?.(u, v, a, t);
  }

  return { displacement: u, velocity: v, acceleration: a, steps: accepted, rejections, iterations, residual, time: t, dt };
}
