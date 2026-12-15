// Post-redesign verification: functional regressions + layout geometry checks.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { startPreview, launchOptions, shot, sleep } from './_harness.mjs';

const server = await startPreview(4173);

const errors = [];
let page;
let browser;
try {
  browser = await chromium.launch({
    ...launchOptions(),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
  });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('console', (m) => m.type() === 'error' && errors.push(`[console] ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  const out = [];
  const step = (l, v) => out.push(`${l}: ${JSON.stringify(v)}`);

  await page.goto(`${server.url}/#/`, { waitUntil: 'networkidle' });
  await sleep(1200);

  // Welcome layout geometry
  step('welcome accent color', await page.evaluate(() => {
    const b = document.querySelector('.welcome-enter');
    return b ? getComputedStyle(b).backgroundColor : 'missing';
  }));
  step('welcome title size', await page.evaluate(() => {
    const el = document.querySelector('.welcome-title');
    return el ? getComputedStyle(el).fontSize : 'missing';
  }));
  const hero = await page.locator('.welcome-start').boundingBox();
  const terrain = await page.locator('.welcome-figure svg[role="img"]').boundingBox();
  const hardware = await page.locator('.welcome-envbar').boundingBox();
  assert(hero && terrain && hardware);
  assert(hero.x + hero.width <= terrain.x + 1, 'Welcome actions overlap the terrain');
  assert(terrain.y + terrain.height <= hardware.y, 'Terrain overlaps the system status');
  step('launch pane and terrain fit', true);

  await page.screenshot({ path: shot('new-01-welcome.png') });

  // Keep all figure controls reachable above the fold with a CPU fallback banner.
  const figure = page.locator('.welcome-figure');
  const choices = figure.locator('.figure-choice');
  const arrows = figure.locator('.figure-arrows button');
  const plot = figure.locator('svg[role="img"]');
  const first = await choices.first().boundingBox();
  const banner = await page.locator('.welcome > .banner-stack').evaluateAll(nodes => nodes[0]?.getBoundingClientRect().bottom ?? 0);
  assert(first && first.y >= banner - 1, 'Banner covers figure controls');
  const sources = new Set();
  for (const [i, id] of ['terrain', 'lightcurve', 'heat', 'signal'].entries()) {
    await choices.nth(i).click();
    assert.equal(await figure.getAttribute('data-figure'), id);
    assert.equal(await choices.nth(i).getAttribute('aria-pressed'), 'true');
    assert.equal(await plot.count(), 1);
    assert.doesNotMatch(await plot.getAttribute('aria-label'), /welcome\.|\{|NaN/);
    sources.add(await figure.locator('figcaption p').innerText());
  }
  assert.equal(sources.size, 4);
  await arrows.last().click();
  assert.equal(await figure.getAttribute('data-figure'), 'terrain');
  await arrows.first().click();
  assert.equal(await figure.getAttribute('data-figure'), 'signal');
  await choices.last().press('ArrowLeft');
  assert.equal(await figure.getAttribute('data-figure'), 'heat');
  assert(await choices.nth(2).evaluate(el => el === document.activeElement));
  await page.keyboard.press('Home');
  assert.equal(await figure.getAttribute('data-figure'), 'terrain');
  step('welcome chart, source and keyboard navigation', true);

  // A WebGPU fallback banner may be visible just below the toolbar. Verify
  // that it cannot intercept the first menu row without changing the theme.
  const theme = page.locator('.welcome-topbar .menu-wrap > button').last();
  await theme.click();
  const firstItem = page.locator('[data-menu-key="light"]');
  await firstItem.click({ trial: true, timeout: 5000 });
  await page.keyboard.press('Escape');
  await firstItem.waitFor({ state: 'hidden' });
  step('theme menu accessible', true);

  const opener = page.locator('.welcome-quiet-link').first();
  await opener.click();
  await page.waitForSelector('.modal[role="dialog"] :focus');
  for (const key of ['Shift+Tab', 'Tab']) {
    await page.keyboard.press(key);
    await page.waitForSelector('.modal[role="dialog"] :focus');
  }
  await page.keyboard.press('Escape');
  await page.locator('.modal-overlay').waitFor({ state: 'detached' });
  if (!(await opener.evaluate((el) => el === document.activeElement))) {
    throw new Error('Template dialog did not return focus to its opener');
  }
  step('dialog focus and dismissal', true);

  await page.locator('.welcome-enter').click();
  await sleep(2000);
  const tour = page.locator('.tour-layer');
  if (await tour.isVisible()) {
    await page.keyboard.press('Escape');
    await tour.waitFor({ state: 'hidden' });
  }

  // Workbench layout
  step('topbar height', await page.evaluate(() => {
    const t = document.querySelector('.topbar');
    return t ? t.getBoundingClientRect().height : 'missing';
  }));
  step('sidebar width', await page.evaluate(() => {
    const s = document.querySelector('.sidebar');
    return s ? s.getBoundingClientRect().width : 'missing';
  }));
  step('right panel width', await page.evaluate(() => {
    const r = document.querySelector('.right-panel');
    return r ? r.getBoundingClientRect().width : 'missing';
  }));
  const cb = await page.locator('.central').boundingBox();
  step('central area', cb);
  const examples = page.locator('.welcome-cover-actions .btn-primary');
  await examples.click({ trial: true });
  await page.locator('.sidebar .panel-heading button').click();
  await page.locator('.panel-edge-left').click();
  await page.locator('.sidebar .plugin-load').waitFor();
  step('panel collapses and reopens', true);

  step('canvas visible', await page.evaluate(() => {
    const c = document.querySelector('.central-canvas');
    if (!c) return 'missing';
    const r = c.getBoundingClientRect();
    return { w: r.width, h: r.height, hidden: r.width === 0 || r.height === 0 };
  }));

  // Exercise the actual fitting workflow at laptop size. Check geometry
  // before clicking so Playwright's auto-scroll cannot hide a regression.
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.locator('.plugin-search input').fill('astro-transit');
  await page.locator('[data-plugin-id="example.astro-transit"]').click();
  const demo = page.locator('button[data-param-key="demo"]');
  await demo.waitFor();
  const panelBox = await page.locator('.right-panel').boundingBox();
  const demoBox = await demo.boundingBox();
  assert(demoBox && panelBox && demoBox.y >= panelBox.y &&
    demoBox.y + demoBox.height <= panelBox.y + panelBox.height + 1, 'Demo requires scrolling');
  const tools = await page.locator('.central-export').boundingBox();
  const canvas = await page.locator('.central-canvas').boundingBox();
  assert(tools && canvas && tools.y + tools.height <= canvas.y + 1, 'Export controls obscure the plot');
  await demo.click();
  await page.locator('.science-strip .prov-chip').waitFor();
  // The success toast pauses its countdown while hovered; Playwright's mouse
  // rests wherever the last click happened (the demo button, right under the
  // toast corner), which kept the toast alive forever in headless runs. Park
  // the pointer in a neutral corner before waiting for auto-dismiss.
  await page.mouse.move(4, 4);
  await page.locator('.toast-stack .toast').first().waitFor({ state: 'hidden', timeout: 15000 });
  await page.screenshot({ path: shot('new-02-workbench.png') });
  await page.locator('.science-strip .prov-chip').click();
  const source = page.locator('.prov-modal');
  await source.waitFor();
  const result = await source.innerText();
  assert.match(result, /0\.001681/);
  assert.match(result, /0\.6827/);
  await page.keyboard.press('Escape');
  await source.waitFor({ state: 'detached' });
  step('transit demo and result provenance', true);

  await page.locator('.central-export-btn[aria-pressed]').click();
  const fullscreen = page.locator('.central-wrap:fullscreen');
  await fullscreen.locator('.central-export-btn[aria-pressed="true"]').click();
  await fullscreen.waitFor({ state: 'detached' });
  await page.setViewportSize({ width: 844, height: 390 });
  await page.locator('.sidebar .panel-heading button').click();
  await page.locator('.right-panel .panel-heading button').click();
  const handles = page.locator('.panel-edge-btn');
  await handles.nth(1).waitFor();
  const smallPlot = await page.locator('.central-canvas').boundingBox();
  for (const handle of await handles.all()) {
    const rect = await handle.boundingBox();
    assert(rect && smallPlot && rect.y + rect.height <= smallPlot.y + 1, 'Reopen button overlaps plot');
  }
  await page.locator('.central-export-btn[aria-haspopup]').click();
  await page.locator('.central-export-item').last().click({ trial: true });
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.locator('.panel-edge-left').click();
  await page.locator('.panel-edge-right').click();
  step('fullscreen controls and compact export menu', true);

  // Open plugin dialog screenshot
  await page.locator('.sidebar .plugin-load').click();
  await sleep(400);
  await page.screenshot({ path: shot('new-03-dialog.png') });
  await page.keyboard.press('Escape');
  await sleep(300);

  await page.goto(`${server.url}/#/settings`, { waitUntil: 'domcontentloaded' });
  await sleep(600);
  await page.screenshot({ path: shot('new-04-settings.png') });

  out.push('=== ERRORS ===');
  out.push(errors.length ? errors.join('\n') : '(none)');
  console.log(out.join('\n'));
} catch (err) {
  console.error('VERIFY FAILED:', err);
  console.error('errors so far:', errors.join('\n'));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  server.stop();
}
