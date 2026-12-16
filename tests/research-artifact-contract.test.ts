import { describe, expect, it } from 'vitest';
import {
  ARTIFACT_KINDS,
  checkArtifactCompatibility,
  isArtifactKind,
  payloadOf,
  type ArtifactColumnRole,
  type ResearchArtifact,
} from '@ergalics/plugin-sdk/types';

function tableArtifact(
  id: string,
  columns: Array<{ name: string; role: ArtifactColumnRole }>,
  rows: number[][],
): ResearchArtifact {
  return {
    id,
    kind: 'table',
    payload: { kind: 'table', data: { header: columns.map((c) => c.name), rows, columns } },
    provenance: { producerId: 'test.producer' },
  };
}

describe('research artifact contract', () => {
  it('publishes a stable, unique list of artifact kinds', () => {
    expect(new Set(ARTIFACT_KINDS).size).toBe(ARTIFACT_KINDS.length);
    expect(ARTIFACT_KINDS).toContain('table');
    expect(ARTIFACT_KINDS).toContain('model');
    expect(ARTIFACT_KINDS).toContain('diagnostics');
    expect(isArtifactKind('table')).toBe(true);
    expect(isArtifactKind('nonsense')).toBe(false);
  });

  it('keeps the original coarse kinds valid for compatibility', () => {
    for (const kind of ['csv', 'mesh', 'field', 'figure', 'result'] as const) {
      expect(isArtifactKind(kind)).toBe(true);
    }
  });

  it('payloadOf narrows by kind and returns undefined on mismatch', () => {
    const artifact = tableArtifact('a1', [{ name: 'x', role: 'x' }], [[1], [2]]);
    const table = payloadOf(artifact, 'table');
    expect(table?.rows).toHaveLength(2);
    expect(payloadOf(artifact, 'model')).toBeUndefined();
  });

  it('a consumer with no requirement accepts a matching kind', () => {
    const artifact = tableArtifact('a1', [{ name: 'x', role: 'x' }], [[1], [2]]);
    const result = checkArtifactCompatibility(artifact, { kinds: ['table'] });
    expect(result.compatible).toBe(true);
    expect(result.reasons).toHaveLength(0);
  });

  it('a kind mismatch is explained, not silently dropped', () => {
    const artifact = tableArtifact('a1', [{ name: 'x', role: 'x' }], [[1], [2]]);
    const result = checkArtifactCompatibility(artifact, { kinds: ['model'] });
    expect(result.compatible).toBe(false);
    expect(result.reasons[0]?.en).toContain('model');
    expect(result.reasons[0]?.zh).toContain('model');
  });

  it('a missing column role is reported per role', () => {
    const artifact = tableArtifact('a1', [{ name: 'v', role: 'value' }], [[1], [2]]);
    const result = checkArtifactCompatibility(artifact, {
      kinds: ['table'],
      requiredRoles: ['x', 'y'],
    });
    expect(result.compatible).toBe(false);
    expect(result.missingRoles).toEqual(['x', 'y']);
    expect(result.reasons[0]?.en).toContain('x, y');
  });

  it('a minimum row count is enforced against a table payload', () => {
    const artifact = tableArtifact('a1', [{ name: 'x', role: 'x' }], [[1], [2]]);
    const result = checkArtifactCompatibility(artifact, { kinds: ['table'], minRows: 10 });
    expect(result.compatible).toBe(false);
    expect(result.reasons[0]?.en).toContain('10 rows');
  });

  it('carries provenance for reproducibility', () => {
    const artifact: ResearchArtifact = {
      id: 'a1',
      kind: 'series',
      payload: { kind: 'series', data: { series: [] } },
      provenance: {
        producerId: 'example.stats-regression',
        producerLabel: { en: 'Regression', zh: '回归' },
        dataHash: 'abc123',
        seed: 42,
        params: { alpha: 0.05 },
      },
    };
    expect(artifact.provenance.seed).toBe(42);
    expect(artifact.provenance.params?.alpha).toBe(0.05);
  });
});
