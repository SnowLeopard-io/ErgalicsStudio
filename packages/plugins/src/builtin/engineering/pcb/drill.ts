
import type { Drill, Point } from './types';

/** Excellon absolute drill hits and straight G85 slots. Coordinates are in mm. */
export function parseDrill(name: string, text: string): Drill[] {
  const plating = /NON[_ -]?PLATED|\bNPTH\b/i.test(text + '\n' + name) ? 'unplated'
    : /TYPE\s*=\s*PLATED|(?:^|[_-])PTH(?:[_\-.]|$)/im.test(text + '\n' + name)
      ? 'plated' : 'unknown';
  const via = plating === 'plated' && /(?:^|[_ -])via(?:[_ .-]|$)/i.test(name);
  let scale = 0;
  let trailing = false;
  let format: Point | undefined;
  let tool: number | undefined;
  let point: Point = [0, 0];
  const tools = new Map<number, number>();
  const drills: Drill[] = [];

  function position(command: string, origin: Point): Point {
    const result: Point = [...origin];
    for (const [, axis, coordinate] of command.matchAll(/([XY])([+-]?(?:\d+(?:\.\d*)?|\.\d+))/g)) {
      const word = coordinate!;
      const negative = word.startsWith('-');
      let digits = word.replace(/^[+-]/, '');
      if (!digits.includes('.')) {
        if (!format) throw new Error('Implicit Excellon coordinates require a FILE_FORMAT or zero template.');
        if (digits.length > format[0] + format[1]) throw new Error('Invalid Excellon coordinate width.');
        if (trailing) digits = digits.padEnd(format[0] + format[1], '0');
      }
      const value = Number(digits) / (digits.includes('.') ? 1 : 10 ** format![1]);
      result[axis === 'X' ? 0 : 1] = value * scale * (negative ? -1 : 1);
    }
    return result;
  }

  for (const line of text.toUpperCase().split(/\r?\n/)) {
    const explicit = /FILE_FORMAT\s*=\s*(\d):(\d)/.exec(line);
    if (explicit) format = [Number(explicit[1]), Number(explicit[2])];
    const command = line.split(';', 1)[0]!.trim().replace(/\s+/g, '');
    if (!command || /^(?:M48|M95|G90|G05|%)$/.test(command)) continue;
    if (/^M(?:30|00)$/.test(command)) break;
    const units = /^(METRIC|INCH|M71|M72)(?:,(LZ|TZ))?(?:,(0+)\.(0+))?$/.exec(command);
    if (units) {
      scale = units[1] === 'METRIC' || units[1] === 'M71' ? 1 : 25.4;
      if (units[2]) trailing = units[2] === 'LZ';
      if (units[3]) format = [units[3].length, units[4]!.length];
      continue;
    }
    const selection = /^T(\d+)(?:[FS][\d.]+)*(?:C([\d.]+)(?:[FS][\d.]+)*)?$/.exec(command);
    if (selection) {
      tool = Number(selection[1]);
      if (selection[2]) tools.set(tool, Number(selection[2]));
      continue;
    }
    if (!/^(?:(?:[XY][+-]?(?:\d+(?:\.\d*)?|\.\d+))+(?:G85(?:[XY][+-]?(?:\d+(?:\.\d*)?|\.\d+))+)?|G85(?:[XY][+-]?(?:\d+(?:\.\d*)?|\.\d+))+)$/.test(command)) throw new Error('Unsupported Excellon command or routed drill mode.');
    const diameter = (tools.get(tool ?? -1) ?? 0) * scale;
    if (!(diameter > 0 && diameter < 100)) throw new Error('Invalid Excellon tool or units.');
    const [first, second] = command.split('G85');
    const start = position(first!, point);
    const end = second === undefined ? start : position(second, start);
    drills.push({ start, end, diameter, plating, via: via && second === undefined });
    if (drills.length > 30_000) throw new Error('Excellon drill limit exceeded.');
    point = end;
  }
  return drills;
}
