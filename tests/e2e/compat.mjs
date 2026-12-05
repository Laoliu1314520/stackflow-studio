// Opens projects that were created and saved by StackFlow Studio 0.1.0 (the files are made by running the 0.1.0 source; see docs/TEST-REPORT.md)
// in the current version, and checks that they load completely, can be adjusted with the new controls, exported and stacked again.
// Usage: SF_OLD_PROJECTS=<folder with .sfproj files from 0.1.0> xvfb-run -a node tests/e2e/compat.mjs
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { launch } from './launch.mjs';
const dir = process.env.SF_OLD_PROJECTS; const files = readdirSync(dir).filter((f) => f.endsWith('.sfproj')).sort(); if (!files.length) { console.log('no 0.1.0 projects in ' + dir); process.exit(2); }
let failed = 0; const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const step = async (name, fn) => { try { const d = await fn(); check(name, true, typeof d === 'string' ? d : ''); } catch (e) { check(name, false, String(e.message ?? e).split('\n')[0].slice(0, 300)); } };
const { app, page, setOpen, saveDir } = await launch(); const wait = (ms) => page.waitForTimeout(ms); const tab = (name) => page.locator('.side.right .seg button', { hasText: name }).click();
const waitToast = (re) => page.waitForFunction((src) => [...document.querySelectorAll('.toast')].some((t) => new RegExp(src, 'i').test(t.textContent)), re, { timeout: 120000 });
for (const f of files) {
  const path = join(dir, f); const old = JSON.parse(readFileSync(path, 'utf8')); const label = `${f} (${old.mode}, ${old.frames.length} frames)`;
  await step(`${label}: the file is in the 0.1.0 format`, async () => { if ('highlights' in old.adjustments || 'cleanBackground' in old.settings.trails || 'weighting' in old.settings.deepsky || 'haloClamp' in old.settings.macro || old.background) throw new Error('this file has 1.1 fields'); return `adjustments: ${Object.keys(old.adjustments).join(', ')}`; });
  await step(`${label}: opens with its frames, stacked result and adjustments`, async () => {
    if (await page.locator('.home').count() === 0) { await page.locator('.topbar .btn').first().click(); await page.waitForSelector('.home'); }
    setOpen([path]); await page.keyboard.press('Control+o'); await page.waitForSelector('.editor', { timeout: 30000 }); await page.waitForFunction(() => /Stacked result/.test(document.querySelector('.view-tag')?.textContent ?? ''), null, { timeout: 30000 });
    await page.waitForFunction((n) => document.querySelector('.side.left .seg button')?.textContent === `All ${n}`, old.frames.filter((x) => x.kind === 'light').length, { timeout: 30000 });
    await tab('Adjust'); const ex = Number(await page.getByRole('slider', { name: 'Exposure', exact: true }).getAttribute('aria-valuenow')); const st = Number(await page.getByRole('slider', { name: 'Stretch', exact: true }).getAttribute('aria-valuenow'));
    if (Math.abs(ex - old.adjustments.exposure) > 1e-9 || Math.abs(st - old.adjustments.stretch) > 1e-9) throw new Error(`exposure ${ex} vs ${old.adjustments.exposure}, stretch ${st} vs ${old.adjustments.stretch}`);
    for (const n of ['Highlights', 'Shadows', 'Vibrance']) if (Number(await page.getByRole('slider', { name: n, exact: true }).getAttribute('aria-valuenow')) !== 0) throw new Error(n + ' is not neutral');
    const errs = await page.locator('.toast.error').count(); if (errs) throw new Error('error message shown: ' + (await page.locator('.toast.error').first().innerText())); return `exposure ${ex}, stretch ${st}; ${old.result.width} × ${old.result.height} px result shown`;
  });
  await step(`${label}: the controls added in 1.1 start neutral, change the picture, and undo restores it exactly`, async () => {
    await wait(800); const b = await page.locator('[data-testid=viewer]').boundingBox(); const mean = async () => { const s = await sharp(await page.screenshot({ clip: { x: b.x + b.width * 0.3, y: b.y + b.height * 0.25, width: b.width * 0.4, height: b.height * 0.4 } })).removeAlpha().stats(); return (s.channels[0].mean + s.channels[1].mean + s.channels[2].mean) / 3; };
    const m0 = await mean(); const sl = page.getByRole('slider', { name: 'Shadows', exact: true }); await sl.focus(); const t0 = Date.now(); for (let i = 0; i < 6; i++) await page.keyboard.press('Shift+ArrowRight'); const took = Date.now() - t0; await wait(600); const m1 = await mean();
    // Key presses on a slider that follow each other within 2.5 seconds are one step for undo. On a machine that draws slowly the six
    // presses can take longer than that and become two steps, so undo is pressed until the slider is back at zero, and counted.
    let undos = 0; while (undos < 6 && Number(await sl.getAttribute('aria-valuenow')) !== 0) { await page.keyboard.press('Control+z'); undos++; await wait(350); } await wait(400); const m2 = await mean();
    if (!(m1 > m0 + 0.5) || Math.abs(m2 - m0) > 0.3 || Number(await sl.getAttribute('aria-valuenow')) !== 0) throw new Error(`${m0.toFixed(2)} → ${m1.toFixed(2)} → ${m2.toFixed(2)} after ${undos} undo steps`); return `mean ${m0.toFixed(1)} → ${m1.toFixed(1)} with Shadows +0.6 → ${m2.toFixed(1)} after ${undos === 1 ? 'one undo' : undos + ' undo steps'} (the six key presses took ${(took / 1000).toFixed(1)} s)`;
  });
  await step(`${label}: exports a valid 16-bit TIFF`, async () => { await page.keyboard.press('Control+e'); await page.waitForSelector('[data-testid=export-go]'); await wait(300); await page.click('[data-testid=export-go]'); await waitToast('Exported'); const t = readdirSync(saveDir).filter((n) => n.endsWith('.tif')).map((n) => join(saveDir, n)).sort((a, c) => (existsSync(a) ? 0 : 1) - (existsSync(c) ? 0 : 1)).pop(); const md = await sharp(t).metadata(); if (md.depth !== 'ushort' || md.width !== old.result.width) throw new Error(JSON.stringify(md)); for (let i = 0; i < 6 && (await page.locator('.toast').count()); i++) { await page.locator('.toast .btn.ghost').first().click().catch(() => {}); await wait(120); } return `${md.width} × ${md.height}, 16-bit`; });
  await step(`${label}: stacks again with the 1.1 engine: stored settings kept, options added in 1.1 at their defaults`, async () => { await tab('Stack'); await page.click('[data-testid=stack-button]'); await page.waitForSelector('[data-testid=hud]', { timeout: 15000 }); await page.waitForSelector('[data-testid=hud]', { state: 'detached', timeout: 300000 }); await wait(1200); await tab('Stack'); await page.waitForSelector('[data-testid=last-stack]', { timeout: 20000 }); const t = (await page.locator('[data-testid=last-stack]').innerText()).replace(/\s+/g, ' '); if (!/frames (blended|aligned|fused)/.test(t)) throw new Error(t); if (old.mode === 'trails' && !/lighten, clean background/.test(t)) throw new Error('options added in 1.1 did not start at their defaults: ' + t); return t.slice(0, 150); });
}
await app.close(); console.log(`\n${files.length} projects from 0.1.0 checked, ${failed} failures`); process.exit(failed ? 1 : 0);
