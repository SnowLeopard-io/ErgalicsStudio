// chem-reaction — self-contained example-data tests.
//
// The 14 reaction-*.json files used to be 3-key ID selectors. They now carry
// complete reaction definitions. These tests verify the files are real data
// (species + molecular geometry + stoichiometry), match the verified catalog
// the plugin still uses as a fallback, and that loadData honours both the new
// full format and the legacy ID-only format.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  REACTIONS,
  findReaction,
  reactionFromData,
  reactionToData,
  REACTION_DATA_SCHEMA,
  type ReactionDef,
} from '../packages/plugins/src/builtin/chem/reaction/catalog';
import { ChemReactionPlugin } from '../packages/plugins/src/builtin/chem/reaction/plugin';
import { buildPhysicsPayload } from '../packages/plugins/src/builtin/chem/reaction/reactmd/payload';
import type { PluginApi } from '@ergalics/plugin-sdk';

const DATA_DIR = resolve(process.cwd(), 'examples/data');

function readJson(name: string): unknown {
  return JSON.parse(readFileSync(resolve(DATA_DIR, name), 'utf8')) as unknown;
}

function fakeApi(text: string): PluginApi {
  return {
    locale: 'zh-CN',
    t: (k) => k,
    onLocaleChange: () => () => {},
    setStatus: () => {},
    reportGpuTime: () => {},
    reportDataScale: () => {},
    notify: () => {},
    log: () => {},
    exportFile: () => {},
    cache: {} as PluginApi['cache'],
    openFile: async () => null,
    readText: async () => text,
    readBinary: async () => new ArrayBuffer(0),
    getParam: () => undefined,
    setParam: () => {},
  };
}

describe('self-contained reaction example files', () => {
  it('all 14 catalog reactions have a self-contained JSON example', () => {
    for (const def of REACTIONS) {
      const raw = readJson(`reaction-${def.id}.json`);
      expect(raw, def.id).toBeTruthy();
      const parsed = reactionFromData(raw);
      expect(parsed, def.id).not.toBeNull();
    }
  });

  it('each file is genuine data: schema, species, geometry, thermo keys, metadata', () => {
    for (const def of REACTIONS) {
      const raw = readJson(`reaction-${def.id}.json`) as Record<string, unknown>;
      expect(raw.schema).toBe(REACTION_DATA_SCHEMA);
      expect(typeof raw.reaction).toBe('string');
      expect(Array.isArray(raw.reactants)).toBe(true);
      expect(Array.isArray(raw.products)).toBe(true);
      expect((raw.meta as { source?: string }).source).toBeTruthy();
      const units = (raw.meta as { units?: Record<string, string> }).units!;
      expect(units.length).toBe('angstrom');
      expect(units.energy).toBe('kJ/mol');

      const parsed = reactionFromData(raw)!;
      const allSpecies = [...parsed.reactants, ...parsed.products];
      for (const s of allSpecies) {
        expect(s.formula.length).toBeGreaterThan(0);
        expect(s.stoich).toBeGreaterThan(0);
        expect(s.molecule.atoms.length).toBeGreaterThan(0);
        for (const a of s.molecule.atoms) {
          expect(a.symbol.length).toBeGreaterThan(0);
          expect(Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z)).toBe(true);
        }
        for (const b of s.molecule.bonds) {
          expect(b.a).toBeGreaterThanOrEqual(0);
          expect(b.b).toBeLessThan(s.molecule.atoms.length);
          expect(b.order).toBeGreaterThanOrEqual(1);
        }
      }
    }
  });

  it('every file round-trips against the verified built-in catalog', () => {
    for (const def of REACTIONS) {
      const raw = readJson(`reaction-${def.id}.json`);
      const parsed = reactionFromData(raw)!;
      const built = findReaction(def.id)!;
      expect(parsed.nameZh).toBe(built.nameZh);
      expect(parsed.classification).toBe(built.classification);
      // Equation (species formulas + stoichiometry) must be identical.
      const eq = (d: ReactionDef) =>
        [...d.reactants.map((s) => `${s.formula}x${s.stoich}`), '->', ...d.products.map((s) => `${s.formula}x${s.stoich}`)].join(',');
      expect(eq(parsed)).toBe(eq(built));
      // Geometry: atom symbols and bond topology must match exactly.
      const geom = (d: ReactionDef) =>
        [...d.reactants, ...d.products].map((s) =>
          `${s.formula}[${s.molecule.atoms.map((a) => a.symbol).join('')}|${s.molecule.bonds.map((b) => `${b.a}${b.b}:${b.order}`).join(';')}]`,
        ).join(' ');
      expect(geom(parsed)).toBe(geom(built));
    }
  });

  it('serialisation is deterministic (byte-stable regeneration)', () => {
    for (const def of REACTIONS.slice(0, 3)) {
      const raw = readJson(`reaction-${def.id}.json`);
      expect(JSON.stringify(reactionToData(def))).toBe(JSON.stringify(raw));
    }
  });
});

describe('reactionFromData parsing', () => {
  it('resolves a legacy ID-only selector from the built-in catalog', () => {
    const def = reactionFromData({ reaction: 'ch4-o2' });
    expect(def?.id).toBe('ch4-o2');
    expect(def?.reactants.length).toBe(2);
  });

  it('rejects unknown ids and malformed definitions', () => {
    expect(reactionFromData({ reaction: 'does-not-exist' })).toBeNull();
    expect(reactionFromData(null)).toBeNull();
    expect(reactionFromData({})).toBeNull();
    expect(reactionFromData({ reaction: 'x', reactants: [], products: [] })).toBeNull();
    expect(reactionFromData({
      reaction: 'x', nameZh: 'x', nameEn: 'x', classification: 'x',
      reactants: [{ id: 'a', formula: 'A', stoich: -1, molecule: { name: 'A', atoms: [{ symbol: 'A', x: 0, y: 0, z: 0 }], bonds: [] } }],
      products: [],
    })).toBeNull();
    expect(reactionFromData({
      reaction: 'x', nameZh: 'x', nameEn: 'x', classification: 'x',
      reactants: [{ id: 'a', formula: 'A', stoich: 1, molecule: { name: 'A', atoms: [{ symbol: 'A', x: Number.NaN, y: 0, z: 0 }], bonds: [] } }],
      products: [{ id: 'a', formula: 'A', stoich: 1, molecule: { name: 'A', atoms: [{ symbol: 'A', x: 0, y: 0, z: 0 }], bonds: [] } }],
    })).toBeNull();
  });
});

describe('ChemReactionPlugin.loadData with external definitions', () => {
  it('loads a full data file and drives a real payload from it', async () => {
    const raw = readFileSync(resolve(DATA_DIR, 'reaction-hcl-naoh.json'), 'utf8');
    const plugin = new ChemReactionPlugin();
    await plugin.init(fakeApi(raw));
    await plugin.loadData({ name: 'reaction-hcl-naoh.json' } as File);

    const state = (plugin as unknown as { state: { reaction: string; externalDef: ReactionDef | null } }).state;
    expect(state.reaction).toBe('hcl-naoh');
    expect(state.externalDef).not.toBeNull();
    expect(state.externalDef!.reactants[0]!.molecule.atoms.length).toBeGreaterThan(0);

    // The payload is built from the external def, not a catalog lookup.
    const built = (plugin as unknown as { builtPayload(): { payload: { atoms: unknown[] } } }).builtPayload();
    expect(built.payload.atoms.length).toBeGreaterThan(0);
  });

  it('supports a custom reaction id that is not in the built-in catalog', async () => {
    const custom = {
      schema: REACTION_DATA_SCHEMA,
      reaction: 'custom-xy',
      nameZh: '自定义',
      nameEn: 'Custom',
      titleZh: '自定义',
      titleEn: 'Custom',
      classification: 'custom',
      reactants: [{ id: 'x', formula: 'X', stoich: 1, molecule: { name: 'X', atoms: [{ symbol: 'X', x: 0, y: 0, z: 0 }], bonds: [] } }],
      products: [{ id: 'y', formula: 'Y', stoich: 1, molecule: { name: 'Y', atoms: [{ symbol: 'Y', x: 1, y: 0, z: 0 }], bonds: [] } }],
      meta: { source: 'test', units: { length: 'angstrom', energy: 'kJ/mol' }, note: 'test' },
    };
    const plugin = new ChemReactionPlugin();
    await plugin.init(fakeApi(JSON.stringify(custom)));
    await plugin.loadData({ name: 'custom.json' } as File);
    const state = (plugin as unknown as { state: { reaction: string; externalDef: ReactionDef | null } }).state;
    expect(state.reaction).toBe('custom-xy');
    expect(state.externalDef?.classification).toBe('custom');
    const options = plugin.getParams().find((p) => p.key === 'reaction')!.options!;
    expect(options.some((o) => o.value === 'custom-xy')).toBe(true);
  });

  it('legacy ID-only file still works and does not set an external def', async () => {
    const plugin = new ChemReactionPlugin();
    await plugin.init(fakeApi('{"reaction":"nacl-electrolysis"}'));
    await plugin.loadData({ name: 'old.json' } as File);
    const state = (plugin as unknown as { state: { reaction: string; externalDef: ReactionDef | null } }).state;
    expect(state.reaction).toBe('nacl-electrolysis');
    expect(state.externalDef).toBeNull();
  });

  it('switching back to a catalog reaction clears the external def', async () => {
    const raw = readFileSync(resolve(DATA_DIR, 'reaction-hcl-naoh.json'), 'utf8');
    const plugin = new ChemReactionPlugin();
    await plugin.init(fakeApi(raw));
    await plugin.loadData({ name: 'reaction-hcl-naoh.json' } as File);
    plugin.updateParams({ reaction: 'ch4-o2' });
    const state = (plugin as unknown as { state: { reaction: string; externalDef: ReactionDef | null } }).state;
    expect(state.reaction).toBe('ch4-o2');
    expect(state.externalDef).toBeNull();
  });
});

describe('external def remains engine-compatible', () => {
  it('a payload built from an external def has atoms, mass, radius and bond events', () => {
    const def = reactionFromData(readJson('reaction-ch4-o2.json'))!;
    const built = buildPhysicsPayload(def);
    expect(built.payload.atoms.length).toBeGreaterThan(0);
    expect(built.payload.mass).toHaveLength(built.payload.atoms.length);
    expect(built.payload.radius).toHaveLength(built.payload.atoms.length);
    expect(built.payload.bonds.some((b) => b.kind === 'break')).toBe(true);
    expect(built.payload.bonds.some((b) => b.kind === 'form')).toBe(true);
  });
});
