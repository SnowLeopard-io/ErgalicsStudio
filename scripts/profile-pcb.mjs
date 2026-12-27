
/** Profile the 550W scene on hardware WebGL, using the host renderer.
 * Run with PCB_GERBER_ZIP and PCB_BOM_HTML set. Browser resolution follows _harness.mjs.
 * Set PCB_PROFILE_DIAGNOSTICS=1 to isolate renderer and layer costs.
 * Set PCB_PROFILE_DC=1 to solve the V3 +5V case and compare heatmap rendering.
 * PCB_DC_PITCH sets the requested pitch in mm (default 0.075).
 * PCB_DC_AUDIT_OUT optionally saves the solved mesh and barrel data as JSON.
 * Use --regression to run the fixed 550W DC and hardware benchmark.
 */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { launchOptions, PROJECT_ROOT } from './_harness.mjs';
import { baseline, checkFixture, checkRegression } from './pcb-550w-baseline.mjs';

const { PCB_GERBER_ZIP, PCB_BOM_HTML, PCB_PROFILE_DIAGNOSTICS, PCB_PROFILE_DC, PCB_DC_PITCH, PCB_DC_AUDIT_OUT } = process.env;
const regression = process.argv.includes('--regression');
assert.ok(PCB_GERBER_ZIP && PCB_BOM_HTML, 'Set PCB_GERBER_ZIP and PCB_BOM_HTML.');
let dcCase;
let pitches = [];
if (regression || PCB_PROFILE_DC === '1') {
  const gerber = await readFile(PCB_GERBER_ZIP);
  if (regression) await checkFixture(gerber, PCB_BOM_HTML);
  const entries = unzipSync(gerber, {
    filter: ({ name, originalSize }) => name === 'FlyingProbeTesting.json' && originalSize <= 1024 * 1024,
  });
  const data = JSON.parse(strFromU8(entries['FlyingProbeTesting.json']));
  assert.equal(data.lengthUnit, 'mil');
  function terminal(name, type, offset) {
    const { fields, rows } = data.pins;
    const pin = rows.map((row) => Object.fromEntries(fields.map((key, i) => [key, row[i]])))
      .find((row) => row.PIN_NAME === name && row.LAYER === 'T');
    assert.equal(pin?.NET_NAME, '+5V', name + ' must belong to the V3 +5V net');
    assert.equal(pin.PIN_TYPE, type);
    const center = [pin.PIN_X * 0.0254, pin.PIN_Y * 0.0254];
    return { name, center, x: center[0] + offset, y: center[1], layer: 'Gerber_TopLayer.GTL' };
  }
  dcCase = { net: '+5V', source: terminal('H5_1', 'DIP', 0.69), sink: terminal('C17_2', 'SMD', 0),
    current: 1, thickness: 1.58, copperMicrons: 35, barrelMicrons: 25 };
  pitches = regression ? baseline.pitches.map(({ requested }) => requested) : [Number(PCB_DC_PITCH ?? 0.075)];
}
const server = await createServer({
  configFile: false,
  root: PROJECT_ROOT,
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0 },
  plugins: [{
    name: 'pcb-profile-page',
    configureServer(vite) {
      vite.middlewares.use('/pcb-profile', (_req, res) => {
        res.setHeader('Content-Type', 'text/html');
        res.end('<!doctype html><div id="scene" style="position:absolute;inset:0"></div><input type="file" multiple hidden>');
      });
    },
  }],
});
let browser;
try {
  await server.listen();
  const launch = launchOptions();
  browser = await chromium.launch({ ...launch, args: [...launch.args, '--disable-software-rasterizer'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.25 });
  if (regression) {
    page.on('console', (message) => {
      if (message.text().startsWith('PCB benchmark: ')) console.error(message.text());
    });
  }
  await page.goto(server.resolvedUrls.local[0] + 'pcb-profile');
  await page.locator('input').setInputFiles([PCB_GERBER_ZIP, PCB_BOM_HTML]);
  const results = await page.evaluate(async ({ diagnostics, dcCase, pitches, audit, regression, closeups }) => {
    const [{ createScene3D }, { PcbPlugin }, { boardPosition }] = await Promise.all([
      import('/apps/studio/src/core/scene3d.ts'),
      import('/packages/plugins/src/builtin/engineering/pcb/plugin.ts'),
      import('/packages/plugins/src/builtin/engineering/pcb/scene.ts'),
    ]);
    const host = createScene3D(document.getElementById('scene'));
    const { renderer, scene, camera, controls } = host;
    const gl = renderer.getContext();
    const driver = gl.getExtension('WEBGL_debug_renderer_info');
    const adapter = gl.getParameter(driver?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
    if (regression && !driver) throw new Error('Cannot identify the WebGL adapter for the hardware benchmark.');
    if (/swiftshader|software|llvmpipe|basic render|warp/i.test(adapter)) throw new Error('Expected hardware WebGL: ' + adapter);
    const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    const plugin = new PcbPlugin();
    const messages = [];
    plugin.init({
      locale: 'en-US', getParam: () => undefined, setParam: () => {}, setStatus: () => {}, reportDataScale: () => {},
      readBinary: (file) => file.arrayBuffer(), notify: (kind, message) => messages.push({ kind, message }),
    });
    plugin.activate({ container: { three: host, reportDataScale: () => {} } });
    for (const file of document.querySelector('input').files) await plugin.loadData(file);
    const board = scene.getObjectByName('PCB');
    if (!board || messages.some(({ kind }) => kind === 'error')) throw new Error(JSON.stringify(messages));
    const models = board.children.filter((child) => child.name.startsWith('BOM OBJ ') && child.visible);
    const modelCount = models.reduce((total, mesh) => total + mesh.count, 0);
    const modelTriangles = models.reduce((total, mesh) => total + mesh.count * mesh.geometry.index.count / 3, 0);
    if (models.length !== 32 || modelCount !== 94 || modelTriangles !== 351_853 || plugin.board.components.length !== 104
      || plugin.board.warnings.length || board.children.filter((child) => /gerber_/i.test(child.name)).length !== 8) {
      throw new Error('550W geometry differs from the benchmark fixture.');
    }

    let field;
    let mesh;
    const dcRuns = [];
    if (dcCase) {
      const { current, thickness, copperMicrons, barrelMicrons } = dcCase;
      await plugin.updateParams({ current, thickness, copperMicrons, barrelMicrons, field: 'voltage' });
      for (const kind of ['source', 'sink']) {
        const terminal = dcCase[kind];
        await plugin.updateParams({ pickLayer: terminal.layer, [kind]: true });
        const plane = board.getObjectByName(terminal.layer);
        const projected = boardPosition(plugin.board, [terminal.x, terminal.y], plane.position.y).project(camera);
        const rect = renderer.domElement.getBoundingClientRect();
        const event = { clientX: rect.left + (projected.x + 1) * rect.width / 2,
          clientY: rect.top + (1 - projected.y) * rect.height / 2, button: 0, pointerId: 1 };
        renderer.domElement.dispatchEvent(new PointerEvent('pointerdown', event));
        renderer.domElement.dispatchEvent(new PointerEvent('pointerup', event));
        const picked = plugin[kind];
        if (!picked || picked.layer !== terminal.layer || Math.hypot(picked.x - terminal.x, picked.y - terminal.y) > 1e-6) {
          throw new Error('Could not pick the verified terminal ' + terminal.name);
        }
      }
      for (const [index, pitch] of pitches.entries()) {
        if (regression) console.info(`PCB benchmark: solving at requested pitch ${pitch.toFixed(3)} mm`);
        messages.length = 0;
        await plugin.updateParams({ pitch, solve: true });
        const solved = plugin.result;
        const heatmap = board.getObjectByName('PCB DC voltage');
        const error = messages.find(({ kind }) => kind === 'error');
        if (error || !solved || !heatmap) {
          dcRuns.push({ pitch, error: error?.message ?? 'The DC solve did not produce a voltage field.' });
          continue;
        }
        const crossLayerAmps = [...solved.vias, ...solved.platedHoles].reduce((sum, hole) => sum + hole.amps, 0);
        const sheetLoss = solved.watts.reduce((sum, value) => sum + value, 0);
        const viaLoss = solved.vias.reduce((sum, hole) => sum + hole.watts, 0);
        const platedHoleLoss = solved.platedHoles.reduce((sum, hole) => sum + hole.watts, 0);
        dcRuns.push({ pitch, drop: solved.drop, power: solved.power, crossLayerAmps, sheetLoss, viaLoss, platedHoleLoss,
          effectivePitch: solved.pitch, cells: solved.density.length, residual: solved.residual,
          vias: solved.vias, platedHoles: solved.platedHoles });
        if (index !== pitches.length - 1) continue;
        field = heatmap;
        if (audit) mesh = { points: Array.from(solved.points), triangles: Array.from(solved.triangles),
          voltage: Array.from(solved.voltage), source: solved.source, sink: solved.sink,
          ...(solved.equations ? { equations: Array.from(solved.equations) } : {}) };
      }
    }

    const render = renderer.render.bind(renderer);
    const ratio = renderer.getPixelRatio();
    const viewport = [renderer.domElement.clientWidth, renderer.domElement.clientHeight, ratio];
    const target = controls.target.clone();
    const radius = camera.position.distanceTo(target);
    const objects = board.children.filter((child) => child.isMesh);
    const visible = objects.map((child) => child.visible);
    const substrate = board.getObjectByName('Substrate')?.geometry;
    const substrateVertices = substrate?.getAttribute('position').count;
    const substrateIndices = substrate?.index?.count;
    const tested = field ? [{ name: 'heatmap off', field: false }, { name: 'voltage heatmap on', field: true },
      ...closeups.map((shot) => ({ ...shot, field: true }))]
      : dcCase ? [] : [{ name: 'complete' }];
    if (diagnostics) tested.push(
      { name: 'no Gerber planes', hide: (o) => /gerber_/i.test(o.name) },
      { name: 'only Gerber planes', hide: (o) => !/gerber_/i.test(o.name) },
      { name: 'board hidden', hide: () => true },
      { name: 'half pixel count', pixelScale: Math.SQRT1_2 },
    );
    const stats = [];
    const percentile = (samples, q) => {
      if (!samples.length) return null;
      const ordered = [...samples].sort((a, b) => a - b);
      return Number(ordered[Math.ceil(ordered.length * q) - 1].toFixed(3));
    };
    for (const scenario of tested) {
      if (regression) console.info(`PCB benchmark: sampling orbit with ${scenario.name}`);
      if (field) field.visible = scenario.field === true;
      const focus = scenario.target ? boardPosition(plugin.board, scenario.target) : target;
      controls.target.copy(focus);
      for (const [index, object] of objects.entries()) object.visible = visible[index] && !scenario.hide?.(object);
      renderer.setPixelRatio(ratio * (scenario.pixelScale ?? 1));
      const queued = [];
      const frame = [];
      const gpu = [];
      const cpu = [];
      const start = performance.now();
      const startSampling = start + 1200;
      const period = 6000;
      let previous = null;
      let count = 0;
      let calls = 0;
      let triangles = 0;
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Timed out sampling ' + scenario.name)), period + 11_200);
        renderer.render = (root, view) => {
          const now = performance.now();
          const measuring = now >= startSampling;
          const time = Math.max(0, now - startSampling);
          const phase = 2 * Math.PI * time / period;
          if (scenario.offset) {
            const [x, y, z] = scenario.offset;
            const angle = 0.46 * Math.sin(phase);
            const scale = scenario.zoom ? 1.15 + 0.85 * Math.cos(2 * phase) : 1;
            view.position.set(x * Math.cos(angle) + z * Math.sin(angle), y,
              z * Math.cos(angle) - x * Math.sin(angle)).multiplyScalar(scale).add(focus);
            controls.update();
          } else {
            const elevation = 0.68 * Math.cos(phase) + 0.19;
            view.position.copy(target).add({
              x: radius * Math.cos(elevation) * Math.sin(phase),
              y: radius * Math.sin(elevation),
              z: radius * Math.cos(elevation) * Math.cos(phase),
            });
            view.lookAt(target);
          }

          if (measuring) {
            if (previous !== null) frame.push(now - previous);
            previous = now;
            if (timer && gl.getParameter(timer.GPU_DISJOINT_EXT)) {
              while (queued.length) gl.deleteQuery(queued.shift());
            }
            while (queued.length && gl.getQueryParameter(queued[0], gl.QUERY_RESULT_AVAILABLE)) {
              const query = queued.shift();
              gpu.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
              gl.deleteQuery(query);
            }
          }
          const query = measuring && timer && count++ % 4 === 0 && queued.length < 8 ? gl.createQuery() : null;
          if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
          const begin = performance.now();
          render(root, view);
          if (measuring) cpu.push(performance.now() - begin);
          if (query) {
            gl.endQuery(timer.TIME_ELAPSED_EXT);
            queued.push(query);
          }
          if (measuring) {
            calls = Math.max(calls, renderer.info.render.calls);
            triangles = Math.max(triangles, renderer.info.render.triangles);
          }
          if (time >= period) {
            clearTimeout(timeout);
            renderer.render = render;
            while (queued.length) gl.deleteQuery(queued.shift());
            resolve();
          }
        };
      });
      const sampledMs = frame.reduce((sum, ms) => sum + ms, 0);
      // Count enabled geometry separately from the view-dependent draw totals.
      const enabledModels = models.reduce((n, mesh) => n + (mesh.visible ? mesh.count : 0), 0);
      const fieldTriangles = field?.visible ? field.children.reduce((n, mesh) =>
        n + (mesh.visible ? (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3 : 0), 0) : 0;
      stats.push({
        case: scenario.name,
        enabledModels, fieldTriangles,
        resolution: [gl.drawingBufferWidth, gl.drawingBufferHeight],
        frames: frame.length, sampledMs, fps: Number((1000 * frame.length / sampledMs).toFixed(2)),
        frameP50: percentile(frame, 0.5), frameP95: percentile(frame, 0.95),
        frameP99: percentile(frame, 0.99), maxFrameMs: percentile(frame, 1),
        over25ms: frame.filter((ms) => ms > 25).length,
        over16_8ms: frame.filter((n) => n > 16.8).length,
        renderCpuP50: percentile(cpu, 0.5), renderCpuP95: percentile(cpu, 0.95),
        gpuP50: percentile(gpu, 0.5), gpuP95: percentile(gpu, 0.95),
        calls, triangles,
      });
    }
    plugin.destroy();
    host.dispose();
    return { adapter, viewport, radius, substrateVertices, substrateIndices, modelCount, modelTriangles,
      uniqueModels: models.length, stats, dcRuns, mesh };
  }, { diagnostics: !regression && PCB_PROFILE_DIAGNOSTICS === '1', dcCase, pitches, audit: Boolean(PCB_DC_AUDIT_OUT), regression,
    closeups: regression ? baseline.closeups : [] });
  const { dcRuns, mesh, ...profile } = results;
  const last = dcRuns.at(-1);
  if (mesh) await writeFile(PCB_DC_AUDIT_OUT, JSON.stringify({ ...dcCase, ...last, mesh }));
  if (regression) {
    const failures = checkRegression(dcRuns, profile.stats);
    console.log(JSON.stringify({ benchmark: baseline.id, passed: failures.length === 0,
      failures, ...profile, dcCase, dcRuns }, null, 2));
    if (failures.length) process.exitCode = 1;
  } else {
    if (last?.error) throw new Error(`DC solve at ${last.pitch} mm failed: ${last.error}`);
    if (last) {
      assert.ok(Math.abs(last.crossLayerAmps) <= 1e-6 && Math.abs(last.power - last.drop * dcCase.current) <= 1e-9,
        'DC current or power accounting check failed.');
    }
    console.log(JSON.stringify({ ...profile, dc: last ? { ...dcCase, ...last } : undefined }, null, 2));
  }
} finally {
  await browser?.close();
  await server.close();
}
