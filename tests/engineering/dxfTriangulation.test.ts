import { describe, expect, it } from 'vitest';
import { industrialExampleById } from '../../apps/studio/src/core/engineering/examples';
import { parseDxf } from '../../apps/studio/src/core/engineering/geometry';
import type { EngineeringMesh } from '../../apps/studio/src/core/engineering/types';

/** The multi-layer bracket: fillet outline + 3 round holes + 2 slots. */
function bracketMesh(): EngineeringMesh {
  return industrialExampleById('industrial-dxf-bracket')!.build().mesh;
}

describe('DXF surface triangulation (V2.4 grid viewer)', () => {
  const mesh = bracketMesh();
  const tri = mesh.elements.filter((e) => e.type === 'tri3');

  it('produces a surface mesh that covers the plate', () => {
    // The plate outline is ~1.44 m² minus holes/slots ≈ 1.26 m². A broken
    // ear-clip left only ~0.12 m²; earcut must recover essentially all of it.
    let area = 0;
    for (const e of tri) {
      const a = mesh.nodes[e.nodes[0]!]!, b = mesh.nodes[e.nodes[1]!]!, c = mesh.nodes[e.nodes[2]!]!;
      area += Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
    }
    expect(tri.length).toBeGreaterThan(150);
    expect(area).toBeGreaterThan(1.1);
    expect(area).toBeLessThan(1.5);
  });

  it('does not fill the round holes', () => {
    const holes = [[0.35, 0.45, 0.09], [0.75, 0.45, 0.09], [1.15, 0.45, 0.09]] as const;
    let inside = 0;
    for (const e of tri) {
      const a = mesh.nodes[e.nodes[0]!]!, b = mesh.nodes[e.nodes[1]!]!, c = mesh.nodes[e.nodes[2]!]!;
      const cx = (a.x + b.x + c.x) / 3, cy = (a.y + b.y + c.y) / 3;
      if (holes.some(([hx, hy, r]) => Math.hypot(cx - hx, cy - hy) < r * 0.8)) inside += 1;
    }
    expect(inside).toBe(0);
  });

  it('emits no degenerate sliver spanning the slot to the far edge', () => {
    // The original bug produced a triangle from a slot corner (~0.2,0.29)
    // straight to the plate's right end (1.6,0.0). Every triangle vertex must
    // lie within the plate bounding box and no triangle may be a near-zero
    // area sliver.
    for (const e of tri) {
      const a = mesh.nodes[e.nodes[0]!]!, b = mesh.nodes[e.nodes[1]!]!, c = mesh.nodes[e.nodes[2]!]!;
      for (const n of [a, b, c]) {
        expect(n.x).toBeGreaterThanOrEqual(-1e-9);
        expect(n.x).toBeLessThanOrEqual(1.6 + 1e-9);
        expect(n.y).toBeGreaterThanOrEqual(-1e-9);
        expect(n.y).toBeLessThanOrEqual(0.9 + 1e-9);
      }
      const area = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
      expect(area).toBeGreaterThan(1e-9);
    }
  });

  it('still parses the outline/slots/holes layers as line entities', () => {
    const line = mesh.elements.filter((e) => e.type === 'line2');
    expect(line.length).toBeGreaterThan(200);
    const names = mesh.groups.map((g) => g.name);
    expect(names).toContain('OUTLINE');
    expect(names).toContain('HOLES');
    expect(names).toContain('SLOTS');
  });

  it('handles a plain circle (no other loops) without throwing', () => {
    const deck = [
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'CIRCLE', '8', 'HOLES', '10', '0', '20', '0', '30', '0', '40', '1',
      '0', 'ENDSEC', '0', 'EOF',
    ].join('\n');
    const g = parseDxf(deck, 'circle.dxf');
    expect(g.entities).toHaveLength(1);
  });
});
