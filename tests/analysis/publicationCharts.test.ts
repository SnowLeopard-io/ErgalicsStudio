import { describe, expect, it } from 'vitest';
import {
  boxPlotSpec,
  densityContourPlotSpec,
  dualAxisPlotSpec,
  errorBarPlotSpec,
  qqPlotSpec,
  regressionPlotSpec,
  violinPlotSpec,
} from '../../apps/studio/src/core/analysis/publicationCharts';

describe('publication chart family', () => {
  const groups = [
    { name: 'A', values: [1, 2, 3, 4, 5, 100] },
    { name: 'B', values: [2, 3, 4, 5, 6] },
  ];

  it('marks Tukey outliers and categorical ticks on box plots', () => {
    const spec = boxPlotSpec(groups, { title: 'Groups' });
    expect(spec.title).toBe('Groups');
    expect(spec.xTicksOverride?.map((tick) => tick.label)).toEqual(['A', 'B']);
    const outliers = spec.series.find((s) => s.name.includes('outlier'))!;
    expect(outliers.points?.map((p) => p.y)).toEqual([100]);
  });

  it('builds violins, Q–Q and error bars from the same PlotSpec contract', () => {
    expect(violinPlotSpec(groups).series).toHaveLength(2);
    const qq = qqPlotSpec([1, 2, 3, 4, 5]);
    expect(qq.series).toHaveLength(2);
    expect(qq.series[0]!.points).toHaveLength(5);
    expect(errorBarPlotSpec([{ name: 'x', mean: 2, error: 0.5 }]).series).toHaveLength(2);
  });

  it('fits regression bands, density grids and dual-axis series', () => {
    const points = Array.from({ length: 10 }, (_, i) => ({ x: i, y: 2 * i + 1 }));
    const regression = regressionPlotSpec(points);
    expect(regression.series.map((s) => s.name)).toContain('95% band (upper)');
    const fit = regression.series.find((s) => s.name === 'fit')!.points!;
    expect(fit[1]!.y - fit[0]!.y).toBeCloseTo(2 * 9, 6);
    const density = densityContourPlotSpec(points, { resolution: 16 });
    expect(density.series[0]!.field?.values).toHaveLength(256);
    const dual = dualAxisPlotSpec([0, 1, 2], [10, 20, 30], [100, 200, 300]);
    expect(dual.series[1]!.points?.map((p) => p.y)).toEqual([0, 0.5, 1]);
  });
});
