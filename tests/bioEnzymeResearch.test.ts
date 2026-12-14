import { describe, expect, it } from 'vitest';
import {
  DEFAULT_S_SUBSTRATES,
  fitMichaelisMenten,
  fitMichaelisMentenWeighted,
  hillRate,
  lineweaverBurkAgreement,
  residualDiagnostics,
  runEnzymeResearchBenchmarks,
  synthesizeRates,
} from '../packages/plugins/src/builtin/bio/enzyme/kinetics';

const truth = { vmax: 100, km: 5, inhibitor: 0, ki: 10, mode: 'none' as const };

describe('bio-enzyme · research diagnostics', () => {
  it('passes the embedded research battery', () => {
    const checks = runEnzymeResearchBenchmarks();
    expect(checks.length).toBe(10);
    for (const c of checks) {
      expect(c.pass, `${c.key}: ${c.label} (relErr=${c.relErr})`).toBe(true);
    }
  });

  it('is reproducible for a fixed seed', () => {
    expect(runEnzymeResearchBenchmarks(123)).toEqual(runEnzymeResearchBenchmarks(123));
  });

  it('LB and nonlinear fits agree on noise-free data but diverge under noise', () => {
    const clean = lineweaverBurkAgreement(synthesizeRates(truth, DEFAULT_S_SUBSTRATES, 0, 7));
    const noisy = lineweaverBurkAgreement(synthesizeRates(truth, DEFAULT_S_SUBSTRATES, 0.2, 7));
    expect(clean).not.toBeNull();
    expect(clean!.relErrVmax).toBeLessThan(1e-6);
    expect(clean!.relErrKm).toBeLessThan(1e-6);
    expect(noisy!.relErrKm).toBeGreaterThan(clean!.relErrKm);
  });

  it('weighted and unweighted fits recover the same clean data', () => {
    const clean = synthesizeRates(truth, DEFAULT_S_SUBSTRATES, 0, 11);
    for (const mode of ['none', '1/y', '1/y2'] as const) {
      const fit = fitMichaelisMentenWeighted(clean, mode)!;
      expect(Math.abs(fit.vmax - truth.vmax) / truth.vmax).toBeLessThan(1e-6);
      expect(Math.abs(fit.km - truth.km) / truth.km).toBeLessThan(1e-6);
    }
    expect(fitMichaelisMentenWeighted(clean, 'none')).toEqual(fitMichaelisMenten(clean));
  });

  it('reports residual diagnostics with the expected weighting semantics', () => {
    const data = synthesizeRates(truth, DEFAULT_S_SUBSTRATES, 0.1, 5);
    const fit = fitMichaelisMenten(data)!;
    const plain = residualDiagnostics(data, fit.vmax, fit.km, 'none');
    const relative = residualDiagnostics(data, fit.vmax, fit.km, '1/y2');
    expect(plain.n).toBe(data.length);
    expect(plain.rmse).toBeGreaterThan(0);
    expect(relative.weightedSse).toBeLessThan(plain.weightedSse * 10);
    expect(residualDiagnostics([], 1, 1).n).toBe(0);
  });

  it('Hill law halves at K and cannot exceed Vmax', () => {
    expect(hillRate(120, 8, 2, 8)).toBeCloseTo(60, 12);
    expect(hillRate(120, 8, 1, 1e9)).toBeLessThanOrEqual(120);
    expect(hillRate(120, 8, 3, 0)).toBe(0);
  });
});
