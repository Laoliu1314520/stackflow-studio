// End-to-end test of the tools beside the stacking workspaces (pick the best, sort a shoot, make a time-lapse), driven through the real
// application. Run with: xvfb-run -a node tests/e2e/tools.mjs
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { launch, ROOT, SHOTS } from './launch.mjs';

const results = []; let failed = 0;
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const step = async (name, fn) => { try { const d = await fn(); check(name, true, typeof d === 'string' ? d : ''); } catch (e) { check(name, false, String(e.message ?? e).split('\n')[0].slice(0, 300)); } };
const { app, page, shot, setOpen, saveDir, work } = await launch();
const wait = (ms) => page.waitForTimeout(ms); const count = (sel) => page.locator(sel).count(); const text = (sel) => page.locator(sel).first().innerText();
const waitToast = (re, timeout = 60000) => page.waitForFunction((src) => [...document.querySelectorAll('.toast')].some((t) => new RegExp(src, 'i').test(t.textContent)), re, { timeout });
const clearToasts = async () => { for (let i = 0; i < 6 && (await count('.toast')); i++) { await page.locator('.toast .btn.ghost').first().click().catch(() => {}); await wait(120); } };
const digest = (f) => createHash('sha1').update(readFileSync(f)).digest('hex');

// ---- test photographs: drawn here, with capture data written into them the way a camera does
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function picture(w, h, seed, { white = 0, shift = 0 } = {}) {
  const r = rng(seed); const b = Buffer.alloc(w * h * 3, 70);
  for (let k = 0; k < 70; k++) { const x0 = Math.floor(r() * w), y0 = Math.floor(r() * h), bw = 6 + Math.floor(r() * w * 0.12), bh = 6 + Math.floor(r() * h * 0.12), c = [40 + r() * 200, 40 + r() * 200, 40 + r() * 200]; for (let y = y0; y < Math.min(h, y0 + bh); y++) for (let x = Math.min(w - 1, x0 + shift); x < Math.min(w, x0 + shift + bw); x++) { const i = (y * w + x) * 3; b[i] = c[0]; b[i + 1] = c[1]; b[i + 2] = c[2]; } }
  for (let i = 0; i < w * h * white; i++) { b[i * 3] = b[i * 3 + 1] = b[i * 3 + 2] = 255; }
  return sharp(b, { raw: { width: w, height: h, channels: 3 } });
}
const stamp = (t) => { const d = new Date(t); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}:${p(d.getMonth() + 1)}:${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
const frac = (v) => (v >= 1 ? `${Math.round(v * 10)}/10` : `1/${Math.round(1 / v)}`);
const save = (img, file, t, { exposure = 1 / 200, iso = 400, focal = 24, blur = 0, gain = 1 } = {}) => (blur ? img.blur(blur) : img).linear(gain, 0).withExif({ IFD0: { Make: 'Test', Model: 'Camera One' }, IFD2: { DateTimeOriginal: stamp(t), ExposureTime: frac(exposure), FNumber: '28/10', ISOSpeedRatings: String(iso), FocalLength: `${focal}/1` } }).jpeg({ quality: 93 }).toFile(file);
const T0 = new Date(2026, 10, 20, 21, 0, 0).getTime();
const cullDir = join(work, 'shoot ñ'); const sortDir = join(work, 'card'); mkdirSync(cullDir, { recursive: true }); mkdirSync(sortDir, { recursive: true });
await save(picture(1600, 1066, 1), join(cullDir, 'A1.jpg'), T0, { blur: 1.2 }); await save(picture(1600, 1066, 1), join(cullDir, 'A2.jpg'), T0 + 2000); await save(picture(1600, 1066, 1), join(cullDir, 'A3.jpg'), T0 + 4000, { blur: 7 });
await save(picture(1600, 1066, 2), join(cullDir, 'B1.jpg'), T0 + 90000); await save(picture(1600, 1066, 3, { white: 0.6 }), join(cullDir, 'C1.jpg'), T0 + 200000); await save(picture(1600, 1066, 4), join(cullDir, 'D1.jpg'), T0 + 300000, { blur: 9 });
copyFileSync(join(ROOT, 'tests/fixtures/iss030e122639.NEF'), join(cullDir, 'R1.NEF')); copyFileSync(join(ROOT, 'tests/fixtures/iss030e122639.NEF'), join(cullDir, 'R2.NEF')); writeFileSync(join(cullDir, 'R2.xmp'), 'my own sidecar');
let t = T0; const lapse = [];
for (let i = 0; i < 8; i++) { await save(picture(640, 426, 10, { shift: i }), join(sortDir, `night_${i}.jpg`), t, { exposure: 20, iso: 1600, focal: 14 }); t += 21000; }
t += 900000; for (let i = 0; i < 12; i++) { const f = join(sortDir, `lapse_${String(i).padStart(2, '0')}.jpg`); await save(picture(960, 540, 20, { shift: i * 3 }), f, t, { exposure: 1 / 100, focal: 35, gain: i === 5 ? 1.25 : 1 }); lapse.push(f); t += 5000; }
t += 400000; for (const e of [1 / 500, 1 / 125, 1 / 30]) { await save(picture(640, 426, 30), join(sortDir, `hdr_${Math.round(1 / e)}.jpg`), t, { exposure: e, focal: 20 }); t += 800; }
t += 500000; await save(picture(640, 426, 40), join(sortDir, 'single_1.jpg'), t); await save(picture(640, 426, 41), join(sortDir, 'single_2.jpg'), t + 400000);
const before = new Map([...readdirSync(cullDir).map((n) => join(cullDir, n)), ...readdirSync(sortDir).map((n) => join(sortDir, n))].map((f) => [f, digest(f)]));

await step('The start page offers the three tools', async () => { await page.waitForSelector('[data-testid=tools]'); const n = await count('.tool-card'); if (n !== 3) throw new Error(`${n} cards`); await page.locator('[data-testid=tools]').scrollIntoViewIfNeeded(); await wait(400); await shot('40-home-tools'); return (await page.locator('.tool-card h3').allInnerTexts()).join(', '); });

// ---- pick the best
await step('Pick the best: a folder is measured and every photograph gets a verdict with its reason', async () => {
  await page.locator('[data-testid=open-cull] .btn').click(); await page.waitForSelector('[data-testid=tool-cull]'); setOpen([cullDir]); await page.click('[data-testid=tool-folder]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=cull-card]').length === 8 && !document.querySelector('[data-testid=tool-progress]'), null, { timeout: 120000 }); await wait(300);
  const v = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-testid=cull-card]')].map((c) => [c.dataset.name, c.dataset.verdict + ': ' + c.querySelector('.ph-reason').textContent])));
  const want = { 'A2.jpg': /^keep: Sharpest of 3 similar shots/, 'A1.jpg': /^reject: Softer than the best of 3/, 'A3.jpg': /^reject: (Blurred|Softer)/, 'B1.jpg': /^keep: Sharp$/, 'C1.jpg': /^reject: Overexposed: \d\d% of the picture is pure white/, 'D1.jpg': /^reject: Blurred/ };
  for (const [k, re] of Object.entries(want)) if (!re.test(v[k] ?? '')) throw new Error(`${k}: ${v[k]}`); if (!/^(keep|maybe)/.test(v['R1.NEF'])) throw new Error('raw: ' + v['R1.NEF']);
  await shot('41-cull'); return `${await text('[data-testid=cull-summary]')}`.replace(/\s+/g, ' ');
});
await step('A verdict can be overruled, and the strictness slider moves the limits', async () => {
  const card = page.locator('[data-testid=cull-card][data-name="A1.jpg"]'); await card.locator('.ph-choice .pill', { hasText: 'Keep' }).click(); await page.waitForFunction(() => document.querySelector('[data-testid=cull-card][data-name="A1.jpg"]').dataset.verdict === 'keep');
  const r = await card.locator('.ph-reason').innerText(); if (!/^Your choice \(suggested: reject/.test(r)) throw new Error(r);
  await card.locator('.ph-choice .pill', { hasText: 'Reject' }).click(); await page.waitForFunction(() => document.querySelector('[data-testid=cull-card][data-name="A1.jpg"]').dataset.verdict === 'reject'); return r;
});
await step('Copy the keepers: copies land in “StackFlow picks”, originals stay where they are', async () => {
  await clearToasts(); await page.click('[data-testid=cull-copy]'); await waitToast('copied to'); const dest = join(cullDir, 'StackFlow picks'); const got = readdirSync(dest).sort();
  if (!got.includes('A2.jpg') || !got.includes('B1.jpg') || got.includes('A3.jpg') || got.includes('C1.jpg')) throw new Error(got.join(',')); if (digest(join(dest, 'A2.jpg')) !== before.get(join(cullDir, 'A2.jpg')) || !existsSync(join(cullDir, 'A2.jpg'))) throw new Error('copy differs or original gone');
  await clearToasts(); await page.click('[data-testid=cull-copy]'); await waitToast('already there'); return got.join(', ');
});
await step('Colour labels: an .xmp file beside each raw file; an existing sidecar is not overwritten; JPEGs get none', async () => {
  await clearToasts(); await page.click('[data-testid=cull-labels]'); await waitToast('Colour labels written for 1 raw file'); const x = readFileSync(join(cullDir, 'R1.xmp'), 'utf8'); if (!/xmp:Label="(Green|Yellow)"/.test(x)) throw new Error(x);
  if (readFileSync(join(cullDir, 'R2.xmp'), 'utf8') !== 'my own sidecar') throw new Error('existing sidecar overwritten'); if (existsSync(join(cullDir, 'A2.xmp'))) throw new Error('sidecar for a JPEG'); return (await text('.toast')).replace(/\s+/g, ' ').slice(0, 160);
});
await step('Move the rejects: asks first; on yes they move to “Rejected by StackFlow” unchanged, nothing is deleted', async () => {
  await clearToasts(); await page.click('[data-testid=cull-move]'); await wait(500); if (!existsSync(join(cullDir, 'A3.jpg'))) throw new Error('moved although the question was answered with Cancel'); // SF_TEST_ASK=1 answers "Cancel"
  await app.evaluate(() => { process.env.SF_TEST_ASK = '0'; }); await page.click('[data-testid=cull-move]'); await waitToast('moved to'); const dir = join(cullDir, 'Rejected by StackFlow'); const got = readdirSync(dir).sort();
  for (const n of ['A1.jpg', 'A3.jpg', 'C1.jpg', 'D1.jpg']) { if (!got.includes(n) || existsSync(join(cullDir, n))) throw new Error(`${n}: ${got.join(',')}`); if (digest(join(dir, n)) !== before.get(join(cullDir, n))) throw new Error(`${n} changed`); }
  await app.evaluate(() => { process.env.SF_TEST_ASK = '1'; }); const left = await count('[data-testid=cull-card]'); if (left !== 4) throw new Error(`${left} cards left`);
  const all = [...readdirSync(cullDir), ...readdirSync(dir)].filter((n) => /\.(jpg|NEF)$/.test(n)).length; if (all !== 8) throw new Error(`${all} photographs remain of 8`); return got.join(', ');
});

// ---- sort a shoot
await step('Sort a shoot: finds the night-sky sequence, the time-lapse, the exposure bracket and the single shots', async () => {
  await page.locator('.tool-head .seg button', { hasText: 'Sort a shoot' }).click(); await page.waitForSelector('[data-testid=tool-sort]'); setOpen([sortDir]); await page.click('[data-testid=tool-folder]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=series]').length >= 4, null, { timeout: 120000 }); await wait(300);
  const s = await page.evaluate(() => [...document.querySelectorAll('[data-testid=series]')].map((c) => `${c.dataset.kind}: ${c.querySelector('[data-testid=series-detail]').textContent}`));
  const want = [/^night: 8 exposures of 20 s, /, /^interval: 12 frames, one every 5 s, /, /^bracket: 3 frames from 1\/500 s to 1\/30 s$/, /^single: 2 photographs/]; want.forEach((re, i) => { if (!re.test(s[i] ?? '')) throw new Error(`${i}: ${s.join(' | ')}`); }); await shot('42-sort'); return s.join(' | ');
});
await step('A series can be copied into its own folder', async () => {
  await clearToasts(); await page.locator('[data-testid=series][data-kind=bracket] [data-testid=series-copy]').click(); await waitToast('copied to'); const dir = readdirSync(sortDir).find((n) => n.startsWith('Exposure bracket')); if (!dir) throw new Error(readdirSync(sortDir).join(','));
  const got = readdirSync(join(sortDir, dir)).sort(); if (got.length !== 3 || !existsSync(join(sortDir, 'hdr_500.jpg'))) throw new Error(got.join(',')); return `${dir}: ${got.join(', ')}`;
});
await step('The night-sky sequence opens in Star Trails with all its frames', async () => {
  await page.locator('[data-testid=series][data-kind=night] .btn', { hasText: 'Open in Star Trails' }).click(); await page.waitForSelector('.editor', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('.side.left .seg button')?.textContent === 'All 8', null, { timeout: 30000 }); await page.locator('.topbar .btn').first().click(); await page.waitForSelector('.home');
});

// ---- time-lapse
// The video is checked by playing it: in a hidden window of its own (the app's window rightly refuses to load media from arbitrary places),
// with a <video> element. Size, duration and the brightness of each of the 12 frames are read back.
const probe = (file) => app.evaluate(async ({ BrowserWindow }, { url }) => {
  const w = new BrowserWindow({ show: false, webPreferences: { webSecurity: false, backgroundThrottling: false } });
  try { await w.loadURL('data:text/html,<html><body></body></html>');
    return await w.webContents.executeJavaScript(`(async () => { const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = ${JSON.stringify(url)};
      await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('The video does not play: ' + (v.error ? v.error.message : 'unknown error'))); setTimeout(() => rej(new Error('timeout loading the video')), 20000); });
      const grab = async (time) => { v.currentTime = time; await new Promise((r) => { v.onseeked = r; }); const c = document.createElement('canvas'); c.width = 64; c.height = 36; const g = c.getContext('2d'); g.drawImage(v, 0, 0, 64, 36); const d = g.getImageData(0, 0, 64, 36).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (64 * 36 * 3); };
      const levels = []; for (let i = 0; i < 12; i++) levels.push(await grab((i + 0.5) / 24)); return { w: v.videoWidth, h: v.videoHeight, duration: v.duration, levels }; })()`);
  } finally { w.destroy(); }
}, { url: pathToFileURL(file).href });
const makeVideo = async (name) => { await clearToasts(); await page.click('[data-testid=tl-make]'); await page.waitForSelector('[data-testid=tl-result]', { timeout: 180000 }); const f = readdirSync(saveDir).map((n) => join(saveDir, n)).filter((p) => /Time-lapse\.(mp4|webm)$/.test(p)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]; if (!f) throw new Error('no video file in ' + saveDir); return f; };
let firstFormat = '';
await step('Make a time-lapse: the frames become a video file that plays, with the right size, length and frame order', async () => {
  await page.locator('[data-testid=open-timelapse] .btn').click(); await page.waitForSelector('[data-testid=tool-timelapse]'); setOpen(lapse.slice().reverse()); await page.locator('.tool-source .btn', { hasText: 'Choose photographs' }).click();
  await page.waitForFunction(() => /^12 frames make 0\.5 s/.test(document.querySelector('[data-testid=tl-summary]')?.textContent ?? '') && !document.querySelector('[data-testid=tool-progress]'), null, { timeout: 120000 });
  const f = await makeVideo(); const v = await probe(f); firstFormat = f.split('.').pop(); if (v.w !== 1920 || v.h !== 1080) throw new Error(`${v.w}x${v.h}`); if (Math.abs(v.duration - 0.5) > 0.09) throw new Error(`duration ${v.duration}`);
  const spread = Math.max(...v.levels) - Math.min(...v.levels); if (spread > 6) throw new Error(`flicker left in: frame brightness ${v.levels.map((x) => x.toFixed(0)).join(' ')}`); // frame 5 was 25% brighter in the source
  await shot('43-timelapse'); return `${(await text('[data-testid=tl-result]')).replace(/\s+/g, ' ')} Frame brightness ${Math.min(...v.levels).toFixed(0)} to ${Math.max(...v.levels).toFixed(0)} of 255.`;
});
await step('Without flicker correction the bright frame is visible in the video (the correction above is real)', async () => {
  await page.locator('.tl-side .toggle').click(); const f = await makeVideo(); const v = await probe(f); const sorted = v.levels.slice().sort((a, b) => a - b); const jump = sorted[11] - sorted[5]; if (jump < 8) throw new Error(`no bright frame: ${v.levels.map((x) => x.toFixed(0)).join(' ')}`); await page.locator('.tl-side .toggle').click(); return `brightest frame ${jump.toFixed(0)} levels above the typical one`;
});
await step('Growing star trails: every frame keeps the brightest of all frames so far, so the video only gets brighter', async () => {
  await page.locator('.tl-side .seg button', { hasText: 'Growing' }).click(); const f = await makeVideo(); const v = await probe(f); for (let i = 1; i < 12; i++) if (v.levels[i] < v.levels[i - 1] - 1.5) throw new Error(`frame ${i} darker than frame ${i - 1}: ${v.levels.map((x) => x.toFixed(0)).join(' ')}`);
  if (v.levels[11] - v.levels[0] < 3) throw new Error('trails did not grow'); await page.locator('.tl-side .seg button', { hasText: 'None' }).click(); return `brightness ${v.levels[0].toFixed(0)} rising to ${v.levels[11].toFixed(0)}`;
});
await step('The WebM (VP9) path, used where H.264 cannot be encoded, also produces a video that plays', async () => {
  await page.evaluate(() => { window.__sfVideoPrefer = 'webm'; }); const f = await makeVideo(); if (!f.endsWith('.webm')) throw new Error(f); const v = await probe(f); if (v.w !== 1920 || v.h !== 1080 || Math.abs(v.duration - 0.5) > 0.09) throw new Error(JSON.stringify(v)); await page.evaluate(() => { window.__sfVideoPrefer = 'auto'; });
  return `first video was ${firstFormat.toUpperCase()}; WebM ${(statSync(f).size / 1024).toFixed(0)} KB`;
});
await step('Vertical video for phones: 1080 × 1920', async () => { await page.locator('.tl-side .dropdown, .tl-side [role=combobox], .tl-side button', { hasText: 'Full HD' }).first().click(); await page.locator('.menu-item', { hasText: 'Vertical' }).click(); const f = await makeVideo(); const v = await probe(f); if (v.w !== 1080 || v.h !== 1920) throw new Error(`${v.w}x${v.h}`); });
await step('Cancel during encoding: stops, leaves no partial file, and the video that was already there is untouched', async () => {
  const prev = join(saveDir, 'Time-lapse.mp4'); const had = existsSync(prev) ? digest(prev) : null; await page.locator('.tl-side button', { hasText: 'Vertical' }).first().click(); await page.locator('.menu-item', { hasText: '4K' }).click();
  await clearToasts(); await page.click('[data-testid=tl-make]'); await page.waitForSelector('[data-testid=tl-progress]', { timeout: 30000 }); await page.click('[data-testid=tl-cancel]'); await waitToast('Cancelled\\. No video file was left behind', 60000);
  const left = readdirSync(saveDir).filter((n) => n.endsWith('.part')); if (left.length) throw new Error('partial file left: ' + left.join(',')); if (had && digest(prev) !== had) throw new Error('the earlier video was changed'); return had ? 'earlier Time-lapse.mp4 unchanged' : 'no earlier MP4 to compare (this computer wrote WebM)';
});

await app.close();
await step('No source photograph was changed or deleted: every file has the same bytes, in its original place or in the subfolder it was moved to', async () => {
  for (const [f, d] of before) { const moved = join(cullDir, 'Rejected by StackFlow', f.split(/[\\/]/).pop()); const now = existsSync(f) ? f : moved; if (!existsSync(now)) throw new Error('missing: ' + f); if (digest(now) !== d) throw new Error('changed: ' + f); } return `${before.size} files checked`;
});
writeFileSync(join(SHOTS, 'tools-results.json'), JSON.stringify(results, null, 1));
console.log(`\n${results.length - failed} of ${results.length} tool checks passed`); process.exit(failed ? 1 : 0);
