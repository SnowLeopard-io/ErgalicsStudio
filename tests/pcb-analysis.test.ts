
import { describe, expect, it, vi } from 'vitest';
import { Matrix4, PerspectiveCamera, Raycaster, Scene, Vector3, type Material, type Mesh, type WebGLRenderer } from 'three';
import { createField } from '../packages/plugins/src/builtin/engineering/pcb/field';
import type { PluginApi } from '@ergalics/plugin-sdk';
import { dcVtu, exportDcCsv } from '../packages/plugins/src/builtin/engineering/pcb/exports';
import { PcbPlugin } from '../packages/plugins/src/builtin/engineering/pcb/plugin';
import { boardPosition, createBoardScene, configureBoardScene, orderBoardLayers, replaceComponents } from '../packages/plugins/src/builtin/engineering/pcb/scene';
import { layerCoverage } from '../packages/plugins/src/builtin/engineering/pcb/layer-coverage';
import { buildSubstrate } from '../packages/plugins/src/builtin/engineering/pcb/substrate';
import { parseBom } from '../packages/plugins/src/builtin/engineering/pcb/bom';
import { checkClearance } from '../packages/plugins/src/builtin/engineering/pcb/clearance';
import { solveDc, type DcOptions } from '../packages/plugins/src/builtin/engineering/pcb/dc';
import { parseDrill } from '../packages/plugins/src/builtin/engineering/pcb/drill';
import { parseGerber } from '../packages/plugins/src/builtin/engineering/pcb/gerber';
import { contains, polygonArea, profileContours, resolveProfile } from '../packages/plugins/src/builtin/engineering/pcb/import';
import type { Board, Layer } from '../packages/plugins/src/builtin/engineering/pcb/types';

const header = '%FSLAX45Y45*%%MOMM*%%ADD10C,0.1*%D10*';
const top: Layer = { name: 'board.gtl', side: 'top', kind: 'copper', order: 1, rgba: new Uint8Array(16 * 16 * 4).fill(255) };
const bottom: Layer = { ...top, name: 'board.gbl', side: 'bottom', order: 2 };
const solid: Board = { bounds: [0, 0, 1.01, 1.01], width: 16, height: 16,
  contours: [], layers: [top], drills: [], components: [], warnings: [] };
const dc: DcOptions = {
  source: { layer: top.name, x: 0, y: 0 }, sink: { layer: top.name, x: 1, y: 1 },
  pitch: 1, thickness: 1.6, copperMicrons: 35, barrelMicrons: 25, current: 1,
};

describe('PCB fabrication import', () => {
  it('preserves clear polarity, converts coordinates, and joins unordered outline segments', () => {
    const layer = parseGerber(header + [
      'X0Y0D02*X100000D01*', 'X0Y100000D02*X100000D01*',
      'X0Y0D02*Y100000D01*', 'X100000Y0D02*Y100000D01*',
      '%LPC*%X50000Y50000D03*M02*',
    ].join(''));
    expect(layer.at(-1)).toMatchObject({ dark: false, shapes: [{ shape: { center: [expect.closeTo(0.5, 10), expect.closeTo(0.5, 10)] } }] });
    expect(profileContours(layer)[0]).toHaveLength(4);
  });

  it('reads plated spots and straight slots from Excellon', () => {
    const holes = parseDrill('PTH_Via.DRL', 'M48\nMETRIC,LZ,0000.00000\nT1C0.3\n%\nT1\nX1.2Y2.3\nX2.0Y3.0G85X3.0Y4.0\nM30');
    expect(holes[0]).toEqual({ start: [1.2, 2.3], end: [1.2, 2.3], diameter: 0.3, plating: 'plated', via: true });
    expect(holes[1]).toMatchObject({ end: [3, 4], via: false });
  });

  it('routes an edge notch without adding a strip beyond the board or losing an internal slot', () => {
    const outline: [number, number][] = [[0, 0], [57, 0], [57, 90], [0, 90]];
    const contours = resolveProfile([outline, [...outline].reverse(),
      [[25.908, 83.947], [25.908, 90.551], [46.228, 90.551], [46.228, 83.947]],
      [[30, 30], [30, 33], [33, 33], [33, 30]],
      [[60, 0], [62, 0], [62, 2], [60, 2]],
    ]);
    expect(contours).toHaveLength(3);
    expect(Math.abs(polygonArea(contours[0]!))).toBeCloseTo(57 * 90 - 20.32 * 6.053, 7);
    expect(contains(contours[0]!, [36, 88])).toBe(false);
    expect(contains(contours[0]!, [36, 83])).toBe(true);
    expect(contains(contours[0]!, [36, 90.3])).toBe(false);
    const board = { ...solid, contours, warnings: [] };
    expect(buildSubstrate(board)?.index.length).toBeGreaterThan(0);
    expect(board.warnings).toEqual([]);
  });

  it('shares embedded OBJ geometry, honours pin offsets and falls back for a bad mesh', () => {
    const ec = { x: 10, y: 20, dx: 5, dy: 4, cx: 1, cy: 0, ang: 90 };
    const model = { uuid: 'part', x: 100, y: 0, z: -50, dx: 100, dy: 100, rz: 90 };
    const top = [{ des: 'J1', ec, model }, { des: 'U1', ec, model: { uuid: 'broken' } }];
    const bottom = [{ des: 'V1', ec: { ...ec, dx: 0, dy: 0 }, model }];
    const files = { bom_merge: JSON.stringify({ data: JSON.stringify({ designator_info: [{ top, bottom }] }) }) };
    const obj = 'newmtl red\nKd 1 0 0\nv 1 0 -1\nv 2 0 -1\nv 1 1 1\nusemtl red\nf 1// 2// 3//';
    const html = '<script>window.files = ' + JSON.stringify(files) + '; window.__ENGING_OBJ_PRELOAD__ = '
      + JSON.stringify({ part: obj, broken: 'v 0 0 0\nf 1 2 3' }) + ';throw Error("ignored")</script>';
    const components = parseBom(html);
    expect(components).toHaveLength(3);
    expect(components[0]!.model!.mesh).toBe(components[2]!.model!.mesh);
    expect(components[1]!.model).toBeUndefined();
    expect(components[0]!.model!.mesh.color.slice(0, 3)).toEqual(new Float32Array([1, 0, 0]));
    const board = { ...solid, bounds: [0, 0, 20, 40] as Board['bounds'], components };
    const view = createBoardScene(board, undefined);
    configureBoardScene(board, view, 1.6, 1, new Set(), new Map());
    expect(view.models).toHaveLength(1);
    expect(view.components?.count).toBe(0);
    const mesh = view.models[0]!.mesh;
    // The same OBJ can be populated on both sides. Flipping the board must
    // never omit either instance or cover it with an envelope.
    for (const y of [10, -10]) {
      orderBoardLayers(view, y);
      expect(mesh.count).toBe(2);
      expect(mesh.visible).toBe(true);
      expect(mesh.renderOrder).toBeLessThan(view.layers[0]!.renderOrder);
    }
    const front = createBoardScene({ ...board, components: [components[0]!] }, undefined);
    orderBoardLayers(front, 10);
    expect(front.models[0]!.mesh.renderOrder).toBeLessThan(0);
    orderBoardLayers(front, -10);
    expect(front.models[0]!.mesh.renderOrder).toBe(0);
    const matrix = new Matrix4();
    mesh.getMatrixAt(0, matrix);
    const origin = new Vector3().applyMatrix4(matrix);
    expect(origin.y).toBeCloseTo(0.8 - 1.27);
    expect(origin.z).toBeCloseTo(-2.54);
    expect(new Vector3(1, 0, 0).applyMatrix4(matrix).x).toBeCloseTo(-2.54);
    mesh.getMatrixAt(1, matrix);
    expect(new Vector3().applyMatrix4(matrix).y).toBeCloseTo(1.27 - 0.8);
    configureBoardScene(board, view, 1.6, 1, new Set(), new Map(), true, true);
    expect(view.components?.count).toBe(1);
    configureBoardScene(board, view, 1.6, 1, new Set(), new Map(), false);
    expect(mesh.visible).toBe(false);
    expect(view.components?.count).toBe(3);

    const first = components[0]!;
    const source = first.model!.mesh;
    const otherMesh = { ...source, uuid: 'second', position: source.position.slice(), color: new Float32Array(9).fill(0.25) };
    replaceComponents(view, [first, { ...first, ref: 'J2', model: { ...first.model!, mesh: otherMesh } }]);
    const [one, two] = view.models.map(({ mesh }) => mesh);
    expect(one!.material).toBe(two!.material);
    expect(one!.geometry.getAttribute('color').array).toEqual(source.color);
    expect(two!.geometry.getAttribute('color').array).toEqual(otherMesh.color);
    const dispose = vi.spyOn(one!.material as Material, 'dispose');
    replaceComponents(view, []);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(view.models).toHaveLength(0);
  });

  it('reads embedded BOM JSON without evaluating adjacent scripts', () => {
    const component = { des: 'U1', is_mount: true, ec: { x: 1, y: 2, dx: 4, dy: 2, ang: 90 } };
    const files = { bom_merge: JSON.stringify({ data: JSON.stringify({ designator_info: [{ top: [component] }] }) }) };
    const parts = parseBom('<script>window.files = ' + JSON.stringify(files) + '; throw new Error("ignored");</script>');
    expect(parts).toEqual([{ ref: 'U1', side: 'top', x: 1, y: 2, width: 4, depth: 2, angle: Math.PI / 2 }]);
    const [a] = parts;
    const reports = checkClearance([a!, { ...a!, ref: 'U2', x: 3.2 }, { ...a!, ref: 'U3', side: 'bottom' }], 0.25);
    expect(reports).toHaveLength(1);
    expect(reports[0]?.gap).toBeCloseTo(0.2, 9);
  });
});

describe('PCB DC FEM', () => {
  it('matches the two-P1-triangle sheet resistance and conserves power', () => {
    const result = solveDc(solid, dc);
    expect(result.density).toHaveLength(2);
    expect(result.drop).toBeCloseTo(2 / (5.8e7 * 35e-6), 10);
    expect(result.power).toBeCloseTo(result.drop * dc.current, 10);
    expect(result.voltage[result.sink]).toBe(0);
  });

  it('conserves current through an explicit via and rejects an unconnected layer pair', () => {
    const board: Board = { ...solid, layers: [top, bottom] };
    const options = { ...dc, sink: { layer: bottom.name, x: 0, y: 0 } };
    expect(() => solveDc(board, options)).toThrow(/disconnected/);
    board.drills = [{ start: [0.15, 0], end: [0.15, 0], diameter: 0.2, plating: 'plated', via: true }];
    const solved = solveDc(board, options);
    expect(solved.vias[0]?.amps).toBeCloseTo(1, 9);
    expect(solved.power).toBeCloseTo(solved.drop, 9);
    expect(solved.vias[0]?.watts).toBeCloseTo(solved.power, 9);
  });
});

describe('PCB import edge cases', () => {
  it('converts inch coordinates and tessellates a counterclockwise Gerber arc', () => {
    const [exposure] = parseGerber('%FSLAX24Y24*%%MOIN*%%ADD10C,0.01*%D10*G75*X10000Y0D02*G03X0Y10000I-10000J0D01*M02*');
    const shape = exposure!.shapes[0]!.shape;
    expect(shape.type).toBe('path');
    if (shape.type !== 'path') return;
    const ring = shape.contours[0]!;
    expect(ring[0]).toEqual([expect.closeTo(25.4, 10), 0]);
    expect(ring.at(-1)).toEqual([0, expect.closeTo(25.4, 10)]);
    expect(ring.length).toBeGreaterThan(6);
    for (const [x, y] of ring) expect(Math.hypot(x, y)).toBeCloseTo(25.4, 8);
  });

  it('keeps a circular macro clearance local to the flash', () => {
    const layer = parseGerber('%FSLAX45Y45*%%MOMM*%%AMRING*1,1,$1,0,0*1,0,$1/2,0,0*%%ADD10RING,2*%D10*X300000Y400000D03*M02*');
    expect(layer).toEqual([{ dark: true, shapes: [
      { dark: true, shape: { type: 'circle', center: [expect.closeTo(3, 10), expect.closeTo(4, 10)], radius: 1 } },
      { dark: false, shape: { type: 'circle', center: [expect.closeTo(3, 10), expect.closeTo(4, 10)], radius: 0.5 } },
    ] }]);
  });

  it.each([
    ['undefined Gerber aperture', () => parseGerber('%FSLAX45Y45*%%MOMM*%D22*X0Y0D03*M02*'), /Undefined Gerber aperture/],
    ['unfinished Gerber region', () => parseGerber(header + 'G36*X0Y0D02*X100000D01*M02*'), /Incomplete/],
    ['incremental Excellon', () => parseDrill('board.drl', 'M48\nMETRIC\nG91\nM30'), /Unsupported Excellon/],
    ['implicit Excellon with no format', () => parseDrill('board.drl', 'M48\nMETRIC\nT1C0.3\n%\nT1\nX123Y456\nM30'), /require a FILE_FORMAT/],
    ['HTML without an embedded BOM', () => parseBom('<html><script>throw new Error("ignored")</script></html>'), /Expected an EasyEDA/],
  ])('rejects %s safely', (_label, parse, pattern) => {
    expect(parse).toThrow(pattern);
  });

  it('reads modal axes from inch drills and handles both zero templates', () => {
    const left = parseDrill('board-NPTH.drl', 'M48\nINCH,LZ,00.0000\nT1C0.02\n%\nT1\nX0125Y025\nY05\nM30');
    expect(left[0]!.start[0]).toBeCloseTo(31.75);
    expect(left[0]!.start[1]).toBeCloseTo(63.5);
    expect(left[1]!.start).toEqual([31.75, 127]);
    expect(left[0]!.diameter).toBeCloseTo(0.508);
    expect(left[0]!.plating).toBe('unplated');
    const right = parseDrill('board.drl', 'M48\nMETRIC,TZ,00.0000\nT1C0.5\n%\nT1\nX125Y25\nM30');
    expect(right[0]!.start).toEqual([0.0125, 0.0025]);
    expect(right[0]!.plating).toBe('unknown');
  });
});

describe('PCB DC verification', () => {
  it('scales linearly with current and inversely with foil thickness', () => {
    const one = solveDc(solid, dc);
    const double = solveDc(solid, { ...dc, current: 2 });
    const thick = solveDc(solid, { ...dc, copperMicrons: 70 });
    expect(double.drop).toBeCloseTo(2 * one.drop, 10);
    expect(double.power).toBeCloseTo(4 * one.power, 10);
    expect(thick.drop).toBeCloseTo(one.drop / 2, 10);
    expect(thick.density[0]).toBeCloseTo(one.density[0]! / 2, 4);
    expect(one.watts.reduce((sum, value) => sum + value, 0)).toBeCloseTo(one.power, 10);
  });

  it('keeps the signed via current when reversing excitation and checks barrel resistance', () => {
    const board: Board = { ...solid, layers: [top, bottom],
      drills: [{ start: [0.15, 0], end: [0.15, 0], diameter: 0.2, plating: 'plated', via: true }] };
    const sink = { layer: bottom.name, x: 0, y: 0 };
    const reverse = solveDc(board, { ...dc, source: sink, sink: dc.source });
    const resistance = 1.6e-3 / (5.8e7 * Math.PI * 0.225e-3 * 25e-6);
    expect(reverse.drop).toBeCloseTo(resistance, 10);
    expect(reverse.vias[0]!.amps).toBeCloseTo(-1, 9);
    expect(reverse.vias[0]!.watts).toBeCloseTo(resistance, 10);
  });

  it('does not snap a terminal on a disconnected sub-grid pad onto nearby copper', () => {
    const width = 201;
    const alpha = new Uint8Array(width * width * 4);
    for (let y = 0; y < width; y++) {
      for (let x = 0; x < width; x++) {
        if (x <= 110 || (x === 125 && y === 25)) alpha[(y * width + x) * 4 + 3] = 255;
      }
    }
    const board: Board = { ...solid, width, height: width, bounds: [0, 0, 2.01, 2.01],
      layers: [{ ...top, rgba: alpha }] };
    const source = { ...dc.source, x: 1.255, y: 0.255 };
    expect(() => solveDc(board, { ...dc, source })).toThrow(/disconnected in the imported copper/);
  });

  it.each([
    [{ current: Number.NaN }, /positive and finite/],
    [{ pitch: 0.001 }, /refinement is too fine/],
    [{ pitch: 5 }, /too large/],
    [{ sink: dc.source }, /same mesh node/],
    [{ sink: { layer: top.name, x: 3, y: 3 } }, /on copper/],
  ])('rejects invalid solver parameters %j', (overrides, pattern) => {
    expect(() => solveDc(solid, { ...dc, ...overrides })).toThrow(pattern);
  });

  it('enforces the grid limit before allocating mesh data', () => {
    expect(() => solveDc({ ...solid, width: 3000, height: 3000 }, { ...dc, pitch: 0.0005 }))
      .toThrow(/exceeds 3,200,000/);
  });

  it('uses round plated component holes and keeps their losses separate from explicit vias', () => {
    const options = { ...dc, sink: { layer: bottom.name, x: 0, y: 0 } };
    const drill = { start: [0.15, 0] as [number, number], end: [0.15, 0] as [number, number],
      diameter: 0.2, plating: 'plated' as const, via: false };
    const board: Board = { ...solid, layers: [top, bottom], drills: [drill] };
    const solved = solveDc(board, options);
    expect(solved.vias).toHaveLength(0);
    expect(solved.platedHoles).toHaveLength(1);
    const barrel = solved.platedHoles[0]!;
    expect(barrel.amps).toBeCloseTo(1, 9);
    expect(barrel.watts).toBeCloseTo(solved.power, 9);
    expect(barrel.topNode).toBe(solved.source);
    expect(barrel.bottomNode).toBe(solved.sink);
    expect(() => solveDc({ ...board, drills: [{ ...drill, plating: 'unplated' }] }, options))
      .toThrow(/disconnected/);
    expect(() => solveDc({ ...board, drills: [{ ...drill, end: [0.15, 0.3] }] }, options))
      .toThrow(/disconnected/);
  });

  it('applies the element limit to the terminal network rather than unrelated copper', () => {
    const width = 450;
    const size = width + 0.1;
    const rgba = new Uint8Array(width * width * 4).fill(255);
    for (let y = 0; y < width; y++) rgba[(y * width + 2) * 4 + 3] = 0;
    const board: Board = { ...solid, bounds: [0, 0, size, size], width, height: width,
      layers: [{ ...top, rgba }] };
    const solved = solveDc(board, { ...dc, pitch: 1.001, sink: { ...dc.sink, x: 1.001, y: 3.003 } });
    expect(solved.density.length).toBeGreaterThan(0);
    expect(solved.density.length).toBe(1800);
  });

  it('reconciles CSV and VTU fields to the solver output', async () => {
    const result = solveDc({ ...solid, layers: [{ ...top, name: '=fixture.gtl' }] },
      { ...dc, source: { ...dc.source, layer: '=fixture.gtl' }, sink: { ...dc.sink, layer: '=fixture.gtl' } });
    const exportFile = vi.fn<PluginApi['exportFile']>();
    exportDcCsv({ exportFile } as unknown as PluginApi, result);
    const [name, csvBlob] = exportFile.mock.calls[0]!;
    expect(name).toBe('pcb-dc-elements.csv');
    const [header, ...rows] = (await (csvBlob as Blob).text()).split('\r\n');
    expect(header).toBe('layer,x_mm,y_mm,voltage_V,current_density_A_m2,loss_W');
    expect(rows).toHaveLength(result.density.length);
    expect(rows[0]!.startsWith("'=fixture.gtl,")).toBe(true);
    expect(rows.reduce((sum, row) => sum + Number(row.split(',')[5]), 0)).toBeCloseTo(result.power, 10);

    const xml = await dcVtu(result, [0.805]).text();
    expect(xml).toContain('NumberOfPoints="4" NumberOfCells="2"');
    expect(xml).toMatch(/Name="connectivity" format="ascii">\s*0 1 2 3 2 1/);
    expect(xml).toMatch(/Name="offsets" format="ascii">\s*3 6/);
    expect(xml).toContain('Name="current_density_A_m2"');
    expect(xml.match(/0\.805/g)).toHaveLength(4);
  });
});

describe('PCB cancellation', () => {
  it('returns to ready if cancelled while reading a file and ignores the late buffer', async () => {
    let cancel: (() => void) | undefined;
    let resolveRead: ((bytes: ArrayBuffer) => void) | undefined;
    const setStatus = vi.fn<PluginApi['setStatus']>();
    const notify = vi.fn<PluginApi['notify']>();
    const plugin = new PcbPlugin();
    plugin.init({
      locale: 'en-US',
      getParam: () => undefined,
      onCancel: (handler: () => void) => { cancel = handler; return () => undefined; },
      notify,
      setStatus,
      readBinary: () => new Promise<ArrayBuffer>((resolve) => { resolveRead = resolve; }),
    } as unknown as PluginApi);
    const load = plugin.loadData(new File(['late'], 'layer.gtl'));
    expect(setStatus).toHaveBeenLastCalledWith('loading');
    cancel!();
    expect(setStatus).toHaveBeenLastCalledWith('ready');
    resolveRead!(new ArrayBuffer(4));
    await load;
    expect(notify).not.toHaveBeenCalled();
    expect(plugin.getParams().map(({ key }) => key)).toEqual(['open']);
    plugin.destroy();
  });

  it('keeps the newest import when an older worker posts a late response', async () => {
    const workers: TestWorker[] = [];
    class TestWorker {
      readonly terminate = vi.fn();
      onmessage?: (event: { data: unknown }) => void;
      constructor() { workers.push(this); }
      postMessage() { /* the test controls which responses arrive */ }
    }
    vi.stubGlobal('Worker', TestWorker);
    const plugin = new PcbPlugin();
    const notify = vi.fn<PluginApi['notify']>();
    const setStatus = vi.fn<PluginApi['setStatus']>();
    try {
      plugin.init({
        locale: 'en-US', getParam: () => undefined, notify, setStatus,
        readBinary: (file: File) => file.arrayBuffer(), reportDataScale: vi.fn(),
      } as unknown as PluginApi);
      const oldRequest = plugin.loadData(new File(['old'], 'old.gtl'));
      await vi.waitFor(() => expect(workers).toHaveLength(1));
      const newestRequest = plugin.loadData(new File(['new'], 'new.gtl'));
      await vi.waitFor(() => expect(workers).toHaveLength(2));
      expect(workers[0]!.terminate).toHaveBeenCalled();
      workers[0]!.onmessage?.({ data: { result: { board: { ...solid, layers: [{ ...top, name: 'old.gtl' }] } } } });
      const finalRequest = plugin.loadData(new File(['final'], 'new.gtl'));
      await vi.waitFor(() => expect(workers).toHaveLength(3));
      expect(workers[1]!.terminate).toHaveBeenCalled();
      workers[2]!.onmessage?.({ data: { result: { board: { ...solid, layers: [{ ...top, name: 'new.gtl' }] } } } });
      await Promise.all([oldRequest, newestRequest, finalRequest]);
      const keys = plugin.getParams().map(({ key }) => key);
      expect(keys).toContain('layer/new.gtl');
      expect(keys).not.toContain('layer/old.gtl');
      expect(setStatus).toHaveBeenLastCalledWith('ready');
      expect(notify).toHaveBeenCalledTimes(1);
    } finally {
      plugin.destroy();
      vi.unstubAllGlobals();
    }
  });
});

describe('PCB rendering geometry', () => {
  it('shares substrate vertices without filling the plated hole or changing surface area', () => {
    const hole: [number, number] = [5, 5];
    const board: Board = { ...solid, bounds: [0, 0, 10, 10],
      contours: [[[0, 0], [10, 0], [10, 10], [0, 10]]],
      drills: [{ start: hole, end: hole, diameter: 2, plating: 'plated', via: true }] };
    const body = buildSubstrate(board)!;
    expect(body.index.length % 3).toBe(0);
    expect(body.position.length / 3).toBeLessThan(body.index.length);
    let topArea = 0;
    for (let i = 0; i < body.index.length; i += 3) {
      const [a, b, c] = [body.index[i]!, body.index[i + 1]!, body.index[i + 2]!].map((index) => index * 3);
      if (![a, b, c].every((index) => body.normal[index! + 1]! > 0.999)) continue;
      const dx1 = body.position[b!]! - body.position[a!]!;
      const dz1 = body.position[b! + 2]! - body.position[a! + 2]!;
      const dx2 = body.position[c!]! - body.position[a!]!;
      const dz2 = body.position[c! + 2]! - body.position[a! + 2]!;
      topArea += Math.abs(dx1 * dz2 - dx2 * dz1) / 2;
    }
    expect(topArea).toBeCloseTo(100 - 8 * Math.sin(Math.PI / 8), 5);
    const view = createBoardScene(board, body);
    expect(view.substrate?.geometry.index?.count).toBe(body.index.length);
  });

  it('skips transparent Gerber tiles near the board without losing fringe pixels, UVs or far views', () => {
    const width = 103;
    const height = 67;
    const rgba = new Uint8Array(width * height * 4);
    const layer = { ...top, rgba };
    const board: Board = { ...solid, width, height, bounds: [0, 0, width, height], layers: [layer] };
    expect(layerCoverage(board, layer)).toBeUndefined();
    const pads = [[0, 0], [102, 66], [14, 33], [79, 13]] as const;
    for (const [x, y] of pads) rgba[4 * (width * y + x) + 3] = 255;
    const grid = layerCoverage(board, layer)!;
    expect(grid.covered).toBeLessThan(grid.index.length);
    const view = createBoardScene(board, undefined, [grid]);
    const mesh = view.layers[0]!;
    const scene = new Scene();
    const camera = new PerspectiveCamera(60, 1, 0.1, 20_000);
    const renderer = { domElement: { height: 200 } } as WebGLRenderer;
    const draw = (y: number, z: number) => {
      camera.position.set(0, y, z);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      mesh.onBeforeRender(renderer, scene, camera, mesh.geometry, mesh.material as Material, view.root);
      return mesh.geometry.drawRange.count;
    };
    function hit(x: number, y: number, side = 1) {
      const origin = boardPosition(board, [x + 0.5, y + 0.5], side * 10);
      return new Raycaster(origin, new Vector3(0, -side, 0)).intersectObject(mesh)[0];
    }
    expect(draw(35, 1)).toBe(grid.covered);
    for (const [x, y] of pads) {
      const uv = hit(x, y)?.uv;
      expect(uv?.x).toBeCloseTo((x + 0.5) / width);
      expect(uv?.y).toBeCloseTo((y + 0.5) / height);
    }
    expect(hit(16, 33)).toBeDefined(); // Across the tile boundary from the pad at x=14.
    expect(hit(50, 37)).toBeUndefined();
    expect(draw(10_000, 0)).toBe(grid.index.length);
    expect(hit(50, 37)).toBeDefined();
    expect(draw(-35, 1)).toBe(grid.covered);
    expect(hit(79, 13, -1)?.uv?.y).toBeCloseTo(13.5 / height);
    expect(hit(50, 37, -1)).toBeUndefined();
    expect(draw(1, 100)).toBe(grid.index.length);
    expect(layerCoverage(board, { ...layer, rgba: rgba.slice().fill(255) })).toBeUndefined();
  });

  it('draws near-side artwork before the substrate and far-side artwork from either side', () => {
    const board: Board = { ...solid, layers: [top, bottom, { ...top, kind: 'mask', name: 'board.gts' }] };
    const view = createBoardScene(board, undefined);
    configureBoardScene(board, view, 1.6, 1, new Set(), new Map());
    const [front, back, mask] = view.layers;
    orderBoardLayers(view, 10);
    expect(mask!.renderOrder).toBeLessThan(front!.renderOrder);
    expect(front!.renderOrder).toBeLessThan(0);
    expect(back!.renderOrder).toBeGreaterThan(0);
    orderBoardLayers(view, -10);
    expect(back!.renderOrder).toBeLessThan(0);
    expect(front!.renderOrder).toBeGreaterThan(0);
    expect(view.layers.every(({ visible }) => visible)).toBe(true);
  });
});

describe('Raster-conforming fine PCB mesh', () => {
  function pixelBoard(cells: [number, number][]): Board {
    const width = 10;
    const rgba = new Uint8Array(width * width * 4);
    for (const [x, y] of cells) rgba[4 * (y * width + x) + 3] = 255;
    return { ...solid, bounds: [0, 0, 1, 1], width, height: width, layers: [{ ...top, rgba }] };
  }

  it('keeps a copper stair connected when the requested fine grid shifts', () => {
    const cells = [[0, 0], [1, 0], [1, 1], [2, 1], [2, 2], [3, 2], [3, 3], [4, 3]] as [number, number][];
    const board = pixelBoard(cells);
    const source = { ...dc.source, x: 0.05, y: 0.05 };
    const sink = { ...dc.sink, x: 0.45, y: 0.35 };
    const results = [0.105, 0.118, 0.142, 0.25].map((pitch) => solveDc(board, { ...dc, pitch, source, sink }));
    for (const result of results) {
      expect(result.pitch).toBeCloseTo(0.1, 12);
      expect(result.density).toHaveLength(16);
      expect(result.drop).toBeCloseTo(results[0]!.drop, 12);
      expect(result.power).toBeCloseTo(result.drop, 9);
    }
  });

  it('rejects an open gap and copper that touches at one point only', () => {
    const source = { ...dc.source, x: 0.05, y: 0.05 };
    const pitch = 0.105;
    for (const [x, y] of [[1, 1], [2, 0]] as const) {
      const board = pixelBoard([[0, 0], [x, y]]);
      const sink = { ...dc.sink, x: (x + 0.5) / 10, y: (y + 0.5) / 10 };
      expect(() => solveDc(board, { ...dc, pitch, source, sink })).toThrow(/disconnected in the imported copper/);
    }
  });

  it('refines a fixed footprint and satisfies the finite-electrode energy balance', () => {
    const values = [0.07, 0.033, 0.016].map((pitch) => solveDc(solid, { ...dc, pitch }));
    expect(values.map((result) => result.density.length)).toEqual([512, 2048, 8192]);
    for (const result of values) {
      expect(result.equations?.length).toBe(result.voltage.length);
      expect(result.power).toBeCloseTo(result.drop * dc.current, 9);
    }
    expect(values[1]!.drop).toBeGreaterThan(values[0]!.drop);
    expect(values[2]!.drop - values[1]!.drop).toBeLessThan(values[1]!.drop - values[0]!.drop);
  });

  it('indexes the continuous voltage surface and preserves per-triangle probe identities', () => {
    const result = solveDc(solid, dc);
    const voltage = createField(solid, result, 1.6, 'voltage').children[0] as Mesh;
    expect(voltage.geometry.index?.count).toBe(result.triangles.length);
    expect(voltage.geometry.getAttribute('position').count).toBe(result.voltage.length);
    expect(Array.from(voltage.userData.elements as Uint32Array)).toEqual([0, 1]);

    const losses = createField(solid, result, 1.6, 'watts').children[0] as Mesh;
    expect(losses.geometry.index).toBeNull();
    expect(losses.geometry.getAttribute('position').count).toBe(result.triangles.length);
  });
});
