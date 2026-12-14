import { describe, expect, it } from 'vitest';
import {
  alignGlobal,
  alignLocal,
  eValue,
  gapOpenings,
  linearGlobalScore,
  linearLocalScore,
  makeMatrix,
  matrixVersion,
  runSeqalignResearchBenchmarks,
  type GapModel,
} from '../packages/plugins/src/builtin/bio/seqalign/align';

const blosum = makeMatrix('BLOSUM62');
const nuc = makeMatrix('NUC.4.4');
const linear: GapModel = { open: -3, extend: -3 };

describe('bio-seqalign · research diagnostics', () => {
  it('passes the embedded research battery', () => {
    const checks = runSeqalignResearchBenchmarks();
    expect(checks.length).toBe(11);
    for (const c of checks) expect(c.pass, `${c.key}: relErr=${c.relErr}`).toBe(true);
  });

  it('computes Karlin–Altschul E-values with the published BLOSUM62 parameters', () => {
    expect(eValue(30, 100, 100)).toBeCloseTo(0.041 * 100 * 100 * Math.exp(-0.267 * 30), 12);
    expect(eValue(60, 100, 100)!).toBeLessThan(eValue(30, 100, 100)!);
    expect(eValue(-5, 100, 100)!).toBeGreaterThan(eValue(30, 100, 100)!);
    expect(eValue(30, 0, 100)).toBe(0);
    expect(eValue(30, 100, 100, null)).toBeNull();
  });

  it('documents a matrix version and refuses unpublished E-value parameters', () => {
    expect(matrixVersion('BLOSUM62')).toContain('BLOSUM62');
    expect(matrixVersion('NUC.4.4')).toContain('not published');
  });

  it('cross-checks affine alignment against an independent linear-gap DP', () => {
    for (const [a, b, matrix] of [
      ['ACGTACGTAC', 'ACGTAGTAC', nuc],
      ['MKTAYIAKQR', 'MKTAYIAQKR', blosum],
      ['AAAA', 'AAA', nuc],
    ] as const) {
      expect(alignGlobal(a, b, matrix, linear).score).toBe(linearGlobalScore(a, b, matrix, linear));
    }
    expect(alignLocal('TTTACGTGGG', 'CCCACGTGGG', nuc, linear).score).toBe(
      linearLocalScore('TTTACGTGGG', 'CCCACGTGGG', nuc, linear),
    );
  });

  it('counts contiguous gap runs rather than gap columns', () => {
    expect(gapOpenings('AC--GT', 'ACTTGT')).toBe(1);
    expect(gapOpenings('-A--B-', 'XAYZB-')).toBe(3);
    expect(gapOpenings('ACGT', 'ACGT')).toBe(0);
  });
});
