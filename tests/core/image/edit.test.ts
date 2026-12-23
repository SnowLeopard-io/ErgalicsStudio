import { describe, expect, it } from 'vitest';
import {
  adjustPixels,
  applyBrush,
  applyClone,
  applyCommand,
  applyMove,
  applyRepair,
  buildEditSidecar,
  collectAnnotations,
  createRaster,
  cropImage,
  DEFAULT_ADJUST,
  emptyEditorState,
  flipImage,
  hitTestAnnotation,
  inpaintRect,
  moveAnnotation,
  normalizeRect,
  pushAction,
  redo,
  renderRaster,
  resizeImage,
  rotateCW,
  undo,
  type Annotation,
  type RasterImage,
} from '@/core/image/edit';

const at = (img: RasterImage, x: number, y: number): number[] => {
  const i = (y * img.width + x) * 4;
  return Array.from(img.data.subarray(i, i + 4));
};

const set = (img: RasterImage, x: number, y: number, r: number, g: number, b: number, a = 255): void => {
  const i = (y * img.width + x) * 4;
  img.data[i] = r;
  img.data[i + 1] = g;
  img.data[i + 2] = b;
  img.data[i + 3] = a;
};

const solid = (w: number, h: number, r: number, g: number, b: number): RasterImage =>
  createRaster(w, h, { r, g, b, a: 255 });

describe('image editor core', () => {
  it('crops, rotates clockwise, flips and resizes with correct pixel mapping', () => {
    const img = solid(4, 3, 0, 0, 0);
    set(img, 0, 0, 255, 0, 0); // top-left red

    const rotated = rotateCW(img);
    expect([rotated.width, rotated.height]).toEqual([3, 4]);
    expect(at(rotated, 2, 0)).toEqual([255, 0, 0, 255]);

    const flipped = flipImage(img, 'x');
    expect(at(flipped, 3, 0)).toEqual([255, 0, 0, 255]);

    const cropped = cropImage(img, { x: 1, y: 1, w: 2, h: 2 });
    expect([cropped.width, cropped.height]).toEqual([2, 2]);
    expect(at(cropped, 0, 0)).toEqual([0, 0, 0, 255]);

    const small = resizeImage(solid(2, 2, 100, 100, 100), 4, 4);
    expect([small.width, small.height, ...at(small, 2, 2)]).toEqual([4, 4, 100, 100, 100, 255]);
  });

  it('applies brightness, grayscale, invert and threshold in one pass', () => {
    const img = solid(2, 1, 100, 150, 200);
    const bright = adjustPixels(img, { ...DEFAULT_ADJUST, brightness: 20 });
    expect(at(bright, 0, 0)[0]).toBeGreaterThan(100);

    const gray = adjustPixels(img, { ...DEFAULT_ADJUST, grayscale: true });
    expect(at(gray, 0, 0)[0]).toBe(at(gray, 0, 0)[1]);
    expect(at(gray, 0, 0)[1]).toBe(at(gray, 0, 0)[2]);

    const inverted = adjustPixels(img, { ...DEFAULT_ADJUST, invert: true });
    expect(at(inverted, 0, 0)).toEqual([155, 105, 55, 255]);

    const binary = adjustPixels(img, { ...DEFAULT_ADJUST, threshold: 160 });
    expect(at(binary, 0, 0)).toEqual([0, 0, 0, 255]);
  });

  it('paints and erases only within the stroke bounding area', () => {
    const img = solid(10, 10, 0, 0, 0);
    const painted = applyBrush(img, {
      tool: 'brush', points: [{ x: 5, y: 5 }], size: 4, hardness: 1, opacity: 1,
      color: { r: 200, g: 0, b: 0 },
    });
    expect(at(painted, 5, 5)).toEqual([200, 0, 0, 255]);
    expect(at(painted, 0, 0)).toEqual([0, 0, 0, 255]);

    const erased = applyBrush(painted, {
      tool: 'eraser', points: [{ x: 5, y: 5 }], size: 4, hardness: 1, opacity: 1,
      color: { r: 0, g: 0, b: 0 },
    });
    expect(at(erased, 5, 5)[3]).toBe(0);
    // Input raster stays untouched (pure function).
    expect(at(img, 5, 5)).toEqual([0, 0, 0, 255]);
  });

  it('clone-stamps source pixels onto the target path', () => {
    const img = solid(10, 5, 0, 0, 0);
    set(img, 1, 2, 30, 180, 90);
    const cloned = applyClone(img, {
      source: { x: 1, y: 2 }, points: [{ x: 6, y: 2 }],
      size: 2, hardness: 1, opacity: 1,
    });
    expect(at(cloned, 6, 2)).toEqual([30, 180, 90, 255]);
    expect(at(img, 6, 2)).toEqual([0, 0, 0, 255]);
  });

  it('moves a selection and fills the origin, or repairs a region locally', () => {
    const img = solid(10, 5, 10, 10, 10);
    set(img, 2, 2, 240, 10, 10);
    const rect = { x: 2, y: 2, w: 1, h: 1 };
    const bg = { r: 255, g: 255, b: 255 };

    const moved = applyMove(img, rect, 3, 0, 'background', bg);
    expect(at(moved, 5, 2)).toEqual([240, 10, 10, 255]);
    expect(at(moved, 2, 2)).toEqual([255, 255, 255, 255]);

    const cleared = applyRepair(img, rect, 'background', bg);
    expect(at(cleared, 2, 2)).toEqual([255, 255, 255, 255]);
    expect(at(cleared, 3, 2)).toEqual([10, 10, 10, 255]);

    const inpaintSrc = solid(10, 5, 10, 10, 10);
    set(inpaintSrc, 3, 2, 240, 10, 10); // bright neighbour outside the selection
    const inpainted = applyRepair(inpaintSrc, rect, 'inpaint', bg);
    expect(at(inpainted, 2, 2)[0]).toBeGreaterThan(10);
    expect(at(inpainted, 2, 2)[0]).toBeLessThan(240);
    expect(at(inpaintSrc, 2, 2)).toEqual([10, 10, 10, 255]);
  });

  it('inpaints large selections on a bounded coarse grid', () => {
    const img = solid(500, 500, 200, 200, 200);
    for (let x = 49; x <= 450; x += 1) {
      set(img, x, 49, 250, 250, 250);
      set(img, x, 450, 250, 250, 250);
    }
    for (let y = 49; y <= 450; y += 1) {
      set(img, 49, y, 250, 250, 250);
      set(img, 450, y, 250, 250, 250);
    }
    const t0 = performance.now();
    const out = inpaintRect(img, { x: 50, y: 50, w: 400, h: 400 }, 40);
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(at(out, 250, 250)).toEqual([250, 250, 250, 255]);
  });

  it('drives undo/redo and annotation snapshots from one action log', () => {
    const base = solid(4, 4, 0, 0, 0);
    let state = emptyEditorState();
    state = pushAction(state, {
      kind: 'command',
      command: { kind: 'adjust', params: { ...DEFAULT_ADJUST, brightness: 30 } },
    });
    const annotations: Annotation[] = [{
      id: 'a1', kind: 'scalebar', at: { x: 1, y: 3 },
      pxPerUnit: 10, length: 2, unitLabel: 'µm', color: { r: 0, g: 0, b: 0 }, strokeWidth: 2,
    }];
    state = pushAction(state, { kind: 'annotations', annotations });
    expect(at(renderRaster(base, state), 0, 0)[0]).toBeGreaterThan(0);
    expect(collectAnnotations(state)).toHaveLength(1);

    state = undo(state);
    expect(collectAnnotations(state)).toHaveLength(0);
    expect(at(renderRaster(base, state), 0, 0)[0]).toBeGreaterThan(0);

    state = redo(state);
    expect(collectAnnotations(state)).toHaveLength(1);
    const branch = pushAction(undo(state), { kind: 'command', command: { kind: 'rotate' } });
    expect(branch.actions).toHaveLength(2);
    expect(collectAnnotations(branch)).toHaveLength(0);
  });

  it('hit-tests and moves vector annotations; builds deterministic sidecar', () => {
    const annotations: Annotation[] = [
      { id: 'r1', kind: 'rect', rect: { x: 2, y: 2, w: 10, h: 8 }, color: { r: 0, g: 0, b: 0 }, strokeWidth: 2 },
      { id: 't1', kind: 'text', at: { x: 20, y: 20 }, text: 'Fig A', size: 12, color: { r: 0, g: 0, b: 0 } },
    ];
    expect(hitTestAnnotation(annotations, { x: 2, y: 5 })?.id).toBe('r1');
    expect(hitTestAnnotation(annotations, { x: 25, y: 15 })?.id).toBe('t1');
    expect(hitTestAnnotation(annotations, { x: 200, y: 200 })).toBeNull();
    expect(moveAnnotation(annotations[0]!, 3, -1)).toMatchObject({
      rect: { x: 5, y: 1, w: 10, h: 8 },
    });
    expect(normalizeRect({ x: 8, y: 9 }, { x: 2, y: 3 })).toEqual({ x: 2, y: 3, w: 6, h: 6 });

    const state = pushAction(emptyEditorState(), { kind: 'annotations', annotations });
    expect(buildEditSidecar('sample.png', state)).toBe(buildEditSidecar('sample.png', state));
    expect(buildEditSidecar('sample.png', state)).toContain('ergalics-image-editor/1');
    expect(applyCommand(solid(2, 2, 1, 1, 1), { kind: 'flip', axis: 'y' }).width).toBe(2);
  });
});
