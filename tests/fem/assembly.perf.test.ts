// ==========================================================================
// Assembly performance smoke benchmark (not an assertion-heavy perf gate —
// records wall time so regressions show up in CI logs).
// ==========================================================================

import { describe, it } from 'vitest';
import { assembleP1Stiffness } from '@ergalics/sci-kernels/fem/assemble/stiffness';
import { rectStructuredMesh } from '@ergalics/sci-kernels/fem/mesh/domain';

describe('assembly performance', () => {
  it('80k-element stiffness assembly wall time', () => {
    const mesh = rectStructuredMesh(1, 1, 200, 200); // 40401 nodes / 80000 tri3
    assembleP1Stiffness(mesh, 1); // warmup
    const t0 = performance.now();
    for (let i = 0; i < 3; i += 1) assembleP1Stiffness(mesh, 1);
    const elapsed = performance.now() - t0;
    // eslint-disable-next-line no-console
    console.log(`[bench] 80k-element stiffness assembly x3: ${elapsed.toFixed(1)} ms`);
  }, 120000);
});
