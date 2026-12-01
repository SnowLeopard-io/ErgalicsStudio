// ==========================================================================
// FEM core — generic Newton–Raphson driver for nonlinear FE systems.
//
// The caller provides a residual/tangent evaluator at a given displacement
// state and load factor:
//
//   evaluate(u, λ) → { residual = f_int(u) − λ·f_ext, tangent = ∂f_int/∂u }
//
// The driver ramps λ from 0 to 1 over `loadSteps` increments and, at every
// increment, iterates
//
//   J(u)·Δu = −R(u),   u ← u + Δu
//
// until the relative residual ‖R‖ / ‖R₀‖ falls below `tol`. Dirichlet DOFs are
// held by elimination (unit diagonal, zero increment). A stateful material
// may return a `commit` callback that is only invoked once the increment has
// converged — Newton's intermediate trial states are never persisted.
// ==========================================================================

import { CsrMatrix } from '../assemble/stiffness';
import { CgOptions, conjugateGradient } from './cg';
import { DofValue, eliminateDirichletMatrix } from '../bc/dirichlet';

export interface NewtonEvaluation {
  /** Residual R(u, λ) (length ndof). */
  residual: Float64Array;
  /** Tangent ∂R/∂u (ndof × ndof). */
  tangent: CsrMatrix;
  /** Persist the converged material state (called once per load increment). */
  commit?: () => void;
}

export interface NewtonOptions {
  /** Number of load increments (default 1). */
  loadSteps?: number;
  /** Initial displacement guess (default zero). */
  initial?: ArrayLike<number>;
  /** Dirichlet DOFs held at fixed values. */
  dirichlet?: DofValue[];
  /** Relative residual tolerance (default 1e-9). */
  tol?: number;
  /** Newton iteration cap per increment (default 50). */
  maxIter?: number;
  /** CG options for the tangent solve. */
  cg?: CgOptions;
  /** Called after each converged increment. */
  onIncrement?: (u: Float64Array, lambda: number, iterations: number) => void;
}

export interface NewtonResult {
  /** Displacement at the final load factor. */
  displacement: Float64Array;
  /** Newton iterations spent (all increments). */
  iterations: number;
  /** Final relative residual. */
  residual: number;
  converged: boolean;
  /** Per-increment iteration counts. */
  incrementIterations: number[];
}

/**
 * Run a load-stepped Newton–Raphson solve. Throws when an increment fails to
 * converge within `maxIter` (returning a plausible but non-equilibrium field
 * would be worse than a hard failure).
 */
export function newtonSolve(
  ndof: number,
  evaluate: (u: Float64Array, lambda: number) => NewtonEvaluation,
  options: NewtonOptions = {},
): NewtonResult {
  const loadSteps = Math.max(1, options.loadSteps ?? 1);
  const tol = options.tol ?? 1e-9;
  const maxIter = options.maxIter ?? 50;
  const dofs = options.dirichlet ?? [];
  const constrained = new Set(dofs.map((d) => d.dof));
  const u = new Float64Array(ndof);
  if (options.initial) {
    for (let i = 0; i < ndof; i += 1) u[i] = options.initial[i] ?? 0;
  }
  for (const { dof, value } of dofs) u[dof] = value;

  let iterations = 0;
  let residual = 0;
  const incrementIterations: number[] = [];

  for (let step = 1; step <= loadSteps; step += 1) {
    const lambda = step / loadSteps;
    let stepConverged = false;
    let stepIterations = 0;
    let refNorm = 0;
    for (let iter = 0; iter < maxIter; iter += 1) {
      const { residual: R, tangent, commit } = evaluate(u, lambda);
      // Tangent-side elimination (zero constrained rows/columns, unit diag).
      eliminateDirichletMatrix(tangent, dofs);
      // Free-DOF residual norm; constrained residuals are not equilibrium
      // equations and must not drive the convergence test.
      let rn = 0;
      for (let i = 0; i < ndof; i += 1) {
        if (constrained.has(i)) continue;
        rn += R[i]! * R[i]!;
      }
      rn = Math.sqrt(rn);
      if (iter === 0) refNorm = Math.max(rn, 1);
      residual = rn / refNorm;
      stepIterations += 1;
      iterations += 1;
      if (residual <= tol) {
        commit?.();
        stepConverged = true;
        break;
      }
      // Solve J·Δu = −R with a zero RHS on constrained rows.
      const rhs = new Float64Array(ndof);
      for (let i = 0; i < ndof; i += 1) rhs[i] = constrained.has(i) ? 0 : -R[i]!;
      const solved = conjugateGradient(tangent, rhs, options.cg);
      if (!solved.converged) {
        throw new Error(
          `fem: Newton tangent solve failed at load step ${step}/${loadSteps}, iteration ${iter + 1} ` +
            `(residual ${solved.residual})`,
        );
      }
      for (let i = 0; i < ndof; i += 1) {
        if (!constrained.has(i)) u[i] = u[i]! + solved.solution[i]!;
      }
    }
    incrementIterations.push(stepIterations);
    if (!stepConverged) {
      throw new Error(
        `fem: Newton did not converge after ${maxIter} iterations at load step ${step}/${loadSteps} ` +
          `(relative residual ${residual})`,
      );
    }
    options.onIncrement?.(u, lambda, stepIterations);
  }

  return {
    displacement: u,
    iterations,
    residual,
    converged: true,
    incrementIterations,
  };
}
