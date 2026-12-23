// ==========================================================================
// Ergalics Studio — raster image editor core (pure, DOM-free)
//
// All pixel/geometry operations work on plain RGBA buffers so the same code
// runs in the editor canvas and in unit tests. The editor state is an
// action log with a cursor: undo/redo only moves the cursor, and rendering
// replays the prefix. Vector annotations live in their own action entries so
// they stay editable instead of being baked into pixels.
// ==========================================================================

export interface RasterImage {
  width: number;
  height: number;
  /** Non-premultiplied RGBA, length = width * height * 4. */
  data: Uint8ClampedArray;
}

export interface Rgb {
  r: number;
  g: number;
  b: number;
  a?: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AdjustParams {
  /** -100..100 */
  brightness: number;
  /** -100..100 */
  contrast: number;
  /** 0.2..4 (1 = unchanged) */
  gamma: number;
  grayscale: boolean;
  invert: boolean;
  /** 0..255, null = off */
  threshold: number | null;
}

export const DEFAULT_ADJUST: AdjustParams = {
  brightness: 0,
  contrast: 0,
  gamma: 1,
  grayscale: false,
  invert: false,
  threshold: null,
};

export interface BrushStroke {
  tool: 'brush' | 'eraser';
  points: Point[];
  /** Diameter in image pixels. */
  size: number;
  /** 0..1: fraction of the radius at full strength. */
  hardness: number;
  /** 0..1 */
  opacity: number;
  color: Rgb;
}

export interface CloneStroke {
  points: Point[];
  /** Source anchor; offset follows the first target point. */
  source: Point;
  size: number;
  hardness: number;
  opacity: number;
  /** Restrict the stamp to this rect (e.g. current selection). */
  clip?: Rect;
}

export type FillMethod = 'inpaint' | 'background' | 'shift';

export type Annotation =
  | { id: string; kind: 'rect'; rect: Rect; color: Rgb; strokeWidth: number; label?: string }
  | { id: string; kind: 'arrow'; from: Point; to: Point; color: Rgb; strokeWidth: number }
  | { id: string; kind: 'text'; at: Point; text: string; size: number; color: Rgb }
  | {
      id: string;
      kind: 'scalebar';
      at: Point;
      /** Image pixels per physical unit (e.g. px per µm). */
      pxPerUnit: number;
      /** Physical length of the bar. */
      length: number;
      unitLabel: string;
      color: Rgb;
      strokeWidth: number;
    };

export type EditCommand =
  | { kind: 'adjust'; params: AdjustParams }
  | { kind: 'crop'; rect: Rect }
  | { kind: 'rotate' }
  | { kind: 'flip'; axis: 'x' | 'y' }
  | { kind: 'resize'; width: number; height: number }
  | { kind: 'brush'; stroke: BrushStroke }
  | { kind: 'clone'; stroke: CloneStroke }
  | { kind: 'move'; rect: Rect; dx: number; dy: number; fill: FillMethod; background: Rgb }
  | { kind: 'repair'; rect: Rect; method: FillMethod; background: Rgb };

export type EditAction =
  | { kind: 'command'; command: EditCommand }
  | { kind: 'annotations'; annotations: Annotation[] };

export interface EditorState {
  actions: EditAction[];
  cursor: number;
}

export const emptyEditorState = (): EditorState => ({ actions: [], cursor: 0 });

export function pushAction(state: EditorState, action: EditAction): EditorState {
  const actions = [...state.actions.slice(0, state.cursor), action];
  return { actions, cursor: actions.length };
}

export const undo = (state: EditorState): EditorState =>
  state.cursor > 0 ? { ...state, cursor: state.cursor - 1 } : state;

export const redo = (state: EditorState): EditorState =>
  state.cursor < state.actions.length ? { ...state, cursor: state.cursor + 1 } : state;

export function createRaster(width: number, height: number, fill: Rgb = { r: 0, g: 0, b: 0, a: 0 }): RasterImage {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const data = new Uint8ClampedArray(w * h * 4);
  if (fill.r || fill.g || fill.b || fill.a) {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = fill.r;
      data[i + 1] = fill.g;
      data[i + 2] = fill.b;
      data[i + 3] = fill.a ?? 255;
    }
  }
  return { width: w, height: h, data };
}

export const cloneRaster = (img: RasterImage): RasterImage => ({
  width: img.width,
  height: img.height,
  data: new Uint8ClampedArray(img.data),
});

/** Normalize a drag from two arbitrary corners into a positive-size rect. */
export function normalizeRect(a: Point, b: Point): Rect {
  const x = Math.round(Math.min(a.x, b.x));
  const y = Math.round(Math.min(a.y, b.y));
  return {
    x,
    y,
    w: Math.max(0, Math.round(Math.max(a.x, b.x)) - x),
    h: Math.max(0, Math.round(Math.max(a.y, b.y)) - y),
  };
}

export function clipRect(rect: Rect, width: number, height: number): Rect {
  const x = Math.max(0, Math.min(width, Math.round(rect.x)));
  const y = Math.max(0, Math.min(height, Math.round(rect.y)));
  const x2 = Math.max(x, Math.min(width, Math.round(rect.x + rect.w)));
  const y2 = Math.max(y, Math.min(height, Math.round(rect.y + rect.h)));
  return { x, y, w: x2 - x, h: y2 - y };
}

const clampByte = (v: number): number => Math.max(0, Math.min(255, v));

/** Incremental command-stack replay: cache the last rendered cursor per base
 *  raster so committing a new action does not re-clone the full history. */
const renderCache = new WeakMap<RasterImage, { cursor: number; raster: RasterImage }>();

/** Replay the action prefix up to `state.cursor` (annotations are skipped). */

export function renderRaster(base: RasterImage, state: EditorState): RasterImage {
  const cached = renderCache.get(base);
  const reusable = cached && cached.cursor <= state.cursor ? cached : null;
  const start = reusable ? reusable.cursor : 0;
  let img = reusable ? reusable.raster : base;
  for (let i = start; i < state.cursor; i += 1) {
    const action = state.actions[i];
    if (action?.kind === 'command') img = applyCommand(img, action.command);
  }
  renderCache.set(base, { cursor: state.cursor, raster: img });
  return img;
}

/** Latest annotation snapshot within the active cursor. */
export function collectAnnotations(state: EditorState): Annotation[] {
  for (let i = state.cursor - 1; i >= 0; i -= 1) {
    const action = state.actions[i];
    if (action?.kind === 'annotations') return action.annotations;
  }
  return [];
}

export function applyCommand(img: RasterImage, command: EditCommand): RasterImage {
  switch (command.kind) {
    case 'adjust': return adjustPixels(img, command.params);
    case 'crop': return cropImage(img, command.rect);
    case 'rotate': return rotateCW(img);
    case 'flip': return flipImage(img, command.axis);
    case 'resize': return resizeImage(img, command.width, command.height);
    case 'brush': return applyBrush(img, command.stroke);
    case 'clone': return applyClone(img, command.stroke);
    case 'move': return applyMove(img, command.rect, command.dx, command.dy, command.fill, command.background);
    case 'repair': return applyRepair(img, command.rect, command.method, command.background);
  }
}

/** Apply every tone adjustment in a single pass over the pixels. */
export function adjustPixels(img: RasterImage, params: AdjustParams): RasterImage {
  const out = cloneRaster(img);
  const { data } = out;
  const brightness = params.brightness * 2.55;
  const c = params.contrast * 2.55;
  const contrastFactor = (259 * (c + 255)) / (255 * (259 - c));
  const invGamma = 1 / Math.max(0.2, Math.min(4, params.gamma));
  for (let i = 0; i < data.length; i += 4) {
    for (let ch = 0; ch < 3; ch += 1) {
      let v = (data[i + ch] ?? 0) + brightness;
      v = contrastFactor * (v - 128) + 128;
      v = 255 * Math.pow(Math.max(0, v) / 255, invGamma);
      data[i + ch] = clampByte(v);
    }
    const r = data[i] ?? 0;
    const g = data[i + 1] ?? 0;
    const b = data[i + 2] ?? 0;
    if (params.threshold !== null) {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const v = luma >= params.threshold ? 255 : 0;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      continue;
    }
    if (params.grayscale) {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      data[i] = luma;
      data[i + 1] = luma;
      data[i + 2] = luma;
    }
    if (params.invert) {
      data[i] = 255 - (data[i] ?? 0);
      data[i + 1] = 255 - (data[i + 1] ?? 0);
      data[i + 2] = 255 - (data[i + 2] ?? 0);
    }
  }
  return out;
}

export function cropImage(img: RasterImage, rect: Rect): RasterImage {
  const r = clipRect(rect, img.width, img.height);
  if (!r.w || !r.h) return cloneRaster(img);
  const out = createRaster(r.w, r.h);
  for (let y = 0; y < r.h; y += 1) {
    const src = ((r.y + y) * img.width + r.x) * 4;
    out.data.set(img.data.subarray(src, src + r.w * 4), y * r.w * 4);
  }
  return out;
}

/** 90° clockwise rotation. */
export function rotateCW(img: RasterImage): RasterImage {
  const out = createRaster(img.height, img.width);
  for (let y = 0; y < img.height; y += 1) {
    for (let x = 0; x < img.width; x += 1) {
      const src = (y * img.width + x) * 4;
      const dst = (x * out.width + (img.height - 1 - y)) * 4;
      out.data.set(img.data.subarray(src, src + 4), dst);
    }
  }
  return out;
}

export function flipImage(img: RasterImage, axis: 'x' | 'y'): RasterImage {
  const out = cloneRaster(img);
  for (let y = 0; y < img.height; y += 1) {
    for (let x = 0; x < img.width; x += 1) {
      const dx = axis === 'x' ? img.width - 1 - x : x;
      const dy = axis === 'y' ? img.height - 1 - y : y;
      const src = (y * img.width + x) * 4;
      const dst = (dy * img.width + dx) * 4;
      out.data.set(img.data.subarray(src, src + 4), dst);
    }
  }
  return out;
}

/** Bilinear resample to a new size. */
export function resizeImage(img: RasterImage, width: number, height: number): RasterImage {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (w === img.width && h === img.height) return cloneRaster(img);
  const out = createRaster(w, h);
  const sx = (x: number) => Math.max(0, Math.min(img.width - 1, (x + 0.5) * img.width / w - 0.5));
  const sy = (y: number) => Math.max(0, Math.min(img.height - 1, (y + 0.5) * img.height / h - 0.5));
  for (let y = 0; y < h; y += 1) {
    const fy = sy(y);
    const y0 = Math.floor(fy);
    const y1 = Math.min(img.height - 1, y0 + 1);
    const wy = fy - y0;
    for (let x = 0; x < w; x += 1) {
      const fx = sx(x);
      const x0 = Math.floor(fx);
      const x1 = Math.min(img.width - 1, x0 + 1);
      const wx = fx - x0;
      const i00 = (y0 * img.width + x0) * 4;
      const i10 = (y0 * img.width + x1) * 4;
      const i01 = (y1 * img.width + x0) * 4;
      const i11 = (y1 * img.width + x1) * 4;
      const dst = (y * w + x) * 4;
      for (let ch = 0; ch < 4; ch += 1) {
        const top = (img.data[i00 + ch] ?? 0) * (1 - wx) + (img.data[i10 + ch] ?? 0) * wx;
        const bottom = (img.data[i01 + ch] ?? 0) * (1 - wx) + (img.data[i11 + ch] ?? 0) * wx;
        out.data[dst + ch] = top * (1 - wy) + bottom * wy;
      }
    }
  }
  return out;
}

/** Alpha-over one RGBA sample onto `data` at index `i`, or subtract alpha when erasing. */
function blendPixel(
  data: Uint8ClampedArray,
  i: number,
  color: Rgb,
  alpha: number,
  erase: boolean,
): void {
  if (alpha <= 0) return;
  if (erase) {
    data[i + 3] = (data[i + 3] ?? 0) * (1 - alpha);
    return;
  }
  const srcA = (color.a ?? 255) / 255 * alpha;
  if (srcA <= 0) return;
  const dstA = (data[i + 3] ?? 0) / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  const srcRgb = [color.r, color.g, color.b];
  for (let ch = 0; ch < 3; ch += 1) {
    const src = srcRgb[ch] ?? 0;
    data[i + ch] = (src * srcA + (data[i + ch] ?? 0) * dstA * (1 - srcA)) / outA;
  }
  data[i + 3] = outA * 255;
}

function stampCircle(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  hardness: number,
  opacity: number,
  color: Rgb,
  erase: boolean,
  clip?: Rect,
): void {
  const r = Math.max(0.5, radius);
  const x0 = Math.max(0, Math.floor(cx - r), clip?.x ?? 0);
  const y0 = Math.max(0, Math.floor(cy - r), clip?.y ?? 0);
  const x1 = Math.min(width, Math.ceil(cx + r) + 1, clip ? clip.x + clip.w : width);
  const y1 = Math.min(height, Math.ceil(cy + r) + 1, clip ? clip.y + clip.h : height);
  const full = Math.max(0, Math.min(1, hardness)) * r;
  const feather = Math.max(1e-6, r - full);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (dist > r) continue;
      const falloff = dist <= full ? 1 : (r - dist) / feather;
      blendPixel(data, (y * width + x) * 4, color, opacity * falloff, erase);
    }
  }
}

function forEachStrokeSample(points: Point[], radius: number, visit: (p: Point) => void): void {
  const first = points[0];
  if (!first) return;
  const step = Math.max(0.75, radius * 0.25);
  visit(first);
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const count = Math.max(1, Math.ceil(dist / step));
    for (let k = 1; k <= count; k += 1) {
      const t = k / count;
      visit({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
}

export function applyBrush(img: RasterImage, stroke: BrushStroke): RasterImage {
  if (!stroke.points.length) return cloneRaster(img);
  const out = cloneRaster(img);
  const radius = Math.max(0.5, stroke.size / 2);
  const opacity = Math.max(0, Math.min(1, stroke.opacity));
  forEachStrokeSample(stroke.points, radius, (p) => {
    stampCircle(out.data, out.width, out.height, p.x, p.y, radius,
      stroke.hardness, opacity, stroke.color, stroke.tool === 'eraser');
  });
  return out;
}

/** Clone-stamp: copy pixels from `source + (target - firstTarget)` into the target path. */
export function applyClone(img: RasterImage, stroke: CloneStroke): RasterImage {
  const first = stroke.points[0];
  if (!first) return cloneRaster(img);
  const out = cloneRaster(img);
  const srcData = img.data.slice();
  const radius = Math.max(0.5, stroke.size / 2);
  const opacity = Math.max(0, Math.min(1, stroke.opacity));
  const clip = stroke.clip ? clipRect(stroke.clip, img.width, img.height) : undefined;
  const sample = (p: Point) => {
    const sx = stroke.source.x + (p.x - first.x);
    const sy = stroke.source.y + (p.y - first.y);
    const x0 = Math.max(0, Math.floor(p.x - radius), clip?.x ?? 0);
    const y0 = Math.max(0, Math.floor(p.y - radius), clip?.y ?? 0);
    const x1 = Math.min(out.width, Math.ceil(p.x + radius) + 1, clip ? clip.x + clip.w : out.width);
    const y1 = Math.min(out.height, Math.ceil(p.y + radius) + 1, clip ? clip.y + clip.h : out.height);
    const full = Math.max(0, Math.min(1, stroke.hardness)) * radius;
    const feather = Math.max(1e-6, radius - full);
    for (let y = y0; y < y1; y += 1) {
      const srcY = Math.round(sy + y - p.y);
      if (srcY < 0 || srcY >= img.height) continue;
      for (let x = x0; x < x1; x += 1) {
        const srcX = Math.round(sx + x - p.x);
        if (srcX < 0 || srcX >= img.width) continue;
        const dist = Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y);
        if (dist > radius) continue;
        const falloff = dist <= full ? 1 : (radius - dist) / feather;
        const si = (srcY * img.width + srcX) * 4;
        blendPixel(out.data, (y * out.width + x) * 4,
          {
            r: srcData[si] ?? 0,
            g: srcData[si + 1] ?? 0,
            b: srcData[si + 2] ?? 0,
            a: srcData[si + 3] ?? 255,
          },
          opacity * falloff, false);
      }
    }
  };
  forEachStrokeSample(stroke.points, radius, sample);
  return out;
}

type RgbPlanes = [Float32Array, Float32Array, Float32Array];

/** In-place Jacobi harmonic diffusion over an (width x height) interior. */
function diffusePlanes(
  planes: RgbPlanes,
  stride: number,
  width: number,
  height: number,
  steps: number,
): void {
  for (let it = 0; it < steps; it += 1) {
    for (let ch = 0; ch < 3; ch += 1) {
      const plane = planes[ch]!;
      for (let y = 1; y <= height; y += 1) {
        let i = (y * stride + 1) * 3;
        for (let x = 1; x <= width; x += 1, i += 3) {
          plane[i] = (plane[i - 3]! + plane[i + 3]!
            + plane[i - stride * 3]! + plane[i + stride * 3]!) / 4;
        }
      }
    }
  }
}

/** Iterative harmonic diffusion inside `rect`, seeded from the surrounding boundary.
 *  One solver serves both cases: full resolution for small selections, a bounded
 *  <=160x160 grid with bilinear upsampling for large ones (4K-friendly). */
export function inpaintRect(img: RasterImage, rect: Rect, iterations = 60): RasterImage {
  const r = clipRect(rect, img.width, img.height);
  if (!r.w || !r.h) return cloneRaster(img);
  const out = cloneRaster(img);

  const scale = r.w * r.h <= 120_000 ? 1 : Math.min(1, 160 / Math.max(r.w + 2, r.h + 2));
  const cw = Math.max(3, Math.round((r.w + 2) * scale));
  const ch = Math.max(3, Math.round((r.h + 2) * scale));
  const at = (x: number, y: number) => (y * cw + x) * 3;
  const size = cw * ch * 3;
  const planes: RgbPlanes = [
    new Float32Array(size), new Float32Array(size), new Float32Array(size),
  ];
  const sum = [0, 0, 0];
  let count = 0;
  for (let cy = 0; cy < ch; cy += 1) {
    const gy = r.y - 1 + Math.round(cy * (r.h + 1) / (ch - 1));
    const sy = Math.max(0, Math.min(img.height - 1, gy));
    for (let cx = 0; cx < cw; cx += 1) {
      if (cx !== 0 && cy !== 0 && cx !== cw - 1 && cy !== ch - 1) continue;
      const gx = r.x - 1 + Math.round(cx * (r.w + 1) / (cw - 1));
      const si = (sy * img.width + Math.max(0, Math.min(img.width - 1, gx))) * 4;
      const p = at(cx, cy);
      for (let c = 0; c < 3; c += 1) {
        const value = img.data[si + c] ?? 0;
        planes[c]![p] = value;
        sum[c] = (sum[c] ?? 0) + value;
      }
      count += 1;
    }
  }
  const seed = sum.map((v) => v / count);
  for (let cy = 1; cy < ch - 1; cy += 1) {
    for (let cx = 1; cx < cw - 1; cx += 1) {
      const p = at(cx, cy);
      for (let c = 0; c < 3; c += 1) planes[c]![p] = seed[c]!;
    }
  }
  const steps = Math.max(8, Math.min(80, iterations, Math.round(24_000_000 / size)));
  diffusePlanes(planes, cw, cw - 2, ch - 2, steps);

  const sx = (cw - 1) / (r.w + 2);
  const sy = (ch - 1) / (r.h + 2);
  for (let y = 1; y <= r.h; y += 1) {
    const fy = y * sy;
    const y0 = Math.min(ch - 2, Math.floor(fy));
    const wy = fy - y0;
    for (let x = 1; x <= r.w; x += 1) {
      const fx = x * sx;
      const x0 = Math.min(cw - 2, Math.floor(fx));
      const wx = fx - x0;
      const p00 = at(x0, y0), p10 = at(x0 + 1, y0);
      const p01 = at(x0, y0 + 1), p11 = at(x0 + 1, y0 + 1);
      const di = ((r.y + y - 1) * out.width + (r.x + x - 1)) * 4;
      for (let c = 0; c < 3; c += 1) {
        const plane = planes[c]!;
        const top = plane[p00]! * (1 - wx) + plane[p10]! * wx;
        const bottom = plane[p01]! * (1 - wx) + plane[p11]! * wx;
        out.data[di + c] = top * (1 - wy) + bottom * wy;
      }
      out.data[di + 3] = 255;
    }
  }
  return out;
}

/** Fill a rect with a solid background, tiled neighbour pixels, or diffusion. */
export function applyRepair(
  img: RasterImage,
  rect: Rect,
  method: FillMethod,
  background: Rgb,
): RasterImage {
  const r = clipRect(rect, img.width, img.height);
  if (!r.w || !r.h) return cloneRaster(img);
  if (method === 'inpaint') return inpaintRect(img, r);
  const out = cloneRaster(img);
  const bgA = background.a ?? 255;
  if (method === 'background' || (r.y === 0 && r.x === 0)) {
    for (let y = r.y; y < r.y + r.h; y += 1) {
      let di = (y * out.width + r.x) * 4;
      for (let x = 0; x < r.w; x += 1, di += 4) {
        out.data[di] = background.r;
        out.data[di + 1] = background.g;
        out.data[di + 2] = background.b;
        out.data[di + 3] = bgA;
      }
    }
    return out;
  }
  const useY = r.y > 0;
  for (let y = r.y; y < r.y + r.h; y += 1) {
    const cy = useY ? r.y - 1 - (y - r.y) % r.y : y;
    for (let x = r.x; x < r.x + r.w; x += 1) {
      // 'shift': tile real pixels from above (preferred) or from the left
      const cx = useY ? x : r.x - 1 - (x - r.x) % r.x;
      const si = (cy * img.width + cx) * 4;
      const di = (y * out.width + x) * 4;
      out.data[di] = img.data[si] ?? 0;
      out.data[di + 1] = img.data[si + 1] ?? 0;
      out.data[di + 2] = img.data[si + 2] ?? 0;
      out.data[di + 3] = img.data[si + 3] ?? 255;
    }
  }
  return out;
}

/** Cut `rect`, clear its origin using `fill`, then paste the cut at +(dx, dy). */
export function applyMove(
  img: RasterImage,
  rect: Rect,
  dx: number,
  dy: number,
  fill: FillMethod,
  background: Rgb,
): RasterImage {
  const r = clipRect(rect, img.width, img.height);
  if (!r.w || !r.h || (!dx && !dy)) return cloneRaster(img);
  const patch = new Uint8ClampedArray(r.w * r.h * 4);
  for (let y = 0; y < r.h; y += 1) {
    const si = ((r.y + y) * img.width + r.x) * 4;
    patch.set(img.data.subarray(si, si + r.w * 4), y * r.w * 4);
  }
  const out = applyRepair(img, r, fill, background);
  const tx = r.x + Math.round(dx);
  const ty = r.y + Math.round(dy);
  for (let y = 0; y < r.h; y += 1) {
    const gy = ty + y;
    if (gy < 0 || gy >= out.height) continue;
    for (let x = 0; x < r.w; x += 1) {
      const gx = tx + x;
      if (gx < 0 || gx >= out.width) continue;
      const si = (y * r.w + x) * 4;
      out.data.set(patch.subarray(si, si + 4), (gy * out.width + gx) * 4);
    }
  }
  return out;
}

const distToSegment = (p: Point, a: Point, b: Point): number => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};

/** Hit-test vector annotations in image coordinates, topmost first. */
export function hitTestAnnotation(annotations: Annotation[], p: Point, tolerance = 8): Annotation | null {
  for (let i = annotations.length - 1; i >= 0; i -= 1) {
    const a = annotations[i];
    if (!a) continue;
    if (a.kind === 'rect') {
      const r = a.rect;
      const nearEdge = Math.abs(p.x - r.x) <= tolerance || Math.abs(p.x - (r.x + r.w)) <= tolerance
        || Math.abs(p.y - r.y) <= tolerance || Math.abs(p.y - (r.y + r.h)) <= tolerance;
      if (nearEdge && p.x >= r.x - tolerance && p.x <= r.x + r.w + tolerance
        && p.y >= r.y - tolerance && p.y <= r.y + r.h + tolerance) return a;
    } else if (a.kind === 'arrow') {
      if (distToSegment(p, a.from, a.to) <= tolerance) return a;
    } else if (a.kind === 'text') {
      const w = Math.max(12, a.text.length * a.size * 0.6);
      if (p.x >= a.at.x - tolerance && p.x <= a.at.x + w + tolerance
        && p.y >= a.at.y - a.size - tolerance && p.y <= a.at.y + tolerance) return a;
    } else if (a.kind === 'scalebar') {
      const barPx = a.length * a.pxPerUnit;
      const labelHeight = Math.max(11, a.strokeWidth * 5);
      if (p.x >= a.at.x - tolerance && p.x <= a.at.x + barPx + tolerance
        && p.y >= a.at.y - labelHeight - tolerance && p.y <= a.at.y + a.strokeWidth + tolerance) return a;
    }
  }
  return null;
}

export function moveAnnotation(a: Annotation, dx: number, dy: number): Annotation {
  const shift = (p: Point): Point => ({ x: p.x + dx, y: p.y + dy });
  switch (a.kind) {
    case 'rect': return { ...a, rect: { ...a.rect, x: a.rect.x + dx, y: a.rect.y + dy } };
    case 'arrow': return { ...a, from: shift(a.from), to: shift(a.to) };
    case 'text':
    case 'scalebar': return { ...a, at: shift(a.at) };
  }
}

/** Deterministic provenance sidecar for reproducing the edited image. */
export function buildEditSidecar(sourceName: string, state: EditorState): string {
  return JSON.stringify({
    engine: 'ergalics-image-editor/1',
    source: sourceName,
    actions: state.actions.slice(0, state.cursor),
  }, null, 2);
}

/** Cap the working preview so a huge photograph cannot freeze the main thread. */
export function fitPreviewSize(width: number, height: number, maxEdge = 2048): { width: number; height: number; scale: number } {
  const scale = Math.min(1, maxEdge / Math.max(1, width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  };
}
