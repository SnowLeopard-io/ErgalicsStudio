import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { PluginApi } from '@ergalics/plugin-sdk';
import { ALL_RESEARCH_SPECS } from '../packages/plugins/src/builtin/registrySpecs';
import { createResearchPlugin } from '../packages/plugins/src/builtin/shared/researchPlugin';

const W = 900;
const H = 500;

interface Rect { x0: number; y0: number; x1: number; y1: number; tag: string }

function mockCanvas(rects: Rect[], frames: Rect[]) {
  const ctx: Record<string, unknown> = {};
  for (const p of ['fillStyle', 'strokeStyle', 'lineWidth', 'font', 'textAlign', 'textBaseline']) ctx[p] = '';
  const noop = () => {};
  for (const m of ['setLineDash', 'save', 'restore', 'translate', 'rotate', 'beginPath', 'closePath', 'moveTo', 'lineTo', 'stroke', 'fill', 'arc', 'roundRect', 'fillText']) ctx[m] = noop;
  ctx.measureText = (t: string) => ({ width: t.length * 6 });
  ctx.strokeRect = (x: number, y: number, w: number, h: number) => frames.push({ x0: x, y0: y, x1: x + w, y1: y + h, tag: 'frame' });
  // Column stripes drawn by drawTable are wide (>200px) and start at table band;
  // bars are narrower. Distinguish by width relative to frame.
  ctx.fillRect = (x: number, y: number, w: number, h: number) => {
    // Skip the full-canvas background painted by prepareCanvas().
    if (x === 0 && y === 0 && w >= W - 1 && h >= H - 1) return;
    // Skip the empty-state panel (roundRect backdrop is not a table row stripe).
    const tag = y < 70 ? 'other' : w > 300 ? 'table' : 'bar';
    rects.push({ x0: x, y0: y, x1: x + w, y1: y + h, tag });
  };
  return { clientWidth: W, clientHeight: H, width: W, height: H, getContext: () => ctx } as unknown as HTMLCanvasElement;
}

function mockApi(text: string): PluginApi {
  return {
    locale: 'en-US', t: (k) => k, onLocaleChange: () => () => {},
    setStatus: () => {}, reportGpuTime: () => {}, reportDataScale: () => {}, notify: () => {}, log: () => {},
    readText: vi.fn(async () => text),
  } as unknown as PluginApi;
}

describe('plot/table layout audit for research plugins', () => {
  it('bars stay inside the frame and tables never overlap it', async () => {
    const problems: string[] = [];
    for (const spec of ALL_RESEARCH_SPECS) {
      const filename = `research-${spec.id.replace(/^example\./, '')}.csv`;
      const text = readFileSync(resolve('examples/data', filename), 'utf8');
      const plugin = createResearchPlugin(spec);
      await plugin.init(mockApi(text));
      const rects: Rect[] = [];
      const frames: Rect[] = [];
      await plugin.loadData(new File([text], filename, { type: 'text/csv' }));
      plugin.render({ canvas2d: mockCanvas(rects, frames) } as never);
      const frame = frames[0];
      if (!frame) continue;
      for (const r of rects) {
        if (r.tag === 'bar' && (r.x0 < frame.x0 - 0.5 || r.x1 > frame.x1 + 0.5)) {
          problems.push(`${spec.id}: bar x[${r.x0.toFixed(0)},${r.x1.toFixed(0)}] outside frame [${frame.x0},${frame.x1}]`);
          break;
        }
        if (r.tag === 'table' && r.y0 < frame.y1 - 0.5) {
          problems.push(`${spec.id}: table y0=${r.y0.toFixed(0)} above frame bottom ${frame.y1.toFixed(0)}`);
          break;
        }
      }
    }
    expect(problems, JSON.stringify(problems)).toEqual([]);
  });
});
