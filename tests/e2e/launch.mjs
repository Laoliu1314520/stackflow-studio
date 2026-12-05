// Shared launcher for the end-to-end scripts: builds test data once and starts the real application.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';

export const ROOT = process.cwd(); export const SHOTS = join(ROOT, 'test-results'); mkdirSync(SHOTS, { recursive: true });
export async function testData() {
  const dir = join(tmpdir(), 'sf-e2e-data-v2'); const list = join(dir, 'files.json');
  // A run that was stopped half-way can leave the folder behind that "Copy to a folder" made beside the source frames; the next run would
  // then find its files "already there". The test data is brought back to what it was before it is used again.
  if (existsSync(dir)) for (const d of readdirSync(dir, { withFileTypes: true })) if (d.isDirectory()) for (const left of ['StackFlow selection', 'Rejected by StackFlow']) rmSync(join(dir, d.name, left), { recursive: true, force: true });
  if (existsSync(list)) return JSON.parse(readFileSync(list, 'utf8'));
  mkdirSync(dir, { recursive: true }); await build({ entryPoints: ['tests/e2e/data.ts'], bundle: true, platform: 'node', format: 'esm', target: 'node22', outfile: 'dist/e2e-data.mjs', external: ['sharp'], logLevel: 'warning', banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } });
  const out = execFileSync(process.execPath, ['dist/e2e-data.mjs', dir], { encoding: 'utf8', maxBuffer: 1 << 26 }); writeFileSync(list, out); return JSON.parse(out);
}
export async function launch({ glass = true, size = { width: 1480, height: 940 }, userData, env = {} } = {}) {
  const work = userData ?? mkdtempSync(join(tmpdir(), 'sf-e2e-')); const openFile = join(work, 'open.json'); writeFileSync(openFile, '[]'); const saveDir = join(work, 'saved ñ 夜'); mkdirSync(saveDir, { recursive: true }); // spaces and non-ASCII characters in the export / project folder
  // SF_APP_DIR points the same tests at a packaged application folder instead of the development tree
  const app = await _electron.launch({ executablePath: join(ROOT, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron'), args: [process.env.SF_APP_DIR ?? '.', '--no-sandbox', `--window-size=${size.width},${size.height}`, '--force-device-scale-factor=1'], cwd: ROOT,
    env: { ...process.env, NODE_OPTIONS: '', SF_USER_DATA: join(work, 'user'), SF_TEST_OPEN: openFile, SF_TEST_SAVE: saveDir, SF_TEST_GL: 'software', SF_TEST_ASK: '1', SF_TEST_NOTIFY: join(work, 'notify.log'), ...(glass ? { SF_FORCE_GLASS: '1' } : {}), ...env } });
  const page = await app.firstWindow(); await page.setViewportSize(size).catch(() => {}); page.on('console', (m) => { if (m.type() === 'error') console.log('  [console error]', m.text()); }); page.on('pageerror', (e) => console.log('  [page error]', e.message));
  await page.waitForSelector('.topbar');
  return { app, page, work, saveDir, setOpen: (files) => writeFileSync(openFile, JSON.stringify(files)), shot: (name) => page.screenshot({ path: join(SHOTS, name + '.png') }) };
}
