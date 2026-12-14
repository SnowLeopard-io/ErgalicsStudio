import { describe, expect, it } from 'vitest';
import {
  nistVectorChecks,
  timingDiagnostics,
  timingProfiles,
} from '../packages/plugins/src/builtin/cs/crypto/kernel';

describe('cs-crypto · NIST vectors', () => {
  it('all FIPS 180-4 / 197 / RSA vectors match exactly', () => {
    const rows = nistVectorChecks();
    expect(rows).toHaveLength(5);
    for (const r of rows) expect(r.passed, `${r.algorithm}/${r.label}: ${r.measured}`).toBe(true);
  });

  it('the empty-string SHA-256 vector is the published digest', () => {
    const row = nistVectorChecks().find((r) => r.label === 'empty')!;
    expect(row.measured).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});

describe('cs-crypto · timing side-channel diagnostic', () => {
  it('flags a periodic leakage profile and accepts a stable one', () => {
    const [stable, leaky] = timingProfiles();
    const rows = timingDiagnostics([stable, leaky]);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.passed).toBe(true);
    expect(rows[1]!.passed).toBe(false);
    expect(rows[1]!.coefficientOfVariation).toBeGreaterThan(rows[0]!.coefficientOfVariation);
  });

  it('uses only reproducible synthetic timelines', () => {
    expect(timingProfiles()).toEqual(timingProfiles());
    expect(timingDiagnostics(timingProfiles())).toEqual(timingDiagnostics(timingProfiles()));
  });

  it('handles an empty timeline without throwing', () => {
    const row = timingDiagnostics([[]])[0]!;
    expect(row.passed).toBe(false);
    expect(Number.isFinite(row.meanMs)).toBe(false);
  });
});
