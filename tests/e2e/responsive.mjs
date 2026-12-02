// Measures interface responsiveness while the engine stacks: main-thread timer lag (application code only)
// and animation-frame interval (includes compositing, which is software-rendered in this test environment).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, SHOTS, testData } from './launch.mjs';
const data = await testData(); const out = {};
for (const glass of [true, false]) {
  const { app, page, setOpen } = await launch({ glass });
  const probe = () => page.evaluate(() => { const w = window; w.__lag = []; w.__ft = []; let lt = performance.now(), lf = lt; w.__iv = setInterval(() => { const t = performance.now(); w.__lag.push(t - lt - 8); lt = t; }, 8); const tick = (t) => { w.__ft.push(t - lf); lf = t; w.__raf = requestAnimationFrame(tick); }; w.__raf = requestAnimationFrame(tick); });
  const read = () => page.evaluate(() => { clearInterval(window.__iv); cancelAnimationFrame(window.__raf); const st = (a) => { a = a.slice(2).sort((x, y) => x - y); const n = a.length || 1; return { n: a.length, median: +a[n >> 1].toFixed(1), p95: +a[Math.floor(n * 0.95)].toFixed(1), max: +a[n - 1].toFixed(1) }; }; return { timerLag: st(window.__lag), frame: st(window.__ft) }; });
  await page.click('[data-testid=mode-trails] .btn.primary'); await page.waitForSelector('.view-empty'); setOpen(data.trails); await page.keyboard.press('Control+i');
  await page.waitForFunction(() => !document.querySelector('[data-testid=stack-button]')?.disabled && document.querySelectorAll('.film-item img.in').length >= 6, null, { timeout: 120000 }); await page.waitForTimeout(1500);
  await probe(); await page.waitForTimeout(3000); const idle = await read();
  await probe(); await page.click('[data-testid=stack-button]'); await page.waitForSelector('[data-testid=hud]'); await page.waitForSelector('[data-testid=hud]', { state: 'detached', timeout: 300000 }); const busy = await read();
  out[glass ? 'glass' : 'solid'] = { idle, stacking: busy }; console.log(glass ? 'glass ' : 'solid ', JSON.stringify({ idle, stacking: busy })); await app.close();
}
writeFileSync(join(SHOTS, 'responsiveness.json'), JSON.stringify(out, null, 1));
