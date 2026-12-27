
import { unzipSync } from 'fflate';
import { difference, intersection, union } from 'polyclip-ts';
import { parseBom } from './bom';
import { parseDrill } from './drill';
import { artworkBounds, parseGerber, type Exposure, type Shape } from './gerber';
import type { Board, Bounds, Component, Drill, InputFile, Layer, LayerKind, Point, Side } from './types';

import { DRILL_EXTENSIONS, GERBER_EXTENSIONS, MAX_UPLOAD } from './formats';
const MAX_ENTRIES = 64;
const MAX_LAYER_BYTES = 12 * 1024 * 1024;
const MAX_PIXELS = 12_000_000;

type FileKind = { kind: LayerKind; side: Side; order: number };
interface Artwork extends FileKind {
  name: string;
  exposures: Exposure[];
  bounds: Bounds;
}

const extension = (name: string) => name.slice(name.lastIndexOf('.')).toLowerCase();

function classify(name: string, text: string): FileKind {
  const attribute = /%TF\.FileFunction,([^*%]+)\*/i.exec(text)?.[1]?.toLowerCase().split(',') ?? [];
  const ext = extension(name);
  const lower = name.toLowerCase();
  const internal = /^\.g(\d+)$/.exec(ext);
  const order = Number(/^(?:l|in)(\d+)$/.exec(attribute[1] ?? '')?.[1] ?? internal?.[1] ?? 0);
  const side = attribute.includes('bot') || ['.gbl', '.gbs', '.gbo', '.gbp'].includes(ext) || /bottom/.test(lower)
    ? 'bottom' : attribute.includes('inr') || internal ? 'inner' : 'top';
  let kind: LayerKind = 'other';
  if (attribute[0] === 'profile' || ['.gko', '.gm1'].includes(ext) || /outline|edge[_. -]?cuts/.test(lower)) kind = 'profile';
  else if (attribute[0] === 'copper' || ['.gtl', '.gbl'].includes(ext) || internal || /[fb][_. -]cu\b/.test(lower)) kind = 'copper';
  else if (attribute[0] === 'soldermask' || ['.gts', '.gbs'].includes(ext) || /solder.?mask/.test(lower)) kind = 'mask';
  else if (attribute[0] === 'legend' || ['.gto', '.gbo'].includes(ext) || /silk/.test(lower)) kind = 'silk';
  else if (attribute[0] === 'paste' || ['.gtp', '.gbp'].includes(ext) || /paste/.test(lower)) kind = 'paste';
  return { kind, side, order };
}

function expand(files: InputFile[]) {
  const entries = new Map<string, Uint8Array>();
  let total = 0;
  for (const file of files) {
    const raw = new Uint8Array(file.bytes);
    if (raw.length > MAX_UPLOAD) throw new Error('PCB upload exceeds 32 MiB.');
    if (extension(file.name) !== '.zip') {
      entries.set(file.name, raw);
      continue;
    }
    let count = 0;
    const zip = unzipSync(raw, { filter: ({ name, originalSize, size }) => {
      if (++count > 512) throw new Error('Too many ZIP entries.');
      const ext = extension(name);
      if (!GERBER_EXTENSIONS.includes(ext) && !DRILL_EXTENSIONS.includes(ext)) return false;
      total += originalSize;
      if (originalSize > MAX_LAYER_BYTES || total > MAX_UPLOAD || originalSize > 1000 * Math.max(size, 1)) {
        throw new Error('PCB ZIP expansion limit exceeded.');
      }
      return true;
    } });
    for (const [name, bytes] of Object.entries(zip)) entries.set(name, bytes);
  }
  if (entries.size > MAX_ENTRIES) throw new Error('Too many PCB layers.');
  return entries;
}

function mergeBounds(all: Bounds[]): Bounds {
  const area: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const b of all) {
    area[0] = Math.min(area[0], b[0]);
    area[1] = Math.min(area[1], b[1]);
    area[2] = Math.max(area[2], b[2]);
    area[3] = Math.max(area[3], b[3]);
  }
  if (!area.every(Number.isFinite) || area[2] <= area[0] || area[3] <= area[1]
    || area.some((n) => Math.abs(n) > 100_000) || area[2] - area[0] > 5000 || area[3] - area[1] > 5000) {
    throw new Error('PCB outline or artwork bounds are missing or outside the supported size.');
  }
  return area;
}

export function polygonArea(ring: Point[]): number {
  return ring.reduce((sum, p, i) => {
    const q = ring[(i + 1) % ring.length]!;
    return sum + p[0] * q[1] - p[1] * q[0];
  }, 0) / 2;
}

export function contains(ring: Point[], [x, y]: Point): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i]!;
    const [bx, by] = ring[j]!;
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

export function profileContours(artwork: Exposure[]): Point[][] {
  const strokes: Point[][] = [];
  const rings: Point[][] = [];
  for (const { shapes } of artwork) {
    for (const { shape } of shapes) {
      if (shape.type !== 'path') continue;
      (shape.width ? strokes : rings).push(...shape.contours);
      if (strokes.length > 3000 || rings.length > 100) throw new Error('PCB profile contour limit exceeded.');
    }
  }
  const near = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.085;
  const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  while (strokes.length) {
    const chain = [...strokes.pop()!];
    while (!near(chain[0]!, chain.at(-1)!)) {
      let best = 0.085;
      let match = -1;
      let reverse = false;
      for (let i = 0; i < strokes.length; i++) {
        for (const reversed of [false, true]) {
          const candidate = reversed ? strokes[i]!.at(-1)! : strokes[i]![0]!;
          const gap = distance(chain.at(-1)!, candidate);
          if (gap >= best) continue;
          best = gap;
          match = i;
          reverse = reversed;
        }
      }
      if (match < 0) break;
      const stroke = strokes.splice(match, 1)[0]!;
      if (reverse) stroke.reverse();
      for (const point of stroke.slice(1)) chain.push(point);
    }
    if (chain.length >= 4 && near(chain[0]!, chain.at(-1)!)) rings.push(chain.slice(0, -1));
  }
  const closed = rings.filter((ring) => ring.length >= 3 && Math.abs(polygonArea(ring)) > 0.01)
    .sort((a, b) => Math.abs(polygonArea(b)) - Math.abs(polygonArea(a)));
  return resolveProfile(closed);
}

// Work from the largest contour inward. A routed cut crossing an edge
// removes material only inside the board. XOR would leave a floating strip.
export function resolveProfile(rings: Point[][]): Point[][] {
  if (rings.length > 100 || rings.reduce((count, ring) => count + ring.length, 0) > 15_000) {
    throw new Error('Board profile exceeded the substrate meshing limit.');
  }
  let solid: Point[][][] = [];
  const seen: Point[][] = [];
  for (const ring of rings) {
    const area = Math.abs(polygonArea(ring));
    if (seen.some((previous) => Math.abs(Math.abs(polygonArea(previous)) - area) < 1e-8
      && !difference([ring], [previous]).length)) continue;
    seen.push(ring);
    if (!solid.length) solid = [[ring]];
    else if (intersection(solid, [ring]).length) solid = difference(solid, [ring]);
    else solid = union(solid, [ring]);
  }
  return solid.flat().map((ring) => {
    const first = ring[0]!;
    const last = ring.at(-1)!;
    return first[0] === last[0] && first[1] === last[1] ? ring.slice(0, -1) : ring;
  }).sort((a, b) => Math.abs(polygonArea(b)) - Math.abs(polygonArea(a)));
}

function trace(ctx: OffscreenCanvasRenderingContext2D, shape: Shape) {
  if (shape.type === 'circle') {
    if (!(shape.radius > 0)) throw new Error('Invalid aperture circle.');
    ctx.arc(...shape.center, shape.radius, 0, Math.PI * 2);
  } else if (shape.type === 'rect') {
    const [x, y] = shape.center;
    ctx.roundRect(x - shape.width / 2, y - shape.height / 2, shape.width, shape.height, shape.radius);
  } else {
    for (const [first, ...rest] of shape.contours) {
      if (!first) continue;
      ctx.moveTo(...first);
      for (const p of rest) ctx.lineTo(...p);
      if (shape.width === 0) ctx.closePath();
    }
  }
}

function capsule(ctx: OffscreenCanvasRenderingContext2D, drill: Drill) {
  ctx.beginPath();
  if (drill.start[0] === drill.end[0] && drill.start[1] === drill.end[1]) {
    ctx.arc(...drill.start, drill.diameter / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.moveTo(...drill.start);
    ctx.lineTo(...drill.end);
    ctx.lineCap = 'round';
    ctx.lineWidth = drill.diameter;
    ctx.stroke();
  }
}

function drawArtwork(
  artwork: Artwork, bounds: Bounds, width: number, height: number, drills: Drill[],
  contours: Point[][], main: OffscreenCanvas, stamp: OffscreenCanvas,
): Uint8Array {
  const ctx = main.getContext('2d', { willReadFrequently: true })!;
  const scratch = stamp.getContext('2d')!;
  const sx = width / (bounds[2] - bounds[0]);
  const sy = height / (bounds[3] - bounds[1]);
  const setBoardTransform = (target: OffscreenCanvasRenderingContext2D) =>
    target.setTransform(sx, 0, 0, sy, -bounds[0] * sx, -bounds[1] * sy);
  ctx.resetTransform();
  ctx.clearRect(0, 0, width, height);
  setBoardTransform(ctx);
  for (const target of [ctx, scratch]) {
    target.fillStyle = '#fff';
    target.strokeStyle = '#fff';
    target.lineCap = 'round';
    target.lineJoin = 'round';
  }
  function render(target: OffscreenCanvasRenderingContext2D, shape: Shape) {
    target.beginPath();
    trace(target, shape);
    if (shape.type === 'path' && shape.width) {
      target.lineWidth = shape.width;
      target.stroke();
    } else target.fill('evenodd');
  }
  for (const exposure of artwork.exposures) {
    ctx.globalCompositeOperation = exposure.dark ? 'source-over' : 'destination-out';
    if (exposure.shapes.every(({ dark }) => dark)) {
      for (const { shape } of exposure.shapes) render(ctx, shape);
    } else {
      // A clear element of a macro removes ink from that flash only.
      const bounds = artworkBounds([exposure]);
      const x = Math.max(0, Math.floor((bounds[0] * sx + ctx.getTransform().e) - 2));
      const y = Math.max(0, Math.floor((bounds[1] * sy + ctx.getTransform().f) - 2));
      const w = Math.min(width, Math.ceil(bounds[2] * sx + ctx.getTransform().e + 2)) - x;
      const h = Math.min(height, Math.ceil(bounds[3] * sy + ctx.getTransform().f + 2)) - y;
      if (w <= 0 || h <= 0) continue;
      scratch.resetTransform();
      scratch.clearRect(x, y, w, h);
      setBoardTransform(scratch);
      for (const { dark, shape } of exposure.shapes) {
        scratch.globalCompositeOperation = dark ? 'source-over' : 'destination-out';
        render(scratch, shape);
      }
      ctx.resetTransform();
      ctx.drawImage(stamp, x, y, w, h, x, y, w, h);
      setBoardTransform(ctx);
    }
  }
  if (artwork.kind === 'mask' && contours.length) {
    // Mask Gerbers describe the openings. Render the mask material instead.
    scratch.resetTransform();
    scratch.clearRect(0, 0, width, height);
    setBoardTransform(scratch);
    scratch.globalCompositeOperation = 'source-over';
    render(scratch, { type: 'path', contours, width: 0 });
    scratch.globalCompositeOperation = 'destination-out';
    scratch.resetTransform();
    scratch.drawImage(main, 0, 0);
    ctx.resetTransform();
    ctx.clearRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(stamp, 0, 0);
    setBoardTransform(ctx);
  }
  if (artwork.kind === 'profile' && contours.length) {
    ctx.resetTransform();
    ctx.clearRect(0, 0, width, height);
    setBoardTransform(ctx);
    ctx.globalCompositeOperation = 'source-over';
    render(ctx, { type: 'path', contours: contours.map((ring) => [...ring, ring[0]!]), width: 1 / sx });
  } else if (artwork.kind !== 'profile') {
    if (contours.length && artwork.kind !== 'mask') {
      ctx.globalCompositeOperation = 'destination-in';
      render(ctx, { type: 'path', contours, width: 0 });
    }
    ctx.globalCompositeOperation = 'destination-out';
    for (const hole of drills) capsule(ctx, hole);
  }
  return new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer);
}

export function readBoard(files: InputFile[]): Board {
  const entries = expand(files);
  const artwork: Artwork[] = [];
  const uniqueDrills = new Map<string, Drill>();
  const warnings: string[] = [];
  let components: Component[] = [];
  const decoder = new TextDecoder();
  for (const [name, bytes] of entries) {
    const ext = extension(name);
    try {
      if (ext === '.html') components = parseBom(decoder.decode(bytes));
      else if (DRILL_EXTENSIONS.includes(ext)) {
        for (const drill of parseDrill(name, decoder.decode(bytes))) {
          const key = [...[drill.start.join(','), drill.end.join(',')].sort(), drill.diameter].join(':');
          const previous = uniqueDrills.get(key);
          if (!previous || drill.via || (previous.plating === 'unknown' && drill.plating !== 'unknown')) {
            uniqueDrills.set(key, drill);
          }
        }
      }
      else if (GERBER_EXTENSIONS.includes(ext)) {
        if (bytes.length > MAX_LAYER_BYTES) throw new Error('Layer exceeds the size limit.');
        const source = decoder.decode(bytes);
        if (/%TF\.FilePolarity,Negative\*/i.test(source)) throw new Error('Negative file polarity is unsupported.');
        const exposures = parseGerber(source);
        artwork.push({ name, ...classify(name, source), exposures, bounds: artworkBounds(exposures) });
      } else throw new Error('Unsupported PCB format.');
    } catch (error) {
      warnings.push(name + ' — ' + (error instanceof Error ? error.message : String(error)));
    }
  }
  const drills = [...uniqueDrills.values()];
  if (!artwork.length && !drills.length) throw new Error(warnings.join('\n') || 'No Gerber or Excellon data found.');
  if (drills.length > 30_000) throw new Error('Total drill count exceeds 30,000.');
  const profiles = artwork.filter((layer) => layer.kind === 'profile');
  let contours: Point[][] = [];
  try {
    contours = profileContours(profiles.flatMap((layer) => layer.exposures));
  } catch (error) {
    warnings.push(String(error));
  }
  if (!contours.length) warnings.push('No closed board profile. The stack has no substrate body.');
  const boardLayers = artwork.filter((layer) => layer.kind === 'copper');
  const bounds = mergeBounds(artwork.length
    ? (profiles.length ? profiles : boardLayers.length ? boardLayers : artwork).map((layer) => layer.bounds)
    : drills.map(({ start, end, diameter: d }) => [
      Math.min(start[0], end[0]) - d / 2, Math.min(start[1], end[1]) - d / 2,
      Math.max(start[0], end[0]) + d / 2, Math.max(start[1], end[1]) + d / 2,
    ]));
  const margin = 0.1;
  bounds[0] -= margin;
  bounds[1] -= margin;
  bounds[2] += margin;
  bounds[3] += margin;
  const w = bounds[2] - bounds[0];
  const h = bounds[3] - bounds[1];
  const factor = Math.min(2048 / Math.max(w, h), Math.sqrt(MAX_PIXELS / (w * h * Math.max(artwork.length, 1))), 40);
  const width = Math.max(1, Math.floor(w * factor));
  const height = Math.max(1, Math.floor(h * factor));
  const canvas = new OffscreenCanvas(width, height);
  const stamp = new OffscreenCanvas(width, height);
  const layers: Layer[] = [];
  for (const layer of artwork) {
    try {
      const { name, kind, side, order } = layer;
      layers.push({ name, kind, side, order, rgba: drawArtwork(layer, bounds, width, height, drills, contours, canvas, stamp) });
    } catch (error) {
      warnings.push(layer.name + ' — ' + String(error));
    }
  }
  if (!layers.length && !drills.length) throw new Error(warnings.join('\n'));
  if (components.some(({ x, y }) => x < bounds[0] || x > bounds[2] || y < bounds[1] || y > bounds[3])) {
    warnings.push('Some BOM placements are outside the Gerber bounds. Verify that the files use the same origin.');
  }
  return { bounds, width, height, contours, layers, drills, components, warnings };
}
