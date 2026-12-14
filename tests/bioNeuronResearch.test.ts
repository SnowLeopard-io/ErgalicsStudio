import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HH_PARAMS,
  DEFAULT_STIM,
  REST_V,
  actionPotentialAmplitude,
  dtStability,
  hhDiagnostics,
  runHhResearchBenchmarks,
  simulateHH,
  thresholdCurrent,
} from '../packages/plugins/src/builtin/bio/neuron/kernel';

describe('bio-neuron · research diagnostics', () => {
  it('passes the embedded research battery', () => {
    const checks = runHhResearchBenchmarks();
    expect(checks.length).toBe(5);
    for (const c of checks) expect(c.pass, `${c.key}: relErr=${c.relErr}`).toBe(true);
  });

  it('finds a rheobase between the known sub- and suprathreshold pulses', () => {
    const rheo = thresholdCurrent(DEFAULT_HH_PARAMS, { resolution: 0.1 });
    expect(Number.isFinite(rheo)).toBe(true);
    expect(rheo).toBeGreaterThan(2);
    expect(rheo).toBeLessThan(10);
    // The returned value is the first firing current in the bisection bracket.
    expect(
      simulateHH(DEFAULT_HH_PARAMS, { hold: rheo, pulseAmp: 0, pulseStart: 0, pulseDur: 0 }, 200).v.some((v) => v >= 0),
    ).toBe(true);
  });

  it('measures action-potential amplitude above the −65 mV baseline', () => {
    const s = simulateHH(DEFAULT_HH_PARAMS, DEFAULT_STIM, 40, 0.01);
    const amp = actionPotentialAmplitude(s.v);
    expect(amp).toBeGreaterThan(90);
    expect(amp + REST_V).toBeGreaterThan(20);
    expect(amp + REST_V).toBeLessThan(60);
  });

  it('reports timestep convergence and a coherent diagnostics record', () => {
    const stab = dtStability(DEFAULT_HH_PARAMS, DEFAULT_STIM, 40);
    expect(stab.pass).toBe(true);
    expect(stab.dts).toEqual([0.01, 0.02, 0.05]);
    expect(stab.spikeCounts.every((n) => n === stab.spikeCounts[0])).toBe(true);
    const diag = hhDiagnostics(DEFAULT_HH_PARAMS, DEFAULT_STIM, 60);
    expect(diag.spikeCount).toBe(1);
    expect(diag.firingRate).toBeCloseTo(1 / 0.06, 6);
    expect(diag.apAmplitude).toBeGreaterThan(90);
    expect(diag.stability.pass).toBe(true);
  });
});
