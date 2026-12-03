import { execFileSync } from 'node:child_process';
// Crash recovery: the application is killed without warning; at the next start Home offers the autosaved work.
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, SHOTS, testData } from './launch.mjs';
const data = await testData(); const userData = mkdtempSync(join(tmpdir(), 'sf-e2e-rec-')); const out = [];
let s = await launch({ userData, env: { SF_AUTOSAVE_MS: '1500' } });
await s.page.click('[data-testid=mode-macro] .btn.primary'); await s.page.waitForSelector('.view-empty'); s.setOpen(data.macro); await s.page.keyboard.press('Control+i');
await s.page.waitForFunction(() => !document.querySelector('[data-testid=stack-button]')?.disabled, null, { timeout: 120000 }); await s.page.locator('.film-item').nth(3).click(); await s.page.keyboard.press('x'); // one user decision that must survive
await s.page.waitForTimeout(3500); const saved = readdirSync(join(userData, 'user', 'autosave')); out.push({ name: 'An autosave file is written while there are unsaved changes', ok: saved.length === 1, detail: saved.join(',') });
// Kill the whole application without warning. On Windows the helper processes have to be ended with it, as they are when the machine loses power.
const pid = s.app.process().pid; if (process.platform === 'win32') { try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already gone */ } } else s.app.process().kill('SIGKILL');
await new Promise((r) => setTimeout(r, process.platform === 'win32' ? 4000 : 1500));
s = await launch({ userData }); await s.page.waitForSelector('[data-testid=recover]', { timeout: 20000 }); const note = (await s.page.locator('[data-testid=recover]').innerText()).replace(/\s+/g, ' '); await s.page.waitForTimeout(600); await s.shot('31-recover-offer');
out.push({ name: 'After the application was killed, Home offers the unsaved work', ok: /Unsaved work found: Macro Focus/.test(note) && /7 frames/.test(note), detail: note.slice(0, 160) });
await s.page.locator('[data-testid=recover] .btn.primary').click(); await s.page.waitForSelector('.editor'); await s.page.waitForFunction(() => document.querySelector('.side.left .seg button')?.textContent === 'All 7', null, { timeout: 20000 });
const rej = await s.page.locator('.side.left .seg button').nth(2).innerText(); out.push({ name: 'Recovering restores the frames and the selections made before the crash', ok: rej === 'Rejected 1', detail: rej });
await s.page.waitForFunction(() => !document.querySelector('[data-testid=stack-button]')?.disabled, null, { timeout: 120000 }); await s.page.click('[data-testid=stack-button]'); await s.page.waitForSelector('[data-testid=hud]'); await s.page.waitForSelector('[data-testid=hud]', { state: 'detached', timeout: 300000 });
await s.page.locator('.side.right .seg button', { hasText: 'Stack' }).click(); const sum = await s.page.locator('[data-testid=last-stack]').innerText(); out.push({ name: 'The recovered project stacks normally', ok: /6 frames fused/.test(sum), detail: sum.replace(/\s+/g, ' ').slice(0, 120) });
await s.app.close();
for (const r of out) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  — ${r.detail}`); writeFileSync(join(SHOTS, 'e2e-recovery.json'), JSON.stringify(out, null, 1)); process.exit(out.every((r) => r.ok) ? 0 : 1);
