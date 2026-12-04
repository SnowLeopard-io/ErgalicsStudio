// ==========================================================================
// FEM core — HHT-α structural transient integration with optional Newton
// nonlinearity and residual/iteration-driven adaptive time stepping.
//
// Semi-discrete equation of motion:
//     M·ü + C·u̇ + f_int(u) = f(t)
//
// Time integration uses the HHT-α weighted equilibrium (α ∈ [−⅓, 0])
//
//     M·a_{n+1} + C·v_{n+1} + (1−α)·f_int(u_{n+1}) + α·f_int(u_n)
//         = (1−α)·f(t_{n+1}) + α·f(t_n)
//
// with Newmark kinematics β = (1−α)²/4, γ = ½−α:
//     u_{n+1} = û + β·Δt²·a_{n+1},   û = u_n + Δt·v_n + Δt²·(½−β)·a_n
//     v_{n+1} = v̂ + γ·Δt·a_{n+1},    v̂ = v_n + Δt·(1−γ)·a_n
//
// Eliminating a_{n+1} = a₀·(u_{n+1} − û), v_{n+1} = v̂ + a₁·(u_{n+1} − û)
// (a₀ = 1/(β·Δt²), a₁ = γ/(β·Δt)) gives the effective system
//
//     K_eff·u_{n+1} = f_eff,
//     K_eff = a₀·M + a₁·C + (1−α)·K,
//     f_eff = (1−α)·f_{n+1} + α·f_n + M·(a₀·û) + C·(a₁·û − v̂) − α·K·u_n.
//
// For a nonlinear internal force the elastic part (1−α)·K is replaced by the
// consistent tangent (1−α)·K_t and the Newton residual is
//     R(u) = (1−α)·f_{n+1} + α·f_n − M·a(u) − C·v(u)
//            − (1−α)·f_int(u) − α·f_int(u_n).
// Its Jacobian is a₀·M + a₁·C + (1−α)·K_t, i.e. K_eff with K → K_t.
//
// Stability / accuracy trade-off: α = 0 recovers the unconditionally stable,
// second-order average-acceleration Newmark scheme (no algorithmic damping).
// Moving α toward −⅓ increases high-frequency dissipation (useful when a
// transient mesh contains spurious modes) at the cost of more low-frequency
// amplitude/phase error, so the default is the mild −0.05. Accuracy still
// requires resolving the physical period: Δt should satisfy ω·Δt ≲ 0.2.
//
// Dirichlet supports may vary in time. On a constrained DOF d the prescribed
// displacement g_d(t) is imposed exactly, the velocity is the finite-difference
// rate (g_{n+1} − g_n)/Δt and the acceleration is zero (linear-in-time support).
// The effective matrix is eliminated with `applyDirichlet` on the pristine
// operator, so the coupling of free rows to g_d is subtracted consistently.
//
// Adaptive stepping is driven by the Newton iteration count / residual: a step
// that exceeds `maxNewtonIterations` or fails the residual test is rejected,
// shrunk and retried; a cheap step grows Δt. Fixed-`steps` runs keep Δt fixed
// so that the snapshots stay aligned with the requested step count.
// ==========================================================================

import { CsrMatrix, csrMulVec } from '../assemble/stiffness';
import { DofValue, applyDirichlet, eliminateDirichletMatrix, enforceDirichletValues } from '../bc/dirichlet';
import { CgOptions, conjugateGradient } from './cg';
import { combineSparse } from './newmark';

export interface StructuralTransientProblem {
  /** Stiffness operator n × n (linear elastic part). */
  K: CsrMatrix;
  /** Consistent or lumped mass operator n × n (must be SPD). */
  M: CsrMatrix;
  /** Optional damping operator n × n. */
  C?: CsrMatrix;
  /** HHT-α parameter in [−⅓, 0] (default −0.05). */
  alpha?: number;
  /** Initial time step (must be > 0). */
  dt: number;
  /** Fixed number of steps (keeps Δt constant). */
  steps?: number;
  /** Final time; used when `steps` is omitted. */
  tEnd?: number;
  /** External load vector at time t. */
  loadAt: (t: number) => ArrayLike<number>;
  /** Displacement supports; a function enables time-dependent data. */
  dirichlet?: DofValue[] | ((t: number) => DofValue[]);
  /** Initial displacement field (default zero). */
  initialDisplacement?: ArrayLike<number>;
  /** Initial velocity field (default zero). */
  initialVelocity?: ArrayLike<number>;
  /** Initial acceleration field; solved from M·a = f − f_int − C·v when omitted. */
  initialAcceleration?: ArrayLike<number>;
  /** Nonlinear internal force and its consistent tangent ∂f_int/∂u. */
  nonlinear?: (u: Float64Array, t: number) => { tangent: CsrMatrix; internalForce: Float64Array };
  /** Adaptive time-step controller (ignored when `steps` is given). */
  adaptive?: {
    /** Enable adaptive stepping (default false). */
    enabled: boolean;
    /** Relative Newton residual tolerance (default 1e-8). */
    tolerance?: number;
    /** Newton iteration cap per step; exceeding it rejects the step (default 20). */
    maxNewtonIterations?: number;
    /** Step growth factor after a cheap step (default 1.5). */
    growth?: number;
    /** Step shrink factor after a rejected step (default 0.5). */
    shrink?: number;
    /** Minimum allowed Δt (default dt/64). */
    minDt?: number;
    /** Maximum allowed Δt (default dt·32). */
    maxDt?: number;
  };
  /** CG options for the per-step effective solve. */
  cg?: CgOptions;
}

export interface StructuralTransientResult {
  /** Displacement snapshot after each accepted step. */
  displacement: Float64Array[];
  /** Velocity snapshot after each accepted step. */
  velocity: Float64Array[];
  /** Acceleration snapshot after each accepted step. */
  acceleration: Float64Array[];
  /** Times of the accepted snapshots. */
  time: number[];
  /** Step sizes used for the accepted snapshots. */
  dt: number[];
  /** Linear CG iterations or Newton iterations spent on each accepted step. */
  iterations: number[];
  /** Rejected (shrunk-and-retried) steps. */
  rejections: number;
  /** True when every requested step was accepted with a converged residual. */
  converged: boolean;
  /** Relative residual of the last accepted step. */
  residual: number;
}

/** Turn a dof→value map into the DofValue form used by the Dirichlet helpers. */
function dofValues(values: Map<number, number>): DofValue[] {
  const out: DofValue[] = [];
  for (const [dof, value] of values) out.push({ dof, value });
  return out;
}

/**
 * Shared integration driver. `allowNonlinear` is false for the linear shortcut
 * even when the caller supplied a nonlinear callback.
 */
function integrate(problem: StructuralTransientProblem, allowNonlinear: boolean): StructuralTransientResult {
  const withNonlinear = allowNonlinear && problem.nonlinear !== undefined;
  const { K, M, C } = problem;
  const n = K.rows;
  if (M.rows !== n || M.cols !== n) {
    throw new Error('fem: structural transient K and M must have the same size');
  }
  if (C && (C.rows !== n || C.cols !== n)) {
    throw new Error('fem: structural transient C must have the same size as K');
  }
  const dt0 = problem.dt;
  if (!Number.isFinite(dt0) || dt0 <= 0) {
    throw new Error('fem: structural transient dt must be a positive finite number');
  }
  const alpha = problem.alpha ?? -0.05;
  if (alpha > 0 || alpha < -1 / 3) {
    throw new Error('fem: structural transient α must lie in [−1/3, 0]');
  }
  const beta = ((1 - alpha) * (1 - alpha)) / 4;
  const gamma = 0.5 - alpha;
  const stepsRequested = problem.steps;
  const tEnd = problem.tEnd;
  if (stepsRequested === undefined && tEnd === undefined) {
    throw new Error('fem: structural transient needs at least one of steps or tEnd');
  }
  if (stepsRequested !== undefined && (!Number.isInteger(stepsRequested) || stepsRequested < 1)) {
    throw new Error('fem: structural transient steps must be an integer ≥ 1');
  }

  const adaptive = problem.adaptive?.enabled === true ? problem.adaptive : undefined;
  // Fixed-step runs must keep Δt constant to land on the requested snapshots.
  const useAdaptive = adaptive !== undefined && stepsRequested === undefined;
  const newtonTol = adaptive?.tolerance ?? 1e-8;
  const maxNewton = adaptive?.maxNewtonIterations ?? 20;
  const growth = adaptive?.growth ?? 1.5;
  const shrink = adaptive?.shrink ?? 0.5;
  const minDt = adaptive?.minDt ?? dt0 / 64;
  const maxDt = adaptive?.maxDt ?? dt0 * 32;
  const newtonTarget = Math.max(2, Math.floor(maxNewton / 2));
  const cgOptions = problem.cg ?? {};
  const solveTol = withNonlinear ? newtonTol : (cgOptions.tol ?? 1e-10);

  const dirichletAt = (t: number): Map<number, number> => {
    const source = problem.dirichlet;
    const list = typeof source === 'function' ? source(t) : (source ?? []);
    const values = new Map<number, number>();
    for (const { dof, value } of list) {
      if (dof >= 0 && dof < n) values.set(dof, value);
    }
    return values;
  };

  const load = (time: number, out: Float64Array): void => {
    const provided = problem.loadAt ? problem.loadAt(time) : null;
    for (let i = 0; i < n; i += 1) out[i] = provided ? (provided[i] ?? 0) : 0;
  };

  /** K_eff = a₀·M + a₁·C + (1−α)·tangent (`tangent` defaults to K). */
  const buildEffective = (dt: number, tangent: CsrMatrix | null): CsrMatrix => {
    const a0 = 1 / (beta * dt * dt);
    const a1 = gamma / (beta * dt);
    const terms: Array<{ A: CsrMatrix; scale: number }> = [
      { A: M, scale: a0 },
      { A: tangent ?? K, scale: 1 - alpha },
    ];
    if (C) terms.splice(1, 0, { A: C, scale: a1 });
    return combineSparse(terms, n);
  };

  // State (u, v, a). Constrained DOFs carry the prescribed displacement.
  const u = new Float64Array(n);
  const v = new Float64Array(n);
  const a = new Float64Array(n);
  if (problem.initialDisplacement) {
    for (let i = 0; i < n; i += 1) u[i] = problem.initialDisplacement[i] ?? 0;
  }
  if (problem.initialVelocity) {
    for (let i = 0; i < n; i += 1) v[i] = problem.initialVelocity[i] ?? 0;
  }
  const g0 = dirichletAt(0);
  const g0List = dofValues(g0);
  for (const { dof, value } of g0List) {
    u[dof] = value;
    v[dof] = 0;
    a[dof] = 0;
  }
  // A linearly varying support has a constant velocity from the very start.
  if (g0.size > 0) {
    const gFirst = dirichletAt(dt0);
    for (const dof of g0.keys()) {
      v[dof] = ((gFirst.get(dof) ?? u[dof]!) - (g0.get(dof) ?? u[dof]!)) / dt0;
    }
  }

  // Consistent initial acceleration: M·a₀ = f(0) − f_int(u₀) − C·v₀.
  if (problem.initialAcceleration) {
    a.set(problem.initialAcceleration);
  } else {
    const rhs0 = new Float64Array(n);
    const scratch = new Float64Array(n);
    load(0, rhs0);
    if (withNonlinear) {
      const evaluation = problem.nonlinear!(u, 0);
      for (let i = 0; i < n; i += 1) rhs0[i] = rhs0[i]! - (evaluation.internalForce[i] ?? 0);
    } else {
      csrMulVec(K, u, scratch);
      for (let i = 0; i < n; i += 1) rhs0[i] = rhs0[i]! - scratch[i]!;
    }
    if (C) {
      csrMulVec(C, v, scratch);
      for (let i = 0; i < n; i += 1) rhs0[i] = rhs0[i]! - scratch[i]!;
    }
    const solved = conjugateGradient(M, rhs0, { tol: 1e-12, maxIter: Math.min(n * 10 + 1000, 20000) });
    if (solved.converged) a.set(solved.solution);
  }
  for (const dof of g0.keys()) a[dof] = 0;

  // Scratch space shared by all steps.
  const un = new Float64Array(n);
  const uPred = new Float64Array(n);
  const vPred = new Float64Array(n);
  const fn = new Float64Array(n);
  const fn1 = new Float64Array(n);
  const rhs = new Float64Array(n);
  const tmp = new Float64Array(n);
  const tmp2 = new Float64Array(n);
  const fIntN = new Float64Array(n);
  const fInt = new Float64Array(n);
  const uTrial = new Float64Array(n);
  const aTrial = new Float64Array(n);
  const vTrial = new Float64Array(n);

  const displacement: Float64Array[] = [];
  const velocity: Float64Array[] = [];
  const acceleration: Float64Array[] = [];
  const times: number[] = [];
  const dts: number[] = [];
  const iterationCounts: number[] = [];

  let t = 0;
  let dt = dt0;
  let accepted = 0;
  let rejections = 0;
  let iterations = 0;
  let lastResidual = 0;
  let allConverged = true;
  let completed = true;

  // Linear effective systems only depend on Δt; rebuild on a Δt change.
  let cachedDt = -1;
  let linearEff: CsrMatrix | null = null;

  const done = (): boolean => {
    if (stepsRequested !== undefined) return accepted >= stepsRequested;
    return t >= tEnd! - 1e-12;
  };

  const maxGuard = 200000;
  while (!done() && accepted < maxGuard) {
    if (tEnd !== undefined && t + dt > tEnd) dt = tEnd - t;
    if (!(dt > 1e-14)) {
      completed = false;
      break;
    }

    const a0 = 1 / (beta * dt * dt);
    const a1 = gamma / (beta * dt);
    const tNext = t + dt;
    const gNow = dirichletAt(t);
    const gNext = dirichletAt(tNext);
    const supports = dofValues(gNext);

    un.set(u);
    load(t, fn);
    load(tNext, fn1);
    if (withNonlinear) {
      const evaluation = problem.nonlinear!(un, t);
      fIntN.set(evaluation.internalForce);
    }

    for (let i = 0; i < n; i += 1) {
      uPred[i] = un[i]! + dt * v[i]! + dt * dt * (0.5 - beta) * a[i]!;
      vPred[i] = v[i]! + dt * (1 - gamma) * a[i]!;
    }
    for (const [dof, value] of gNext) {
      const previous = gNow.get(dof) ?? un[dof]!;
      uPred[dof] = value;
      vPred[dof] = (value - previous) / dt;
    }

    const uNext = new Float64Array(n);
    const vNext = new Float64Array(n);
    const aNext = new Float64Array(n);
    let stepConverged = false;
    let stepIterations = 0;
    let stepResidual = 0;

    if (withNonlinear) {
      uTrial.set(uPred);
      enforceDirichletValues(uTrial, supports);
      let extNorm = 0;
      for (let i = 0; i < n; i += 1) {
        if (gNext.has(i)) continue;
        const fi = (1 - alpha) * fn1[i]! + alpha * fn[i]!;
        extNorm += fi * fi;
      }
      extNorm = Math.max(1, Math.sqrt(extNorm));

      for (let iter = 0; iter < maxNewton; iter += 1) {
        const evaluation = problem.nonlinear!(uTrial, tNext);
        fInt.set(evaluation.internalForce);
        for (let i = 0; i < n; i += 1) {
          aTrial[i] = a0 * (uTrial[i]! - uPred[i]!);
          vTrial[i] = vPred[i]! + a1 * (uTrial[i]! - uPred[i]!);
        }
        csrMulVec(M, aTrial, rhs);
        if (C) {
          csrMulVec(C, vTrial, tmp);
          for (let i = 0; i < n; i += 1) rhs[i] = rhs[i]! + tmp[i]!;
        }
        for (let i = 0; i < n; i += 1) {
          rhs[i] =
            (1 - alpha) * fn1[i]! + alpha * fn[i]! - rhs[i]! -
            (1 - alpha) * fInt[i]! - alpha * fIntN[i]!;
        }
        const jacobian = buildEffective(dt, evaluation.tangent);
        eliminateDirichletMatrix(jacobian, supports);
        for (const { dof } of supports) rhs[dof] = 0;

        let rn = 0;
        for (let i = 0; i < n; i += 1) {
          if (gNext.has(i)) continue;
          rn += rhs[i]! * rhs[i]!;
        }
        stepIterations += 1;
        iterations += 1;
        stepResidual = Math.sqrt(rn) / extNorm;
        if (stepResidual <= newtonTol) {
          stepConverged = true;
          break;
        }
        if (!Number.isFinite(stepResidual)) break;
        const solved = conjugateGradient(jacobian, rhs, cgOptions);
        if (!solved.converged) break;
        for (let i = 0; i < n; i += 1) {
          if (gNext.has(i)) continue;
          uTrial[i] = uTrial[i]! + solved.solution[i]!;
        }
        enforceDirichletValues(uTrial, supports);
      }

      if (stepConverged) {
        uNext.set(uTrial);
        for (let i = 0; i < n; i += 1) {
          aNext[i] = a0 * (uNext[i]! - uPred[i]!);
          vNext[i] = vPred[i]! + a1 * (uNext[i]! - uPred[i]!);
        }
      }
    } else {
      if (cachedDt !== dt) {
        linearEff = buildEffective(dt, null);
        cachedDt = dt;
      }
      const pristine = linearEff!;
      // Fresh values: applyDirichlet mutates the matrix in place.
      const system: CsrMatrix = {
        rows: n,
        cols: n,
        rowPtr: pristine.rowPtr,
        colIdx: pristine.colIdx,
        values: Float64Array.from(pristine.values),
      };

      for (let i = 0; i < n; i += 1) {
        rhs[i] = (1 - alpha) * fn1[i]! + alpha * fn[i]!;
      }
      csrMulVec(M, uPred, tmp);
      for (let i = 0; i < n; i += 1) rhs[i] = rhs[i]! + a0 * tmp[i]!;
      if (C) {
        csrMulVec(C, vPred, tmp);
        csrMulVec(C, uPred, tmp2);
        for (let i = 0; i < n; i += 1) rhs[i] = rhs[i]! - tmp[i]! + a1 * tmp2[i]!;
      }
      if (alpha !== 0) {
        csrMulVec(K, un, tmp);
        for (let i = 0; i < n; i += 1) rhs[i] = rhs[i]! - alpha * tmp[i]!;
      }
      applyDirichlet(system, rhs, supports);

      const solved = conjugateGradient(system, rhs, cgOptions);
      stepIterations = solved.iterations;
      let bNorm = 0;
      for (let i = 0; i < n; i += 1) bNorm += rhs[i]! * rhs[i]!;
      bNorm = Math.sqrt(bNorm);
      stepResidual = bNorm > 0 ? solved.residual / bNorm : 0;
      stepConverged = solved.converged;
      if (stepConverged) {
        uNext.set(solved.solution);
        for (let i = 0; i < n; i += 1) {
          aNext[i] = a0 * (uNext[i]! - uPred[i]!);
          vNext[i] = vPred[i]! + a1 * (uNext[i]! - uPred[i]!);
        }
      }
    }

    if (stepConverged) {
      enforceDirichletValues(uNext, supports);
      for (const { dof } of supports) {
        vNext[dof] = ((gNext.get(dof) ?? uNext[dof]!) - (gNow.get(dof) ?? un[dof]!)) / dt;
        aNext[dof] = 0;
      }
      u.set(uNext);
      v.set(vNext);
      a.set(aNext);
      t += dt;
      accepted += 1;
      displacement.push(Float64Array.from(u));
      velocity.push(Float64Array.from(v));
      acceleration.push(Float64Array.from(a));
      times.push(t);
      dts.push(dt);
      iterationCounts.push(stepIterations);
      lastResidual = stepResidual;
      allConverged = allConverged && stepResidual <= solveTol;
      if (useAdaptive && stepIterations <= (withNonlinear ? newtonTarget : 8)) {
        dt = Math.min(maxDt, dt * growth);
      }
      continue;
    }

    // Rejected step: change Δt (which changes K_eff) and retry the same instant.
    if (useAdaptive && dt > minDt * 1.0000001) {
      rejections += 1;
      dt = Math.max(minDt, dt * shrink);
      cachedDt = -1;
      continue;
    }
    completed = false;
    break;
  }

  return {
    displacement,
    velocity,
    acceleration,
    time: times,
    dt: dts,
    iterations: iterationCounts,
    rejections,
    converged: completed && allConverged && lastResidual <= solveTol,
    residual: lastResidual,
  };
}

/**
 * Full HHT-α structural transient solver (linear or Newton-nonlinear).
 * K must be positive definite after the Dirichlet constraints are applied.
 */
export function solveStructuralTransientHHT(problem: StructuralTransientProblem): StructuralTransientResult {
  return integrate(problem, true);
}

/**
 * Linear shortcut: identical HHT-α recurrence with the elastic tangent K,
 * skipping the Newton residual evaluations. Any supplied nonlinear callback
 * is deliberately ignored.
 */
export function solveStructuralTransientLinear(problem: StructuralTransientProblem): StructuralTransientResult {
  return integrate({ ...problem, nonlinear: undefined }, false);
}
