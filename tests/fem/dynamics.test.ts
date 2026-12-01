// ==========================================================================
// FEM core — Newmark-β structural dynamics verification.
//
// Analytic references:
//   - undamped SDOF free vibration: u(t) = u₀cos(ωt) + (v₀/ω)sin(ωt);
//   - damped SDOF: amplitude decays as e^(−ζωt);
//   - rigid-body translation must be reproduced exactly (zero strain energy).
// ==========================================================================

import { describe, expect, it } from 'vitest';
import { CsrBuilder } from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { newmarkSolve } from '@ergalics/sci-kernels/fem/solve/newmark';
import { rectStructuredMesh } from '@ergalics/sci-kernels/fem/mesh/domain';
import { solveStructuralDynamics } from '@ergalics/sci-kernels/fem/physics/dynamics';

function scalarMatrix(value: number): ReturnType<CsrBuilder['toCsr']> {
  const b = new CsrBuilder(1, 1);
  b.add(0, 0, value);
  return b.toCsr();
}

describe('fem dynamics: Newmark-β SDOF', () => {
  it('undamped free vibration matches u(t) = cos(ωt) (amplitude & period < 1%)', () => {
    const m = 2;
    const k = 8; // ω = 2
    const omega = Math.sqrt(k / m);
    const period = (2 * Math.PI) / omega;
    const dt = period / 40;
    const steps = 400;
    const samples: { t: number; u: number }[] = [];
    const r = newmarkSolve(scalarMatrix(m), null, scalarMatrix(k), {
      dt,
      steps,
      initialDisplacement: [1],
      initialVelocity: [0],
      cg: { tol: 1e-12, maxIter: 100 },
      onStep: (u, _v, _a, t) => samples.push({ t, u: u[0]! }),
    });
    expect(r.iterations).toBeGreaterThan(0);

    // Amplitude: max |u| over the first period must be ≈ 1.
    const firstPeriod = samples.filter((s) => s.t <= period + 1e-12);
    const amplitude = Math.max(...firstPeriod.map((s) => Math.abs(s.u)));
    expect(Math.abs(amplitude - 1)).toBeLessThan(0.01);

    // Period: average spacing of upward zero crossings over the window.
    const crossings: number[] = [];
    for (let i = 1; i < samples.length; i += 1) {
      const a = samples[i - 1]!;
      const b = samples[i]!;
      if (a.u <= 0 && b.u > 0) {
        const frac = -a.u / (b.u - a.u);
        crossings.push(a.t + frac * (b.t - a.t));
      }
    }
    expect(crossings.length).toBeGreaterThanOrEqual(3);
    const measured = (crossings[crossings.length - 1]! - crossings[0]!) / (crossings.length - 1);
    expect(Math.abs(measured - period) / period).toBeLessThan(0.01);
  });

  it('damped SDOF decays like e^(−ζωt)', () => {
    const m = 1;
    const k = 4; // ω = 2
    const omega = Math.sqrt(k / m);
    const zeta = 0.05;
    const c = 2 * zeta * omega * m;
    const cb = new CsrBuilder(1, 1);
    cb.add(0, 0, c);
    const period = (2 * Math.PI) / omega;
    const dt = period / 60;
    const samples: { t: number; u: number }[] = [];
    newmarkSolve(scalarMatrix(m), cb.toCsr(), scalarMatrix(k), {
      dt,
      steps: 600,
      initialDisplacement: [1],
      initialVelocity: [0],
      cg: { tol: 1e-12, maxIter: 100 },
      onStep: (u, _v, _a, t) => samples.push({ t, u: u[0]! }),
    });
    // At whole periods cos(ωt) = 1, so u ≈ e^(−ζωt).
    let maxErr = 0;
    for (let nPeriod = 1; nPeriod <= 5; nPeriod += 1) {
      const targetT = nPeriod * period;
      // Nearest sample to the period.
      const sample = samples.reduce((best, s) =>
        Math.abs(s.t - targetT) < Math.abs(best.t - targetT) ? s : best,
      );
      const exact = Math.exp(-zeta * omega * sample.t);
      maxErr = Math.max(maxErr, Math.abs(sample.u - exact));
    }
    expect(maxErr).toBeLessThan(0.01);
  });
});

describe('fem dynamics: rigid-body translation (2-D solid)', () => {
  it('uniform initial velocity is preserved exactly (no strain energy)', () => {
    const mesh = rectStructuredMesh(1, 1, 3, 3);
    const v0 = 0.75;
    const dt = 0.02;
    const steps = 50;
    const r = solveStructuralDynamics({
      mesh,
      E: 1000,
      nu: 0.3,
      density: 2,
      state: 'plane-stress',
      dt,
      steps,
      initialVelocity: () => [v0, 0],
      cg: { tol: 1e-12, maxIter: 2000 },
    });
    const n = mesh.nodes.length / 2;
    let maxErr = 0;
    for (let i = 0; i < n; i += 1) {
      // Displacement = v0·t, velocity stays v0, acceleration ~ 0.
      maxErr = Math.max(
        maxErr,
        Math.abs(r.displacement[2 * i]! - v0 * steps * dt),
        Math.abs(r.velocity[2 * i]! - v0),
        Math.abs(r.displacement[2 * i + 1]!),
        Math.abs(r.acceleration[2 * i]!),
      );
    }
    expect(maxErr).toBeLessThan(1e-6);
  });
});
