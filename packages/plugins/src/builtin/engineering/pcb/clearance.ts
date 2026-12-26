
import type { Component, Point } from './types';

export interface Clearance {
  first: string;
  second: string;
  side: Component['side'];
  gap: number;
}

function footprint(component: Component): Point[] {
  const { x, y, angle, width, depth } = component;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => {
    const dx = i! * width / 2;
    const dy = j! * depth / 2;
    return [x + dx * cos - dy * sin, y + dx * sin + dy * cos];
  });
}

function pointToEdge([x, y]: Point, [ax, ay]: Point, [bx, by]: Point): number {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

function edges(ring: Point[]): [Point, Point][] {
  return ring.map((v, i) => [v, ring[(i + 1) % ring.length]!]);
}

function rectangleGap(a: Point[], b: Point[]): number {
  const ae = edges(a);
  const be = edges(b);
  const separated = [...ae.slice(0, 2), ...be.slice(0, 2)].some(([[x1, y1], [x2, y2]]) => {
    const dot = ([x, y]: Point) => x * (y2 - y1) - y * (x2 - x1);
    const av = a.map(dot);
    const bv = b.map(dot);
    return Math.max(...av) < Math.min(...bv) || Math.max(...bv) < Math.min(...av);
  });
  if (!separated) return 0;
  return Math.min(
    ...a.flatMap((v) => be.map(([p, q]) => pointToEdge(v, p, q))),
    ...b.flatMap((v) => ae.map(([p, q]) => pointToEdge(v, p, q))),
  );
}

export function checkClearance(components: Component[], minimum: number): Clearance[] {
  if (!(Number.isFinite(minimum) && minimum >= 0)) throw new Error('Invalid minimum clearance.');
  const results: Clearance[] = [];
  for (const side of ['top', 'bottom'] as const) {
    const entries = components.filter((c) => c.side === side).map((c) => {
      const points = footprint(c);
      const x = points.map((p) => p[0]);
      const y = points.map((p) => p[1]);
      return { c, points, left: Math.min(...x), right: Math.max(...x), bottom: Math.min(...y), top: Math.max(...y) };
    }).sort((a, b) => a.left - b.left);
    for (const [i, a] of entries.entries()) {
      for (let j = i + 1; j < entries.length; j++) {
        const b = entries[j]!;
        if (b.left - a.right > minimum) break;
        if (b.bottom - a.top > minimum || a.bottom - b.top > minimum) continue;
        const gap = rectangleGap(a.points, b.points);
        if (gap <= minimum) results.push({ first: a.c.ref, second: b.c.ref, side, gap });
        if (results.length > 20_000) throw new Error('Clearance report exceeds 20,000 pairs. Reduce the threshold.');
      }
    }
  }
  return results.sort((a, b) => a.gap - b.gap);
}
