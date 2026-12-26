
import type { DcMesh, DcOptions } from './dc';
import type { Board, Layer } from './types';

const MAX_PIXELS = 3_200_000;
const MAX_TRIANGLES = 450_000;

/** Mesh the occupied copper pixels themselves, so changing element pitch does
 * not resample the copper boundary or the position of an electrical contact. */
export function pixelCopperMesh(board: Board, layers: Layer[], options: DcOptions): DcMesh {
  const { width, height, bounds } = board;
  const [left, bottom, right, top] = bounds;
  const pixelX = (right - left) / width;
  const pixelY = (top - bottom) / height;
  const refine = Math.ceil(Math.max(pixelX, pixelY) / options.pitch);
  const stride = width * height;
  const count = stride * layers.length;
  if (count > MAX_PIXELS) throw new Error('DC grid exceeds 3,200,000 sample points.');
  if (!Number.isSafeInteger(refine) || refine > 16) throw new Error('Pixel refinement is too fine. Increase the mesh pitch.');

  const roots = new Int32Array(count).fill(-1);
  function find(node: number): number {
    while (roots[node] !== node) {
      roots[node] = roots[roots[node]!]!;
      node = roots[node]!;
    }
    return node;
  }
  function join(a: number, b: number) {
    const ar = find(a);
    const br = find(b);
    if (ar !== br) roots[br] = ar;
  }
  for (const [k, layer] of layers.entries()) {
    const offset = k * stride;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = y * width + x;
        if (!(layer.rgba[4 * p + 3]! >= 240)) continue;
        const i = offset + p;
        roots[i] = i;
        if (x > 0 && roots[i - 1]! >= 0) join(i, i - 1);
        if (y > 0 && roots[i - width]! >= 0) join(i, i - width);
      }
    }
  }
  function terminalPixel(terminal: DcOptions['source']): number {
    const layer = layers.findIndex(({ name }) => name === terminal.layer);
    const x = Math.floor((terminal.x - left) / pixelX);
    const y = Math.floor((terminal.y - bottom) / pixelY);
    const i = layer * stride + y * width + x;
    if (layer < 0 || x < 0 || x >= width || y < 0 || y >= height || roots[i] === undefined || roots[i]! < 0) {
      throw new Error('Choose terminal points on copper.');
    }
    return i;
  }
  const sourcePixel = terminalPixel(options.source);
  const sinkPixel = terminalPixel(options.sink);
  const topLayer = layers.findIndex(({ side }) => side === 'top');
  const bottomLayer = layers.findIndex(({ side }) => side === 'bottom');
  const holes: { top: number; bottom: number; drill: Board['drills'][number] }[] = [];
  const radialTolerance = Math.max(pixelX, pixelY);

  function rimPixel(layer: number, cx: number, cy: number, radius: number): number {
    // Search the nearest resolved copper cell at the drill rim. Its anchor is
    // fixed in raster space at all refinement levels.
    const limit = radius + radialTolerance;
    const x0 = Math.max(0, Math.floor((cx - limit - left) / pixelX));
    const x1 = Math.min(width - 1, Math.floor((cx + limit - left) / pixelX));
    const y0 = Math.max(0, Math.floor((cy - limit - bottom) / pixelY));
    const y1 = Math.min(height - 1, Math.floor((cy + limit - bottom) / pixelY));
    let best = -1;
    let distance = limit;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = layer * stride + y * width + x;
        if (roots[i]! < 0) continue;
        const dx = left + (x + 0.5) * pixelX - cx;
        const dy = bottom + (y + 0.5) * pixelY - cy;
        const d = Math.hypot(dx, dy);
        if (d < radius || d >= distance) continue;
        // Reject anchors where an empty artwork pixel separates copper
        // from a point halfway between the physical rim and the cell center.
        const r = (radius + d) / (2 * d);
        const u = Math.floor((cx + dx * r - left) / pixelX);
        const v = Math.floor((cy + dy * r - bottom) / pixelY);
        if (u < 0 || u >= width || v < 0 || v >= height
          || !(layers[layer]!.rgba[4 * (v * width + u) + 3]! >= 128)) continue;
        best = i;
        distance = d;
      }
    }
    return best;
  }

  if (topLayer >= 0 && bottomLayer >= 0) {
    for (const drill of board.drills) {
      const [x, y] = drill.start;
      if (drill.plating !== 'plated' || x !== drill.end[0] || y !== drill.end[1]) continue;
      const radius = drill.diameter / 2;
      const a = rimPixel(topLayer, x, y, radius);
      const b = rimPixel(bottomLayer, x, y, radius);
      if (a < 0 || b < 0) continue;
      join(a, b);
      holes.push({ top: a, bottom: b, drill });
    }
  }
  const network = find(sourcePixel);
  if (network !== find(sinkPixel)) throw new Error('Terminals are disconnected in the imported copper geometry.');

  const electrodes = new Map<number, Set<number>>();
  for (const pixel of [sourcePixel, sinkPixel]) electrodes.set(pixel, new Set());
  const connectedHoles = holes.filter(({ top }) => find(top) === network);
  for (const hole of connectedHoles) {
    electrodes.set(hole.top, new Set());
    electrodes.set(hole.bottom, new Set());
  }
  const vertexIds = new Map<number, number>();
  const points: number[] = [];
  const triangles: number[] = [];
  const dx = pixelX / refine;
  const dy = pixelY / refine;
  const columns = width * refine + 1;
  const perLayer = columns * (height * refine + 1);

  function vertex(layer: number, x: number, y: number, px: number, py: number): number {
    let key = 2 * (layer * perLayer + y * columns + x);
    // A point contact between diagonally adjacent pixels is insulating.
    // Split their shared corner unless an edge-adjacent cell exists.
    if (x % refine === 0 && y % refine === 0) {
      const gx = x / refine;
      const gy = y / refine;
      if (gx > 0 && gx < width && gy > 0 && gy < height) {
        const upperRight = layer * stride + gy * width + gx;
        const lowerLeft = roots[upperRight - width - 1]! >= 0;
        const upperLeft = roots[upperRight - 1]! >= 0;
        const lowerRight = roots[upperRight - width]! >= 0;
        const upper = roots[upperRight]! >= 0;
        if ((lowerLeft && upper && !upperLeft && !lowerRight)
          || (upperLeft && lowerRight && !lowerLeft && !upper)) {
          if (px === gx && (py === gy || py === gy - 1)) key++;
        }
      }
    }
    let id = vertexIds.get(key);
    if (id === undefined) {
      id = points.length / 3;
      vertexIds.set(key, id);
      points.push(left + x * dx, bottom + y * dy, layer);
    }
    return id;
  }

  const perPixel = 2 * refine * refine;
  for (let i = 0; i < count; i++) {
    if (roots[i]! < 0 || find(i) !== network) continue;
    if (triangles.length / 3 + perPixel > MAX_TRIANGLES) throw new Error('Active pixel DC mesh exceeds 450,000 triangles.');
    const layer = Math.floor(i / stride);
    const local = i % stride;
    const px = local % width;
    const py = Math.floor(local / width);
    const contact = electrodes.get(i);
    const startX = px * refine;
    const startY = py * refine;
    for (let y = startY; y < startY + refine; y++) {
      for (let x = startX; x < startX + refine; x++) {
        const a = vertex(layer, x, y, px, py);
        const b = vertex(layer, x + 1, y, px, py);
        const c = vertex(layer, x, y + 1, px, py);
        const d = vertex(layer, x + 1, y + 1, px, py);
        triangles.push(a, b, c, d, c, b);
        if (contact) {
          contact.add(a);
          contact.add(b);
          contact.add(c);
          contact.add(d);
        }
      }
    }
  }
  const contacts = [...electrodes.values()].map((nodes) => [...nodes]);
  const node = (pixel: number) => electrodes.get(pixel)!.values().next().value!;
  return {
    points, triangles, dx, dy, contacts, source: node(sourcePixel), sink: node(sinkPixel),
    barrels: connectedHoles.map(({ top, bottom, drill }) => ({
      a: node(top), b: node(bottom), position: drill.start, diameter: drill.diameter, via: drill.via,
    })),
  };
}
