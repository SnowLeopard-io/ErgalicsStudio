import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const native = { effective: 0.073536165, cells: 46_058, drop: 0.03180361153, power: 0.03180361153 };

export const baseline = {
  id: '550w-v3-5v-h5.1-c17.2-v2',
  pitches: [
    // The three formerly open requests should resolve on the same native copper raster.
    { requested: 0.078, ...native },
    { requested: 0.080, ...native },
    { requested: 0.090, ...native },
    // The default coarse setting also needs the native-raster fallback on this route.
    { requested: 0.280, ...native },
    { requested: 0.075, ...native },
    { requested: 0.038, effective: 0.036768083, cells: 184_232, drop: 0.03273332125, power: 0.03273332125 },
    // Keep the finest result last so the orbit renders the heaviest field.
    { requested: 0.025, effective: 0.024512055, cells: 414_522, drop: 0.03304354650, power: 0.03304354649 },
  ],
  resolution: [1800, 1125],
  // Board coordinates (mm), followed by the camera offset in the host's Y-up scene.
  closeups: [
    { name: 'component close-up', target: [26, 28], offset: [-21, 34, 30] },
    { name: 'continuous zoom', target: [26, 28], offset: [-21, 34, 30], zoom: true },
    { name: 'H5 pin header', target: [20.828, 47.244], offset: [-7, 16.5, 11] },
    { name: 'return via underside', target: [14, 38], offset: [1.5, -24, -4.7] },
  ],
  targetFps: 60,
  minFps: 59.5,
  maxFrameP95Ms: 20,
  maxFrameP99Ms: 25,
};

const fixtureHashes = {
  Gerber: '9310a34b8ce8345a24c1fa35bfe4a6517ac5fae7d46b4653f8b23b0bbc919a00',
  BOM: 'a73443ff3f9478e8370e9a8bb2c0157169f55570a1d25388a5c09dc8d04a2696',
};

export async function checkFixture(gerber, bomPath) {
  for (const [name, bytes] of Object.entries({ Gerber: gerber, BOM: await readFile(bomPath) })) {
    const actual = createHash('sha256').update(bytes).digest('hex');
    assert.equal(actual, fixtureHashes[name], `Expected the original 550W V3.0 ${name} fixture (SHA-256).`);
  }
}

export function checkRegression(dcRuns, stats) {
  const failures = [];
  function near(label, actual, expected, tolerance) {
    if (!Number.isFinite(actual) || Math.abs(actual - expected) > tolerance) {
      failures.push(`${label}: got ${actual}, expected ${expected} ± ${tolerance}`);
    }
  }

  for (const { requested, effective, cells, drop, power } of baseline.pitches) {
    const result = dcRuns.find(({ pitch }) => pitch === requested);
    const label = `Pitch ${requested.toFixed(3)} mm`;
    if (!result || result.error) {
      failures.push(`${label}: ${result?.error ?? 'missing DC result'}`);
      continue;
    }
    near(`${label} effective pitch (mm)`, result.effectivePitch, effective, 1e-7);
    near(`${label} triangles`, result.cells, cells, 0);
    near(`${label} voltage drop (V)`, result.drop, drop, drop * 0.0025);
    near(`${label} total loss (W)`, result.power, power, power * 0.0025);
    near(`${label} net top-to-bottom current (A)`, result.crossLayerAmps, 0, 1e-6);
    near(`${label} solver residual (A)`, result.residual, 0, 1e-6);
    near(`${label} input minus dissipated power (W)`, result.drop - result.power, 0, 1e-9); // 1 A injection
    near(`${label} total minus component loss (W)`, result.power - result.sheetLoss - result.viaLoss - result.platedHoleLoss, 0, 1e-9);

    for (const { name, barrels, x, y, amps, watts } of [
      { name: 'return via', barrels: result.vias, x: 11.44078, y: 27.559, amps: -1, watts: 0.00105105459 },
      { name: 'H5.1 plated hole', barrels: result.platedHoles, x: 18.288, y: 47.244, amps: 1, watts: 0.00030830387 },
    ]) {
      const barrel = barrels.find(({ position }) => Math.hypot(position[0] - x, position[1] - y) < 1e-4);
      near(`${label} ${name} signed current (A)`, barrel?.amps, amps, 1e-5);
      near(`${label} ${name} loss (W)`, barrel?.watts, watts, watts * 0.0025);
    }
  }

  const off = stats.find(({ case: name }) => name === 'heatmap off');
  const on = stats.find(({ case: name }) => name === 'voltage heatmap on');
  for (const { name } of [{ name: 'heatmap off' }, { name: 'voltage heatmap on' }, ...baseline.closeups]) {
    const sample = stats.find((row) => row.case === name);
    if (!sample) {
      failures.push('Missing hardware measurement: ' + name);
      continue;
    }
    const [width, height] = baseline.resolution;
    near(`${sample.case} framebuffer width`, sample.resolution[0], width, 0);
    near(`${sample.case} framebuffer height`, sample.resolution[1], height, 0);
    near(`${sample.case} orbit sampling duration (ms)`, sample.sampledMs, 6000, 100);
    near(`${name} enabled OBJ instances`, sample.enabledModels, 94, 0);
    near(`${name} enabled voltage triangles`, sample.fieldTriangles, sample === off ? 0 : baseline.pitches.at(-1).cells, 0);
    if (sample === off) continue;
    if (!Number.isFinite(sample.fps) || sample.fps < baseline.minFps) {
      failures.push(`${name}: ${sample.fps} fps, expected at least ${baseline.minFps} fps for the ${baseline.targetFps} fps target.`);
    }
    if (!Number.isFinite(sample.frameP95) || sample.frameP95 > baseline.maxFrameP95Ms) {
      failures.push(`${name}: P95 frame interval ${sample.frameP95} ms, expected at most ${baseline.maxFrameP95Ms} ms.`);
    }
    if (!Number.isFinite(sample.frameP99) || sample.frameP99 > baseline.maxFrameP99Ms) {
      failures.push(`${name}: P99 frame interval ${sample.frameP99} ms, expected at most ${baseline.maxFrameP99Ms} ms.`);
    }
  }
  if (off && on) {
    near('Rendered triangle increase with the voltage field', on.triangles - off.triangles, baseline.pitches.at(-1).cells, 0);
  }
  return failures;
}
