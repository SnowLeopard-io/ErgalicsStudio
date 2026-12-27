
import type { BomMesh, Component } from './types';
import { readBomMesh } from './bom-mesh';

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
  const preload = /window\.__ENGING_OBJ_PRELOAD__\s*=\s*/.exec(html);
  let sources: RecordValue = {};
  if (preload) {
    try {
      sources = embeddedObject(html, preload.index + preload[0].length);
    } catch {
      // A damaged optional 3D library must not prevent footprint import.
    }
  }
  const meshes = new Map<string, BomMesh | undefined>();
  let facesLeft = 500_000;
  let placedFacesLeft = 1_500_000;
  function resolveMesh(uuid: unknown) {
    if (typeof uuid !== 'string' || !Object.hasOwn(sources, uuid) || !facesLeft) return;
    if (meshes.has(uuid)) return meshes.get(uuid);
    const source = sources[uuid];
    if (typeof source !== 'string' || meshes.size >= 256) return;
    try {
      const mesh = readBomMesh(uuid, source, facesLeft);
      facesLeft -= mesh.index.length / 3;
      meshes.set(uuid, mesh);
      return mesh;
    } catch {
      meshes.set(uuid, undefined);
      return;
    }
  }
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
      const { x, y, ang, cx, cy } = record(row.ec);
      let { dx, dy } = record(row.ec);
      const model = record(row.model);
      const mesh = resolveMesh(model.uuid);
      const mil = 0.0254;
      // Plug-in modules can have a model and an insertion point but no pad envelope.
      const modelOnly = mesh && dx === 0 && dy === 0;
      if (modelOnly) {
        dx = Number(model.dx) * mil;
        dy = Number(model.dy) * mil;
      }
      if (typeof x !== 'number' || typeof y !== 'number' || typeof dx !== 'number'
        || typeof dy !== 'number' || typeof ang !== 'number' || ![x, y, dx, dy, ang].every(Number.isFinite)
        || dx <= 0 || dy <= 0 || dx > 500 || dy > 500 || Math.abs(x) > 100_000 || Math.abs(y) > 100_000) continue;
      const angle = ang * Math.PI / 180;
      const offsetX = modelOnly ? Number(model.x ?? 0) * mil : typeof cx === 'number' && Number.isFinite(cx) ? cx : 0;
      const offsetY = modelOnly ? Number(model.y ?? 0) * mil : typeof cy === 'number' && Number.isFinite(cy) ? cy : 0;
      if (![offsetX, offsetY].every((v) => Number.isFinite(v) && Math.abs(v) <= 500)) continue;
      const component: Component = { ref: row.des, side, width: dx, depth: dy, angle,
        x: x + offsetX * Math.cos(angle) - offsetY * Math.sin(angle),
        y: y + offsetX * Math.sin(angle) + offsetY * Math.cos(angle) };
      if (mesh && mesh.index.length / 3 <= placedFacesLeft) {
        const mm = (key: string) => Number(model[key] ?? 0) * mil;
        const rad = (key: string) => Number(model[key] ?? 0) * Math.PI / 180;
        const mx = mm('x');
        const my = mm('y');
        const size: [number, number, number] = [mm('dx'), mm('dy'), mm('dz')];
        const rotation: [number, number, number] = [rad('rx'), rad('ry'), rad('rz')];
        if ([mx, my, mm('z'), ...rotation, ...size].every((v) => Number.isFinite(v) && Math.abs(v) <= 500)
          && size.every((v) => v >= 0)) {
          component.model = { mesh, size, rotation, z: mm('z'),
            x: x + mx * Math.cos(angle) - my * Math.sin(angle),
            y: y + mx * Math.sin(angle) + my * Math.cos(angle) };
          placedFacesLeft -= mesh.index.length / 3;
        }
      }
      components.push(component);
      if (components.length > 2000) throw new Error('Interactive BOM component limit exceeded.');
    }
  }
  if (!components.length) throw new Error('No placed components with dimensions were found.');
  return components;
}
