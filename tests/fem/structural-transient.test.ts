// ==========================================================================
// Structural transient HHT-α verification (solve/structuralTransient.ts).
//
//   - undamped SDOF free vibration tracks the analytic cos(ωt) solution;
//   - a 2-D structural assembly preserves rigid-body translation;
//   - cubic (quadratic-stiffness) internal force converges with a few Newton
//     iterations and approaches its linearized reference;
//   - adaptive stepping rejects a too-large step and still reaches tEnd;
//   - time-dependent Dirichlet supports are followed exactly.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import { CsrBuilder, type CsrMatrix } from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { rectStructuredMesh } from '@ergalics/sci-kernels/fem/mesh/domain';
import { assembleStructuralOperators } from '@ergalics/sci-kernels/fem/physics/dynamics';
import {
  solveStructuralTransientHHT,
  solveStructuralTransientLinear,
} from '@ergalics/sci-kernels/fem/solve/structuralTransient';

/** 1 × 1 CSR matrix. */
function scalarMatrix(value: number): CsrMatrix {
  const b = new CsrBuilder(1, 1);
  b.add(0, 0, value);
  return b.toCsr();
}

/** Identity CSR matrix. */
function identityMatrix(n: number): CsrMatrix {
  const b = new CsrBuilder(n, n);
  for (let i = 0; i < n; i += 1) b.add(i, i, 1);
  return b.toCsr();
}

const noLoad = (): Float64Array => new Float64Array(0);

/** Cubic internal force f(u) = k0·u + q·u³ with its consistent tangent. */
function cubicInternal(k0: number, q: number, u: number) {
  return {
    internalForce: Float64Array.of(k0 * u + q * u * u * u),
    tangent: scalarMatrix(k0 + 3 * q * u * u),
  };
}

describe('structural transient HHT-α', () => {
  it('SDOF spring-mass matches u(t) = cos(2t) at t = 5', () => {
    const result = solveStructuralTransientLinear({
      K: scalarMatrix(4),
      M: scalarMatrix(1),
      alpha: 0,
      dt: 0.002,
      steps: 2500,
      loadAt: noLoad,
      initialDisplacement: [1],
      initialVelocity: [0],
      cg: { tol: 1e-13, maxIter: 20 },
    });
    expect(result.displacement.length).toBe(2500);
    expect(result.time[result.time.length - 1]!).toBeCloseTo(5, 9);
    const error = Math.abs(result.displacement[result.displacement.length - 1]![0]! - Math.cos(10));
    expect(error).toBeLessThan(1e-4);
    expect(result.converged).toBe(true);
    expect(result.iterations.length).toBe(2500);

    // The nonlinear entry point with no nonlinear callback takes the same path.
    const viaHht = solveStructuralTransientHHT({
      K: scalarMatrix(4),
      M: scalarMatrix(1),
      alpha: 0,
      dt: 0.002,
      steps: 2500,
      loadAt: noLoad,
      initialDisplacement: [1],
      cg: { tol: 1e-13, maxIter: 20 },
    });
    expect(viaHht.converged).toBe(true);
    expect(Math.abs(viaHht.displacement[viaHht.displacement.length - 1]![0]! - Math.cos(10))).toBeLessThan(1e-4);
  });

  it('preserves rigid-body translation of a 2-D assembled structure', () => {
    const mesh = rectStructuredMesh(1, 1, 3, 3);
    const dt = 0.02;
    const steps = 50;
    const { K, M, C } = assembleStructuralOperators({
      mesh,
      E: 1000,
      nu: 0.3,
      density: 2,
      state: 'plane-stress',
      dt,
      steps,
    });
    const n = mesh.nodes.length / 2;
    const v0 = 0.75;
    const vInit = new Float64Array(2 * n);
    for (let i = 0; i < n; i += 1) vInit[2 * i] = v0;

    const result = solveStructuralTransientLinear({
      K,
      M,
      C: C ?? undefined,
      alpha: 0,
      dt,
      steps,
      loadAt: noLoad,
      initialVelocity: vInit,
      cg: { tol: 1e-13, maxIter: 5000 },
    });
    expect(result.converged).toBe(true);
    expect(result.displacement.length).toBe(steps);

    let maxErr = 0;
    let strainEnergy = 0;
    const uEnd = result.displacement[result.displacement.length - 1]!;
    for (let i = 0; i < n; i += 1) {
      maxErr = Math.max(
        maxErr,
        Math.abs(uEnd[2 * i]! - v0 * steps * dt),
        Math.abs(uEnd[2 * i + 1]!),
        Math.abs(result.velocity[result.velocity.length - 1]![2 * i]! - v0),
        Math.abs(result.acceleration[result.acceleration.length - 1]![2 * i]!),
      );
    }
    for (let row = 0; row < K.rows; row += 1) {
      let ku = 0;
      for (let k = K.rowPtr[row]!; k < K.rowPtr[row + 1]!; k += 1) {
        ku += K.values[k]! * uEnd[K.colIdx[k]!]!;
      }
      strainEnergy += ku * uEnd[row]!;
    }
    expect(maxErr).toBeLessThan(1e-6);
    expect(Math.abs(strainEnergy)).toBeLessThan(1e-8);
  });

  it('quartic-potential (quadratic-stiffness) system converges in <= 10 Newton iterations', () => {
    const k0 = 4;
    const q = 0.05;
    const nonlinear = (u: Float64Array): ReturnType<typeof cubicInternal> =>
      cubicInternal(k0, q, u[0]!);
    const result = solveStructuralTransientHHT({
      K: scalarMatrix(k0),
      M: scalarMatrix(1),
      alpha: 0,
      dt: 0.005,
      steps: 200,
      loadAt: noLoad,
      initialDisplacement: [1],
      nonlinear: (u) => nonlinear(u),
      adaptive: { enabled: false },
      cg: { tol: 1e-13, maxIter: 20 },
    });
    const linear = solveStructuralTransientLinear({
      K: scalarMatrix(k0),
      M: scalarMatrix(1),
      alpha: 0,
      dt: 0.005,
      steps: 200,
      loadAt: noLoad,
      initialDisplacement: [1],
      cg: { tol: 1e-13, maxIter: 20 },
    });
    expect(result.converged).toBe(true);
    expect(Math.max(...result.iterations)).toBeLessThanOrEqual(10);
    expect(Math.min(...result.iterations)).toBeGreaterThanOrEqual(2);
    // Small q: the nonlinear trajectory stays close to the linearized (q=0) one.
    const uNl = result.displacement[result.displacement.length - 1]![0]!;
    const uLin = linear.displacement[linear.displacement.length - 1]![0]!;
    expect(Math.abs(uLin - Math.cos(2))).toBeLessThan(1e-3);
    expect(Math.abs(uNl - uLin)).toBeLessThan(0.05);
    expect(Math.abs(uNl - Math.cos(2))).toBeLessThan(0.05);
  });

  it('strong cubic equilibrium is reached with a heavy damper', () => {
    const k0 = 4;
    const q = 0.5;
    const result = solveStructuralTransientHHT({
      K: scalarMatrix(k0),
      M: scalarMatrix(1),
      C: scalarMatrix(6),
      dt: 0.01,
      steps: 1000,
      loadAt: () => Float64Array.of(1),
      nonlinear: (u) => cubicInternal(k0, q, u[0]!),
      cg: { tol: 1e-13, maxIter: 20 },
    });
    expect(result.converged).toBe(true);
    expect(Math.max(...result.iterations)).toBeLessThanOrEqual(10);
    const uEnd = result.displacement[result.displacement.length - 1]![0]!;
    expect(Math.abs(k0 * uEnd + q * uEnd ** 3 - 1)).toBeLessThan(0.02);
    expect(uEnd).toBeGreaterThan(0.2);
    expect(uEnd).toBeLessThan(0.25); // linearized reference u = 1/k0 = 0.25
  });

  it('adaptive stepping rejects large steps and still reaches tEnd', () => {
    const k0 = 1;
    const q = 10;
    const result = solveStructuralTransientHHT({
      K: scalarMatrix(k0),
      M: scalarMatrix(1),
      alpha: 0,
      dt: 0.5,
      tEnd: 2,
      loadAt: noLoad,
      initialDisplacement: [1.5],
      nonlinear: (u) => cubicInternal(k0, q, u[0]!),
      adaptive: {
        enabled: true,
        tolerance: 1e-8,
        maxNewtonIterations: 3,
        growth: 1.5,
        shrink: 0.5,
        minDt: 0.001,
        maxDt: 0.5,
      },
      cg: { tol: 1e-13, maxIter: 20 },
    });
    expect(result.rejections).toBeGreaterThan(0);
    expect(result.displacement.length).toBeGreaterThan(0);
    expect(result.time[result.time.length - 1]!).toBeCloseTo(2, 8);
    expect(result.converged).toBe(true);
    expect(result.displacement.every((u) => u.every(Number.isFinite))).toBe(true);
  });

  it('follows a linearly varying Dirichlet support exactly', () => {
    const kb = new CsrBuilder(2, 2);
    kb.add(0, 0, 2);
    kb.add(0, 1, -1);
    kb.add(1, 0, -1);
    kb.add(1, 1, 1);
    const dt = 0.01;
    const steps = 100;
    const result = solveStructuralTransientHHT({
      K: kb.toCsr(),
      M: identityMatrix(2),
      alpha: 0,
      dt,
      steps,
      loadAt: noLoad,
      dirichlet: (t) => [{ dof: 0, value: 0.1 * t }],
      cg: { tol: 1e-13, maxIter: 20 },
    });
    expect(result.converged).toBe(true);
    expect(result.displacement.length).toBe(steps);
    let maxSupportError = 0;
    for (let i = 0; i < result.displacement.length; i += 1) {
      maxSupportError = Math.max(
        maxSupportError,
        Math.abs(result.displacement[i]![0]! - 0.1 * result.time[i]!),
      );
    }
    expect(maxSupportError).toBeLessThan(1e-10);
    const uEnd = result.displacement[result.displacement.length - 1]!;
    expect(uEnd[0]).toBeCloseTo(0.1, 12);
    expect(Number.isFinite(uEnd[1]!)).toBe(true);
    expect(Math.abs(uEnd[1]! - 0.1)).toBeLessThan(0.2);
  });
});
