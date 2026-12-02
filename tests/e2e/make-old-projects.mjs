// Creates the input for tests/e2e/compat.mjs: two projects made and saved by StackFlow Studio 0.1.0 itself.
// This file is written against the 0.1.0 test launcher and must run inside a checkout of that version:
//   git worktree add /tmp/sf010 1b63cac && ln -s "$PWD/node_modules" /tmp/sf010/node_modules && cp tests/e2e/make-old-projects.mjs /tmp/sf010/tests/e2e/_mk.mjs
//   (cd /tmp/sf010 && npm run build && SF_DATA=/tmp/sf-e2e-data-v2/files.json SF_OUT=/tmp/sf010-projects xvfb-run -a node tests/e2e/_mk.mjs)
//   SF_OLD_PROJECTS=/tmp/sf010-projects xvfb-run -a node tests/e2e/compat.mjs
import { cpSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './launch.mjs';
const data = JSON.parse((await import('node:fs')).readFileSync(process.env.SF_DATA, 'utf8')); const out = process.env.SF_OUT; mkdirSync(out, { recursive: true });
const { app, page, setOpen, saveDir } = await launch(); const wait = (ms) => page.waitForTimeout(ms);
const waitToast = (re) => page.waitForFunction((src) => [...document.querySelectorAll('.toast')].some((t) => new RegExp(src, 'i').test(t.textContent)), re, { timeout: 120000 });
const importFiles = async (files) => { setOpen(files); await page.keyboard.press('Control+i'); await page.waitForFunction(() => !document.querySelector('[data-testid=stack-button]')?.disabled, null, { timeout: 120000 }); };
const stack = async () => { await page.click('[data-testid=stack-button]'); await page.waitForSelector('[data-testid=hud]', { timeout: 15000 }); await page.waitForSelector('[data-testid=hud]', { state: 'detached', timeout: 300000 }); await wait(1200); };
const tab = (name) => page.locator('.side.right .seg button', { hasText: name }).click();
// Star trails: stack, change exposure and contrast, reject nothing, save.
await page.click('[data-testid=mode-trails] .btn.primary'); await page.waitForSelector('.view-empty'); await importFiles(data.trails); await stack(); await tab('Adjust');
const sl = page.locator('.side.right [role=slider]'); await sl.nth(0).focus(); for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowRight'); console.log('trails exposure', await sl.nth(0).getAttribute('aria-valuenow'));
await page.keyboard.press('Control+s'); await waitToast('Project saved'); await wait(500);
// Deep sky: stack (auto stretch), save.
await page.locator('.topbar .btn').first().click(); await page.waitForSelector('.home'); await page.click('[data-testid=mode-deepsky] .btn.primary'); await page.waitForSelector('.view-empty'); await importFiles(data.deepsky); await stack();
await page.keyboard.press('Control+s'); await waitToast('Project saved'); await wait(500);
for (const f of readdirSync(saveDir)) { cpSync(join(saveDir, f), join(out, f)); console.log('saved', f); }
await app.close();
