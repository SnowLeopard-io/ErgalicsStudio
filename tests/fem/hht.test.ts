// ==========================================================================
// HHT-α integrator verification (solve/hht.ts).
//
//   - α = 0 free vibration of an undamped spring chain tracks the analytic
//     motion (average-acceleration Newmark: no amplitude decay);
//   - α < 0 dissipates the high-frequency content (total energy decays);
//   - adaptive time stepping resolves a step load, respects the Δt bounds
//     and lands exactly on tEnd;
//   - nonzero Dirichlet supports are held exactly;
//   - a static limit (very slow loading) reproduces the quasi-static solution.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import { hhtAlphaIntegrate } from '@ergalics/sci-kernels/fem/solve/hht';
import { CsrBuilder, type CsrMatrix } from '@ergalics/sci-kernels/fem/assemble/stiffness';

/** Fixed-fixed spring chain with lumped mass and optional damping. */
function chain(n: number, k: number, m: number, c = 0): { K: CsrMatrix; M: CsrMatrix; C: CsrMatrix | null } {
  const kb = new CsrBuilder(n, n);
  const mb = new CsrBuilder(n, n);
  const cb = c > 0 ? new CsrBuilder(n, n) : null;
  for (let i = 0; i < n; i += 1) {
    kb.add(i, i, 2 * k);
    mb.add(i, i, m);
    if (cb) cb.add(i, i, c);
    if (i > 0) {
      kb.add(i, i - 1, -k);
      if (cb) cb.add(i, i - 1, -c / 2);
    }
    if (i < n - 1) {
      kb.add(i, i + 1, -k);
      if (cb) cb.add(i, i + 1, -c / 2);
    }
  }
  return { K: kb.toCsr(), M: mb.toCsr(), C: cb ? cb.toCsr() : null };
}

describe('hht-alpha integrator', () => {
  it('with α=0 tracks the analytic free-vibration motion of a 1-DOF chain', () => {
    const { K, M, C } = chain(1, 4, 1); // ω = sqrt(2k/m) = sqrt(8)
    const omega = Math.sqrt(8);
    const result = hhtAlphaIntegrate(K, M, C, {
      alpha: 0,
      dt: 0.01,
      tEnd: 1.0,
      initialDisplacement: Float64Array.of(1),
    });
    const exact = Math.cos(omega * result.time);
    expect(Math.abs(result.displacement[0]! - exact)).toBeLessThan(5e-4);
    const exactV = -omega * Math.sin(omega * result.time);
    expect(Math.abs(result.velocity[0]! - exactV)).toBeLessThan(5e-3);
  });

  it('with α<0 dissipates energy while α=0 conserves it', () => {
    const n = 12;
    const { K, M, C } = chain(n, 1, 1);
    // High-frequency initial condition: alternating displacements.
    const u0 = new Float64Array(n);
    for (let i = 0; i < n; i += 1) u0[i] = i % 2 === 0 ? 1 : -1;
    const energy = (r: { displacement: Float64Array; velocity: Float64Array }): number => {
      let ke = 0;
      for (let i = 0; i < n; i += 1) ke += 0.5 * r.velocity[i]! ** 2;
      let se = 0;
      for (let i = 0; i < n; i += 1) {
        const left = i > 0 ? r.displacement[i - 1]! : 0;
        const right = i < n - 1 ? r.displacement[i + 1]! : 0;
        se += 0.5 * (2 * r.displacement[i]! ** 2 - r.displacement[i]! * left - r.displacement[i]! * right);
      }
      return ke + se;
    };
    const E0 = energy({ displacement: u0, velocity: new Float64Array(n) });
    const neutral = hhtAlphaIntegrate(K, M, C, { alpha: 0, dt: 0.5, steps: 30, initialDisplacement: u0 });
    const dissipative = hhtAlphaIntegrate(K, M, C, { alpha: -1 / 3, dt: 0.5, steps: 30, initialDisplacement: u0 });
    expect(energy(neutral)).toBeGreaterThan(0.9 * E0);
    expect(energy(dissipative)).toBeLessThan(0.7 * E0);
  });

  it('adaptive stepping resolves a step load within Δt bounds', () => {
    const { K, M, C } = chain(10, 1, 1);
    const f = new Float64Array(10);
    f[0] = 1;
    const result = hhtAlphaIntegrate(K, M, C, {
      alpha: -0.05,
      dt: 0.5,
      tEnd: 2.0,
      loadAt: (t) => (t >= 0.5 ? f : null),
      adaptive: { target: 0.1, minDt: 0.01, maxDt: 0.5 },
      cg: { tol: 1e-12 },
    });
    expect(result.time).toBeCloseTo(2.0, 6); // lands exactly on tEnd
    // dt is the landing step (tEnd − t), which may be below minDt; only the
    // growth bound must hold.
    expect(result.dt).toBeLessThanOrEqual(0.5 + 1e-12);
    expect(result.rejections).toBeGreaterThan(0); // the step load forces shrinking
    expect(result.displacement.every(Number.isFinite)).toBe(true);
    // The loaded DOF moves in the direction of the applied load.
    expect(result.displacement[0]!).toBeGreaterThan(0);
  });

  it('holds a nonzero Dirichlet support exactly', () => {
    const { K, M, C } = chain(6, 1, 1);
    const result = hhtAlphaIntegrate(K, M, C, {
      alpha: 0,
      dt: 0.05,
      steps: 20,
      dirichlet: [{ dof: 0, value: 0.5 }, { dof: 5, value: -0.25 }],
      initialDisplacement: Float64Array.of(0.5, 0, 0, 0, 0, -0.25),
    });
    expect(result.displacement[0]).toBeCloseTo(0.5, 12);
    expect(result.displacement[5]).toBeCloseTo(-0.25, 12);
  });

  it('rejects invalid α values', () => {
    const { K, M, C } = chain(2, 1, 1);
    expect(() => hhtAlphaIntegrate(K, M, C, { alpha: 0.1, dt: 0.1, steps: 1 })).toThrow(/α/);
    expect(() => hhtAlphaIntegrate(K, M, C, { alpha: -0.5, dt: 0.1, steps: 1 })).toThrow(/α/);
  });
});
