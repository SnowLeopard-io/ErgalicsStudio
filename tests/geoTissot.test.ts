import { describe, expect, it } from 'vitest';
import {
  distortionAt,
  projectEquirect,
  projectMercator,
  projectSinusoidal,
  projectionFn,
  runTissotBenchmarks,
  type ProjId,
} from '../packages/plugins/src/builtin/geo/tissot/kernel';

describe('geo-tissot · projections', () => {
  it('equirectangular is x=λ, y=φ in radians', () => {
    const [x, y] = projectEquirect(90, 45);
    expect(x).toBeCloseTo(Math.PI / 2, 12);
    expect(y).toBeCloseTo(Math.PI / 4, 12);
  });

  it('Mercator is conformal (equal scales at a point)', () => {
    const m = distortionAt(projectMercator, 20, 40)!;
    expect(m.flattening).toBeCloseTo(1, 6);
  });

  it('sinusoidal is equal-area', () => {
    const m = distortionAt(projectSinusoidal, 20, 40)!;
    expect(m.areaRatio).toBeCloseTo(1, 8);
  });

  it('orthographic hides the far hemisphere', () => {
    expect(projectionFn('orthographic')(180, 0)).toBeNull();
  });
});

describe('geo-tissot · distortion metrics', () => {
  it('reports the raw Jacobian determinant', () => {
    const m = distortionAt(projectEquirect, 0, 0)!;
    expect(m.jacobianDet).toBeCloseTo(1, 9);
    expect(m.areaRatio).toBeCloseTo(1, 9);
  });

  it('returns null near the pole', () => {
    expect(distortionAt(projectEquirect, 0, 89.99999)).toBeNull();
  });
});

describe('geo-tissot · validation benchmarks', () => {
  it('all seven benchmarks pass', () => {
    const out = runTissotBenchmarks();
    expect(out).toHaveLength(7);
    for (const b of out) expect(b.pass, `${b.id}: ${b.detail}`).toBe(true);
  });

  it('equal-area benchmarks cover four projections', () => {
    const ids = runTissotBenchmarks().filter((b) => b.id.startsWith('equal-area-')).map((b) => b.id);
    expect(ids).toHaveLength(4);
  });
});
