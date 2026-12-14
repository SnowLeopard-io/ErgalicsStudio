const { chromium } = require('playwright-core');
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errs = [];
  page.on('pageerror', e => errs.push('PAGEERR:'+e.message.slice(0,180)));
  await page.goto('http://127.0.0.1:5202/', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(800);
  const btn = page.getByText('新建空白项目', { exact: false }).first();
  if (await btn.count()) { await btn.click(); await page.waitForTimeout(1200); }
  const skip = page.getByText('跳过引导', { exact: false }).first();
  if (await skip.count()) { await skip.click(); await page.waitForTimeout(600); }
  const strip = page.locator('.central-tool-tabs').first();
  console.log('strip count:', await strip.count());
  if (await strip.count()) {
    const dims = await strip.evaluate(el => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, overflow: el.scrollWidth > el.clientWidth }));
    console.log('dims:', JSON.stringify(dims));
    if (dims.overflow) {
      // dispatch a wheel of deltaY=120 and sample scrollLeft over time
      const samples = await strip.evaluate(async (el) => {
        const out = [];
        el.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }));
        for (let i=0;i<8;i++) {
          await new Promise(r=>requestAnimationFrame(r));
          out.push(Math.round(el.scrollLeft*10)/10);
        }
        return out;
      });
      console.log('scrollLeft samples after one wheel tick:', samples.join(' -> '));
    }
  }
  console.log('ERRS:', errs.slice(0,5).join(' || ')||'none');
  await browser.close();
})();
