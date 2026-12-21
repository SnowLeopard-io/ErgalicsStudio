// Block-mode smoke test: enter workbench, switch to 积木 mode, capture errors.
import { chromium } from 'playwright-core';
import { startPreview, launchOptions, shot, sleep } from './_harness.mjs';

const server = await startPreview(4174);

const errors = [];
let browser;
try {
  browser = await chromium.launch({
    ...launchOptions(),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    // Headless Chrome has no audio codecs, so the ambience subsystem's
    // notification chime fails to decode. This is environment noise, not a
    // block-editor regression, and must not fail the smoke test.
    if (/Unable to decode audio data|EncodingError/i.test(m.text())) return;
    errors.push(`[console] ${m.text()}`);
  });
  page.on('pageerror', (e) => {
    // Same headless-audio codec noise as above (paired with the console error).
    if (/Unable to decode audio data|EncodingError/i.test(e.message)) return;
    errors.push(`[pageerror] ${e.message}`);
  });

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

  // Enter 积木 (block) mode. The workbench no longer has a mode-switch
  // button strip — an editor surface opens from a sample in the 示例 dialog,
  // whose `openSampleTab()` sets the app mode and mounts the Blockly editor.
  await page.locator('.topbar-cluster .cluster-btn', { hasText: '示例' }).click();
  await sleep(500);
  await page.locator('.data-dialog-tab', { hasText: '积木示例' }).click();
  await sleep(300);
  const blockLoad = page.locator('.plugin-card .btn', { hasText: '加载' }).first();
  if (!(await blockLoad.count())) throw new Error('no block sample load button found');
  await blockLoad.click();
  await sleep(2500);

  const workspaceCount = await page.locator('.block-editor-workspace').count();
  const injectionSvg = await page.locator('.block-editor-workspace svg').count();
  const toolbar = await page.locator('.block-editor-toolbar').count();
  console.log('workspace present:', workspaceCount > 0);
  console.log('blockly svg present:', injectionSvg > 0);
  console.log('toolbar present:', toolbar > 0);
  if (workspaceCount === 0) errors.push('[assert] block editor workspace missing');
  if (injectionSvg === 0) errors.push('[assert] blockly svg missing');
  if (toolbar === 0) errors.push('[assert] block editor toolbar missing');

  // Click "运行" (run) to exercise the interpreter path on the loaded program.
  const runBtn = page.locator('.block-editor-toolbar .btn', { hasText: '运行' });
  if (await runBtn.count()) {
    await runBtn.click();
    await sleep(1500);
    console.log('run clicked, no throw');
  }

  // Verify block labels resolved (i18n) — Chinese text, no literal %{BKY_}.
  const blockText = await page.evaluate(() => {
    const ws = document.querySelector('.block-editor-workspace');
    return ws ? ws.textContent ?? '' : '';
  });
  console.log('block label has "载入":', blockText.includes('载入'));
  console.log('block label has "设":', blockText.includes('设'));
  console.log('block label leaks BKY ref:', blockText.includes('%{BKY_'));
  if (blockText.includes('%{BKY_')) errors.push('[assert] block label leaks BKY reference');

  await page.screenshot({ path: shot('block-mode.png') });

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
