import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginApi } from '@ergalics/plugin-sdk';
import { getScienceOutputs } from '@ergalics/plugin-sdk/bridges';
import { AstroTransitPlugin } from '../packages/plugins/src/builtin/astro/transit/plugin';
import { drawTransitChart } from '../packages/plugins/src/builtin/astro/transit/plot';
import { synthesizeTransitData, type TransitFitResult } from '../packages/plugins/src/builtin/astro/transit/kernel';

const params = { P: 4.2, T0: 0, delta: 0.012, T14: 0.16, T23: 0.07, baseline: 1 };
const data = synthesizeTransitData(params, { n: 360, tMin: 0, tMax: 16.8, seed: 42 });
const fit: TransitFitResult = {
  params, sigma: { P: 0, T0: 0, delta: 0, T14: 0, T23: 0, baseline: 0 },
  r2: 0.68, rmse: 0.001, chi2: 354, dof: 354, converged: true, iterations: 4,
};
const state = { data, fit, detection: null, showFolded: true, synthetic: true, zh: true };

function record(canvasWidth: number, canvasHeight: number, light = false) {
  const labels: Array<{ text: string; x: number; y: number; color: string }> = [];
  const ctx: Record<string, unknown> = {
    measureText: (text: string) => ({ width: text.length * 8 }),
    fillText: (text: string, x: number, y: number) => labels.push({ text, x, y, color: String(ctx.fillStyle) }),
  };
  const canvas = {
    clientWidth: canvasWidth,
    clientHeight: canvasHeight,
    ownerDocument: { documentElement: { dataset: { theme: light ? 'light' : 'dark' } } },
    getContext: () => new Proxy(ctx, { get: (t, key) => t[String(key)] ?? (() => {}) }),
  } as unknown as HTMLCanvasElement;
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
  return { labels, canvas };
}

afterEach(() => vi.unstubAllGlobals());

describe('transit light curve presentation', () => {
  it.each([[788, 560], [510, 350], [900, 680], [792, 200], [792, 169], [316, 361]])('separates headings, phase labels and diagnostics at %d × %d', (width, height) => {
    const { labels, canvas } = record(width, height);
    drawTransitChart(canvas, state);
    const at = (name: string) => labels.find(({ text }) => text.includes(name))!.y;
    expect(at('相位折叠') - at('时间 (d)')).toBeGreaterThan(15);
    expect(at('拟合诊断') - at('轨道相位')).toBeGreaterThan(15);
    expect(labels.filter(({ text }) => text === '合成采样点')).toHaveLength(2);
    expect(labels.some(({ text }) => text.includes('⚠ R²'))).toBe(true);
    expect(labels.every(({ y }) => y <= height)).toBe(true);
  });

  it('keeps the fit and its uncertainties on the exported canvas without a phase fold', () => {
    const { labels, canvas } = record(782, 500);
    drawTransitChart(canvas, { ...state, showFolded: false, zh: false });
    const text = labels.map(l => l.text);
    expect(text).toContain('P = 4.2 ± 0 d');
    expect(text).toContain('T0 = 0 ± 0 d');
    expect(text).toContain('δ = 0.012 ± 0');
    expect(text.some(label => label.startsWith('Rp/Rs = '))).toBe(true);
    expect(text).not.toContain('Phase fold');
  });

  it('retains the demo measurements, marks their synthetic origin and distinguishes the fit warning', async () => {
    const plugin = new AstroTransitPlugin();
    await plugin.init({ locale: 'zh-CN', onLocaleChange: vi.fn(), notify: vi.fn() } as unknown as PluginApi);
    try {
      plugin.updateParams({ demo: { action: 'demo' } });
      const metrics = getScienceOutputs()[plugin.manifest.id]!.metrics;
      expect(metrics.find(m => m.key === 'period')).toMatchObject({
        value: '4.2 ± 0.001681', unit: 'd', hint: expect.stringContaining('合成光变'),
      });
      expect(metrics.find(m => m.key === 'r2')).toMatchObject({
        value: '0.6827', severity: 'warn', hint: expect.stringContaining('0.8'),
      });
      expect(metrics.find(m => m.key === 'radius-ratio')?.value).toBe('0.1102 ± 0.002567');
      expect(metrics.find(m => m.key === 'epoch')?.value).toBe('1.1 ± 0.002977');
    } finally {
      await plugin.destroy();
    }
  });

  it('draws imported measurements without implying a model, folded series or synthetic input', () => {
    const { labels, canvas } = record(840, 500, true);
    drawTransitChart(canvas, { ...state, fit: null, synthetic: false });
    expect(labels.find(({ text }) => text === '凌星光变曲线')?.color).toBe('#162832');
    expect(labels.find(({ text }) => text === '采样点')?.color).toBe('#162832');
    expect(labels.some(({ text }) => /合成|相位折叠|梯形模型|分箱均值/.test(text))).toBe(false);
  });
});
