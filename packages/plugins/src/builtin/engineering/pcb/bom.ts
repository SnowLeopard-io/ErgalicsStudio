
import type { Component } from './types';

type RecordValue = Record<string, unknown>;
function record(value: unknown): RecordValue {
  return value !== null && typeof value === 'object' ? value as RecordValue : {};
}

/** Find the end of an embedded JSON object while respecting escaped strings. */
function embeddedObject(html: string, start: number): RecordValue {
  if (html[start] !== '{') throw new Error('Interactive BOM data must be a JSON object.');
  let depth = 0;
  let quoted = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (quoted && ch === '\\') i++;
    else if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === '{') depth++;
    else if (!quoted && ch === '}' && --depth === 0) {
      try {
        return record(JSON.parse(html.slice(start, i + 1)));
      } catch {
        throw new Error('Interactive BOM contains invalid JSON.');
      }
    }
  }
  throw new Error('Interactive BOM data is incomplete.');
}

export function parseBom(html: string): Component[] {
  // EasyEDA embeds a JSON object in a script. Read that object as data only.
  const marker = /<script\b[^>]*>\s*window\.files\s*=\s*/i.exec(html);
  if (!marker) throw new Error('Expected an EasyEDA Pro Interactive BOM export.');
  const start = marker.index + marker[0].length;
  const files = embeddedObject(html, start);
  if (typeof files.bom_merge !== 'string') throw new Error('Interactive BOM has no placement data.');
  const bom = record(JSON.parse(files.bom_merge)).data;
  const groups = typeof bom === 'string' ? record(JSON.parse(bom)).designator_info : undefined;
  if (!Array.isArray(groups) || groups.length !== 1) throw new Error('Expected one board in the Interactive BOM.');
  const components: Component[] = [];
  for (const side of ['top', 'bottom'] as const) {
    const rows = record(groups[0])[side];
    if (!Array.isArray(rows)) continue;
    for (const item of rows) {
      const row = record(item);
      if (row.is_mount === false || typeof row.des !== 'string' || !row.des) continue;
      const { x, y, dx, dy, ang, cx, cy } = record(row.ec);
      if (typeof x !== 'number' || typeof y !== 'number' || typeof dx !== 'number'
        || typeof dy !== 'number' || typeof ang !== 'number' || ![x, y, dx, dy, ang].every(Number.isFinite)
        || dx <= 0 || dy <= 0 || dx > 500 || dy > 500 || Math.abs(x) > 100_000 || Math.abs(y) > 100_000) continue;
      const angle = ang * Math.PI / 180;
      const offsetX = typeof cx === 'number' && Number.isFinite(cx) ? cx : 0;
      const offsetY = typeof cy === 'number' && Number.isFinite(cy) ? cy : 0;
      components.push({ ref: row.des, side, width: dx, depth: dy, angle,
        x: x + offsetX * Math.cos(angle) - offsetY * Math.sin(angle),
        y: y + offsetX * Math.sin(angle) + offsetY * Math.cos(angle) });
      if (components.length > 2000) throw new Error('Interactive BOM component limit exceeded.');
    }
  }
  if (!components.length) throw new Error('No placed components with dimensions were found.');
  return components;
}
