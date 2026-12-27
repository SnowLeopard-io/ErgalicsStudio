
import type { Bounds, Point } from './types';

export type Shape =
  | { type: 'circle'; center: Point; radius: number }
  | { type: 'rect'; center: Point; width: number; height: number; radius: number }
  | { type: 'path'; contours: Point[][]; width: number };

export interface Exposure {
  dark: boolean;
  shapes: { dark: boolean; shape: Shape }[];
}

interface Aperture {
  width?: number;
  shapes: Exposure['shapes'];
}

const TAU = 2 * Math.PI;
const equal = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-7;
const circle = (radius: number, center: Point = [0, 0]): Shape => ({ type: 'circle', center, radius });
const path = (contours: Point[][], width = 0): Shape => ({ type: 'path', contours, width });

function arc(start: Point, end: Point, i: number, j: number, cw: boolean, single: boolean): Point[] {
  const candidates: Point[] = single ? [[i, j], [-i, j], [i, -j], [-i, -j]] : [[i, j]];
  const arcs = candidates.map(([x, y]) => {
    const center: Point = [start[0] + x, start[1] + y];
    const radius = Math.hypot(x, y);
    const endRadius = Math.hypot(end[0] - center[0], end[1] - center[1]);
    const a = Math.atan2(-y, -x);
    const b = Math.atan2(end[1] - center[1], end[0] - center[0]);
    const sweep = equal(start, end) && !single ? TAU : ((cw ? a - b : b - a) + TAU) % TAU;
    return { center, radius, a, sweep, error: Math.abs(radius - endRadius) };
  }).filter(({ sweep }) => !single || sweep <= Math.PI / 2 + 1e-4);
  const best = arcs.sort((a, b) => a.error - b.error)[0];
  if (!best || !best.radius || best.error > Math.max(0.01, best.radius * 0.001)) {
    throw new Error('Invalid Gerber arc geometry.');
  }
  const { center, radius, a, sweep } = best;
  // Approximate the curve to a 5 µm sagitta with a maximum angle of 15°.
  const step = Math.min(Math.PI / 12, 2 * Math.acos(Math.max(-1, 1 - 0.005 / radius)));
  const count = Math.max(1, Math.min(2048, Math.ceil(sweep / step)));
  const points: Point[] = [start];
  for (let k = 1; k < count; k++) {
    const angle = a + (cw ? -1 : 1) * sweep * k / count;
    points.push([center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)]);
  }
  points.push(end);
  return points;
}

function translated(shape: Shape, [x, y]: Point): Shape {
  const move = (point: Point): Point => [point[0] + x, point[1] + y];
  return shape.type === 'path' ? { ...shape, contours: shape.contours.map((ring) => ring.map(move)) }
    : { ...shape, center: move(shape.center) };
}

function polygon(count: number, radius: number, angle: number, center: Point = [0, 0]): Shape {
  if (!Number.isInteger(count) || count < 3 || count > 100) throw new Error('Invalid aperture polygon.');
  return path([Array.from({ length: count }, (_, index): Point => [
    center[0] + radius * Math.cos(angle + TAU * index / count),
    center[1] + radius * Math.sin(angle + TAU * index / count),
  ])]);
}

/** Evaluate the Gerber macro grammar without running input as JavaScript. */
function expression(source: string, variables: Map<number, number>): number {
  const tokens = source.match(/\$\d+|\d+(?:\.\d*)?|\.\d+|[-+xX*/()]/g) ?? [];
  if (tokens.join('') !== source || tokens.length > 128) throw new Error('Invalid macro expression.');
  let index = 0;
  function atom(): number {
    const token = tokens[index++];
    if (token === '-') return -atom();
    if (token === '+') return atom();
    if (token === '(') {
      const value = sum();
      if (tokens[index++] !== ')') throw new Error('Unbalanced macro expression.');
      return value;
    }
    return token?.startsWith('$') ? variables.get(Number(token.slice(1))) ?? 0 : Number(token);
  }
  function product(): number {
    let value = atom();
    while (/^[xX*/]$/.test(tokens[index] ?? '')) {
      const operator = tokens[index++];
      const term = atom();
      value = operator === '/' ? value / term : value * term;
    }
    return value;
  }
  function sum(): number {
    let value = product();
    while (tokens[index] === '+' || tokens[index] === '-') {
      const operator = tokens[index++];
      const term = product();
      value += operator === '+' ? term : -term;
    }
    return value;
  }
  const value = sum();
  if (index !== tokens.length || !Number.isFinite(value)) throw new Error('Invalid macro value.');
  return value;
}

function macro(blocks: string[], args: number[], units: number): Aperture {
  const variables = new Map(args.map((n, i) => [i + 1, n]));
  const shapes: Exposure['shapes'] = [];
  for (const block of blocks) {
    if (/^0(?:[ ,]|$)/.test(block)) continue;
    const assignment = /^\$(\d+)=(.*)$/.exec(block);
    if (assignment) {
      variables.set(Number(assignment[1]), expression(assignment[2]!, variables));
      continue;
    }
    const [code, exposure, ...v] = block.split(',').map((word) => expression(word, variables));
    const required = code === 1 ? 3 : code === 2 || code === 20 ? 6
      : code === 4 || code === 5 || code === 21 || code === 22 ? 5 : 0;
    if (v.length < required || (exposure !== 0 && exposure !== 1)) throw new Error('Invalid aperture macro parameters.');
    const angle = (v.at(-1) ?? 0) * Math.PI / 180;
    const point = (x: number, y: number): Point => [
      units * (x * Math.cos(angle) - y * Math.sin(angle)),
      units * (x * Math.sin(angle) + y * Math.cos(angle)),
    ];
    let shape: Shape;
    if (code === 1) {
      const center: Point = v.length === 3 ? [v[1]! * units, v[2]! * units] : point(v[1]!, v[2]!);
      shape = circle(v[0]! * units / 2, center);
    } else if (code === 20 || code === 2) {
      const [width, ax, ay, bx, by] = v as [number, number, number, number, number];
      const length = Math.hypot(bx - ax, by - ay);
      if (length === 0) continue;
      const dx = -(by - ay) * width / (2 * length);
      const dy = (bx - ax) * width / (2 * length);
      shape = path([[point(ax + dx, ay + dy), point(bx + dx, by + dy),
        point(bx - dx, by - dy), point(ax - dx, ay - dy)]]);
    } else if (code === 21 || code === 22) {
      const [width, height, x, y] = v as [number, number, number, number];
      const left = code === 21 ? x - width / 2 : x;
      const bottom = code === 21 ? y - height / 2 : y;
      shape = path([[point(left, bottom), point(left + width, bottom),
        point(left + width, bottom + height), point(left, bottom + height)]]);
    } else if (code === 4) {
      const count = v[0]!;
      if (!Number.isInteger(count) || count < 3 || count > 1000 || v.length !== 2 * count + 4) {
        throw new Error('Invalid macro outline.');
      }
      shape = path([Array.from({ length: count }, (_, i) => point(v[1 + 2 * i]!, v[2 + 2 * i]!))]);
    } else if (code === 5) {
      shape = polygon(v[0]!, v[3]! * units / 2, angle, point(v[1]!, v[2]!));
    } else {
      throw new Error('Unsupported aperture macro primitive ' + code + '.');
    }
    shapes.push({ dark: exposure === 1, shape });
  }
  return { shapes };
}

function defineAperture(type: string, args: number[], units: number, blocks?: string[]): Aperture {
  if (blocks) return macro(blocks, args, units);
  const [a = 0, b = 0, c = 0, d = 0] = args;
  if (!(a > 0)) throw new Error('Invalid Gerber aperture size.');
  let shape: Shape;
  let hole: number | undefined;
  if (type === 'C') {
    shape = circle(a * units / 2);
    hole = b;
  } else if ((type === 'R' || type === 'O') && b > 0) {
    shape = { type: 'rect', center: [0, 0], width: a * units, height: b * units,
      radius: type === 'O' ? Math.min(a, b) * units / 2 : 0 };
    hole = c;
  } else if (type === 'P') {
    shape = polygon(b, a * units / 2, c * Math.PI / 180);
    hole = d;
  } else {
    throw new Error('Unsupported Gerber aperture ' + type + '.');
  }
  const shapes = [{ dark: true, shape }];
  if (hole && hole > 0) shapes.push({ dark: false, shape: circle(hole * units / 2) });
  return { width: type === 'C' && !hole ? a * units : undefined, shapes };
}

export function parseGerber(text: string): Exposure[] {
  const macros = new Map<string, string[]>();
  const apertures = new Map<number, Aperture>();
  const result: Exposure[] = [];
  let units = 0;
  let digits: [number, number, number, number] | undefined;
  let leading = true;
  let previous: Point = [0, 0];
  let interpolation = 1;
  let operation = 0;
  let aperture: Aperture | undefined;
  let dark = true;
  let single = false;
  let region: Point[][] | undefined;
  let contour: Point[] | undefined;
  let vertexCount = 0;

  function coordinate(value: string | undefined, axis: 0 | 1, fallback: number): number {
    if (value === undefined) return fallback;
    if (!units || !digits) throw new Error('Gerber units or coordinate format is missing.');
    const n = Number(value);
    const [whole, fraction] = axis === 0 ? [digits[0], digits[1]] : [digits[2], digits[3]];
    const length = value.replace(/^[+-]/, '').length;
    if (length > whole + fraction && !value.includes('.')) throw new Error('Gerber coordinate is too wide.');
    const exponent = leading ? -fraction : whole - length;
    return n * units * (value.includes('.') ? 1 : 10 ** exponent);
  }
  function add(shapes: Exposure['shapes']) {
    if (result.length >= 200_000) throw new Error('Gerber operation limit exceeded.');
    result.push({ dark, shapes });
  }
  function extended(block: string) {
    const parts = block.split('*').filter(Boolean);
    if (parts[0]?.startsWith('AM')) {
      if (parts.length > 256) throw new Error('Aperture macro limit exceeded.');
      macros.set(parts[0].slice(2), parts.slice(1));
      return;
    }
    for (const part of parts) {
      const fmt = /^FS([LT])AX(\d)(\d)Y(\d)(\d)$/.exec(part);
      const definition = /^ADD(\d+)([^,]+),?(.*)$/.exec(part);
      if (fmt) {
        leading = fmt[1] === 'L';
        digits = [Number(fmt[2]), Number(fmt[3]), Number(fmt[4]), Number(fmt[5])];
      } else if (part === 'MOMM' || part === 'MOIN') {
        units = part === 'MOMM' ? 1 : 25.4;
      } else if (definition) {
        if (!units || apertures.size >= 4096) throw new Error('Invalid units or too many apertures.');
        const args = definition[3] ? definition[3].split('X').map(Number) : [];
        if (!args.every(Number.isFinite)) throw new Error('Invalid aperture arguments.');
        apertures.set(Number(definition[1]), defineAperture(definition[2]!, args, units, macros.get(definition[2]!)));
      } else if (part === 'LPD' || part === 'LPC') {
        dark = part === 'LPD';
      } else if (/^(?:TF\.|TA\.|TO\.|TD|LN|IPPOS$|SR$|LMN$|LR0$|LS1$)/.test(part)) {
        continue;
      } else {
        throw new Error('Unsupported Gerber extended command ' + part.slice(0, 20) + '.');
      }
    }
  }

  const source = text.replace(/\uFEFF/g, '');
  for (const token of source.matchAll(/%([^%]*)%|([^%*]+)\*/g)) {
    if (token[1] !== undefined) {
      extended(token[1].replace(/\s/g, ''));
      continue;
    }
    let command = token[2]!.replace(/\s/g, '');
    if (!command || /^G0?4/.test(command)) continue;
    if (command === 'M02' || command === 'M2') break;
    if (command === 'G36') {
      if (region) throw new Error('Nested Gerber region.');
      region = [];
      continue;
    }
    if (command === 'G37') {
      if (!region) throw new Error('Unmatched Gerber region end.');
      if (region.length) add([{ dark: true, shape: path(region) }]);
      region = undefined;
      contour = undefined;
      continue;
    }
    if (command === 'G74' || command === 'G75') {
      single = command === 'G74';
      continue;
    }
    if (command === 'G90') continue;
    command = command.replace(/^G54/, '');
    const interp = /^G0?([123])(?!\d)/.exec(command);
    if (interp) {
      interpolation = Number(interp[1]);
      command = command.slice(interp[0].length);
    }
    if (!command) continue;
    const data: Record<string, string> = {};
    const words = Array.from(command.matchAll(/([XYIJD])([+-]?(?:\d+(?:\.\d*)?|\.\d+))/g));
    if (words.map((word) => word[0]).join('') !== command) throw new Error('Unsupported Gerber command ' + command.slice(0, 20) + '.');
    for (const [, key, value] of words) data[key!] = value!;
    if (data.D !== undefined) {
      const d = Number(data.D);
      if (d >= 10 && Object.keys(data).length === 1) {
        aperture = apertures.get(d);
        if (!aperture) throw new Error('Undefined Gerber aperture.');
        continue;
      }
      if (d < 1 || d > 3) throw new Error('Invalid Gerber operation.');
      operation = d;
    }
    const next: Point = [coordinate(data.X, 0, previous[0]), coordinate(data.Y, 1, previous[1])];
    if (operation === 1) {
      const points = interpolation === 1 ? [previous, next]
        : arc(previous, next, coordinate(data.I, 0, 0), coordinate(data.J, 1, 0), interpolation === 2, single);
      vertexCount += points.length;
      if (vertexCount > 1_000_000) throw new Error('Gerber path vertex limit exceeded.');
      if (region) {
        if (!contour) region.push(contour = [previous]);
        for (const vertex of points.slice(1)) contour.push(vertex);
      } else {
        if (!aperture?.width) throw new Error('Only solid circular apertures are supported for Gerber strokes.');
        add([{ dark: true, shape: path([points], aperture.width) }]);
      }
    } else if (operation === 2) {
      contour = undefined;
    } else if (operation === 3) {
      if (!aperture || region) throw new Error('Invalid Gerber flash.');
      add(aperture.shapes.map(({ dark: ink, shape }) => ({ dark: ink, shape: translated(shape, next) })));
    } else {
      throw new Error('Missing Gerber interpolation operation.');
    }
    previous = next;
  }
  if (region || !result.length) throw new Error('Incomplete or empty Gerber layer.');
  return result;
}

export function artworkBounds(exposures: Exposure[]): Bounds {
  const b: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
  function include([x, y]: Point, rx: number, ry: number) {
    b[0] = Math.min(b[0], x - rx);
    b[1] = Math.min(b[1], y - ry);
    b[2] = Math.max(b[2], x + rx);
    b[3] = Math.max(b[3], y + ry);
  }
  for (const { shapes } of exposures) {
    for (const { shape } of shapes) {
      if (shape.type === 'circle') include(shape.center, shape.radius, shape.radius);
      else if (shape.type === 'rect') include(shape.center, shape.width / 2, shape.height / 2);
      else for (const ring of shape.contours) for (const p of ring) include(p, shape.width / 2, shape.width / 2);
    }
  }
  return b;
}
