// ==========================================================================
// Plot renderer — bar baselines (`y0`)
// ==========================================================================
// A bar without `y0` keeps the legacy floor (the plot bottom). With `y0` it
// spans y0 → y in either direction, which is what stacked segments and
// floating bars need. Asserted on the emitted SVG geometry.
// ==========================================================================

import { describe, expect, it } from 'vitest';
import type { BarRect, PlotSpec, PlotSeries } from '@ergalics/plugin-sdk/plot';
import { renderSVG } from '@ergalics/plugin-sdk/plot';
import { autoDomain } from '../../packages/plugin-sdk/src/plot/svg';

const COLOUR = '#123456';

function spec(bars: BarRect[], yDomain: [number, number]): PlotSpec {
  return {
    width: 400,
    height: 300,
    yDomain,
    series: [{ name: 'bars', kind: 'bar', color: COLOUR, bars } satisfies PlotSeries],
  };
}

/** The single data rect drawn in `COLOUR`. */
function barRect(bars: BarRect[], yDomain: [number, number]) {
  const match = new RegExp(
    `<rect x="([\\d.]+)" y="([\\d.]+)" width="([\\d.]+)" height="([\\d.]+)" fill="${COLOUR}"/>`,
  ).exec(renderSVG(spec(bars, yDomain)));
  if (!match) throw new Error('bar rect not found');
  return { y: Number(match[2]), h: Number(match[4]) };
}

describe('bar baseline (y0)', () => {
  const base = { x0: 0, x1: 1 };

  it('draws a bar without y0 exactly like one that starts at the domain floor', () => {
    const legacy = barRect([{ ...base, y: 4 }], [0, 10]);
    const explicit = barRect([{ ...base, y: 4, y0: 0 }], [0, 10]);
    expect(explicit).toEqual(legacy);
    expect(legacy.h).toBeGreaterThan(0);
  });

  it('spans y0 → y for a stacked segment', () => {
    // A legacy bar up to the domain maximum is exactly one axis tall.
    const axis = barRect([{ ...base, y: 10 }], [0, 10]);
    const floor = barRect([{ ...base, y: 4 }], [0, 10]);
    const segment = barRect([{ ...base, y: 7, y0: 3 }], [0, 10]);
    // Top edge at 7, bottom edge at 3: 40% of the axis, ending 30% above the floor.
    expect(segment.y).toBeLessThan(floor.y);
    expect(segment.h / axis.h).toBeCloseTo(0.4, 1);
    expect((axis.y + axis.h - (segment.y + segment.h)) / axis.h).toBeCloseTo(0.3, 1);
  });

  it('draws a downward segment below its baseline', () => {
    const up = barRect([{ ...base, y: 2, y0: 0 }], [-5, 10]);
    const down = barRect([{ ...base, y: -4, y0: 0 }], [-5, 10]);
    expect(down.h).toBeGreaterThan(0);
    // Both segments start at the zero line: the top of the upward one.
    expect(down.y).toBeCloseTo(up.y + up.h, 1);
    expect(down.h).toBeGreaterThan(up.h);
  });

  it('ignores a non-finite y0 and includes y0 in the y domain', () => {
    const series: PlotSeries = {
      name: 'bars',
      kind: 'bar',
      color: COLOUR,
      bars: [{ ...base, y: 7, y0: 3 }],
    };
    expect(autoDomain([series], 'y')).toEqual([3, 7]);
    const NaN_BASE = Number.NaN;
    expect(barRect([{ ...base, y: 4, y0: NaN_BASE }], [0, 10])).toEqual(
      barRect([{ ...base, y: 4 }], [0, 10]),
    );
  });
});
