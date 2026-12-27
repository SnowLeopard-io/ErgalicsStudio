// E2E checks for the AI Training plugin (example.ai-training):
// 1. The plugin activates and exposes its hyperparameter panel.
// 2. Samples load from the global sample dialog (Load Sample button was removed).
// 3. "Train" actually runs TF.js in the browser and paints a live loss curve.
// 4. Switching the model resets hyperparameters to that model's defaults
//    (notably MNIST must not inherit a 200+ epoch budget).
// 5. Logistic regression renders a decision boundary.
// 6. MNIST CNN trains and renders a grid of digit thumbnails (not blobs).
// 7. No console errors along the way.
import { chromium } from 'playwright-core';
import { startPreview, launchOptions, shot, sleep, loadSampleFromDialog, closeDialog } from './_harness.mjs';

const server = await startPreview(4199);
let browser;

(async () => {
  browser = await chromium.launch(launchOptions());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => localStorage.setItem('ergalics:tour', 'done'));
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));

  const out = [];
  const step = (l, v) => out.push(`${l}: ${JSON.stringify(v)}`);

  const canvasStats = () =>
    page.evaluate(() => {
      const c = document.querySelector('.central-canvas');
      if (!c) return { distinct: 0, painted: 0 };
      const g = c.getContext('2d');
      const { width: w, height: h } = c;
      const data = g.getImageData(0, 0, w, h).data;
      const colors = new Set();
      let painted = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        painted++;
        colors.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
      }
      return { distinct: colors.size, painted };
    });

  const panel = page.locator('.param-panel');
  const epochs = panel.getByRole('textbox', { name: '迭代次数' });
  const target = panel.getByRole('combobox', { name: '目标列' });
  const selectModel = async (name) => {
    await panel.getByRole('combobox', { name: '模型' }).click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  const train = async (count) => {
    await epochs.fill(String(count));
    await epochs.blur();
    await panel.locator('[data-param-key="train"]').click();
    await page.locator('.toast-stack .toast').filter({ hasText: /训练完成|Training complete/ })
      .first().waitFor({ timeout: 90_000 });
  };

  // Activate the AI Trainer plugin. It is autoloaded into the sidebar registry
  // on startup (TF.js itself stays lazy until "Train" is clicked).
  const activateAITrainer = async () => {
    await page.locator('.plugin-item[data-plugin-id="example.ai-training"]').click();
    await sleep(1500);
  };

  await page.goto(`${server.url}/#/workbench`, { waitUntil: 'networkidle' });
  await sleep(1500);

  // ---- 1. plugin activates and shows its panel ----
  await activateAITrainer();
  const labels = await page
    .locator('.param-panel .field-label')
    .evaluateAll((els) => els.map((e) => e.textContent.trim()));
  step('param labels', labels);
  step('has hyperparameter fields', ['模型', '学习率', '迭代次数', '批次大小'].every((l) => labels.includes(l)));
  step('linear default epochs = 200', await epochs.inputValue());

  // ---- 2. load linear sample from the dialog, train ----
  await loadSampleFromDialog(page, 'AI 训练 · 线性回归');
  await sleep(2000);
  await closeDialog(page);
  step('target column auto-filled after sample', await target.innerText());
  await train(30);
  let s = await canvasStats();
  step('after linear training', s);
  step('loss curve + fit drawn (many colors)', s.distinct > 5);
  await page.screenshot({ path: shot('ai-training-linear.png') });

  // ---- 3. model switch resets hyperparameters ----
  await selectModel('MNIST 分类');
  await sleep(1200);
  const mnistEpochs = await epochs.inputValue();
  const mnistLr = await panel.getByRole('textbox', { name: '学习率' }).inputValue();
  step('mnist epochs default', mnistEpochs);
  step('mnist lr default', mnistLr);
  step('mnist does not inherit dense-model epoch budget', Number(mnistEpochs) <= 20);
  step('target column hidden for mnist', await target.isHidden());

  // ---- 4. logistic regression -> decision boundary ----
  await selectModel('逻辑回归');
  await sleep(1000);
  await loadSampleFromDialog(page, 'AI 训练 · 逻辑回归');
  await sleep(2000);
  await closeDialog(page);
  await train(30);
  s = await canvasStats();
  step('after logistic training', s);
  step('decision boundary drawn', s.painted > 1000 && s.distinct > 5);
  await page.screenshot({ path: shot('ai-training-logistic.png') });

  // ---- 5. MNIST CNN: load digits, train briefly, render digit grid ----
  await selectModel('MNIST 分类');
  await sleep(1000);
  await loadSampleFromDialog(page, 'AI 训练 · MNIST 分类');
  await sleep(2000);
  await closeDialog(page);
  await train(2);
  s = await canvasStats();
  step('after mnist training', s);
  step('mnist grid painted (many grayscale levels)', s.distinct > 20);
  await page.screenshot({ path: shot('ai-training-mnist.png') });

  out.push('=== ERRORS ===');
  out.push(errors.length ? errors.join('\n') : '(none)');
  console.log(out.join('\n'));
  if (errors.length) process.exitCode = 1;
})()
  .catch((e) => {
    console.error('VERIFY AI-TRAINING FAILED:', e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await browser?.close().catch(() => {});
    server.stop();
  });
