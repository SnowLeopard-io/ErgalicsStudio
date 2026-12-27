/** Verify the production workbench after building Studio.
 * Run with pnpm run test:e2e pcb. Set PCB_GERBER_ZIP and PCB_BOM_HTML together
 * to include the optional 550W sample. Set PCB_VERIFY_HARDWARE=1 to use hardware
 * WebGL instead of the default software renderer.
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { chromium } from 'playwright-core';
import { strToU8, zipSync } from 'fflate';
import { launchOptions, shot, startPreview } from './_harness.mjs';

const fixtureZip = process.env.PCB_GERBER_ZIP;
const fixtureBom = process.env.PCB_BOM_HTML;
const hardware = process.env.PCB_VERIFY_HARDWARE === '1';
const timeout = Number(process.env.PCB_E2E_TIMEOUT_MS ?? 120_000);
const copper = '%FSLAX45Y45*%%MOMM*%%ADD10R,12X8*%D10*X600000Y400000D03*';
const outline = '%FSLAX45Y45*%%MOMM*%%ADD10C,0.1*%D10*X0Y0D02*X1200000D01*Y800000D01*X0D01*Y0D01*M02*';
const drill = 'M48\nMETRIC,LZ,0000.00000\nT1C0.3\n%\nT1\nX6.0Y4.0\nM30';
const gerbers = zipSync({
  'board.gtl': strToU8(copper + '%LPC*%%ADD11C,1*%D11*X600000Y500000D03*M02*'),
  'board.gko': strToU8(outline),
  'unsupported.gbl': strToU8('%GARBAGE*%'),
  'Drill_PTH_Through.drl': strToU8(drill),
  'Drill_PTH_Through_Via.drl': strToU8(drill),
});
const parts = [1, 2].map((i) => ({ des: 'U' + i, ec: { x: 4.8 + i / 2, y: 1, dx: 0.8, dy: 0.8, ang: 0 } }));
const bom = JSON.stringify({ bom_merge: JSON.stringify({ data: JSON.stringify({ designator_info: [{ top: parts }] }) }) });

const server = await startPreview();
let browser;
try {
  const launch = launchOptions();
  browser = await chromium.launch({
    ...launch,
    args: [...launch.args, ...(hardware
      ? ['--disable-software-rasterizer']
      : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(timeout);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.addInitScript(() => {
    localStorage.setItem('ergalics:tour', 'done');
    window.pcbVerification = [];
    // Observe real worker outputs, keeping only summaries so the test never retains PCB buffers.
    window.Worker = new Proxy(Worker, {
      construct(target, args) {
        const worker = new target(...args);
        const start = performance.now();
        worker.addEventListener('message', ({ data }) => {
          const result = data?.result;
          if (!result) return;
          const board = result.board;
          if (board) {
            const layer = board.layers.find(({ name }) => name === 'board.gtl');
            const alpha = (x, y) => {
              const [left, bottom, right, top] = board.bounds;
              const u = Math.floor((x - left) * board.width / (right - left));
              const v = Math.floor((y - bottom) * board.height / (top - bottom));
              return layer?.rgba[(v * board.width + u) * 4 + 3];
            };
            window.pcbVerification.push({
              kind: 'board', layers: board.layers.length, drills: board.drills.length,
              vias: board.drills.filter(({ via }) => via).length, warnings: board.warnings.length,
              substrate: Boolean(result.body), ms: performance.now() - start,
              ...(layer ? { solid: alpha(3, 4), drill: alpha(6, 4), clear: alpha(6, 5) } : {}),
            });
          } else if (Array.isArray(result) && result[0]?.ref) {
            window.pcbVerification.push({ kind: 'BOM', components: result.length,
              modeled: result.filter((part) => part.model).length, ms: performance.now() - start });
          } else if (typeof result.drop === 'number') {
            window.pcbVerification.push({
              kind: 'DC', drop: result.drop, power: result.power, cells: result.density.length,
              loss: result.watts.reduce((sum, value) => sum + value, 0),
            });
          }
        });
        return worker;
      },
    });
  });

  const control = (key) => page.locator('[data-param-key=' + JSON.stringify(key) + ']');
  const canvas = page.locator('canvas.scene3d-canvas:visible');
  const checkbox = (label) => page.locator('.param-panel .field').filter({
    has: page.getByText(label, { exact: typeof label === 'string' }),
  }).getByRole('checkbox');
  const section = page.getByRole('combobox', { name: /^(垂直剖面|Vertical section)$/ });
  const sectionPosition = page.getByRole('slider', { name: /剖面位置|Section position/ });
  async function selectFile(key, input) {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), control(key).click()]);
    await chooser.setFiles(input);
  }
  async function download(trigger) {
    const [file] = await Promise.all([page.waitForEvent('download'), trigger.click()]);
    const filePath = await file.path();
    assert.ok(filePath, 'download has a local file');
    return { name: file.suggestedFilename(), bytes: await readFile(filePath) };
  }
  async function hostDownload(item) {
    await page.getByRole('button', { name: /^(导出|Export)$/ }).first().click();
    return download(page.getByRole('menuitem', { name: item }));
  }

  await page.goto(server.url + '/#/workbench', { waitUntil: 'domcontentloaded' });
  await page.locator('.plugin-item[data-plugin-id="example.eng-pcb"]').click();
  const started = performance.now();
  await selectFile('open', { name: 'fixture.zip', mimeType: 'application/zip', buffer: Buffer.from(gerbers) });
  await control('bom').waitFor();
  await canvas.waitFor();
  const webglRenderer = await canvas.evaluate((frame) => {
    const gl = frame.getContext('webgl2');
    const debug = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl && gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
  });
  if (hardware) {
    assert.ok(webglRenderer && !/swiftshader|software|llvmpipe|basic render|warp/i.test(webglRenderer), 'hardware WebGL');
    console.log('WebGL renderer', webglRenderer);
  }

  const synthetic = await page.evaluate(() => window.pcbVerification.find((r) => r.kind === 'board'));
  assert.ok(synthetic);
  assert.deepEqual(
    [synthetic.layers, synthetic.drills, synthetic.vias, synthetic.substrate, synthetic.solid, synthetic.drill, synthetic.clear],
    [2, 1, 1, true, 255, 0, 0],
  );
  assert.ok(synthetic.warnings >= 1, 'unsupported layer is reported while valid layers render');
  console.log('Fabrication import and pixel polarity', JSON.stringify({ ...synthetic, uiMs: Math.round(performance.now() - started) }));

  console.log('Invalid input recovery and view controls');
  await selectFile('open', { name: 'invalid.gbr', mimeType: 'text/plain', buffer: Buffer.from('invalid') });
  await page.getByText(/Incomplete or empty Gerber layer/).first().waitFor();
  await canvas.waitFor();
  await checkbox('board.gtl').uncheck();
  await checkbox('board.gtl').check();
  await section.click();
  await page.getByRole('option', { name: /^(X 剖面|X plane)$/ }).click();
  await sectionPosition.waitFor();
  await section.click();
  await page.getByRole('option', { name: /^(关闭|Off)$/ }).click();
  await sectionPosition.waitFor({ state: 'hidden' });

  console.log('BOM clearance and local component models');
  await selectFile('bom', { name: 'fixture.html', mimeType: 'text/html',
    buffer: Buffer.from('<script>window.files = ' + bom + '; throw new Error("BOM script ran");</script>') });
  await control('clearance').click();
  const clearance = await download(control('clearanceCsv'));
  assert.match(clearance.bytes.toString(), /U1,U2,top,0/);
  await selectFile('addModel', { name: 'box.obj', mimeType: 'text/plain',
    buffer: Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 1\nf 1 2 3\n') });
  await control('removeModel').waitFor();
  await control('removeModel').click();
  await control('removeModel').waitFor({ state: 'hidden' });
  await checkbox(/^(元件包络|Component envelopes)$/).uncheck();
  await checkbox('board.gko').uncheck();

  console.log('Terminal selection and solver');
  // Choose two visible copper pixels from the actual WebGL frame.
  const hitPoints = await canvas.evaluate(async (frame) => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const raster = document.createElement('canvas');
    raster.width = frame.width;
    raster.height = frame.height;
    const context = raster.getContext('2d');
    context.drawImage(frame, 0, 0);
    const data = context.getImageData(0, 0, raster.width, raster.height).data;
    const hits = [];
    for (let py = 3; py < raster.height - 3; py += 3) {
      for (let px = 3; px < raster.width - 3; px += 3) {
        const i = (py * raster.width + px) * 4;
        if (data[i] > 205 && data[i + 1] > 120 && data[i + 1] < 200 && data[i + 2] < 120) hits.push({ px, py });
      }
    }
    if (hits.length < 100) throw new Error('Too few visible copper pixels.');
    const rect = frame.getBoundingClientRect();
    const order = hits.sort((a, b) => a.px - b.px);
    return [0.3, 0.7].map((q) => {
      const { px, py } = order[Math.floor(q * order.length)];
      return { x: rect.left + px * rect.width / raster.width, y: rect.top + py * rect.height / raster.height };
    });
  });
  for (const [index, key] of ['source', 'sink'].entries()) {
    await control(key).click();
    const { x, y } = hitPoints[index];
    await page.mouse.click(x, y);
  }
  await control('solve').click();
  await control('vtu').waitFor();
  const dc = await page.evaluate(() => window.pcbVerification.find((r) => r.kind === 'DC'));
  assert.ok(dc?.drop > 0 && dc.cells > 0);
  assert.ok(Math.abs(dc.drop - dc.power) < 1e-7, 'input power matches summed resistive loss at 1 A');
  await control('probe').click();
  await page.mouse.click(hitPoints[0].x, hitPoints[0].y);
  await page.getByText(/A\/m².* W/).first().waitFor();
  // Capture the generated board before any optional user files are opened.
  await page.locator('.toast-stack .toast').last().waitFor({ state: 'hidden', timeout: 15_000 });
  await page.screenshot({ path: shot('pcb-dc.png') });
  const csv = await download(control('dcCsv'));
  const vtu = await download(control('vtu'));
  assert.equal(csv.bytes.toString().trim().split(/\r?\n/).length, dc.cells + 1);
  assert.match(vtu.bytes.toString(), new RegExp('NumberOfCells="' + dc.cells + '"'));
  const png = await hostDownload(/^(下载 PNG|Download PNG)$/);
  const glb = await hostDownload(/^(下载 GLB 模型|Download GLB model)$/);
  assert.equal(png.bytes.subarray(1, 4).toString(), 'PNG');
  assert.equal(glb.bytes.subarray(0, 4).toString(), 'glTF');
  console.log('DC and exports', JSON.stringify({ ...dc, csv: csv.name, vtu: vtu.name, png: png.name, glb: glb.name }));

  if (fixtureZip && fixtureBom) {
    console.log('550W sample import');
    const time = performance.now();
    await selectFile('open', fixtureZip);
    await checkbox('Gerber_TopLayer.GTL').waitFor();
    const zipMs = performance.now() - time;
    const bomTime = performance.now();
    await selectFile('bom', fixtureBom);
    await control('clearance').click();
    const report = await download(control('clearanceCsv'));
    const records = await page.evaluate(() => window.pcbVerification);
    const board = records.filter((r) => r.kind === 'board').at(-1);
    const placement = records.filter((r) => r.kind === 'BOM').at(-1);
    assert.deepEqual([board.layers, board.drills, board.vias, board.warnings, placement.components, placement.modeled],
      [8, 473, 360, 0, 104, 94]);
    assert.ok(report.bytes.toString().trim().split(/\r?\n/).length > 1);
    // Idle presentation telemetry. Use profile-pcb.mjs for the fixed orbit.
    const frames = await canvas.evaluate(() => new Promise((resolve) => {
      const start = performance.now();
      let count = 0;
      function frame(now) {
        count++;
        if (now - start >= 1500) resolve({ count, ms: now - start });
        else requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    }));
    console.log('550W', JSON.stringify({
      board, placement, zipMs: Math.round(zipMs), bomAndClearanceMs: Math.round(performance.now() - bomTime),
      clearancePairs: report.bytes.toString().trim().split(/\r?\n/).length - 1,
      webglRenderer, idleFps: Math.round(1000 * frames.count / frames.ms),
    }));
  }

  await control('reset').click();
  await canvas.waitFor({ state: 'hidden' });
  await control('source').waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.stop();
}
