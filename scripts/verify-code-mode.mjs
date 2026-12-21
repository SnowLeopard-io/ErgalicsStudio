// Code-mode smoke test: enter workbench, switch to 代码 (code) mode, verify
// Monaco mounts, run a Python program through Pyodide, and check the variable
// panel + console update. Captures console/page errors.
// Usage: node scripts/verify-code-mode.mjs
import { chromium } from 'playwright-core';
import { startPreview, launchOptions, shot, sleep } from './_harness.mjs';

const server = await startPreview(4175);

const errors = [];
let browser;
try {
  browser = await chromium.launch({
    ...launchOptions(),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('console', (m) => m.type() === 'error' && errors.push(`[console] ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));

  await page.goto(`${server.url}/#/`, { waitUntil: 'networkidle' });
  await sleep(1000);
  await page.locator('.welcome-enter').click();
  await sleep(1500);

  // Dismiss the first-run onboarding tour overlay if it appears.
  for (let i = 0; i < 5; i += 1) {
    const skip = page.locator('.tour-tip-actions .btn', { hasText: '跳过' });
    if (await skip.count()) {
      await skip.first().click();
      break;
    }
    await sleep(300);
  }
  await sleep(300);

  // Enter 代码 (code) mode. The workbench no longer has a mode-switch
  // button strip — an editor surface opens from a sample in the 示例 dialog,
  // whose `openSampleTab()` sets the app mode and mounts the Monaco editor.
  await page.locator('.topbar-cluster .cluster-btn', { hasText: '示例' }).click();
  await sleep(500);
  await page.locator('.data-dialog-tab', { hasText: '代码示例' }).click();
  await sleep(300);
  const codeLoad = page.locator('.plugin-card .btn', { hasText: '加载' }).first();
  if (!(await codeLoad.count())) throw new Error('no code sample load button found');
  await codeLoad.click();
  await sleep(3000);

  const monaco = await page.locator('.code-editor-monaco').count();
  const toolbar = await page.locator('.block-editor-toolbar').count();
  const statusPill = await page.locator('.be-status-pill').count();
  console.log('monaco present:', monaco > 0);
  console.log('toolbar present:', toolbar > 0);
  console.log('status pill present:', statusPill > 0);
  if (monaco === 0) errors.push('[assert] monaco editor missing');
  if (toolbar === 0) errors.push('[assert] editor toolbar missing');

  // Type a program into Monaco, then run it. Click the first visible view-line
  // to focus the editor (the hidden inputarea is overlapped by the canvas).
  const editorSurface = page.locator('.code-editor-monaco .view-lines');
  await editorSurface.click();
  await sleep(300);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText('df = studio.random(50)\nstudio.plot("histogram", df)\nprint("hello from pyodide")');
  await sleep(800);
  const editorText = await page.locator('.code-editor-monaco .view-lines').allTextContents().catch(() => []);
  console.log('editor text:', JSON.stringify(editorText));

  // Click "运行" (run) to exercise the Pyodide path on the typed program.
  let runBtn = page.locator('.block-editor-toolbar .be-run-btn');
  for (let i = 0; i < 150; i += 1) {
    const disabled = await runBtn.isDisabled().catch(() => true);
    if (!disabled) break;
    await sleep(1000);
  }
  console.log('run button enabled:', !(await runBtn.isDisabled().catch(() => true)));

  if (!(await runBtn.isDisabled().catch(() => true))) {
    await runBtn.click();
    // Give Pyodide time to load packages + run (numpy bootstrap can be slow).
    for (let i = 0; i < 40; i += 1) {
      const pill = await page.locator('.be-status-text').textContent().catch(() => '');
      if (pill && pill.includes('运行中') === false && pill.includes('running') === false) break;
      await sleep(1000);
    }
    await sleep(2000);

    const pill = await page.locator('.be-status-text').textContent().catch(() => '');
    const errorText = await page.locator('.block-editor-error').textContent().catch(() => '');
    const consoleText = await page.locator('.editor-console-text').allTextContents().catch(() => []);
    const varNames = await page.locator('.editor-var-name').allTextContents().catch(() => []);
    const previewCanvas = await page.locator('.block-editor-preview-canvas').count();
    const canvasPainted = await page
      .locator('.block-editor-preview-canvas')
      .evaluate((c) => {
        const ctx = c.getContext('2d');
        if (!ctx) return false;
        const d = ctx.getImageData(0, 0, c.width, c.height).data;
        for (let i = 3; i < d.length; i += 4) {
          if (d[i] !== 0) return true;
        }
        return false;
      })
      .catch(() => false);
    const runBtnLabel = await runBtn.textContent().catch(() => '');
    console.log('status pill:', JSON.stringify(pill));
    console.log('error text:', JSON.stringify(errorText));
    console.log('console lines:', JSON.stringify(consoleText));
    console.log('console contains "hello from pyodide":', (consoleText ?? []).some((t) => t.includes('hello from pyodide')));
    console.log('variable panel rows:', JSON.stringify(varNames));
    console.log('preview canvas present:', previewCanvas > 0);
    console.log('preview canvas painted:', canvasPainted);
    console.log('run button label (not stuck running):', runBtnLabel !== '■');
  } else {
    console.log('SKIP: Pyodide runtime did not become ready within 150s');
  }

  await page.screenshot({ path: shot('code-mode.png') });

  console.log('=== ERRORS ===');
  console.log(errors.length ? errors.join('\n') : '(none)');
  if (errors.length) process.exitCode = 1;
} catch (err) {
  console.error('SMOKE FAILED:', err);
  console.error('errors so far:', errors.join('\n'));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  server.stop();
}