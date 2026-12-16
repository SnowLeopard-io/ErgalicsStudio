import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { PluginApi } from '@ergalics/plugin-sdk';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import { createResearchPlugin } from '../packages/plugins/src/builtin/shared/researchPlugin';

const W = 900;
const H = 500;

interface DrawCall { kind: string; x: number; y: number; x2?: number; y2?: number; text?: string }

function mockCanvas(calls: DrawCall[]) {
  const ctx: Record<string, unknown> = {};
  const props = ['fillStyle', 'strokeStyle', 'lineWidth', 'font', 'textAlign', 'textBaseline', 'lineDashOffset'];
  for (const p of props) ctx[p] = '';
  (ctx as Record<string, unknown>).setLineDash = () => {};
  (ctx as Record<string, unknown>).save = () => {};
  (ctx as Record<string, unknown>).restore = () => {};
  (ctx as Record<string, unknown>).translate = () => {};
  (ctx as Record<string, unknown>).rotate = () => {};
  (ctx as Record<string, unknown>).beginPath = () => {};
  (ctx as Record<string, unknown>).closePath = () => {};
  (ctx as Record<string, unknown>).moveTo = () => {};
  (ctx as Record<string, unknown>).lineTo = () => {};
  (ctx as Record<string, unknown>).stroke = () => {};
  (ctx as Record<string, unknown>).fill = () => {};
  (ctx as Record<string, unknown>).arc = (x: number, y: number) => calls.push({ kind: 'arc', x, y });
  (ctx as Record<string, unknown>).roundRect = () => {};
  (ctx as Record<string, unknown>).fillRect = (x: number, y: number, w: number, h: number) => calls.push({ kind: 'fillRect', x, y, x2: x + w, y2: y + h });
  (ctx as Record<string, unknown>).strokeRect = () => {};
  (ctx as Record<string, unknown>).fillText = (t: string, x: number, y: number) => calls.push({ kind: 'text', x, y, text: t });
  (ctx as Record<string, unknown>).measureText = (t: string) => ({ width: t.length * 6 });
  return {
    clientWidth: W,
    clientHeight: H,
    width: W,
    height: H,
    getContext: () => ctx,
  } as unknown as HTMLCanvasElement;
}

function mockApi(text: string): PluginApi {
  return {
    locale: 'en-US', t: (k) => k, onLocaleChange: () => () => {},
    setStatus: () => {}, reportGpuTime: () => {}, reportDataScale: () => {}, notify: () => {}, log: () => {},
    readText: vi.fn(async () => text),
  } as unknown as PluginApi;
}

describe('canvas bounds audit', () => {
  it('draws every plugin inside the canvas', async () => {
    const offenders: string[] = [];
    for (const spec of ALL_RESEARCH_SPECS) {
      const filename = `research-${spec.id.replace(/^example\./, '')}.csv`;
      const text = readFileSync(resolve('examples/data', filename), 'utf8');
      const plugin = createResearchPlugin(spec);
      const api = mockApi(text);
      await plugin.init(api);
      const calls: DrawCall[] = [];
      await plugin.loadData(new File([text], filename, { type: 'text/csv' }));
      plugin.render({ canvas2d: mockCanvas(calls) } as never);
      for (const c of calls) {
        const xs = [c.x, c.x2 ?? c.x];
        const ys = [c.y, c.y2 ?? c.y];
        if (xs.some((x) => x < -1 || x > W + 1) || ys.some((y) => y < -1 || y > H + 1)) {
          offenders.push(`${spec.id}:${c.kind}@${Math.round(c.x)},${Math.round(c.y)}${c.text ? ` "${c.text.slice(0, 12)}"` : ''}`);
          break;
        }
      }
    }
    expect(offenders, JSON.stringify(offenders)).toEqual([]);
  });
});
