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
t += 400000; for (const [e, gain] of [[1 / 500, 0.35], [1 / 125, 1], [1 / 30, 2.4]]) { await save(picture(640, 426, 30), join(sortDir, `hdr_${Math.round(1 / e)}.jpg`), t, { exposure: e, focal: 20, gain }); t += 800; }
t += 500000; await save(picture(640, 426, 40), join(sortDir, 'single_1.jpg'), t); await save(picture(640, 426, 41), join(sortDir, 'single_2.jpg'), t + 400000);
const before = new Map([...readdirSync(cullDir).map((n) => join(cullDir, n)), ...readdirSync(sortDir).map((n) => join(sortDir, n))].map((f) => [f, digest(f)]));

const switchTool = async (title, id) => { await page.locator('[data-testid=tool-switch] button').first().click(); await page.locator('.menu-item', { hasText: title }).click(); await page.waitForSelector(`[data-testid=tool-${id}]`); };
await step('The start page offers the nine tools', async () => { await page.waitForSelector('[data-testid=tools]'); const n = await count('.tool-card'); if (n !== 9) throw new Error(`${n} cards`); await page.locator('[data-testid=tools]').scrollIntoViewIfNeeded(); await wait(400); await shot('40-home-tools'); return (await page.locator('.tool-card h3').allInnerTexts()).join(', '); });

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
await step('Compare view: two similar shots side by side at 100% with their sharpness figures; the other shots of the group can be stepped through; a verdict set there sticks', async () => {
  await page.locator('[data-testid=cull-card][data-name="A1.jpg"] [data-testid=compare]').click(); await page.waitForSelector('[data-testid=compare-view]'); await page.waitForFunction(() => document.querySelectorAll('.cmp-img img').length === 2 && !document.querySelector('.cmp-wait'), null, { timeout: 60000 });
  const names = await page.locator('.cmp-head b').allInnerTexts(); if (names[0] !== 'A1.jpg' || names[1] !== 'A2.jpg') throw new Error(names.join(' vs ')); // the best of its group on the right
  const val = async (side) => Number((await text(`[data-testid=cmp-value-${side}]`)).match(/Sharpness ([\d.]+)/)[1]); const l = await val('left'), r = await val('right'); if (!(r > l)) throw new Error(`left ${l}, right ${r}`);
  const verdict = await text('[data-testid=cmp-verdict]'); if (!/^A2\.jpg measures sharper by \d+%/.test(verdict)) throw new Error(verdict);
  const tf = () => page.evaluate(() => [...document.querySelectorAll('.cmp-img')].map((e) => e.style.transform)); const t0 = await tf(); if (t0[0] !== t0[1] || !/scale\(1\)/.test(t0[0])) throw new Error('not at 100% together: ' + t0.join(' | '));
  const box = await page.locator('[data-testid=cmp-right] .cmp-pane').boundingBox(); await page.mouse.move(box.x + 200, box.y + 200); await page.mouse.down(); await page.mouse.move(box.x + 120, box.y + 150, { steps: 4 }); await page.mouse.up(); await page.mouse.wheel(0, -300); await wait(150);
  const t1 = await tf(); if (t1[0] !== t1[1] || t1[0] === t0[0] || /scale\(1\)/.test(t1[0])) throw new Error('panes did not move and zoom together: ' + t1.join(' | ')); await shot('44-compare');
  await page.click('[data-testid=cmp-next]'); await page.waitForFunction(() => document.querySelectorAll('.cmp-head b')[1].textContent === 'A3.jpg'); await page.keyboard.press('ArrowLeft'); await page.waitForFunction(() => document.querySelectorAll('.cmp-head b')[1].textContent === 'A2.jpg');
  await page.click('[data-testid=cmp-left-maybe]'); await page.keyboard.press('Escape'); await page.waitForSelector('[data-testid=compare-view]', { state: 'detached' }); const v = await page.locator('[data-testid=cull-card][data-name="A1.jpg"]').getAttribute('data-verdict'); if (v !== 'maybe') throw new Error(v);
  await page.locator('[data-testid=cull-card][data-name="A1.jpg"] .ph-choice .pill', { hasText: 'Reject' }).click(); return `${verdict} Left ${l}, right ${r}.`;
});
await step('Kind of shoot changes the rules: as a night-sky shoot nothing is compared or rejected for being dark; back to general restores the verdicts', async () => {
  const summary = async () => (await text('[data-testid=cull-summary]')).replace(/\s+/g, ' '); const before = await summary(); await page.locator('.tool-bar button', { hasText: 'General' }).first().click(); await page.locator('.menu-item', { hasText: 'Night sky' }).click();
  await page.waitForFunction(() => /never compared/.test(document.querySelector('[data-testid=kind-note]').textContent)); const groups = await page.locator('[data-testid=compare]', { hasText: '·' }).count(); if (groups) throw new Error(`${groups} cards still grouped`); const night = await summary();
  await page.locator('.tool-bar button', { hasText: 'Night sky' }).first().click(); await page.locator('.menu-item', { hasText: 'General' }).click(); await page.waitForFunction((b) => document.querySelector('[data-testid=cull-summary]').textContent.replace(/\s+/g, ' ') === b, before); return `general: ${before}; night sky: ${night}`;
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
  await switchTool('Sort a shoot', 'sort'); setOpen([sortDir]); await page.click('[data-testid=tool-folder]');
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
  const still = join(saveDir, `Time-lapse - last frame.jpg`); const sm = await sharp(still).metadata(); if (sm.width !== 3840 || sm.height !== 2160) throw new Error(`last frame ${sm.width}x${sm.height}`); if (!/Last frame saved as Time-lapse - last frame\.jpg, 3840 × 2160 \(enlarged from your 960 × 540 frames to 4K\)/.test(await text('[data-testid=tl-result]'))) throw new Error(await text('[data-testid=tl-result]'));
  await shot('43-timelapse'); return `${(await text('[data-testid=tl-result]')).replace(/\s+/g, ' ')} Frame brightness ${Math.min(...v.levels).toFixed(0)} to ${Math.max(...v.levels).toFixed(0)} of 255.`;
});
await step('Without flicker correction the bright frame is visible in the video (the correction above is real)', async () => {
  await page.locator('.tl-side .toggle[aria-label="Take out the flicker"]').click(); const f = await makeVideo(); const v = await probe(f); const sorted = v.levels.slice().sort((a, b) => a - b); const jump = sorted[11] - sorted[5]; if (jump < 8) throw new Error(`no bright frame: ${v.levels.map((x) => x.toFixed(0)).join(' ')}`); await page.locator('.tl-side .toggle[aria-label="Take out the flicker"]').click(); return `brightest frame ${jump.toFixed(0)} levels above the typical one`;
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

// ---- shoot coach, time slice, action sequence
const coachDir = join(work, 'coach'); mkdirSync(coachDir, { recursive: true }); t = T0 + 5000000;
for (let i = 0; i < 8; i++) { await save(picture(1200, 800, 60 + i), join(coachDir, `slow_${i}.jpg`), t, { exposure: 1 / 15, focal: 100, blur: i < 6 ? 6 : 0 }); t += 60000; }
for (let i = 0; i < 12; i++) { await save(picture(1200, 800, 80 + i), join(coachDir, `fast_${i}.jpg`), t, { exposure: 1 / 500, focal: 100 }); t += 60000; }
await step('Shoot coach: finds that the slow-shutter shots are the blurred ones and says so with the counts', async () => {
  await switchTool('Shoot coach', 'coach'); setOpen([coachDir]); await page.click('[data-testid=tool-folder]'); await page.waitForSelector('[data-testid=advice]', { timeout: 120000 });
  const titles = await page.locator('[data-testid=advice] h3').allInnerTexts(); if (titles.join('|') !== 'Camera shake at slow shutter speeds') throw new Error(titles.join('|')); const d = await text('[data-testid=advice-detail]');
  if (!/^6 of 8 shots taken slower than 1\/focal-length are blurred, against 0 of 12 of the faster ones\. Around 100 mm, use 1\/100 s or faster/.test(d)) throw new Error(d); const facts = (await text('[data-testid=coach-facts]')).replace(/\s+/g, ' '); if (!/Photographs 20/.test(facts) || !/Sharp 14 of 20/.test(facts)) throw new Error(facts); await shot('45-coach'); return d.slice(0, 140);
});
const ballFrame = (cx, seed) => { const r = rng(seed); const W = 960, H = 640; const b = Buffer.alloc(W * H * 3); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 3; const ball = (x - cx) ** 2 + (y - 320) ** 2 <= 40 * 40; const g = 70 + ((x * 5 + y * 3) % 60); b[i] = ball ? 235 : g + (r() - 0.5) * 6; b[i + 1] = ball ? 70 : g + 20; b[i + 2] = ball ? 40 : 150 - g / 2; } return sharp(b, { raw: { width: W, height: H, channels: 3 } }); };
const burstDir = join(work, 'burst'); mkdirSync(burstDir, { recursive: true }); const ballX = [100, 290, 480, 670, 860]; const burst = []; for (let i = 0; i < 5; i++) { const f = join(burstDir, `jump_${i}.jpg`); await save(ballFrame(ballX[i], 200 + i), f, T0 + 9000000 + i * 200, { exposure: 1 / 1000 }); burst.push(f); }
const pixel = async (file, x, y) => { const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true }); const i = (y * info.width + x) * info.channels; return { w: info.width, h: info.height, rgb: [data[i], data[i + 1], data[i + 2]] }; };
await step('Action sequence: five frames of a burst become one picture with the subject at all five places', async () => {
  await switchTool('Action sequence', 'action'); setOpen(burst); await page.locator('.tool-source .btn', { hasText: 'Choose photographs' }).click(); await page.waitForFunction(() => /^5 frames/.test(document.querySelector('[data-testid=make-summary]')?.textContent ?? '') && !document.querySelector('[data-testid=tool-progress]'), null, { timeout: 120000 });
  await clearToasts(); await page.click('[data-testid=make-go]'); await page.waitForSelector('[data-testid=made-result]', { timeout: 120000 }); const f = join(saveDir, 'Action sequence.jpg'); const res = (await text('[data-testid=made-result]')).replace(/\s+/g, ' ');
  if (!/found moving in 5 of 5 frames and placed 5 times/.test(res)) throw new Error(res); for (const x of ballX) { const p = await pixel(f, x, 320); if (p.w !== 960 || p.h !== 640 || p.rgb[0] < 200 || p.rgb[1] > 120) throw new Error(`no subject at x=${x}: ${p.rgb}`); }
  const bg = await pixel(f, 480, 100); if (bg.rgb[0] > 160) throw new Error('background changed: ' + bg.rgb); await page.waitForSelector('[data-testid=made-view]', { timeout: 30000 }); await shot('46-action'); return res;
});
await step('Time slice: twelve frames become one picture whose bands come from successive frames', async () => {
  await switchTool('Time slice', 'slice'); setOpen(lapse); await page.locator('.tool-source .btn', { hasText: 'Choose photographs' }).click(); await page.waitForFunction(() => /^12 frames/.test(document.querySelector('[data-testid=make-summary]')?.textContent ?? '') && !document.querySelector('[data-testid=tool-progress]'), null, { timeout: 120000 });
  await clearToasts(); await page.click('[data-testid=make-go]'); await page.waitForSelector('[data-testid=made-result]', { timeout: 120000 }); const f = join(saveDir, 'Time slice.jpg'); const res = (await text('[data-testid=made-result]')).replace(/\s+/g, ' '); if (!/960 × 540, 12 slices from 12 frames/.test(res)) throw new Error(res);
  // band 5 (x 400..480) comes from frame 5, which was written 25% brighter than the others
  const col = async (x) => { let s = 0; for (const y of [60, 200, 340, 480]) { const p = await pixel(f, x, y); s += p.rgb[0] + p.rgb[1] + p.rgb[2]; } return s / 12; }; const { data: d5 } = await sharp(lapse[5]).raw().toBuffer({ resolveWithObject: true }); const { data: d4 } = await sharp(lapse[4]).raw().toBuffer({ resolveWithObject: true });
  const src = (d, x) => { let s = 0; for (const y of [60, 200, 340, 480]) { const i = (y * 960 + x) * 3; s += d[i] + d[i + 1] + d[i + 2]; } return s / 12; }; if (Math.abs((await col(440)) - src(d5, 440)) > 4) throw new Error(`band 5 is not from frame 5: ${await col(440)} vs ${src(d5, 440)}`); if (Math.abs((await col(360)) - src(d4, 360)) > 4) throw new Error('band 4 is not from frame 4'); await shot('47-slice'); return res;
});

// ---- super-resolution, HDR merge, long exposure
const srDir = join(work, 'sr'); mkdirSync(srDir, { recursive: true }); const srFiles = [];
{ const BW = 968, BH = 648; const big = await picture(BW, BH, 91).raw().toBuffer(); const offs = [[0, 0], [1, 0], [0, 1], [1, 1], [3, 2], [2, 3]];
  for (let k = 0; k < offs.length; k++) { const [ox, oy] = offs[k]; const w = 480, h = 320; const b = Buffer.alloc(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) { let sum = 0; for (let yy = 0; yy < 2; yy++) for (let xx = 0; xx < 2; xx++) sum += big[((2 * y + yy + oy) * BW + 2 * x + xx + ox) * 3 + c]; b[(y * w + x) * 3 + c] = sum / 4; } const f = join(srDir, `burst_${k}.png`); await sharp(b, { raw: { width: w, height: h, channels: 3 } }).png().toFile(f); srFiles.push(f); } }
// (the result of the picture before fades out while the new one is made, so the result is waited for by the name of its file)
const made = async (name) => { await clearToasts(); await page.click('[data-testid=make-go]'); await page.waitForFunction((n) => (document.querySelector('[data-testid=made-result]')?.textContent ?? '').includes(`Saved ${n}`), name, { timeout: 180000 }); return { file: join(saveDir, name), text: (await text('[data-testid=made-result]')).replace(/\s+/g, ' ') }; };
const details = async () => Object.fromEntries(await page.locator('[data-testid=made-details] > div').evaluateAll((rows) => rows.map((r) => [r.querySelector('dt').textContent, r.querySelector('dd').textContent])));
const notes = () => page.locator('[data-testid=strip-item]').evaluateAll((els) => els.map((e) => ({ tone: e.dataset.tone, note: e.querySelector('[data-testid=strip-note]')?.textContent ?? '' })));
const loadFrames = async (files, n) => { setOpen(files); await page.locator('.tool-source .btn', { hasText: 'Choose photographs' }).click(); await page.waitForFunction((n) => new RegExp(`^${n} (frames|exposures)`).test(document.querySelector('[data-testid=make-summary]')?.textContent ?? '') && !document.querySelector('[data-testid=tool-progress]'), n, { timeout: 120000 }); };
await step('Super-resolution: six frames shifted by fractions of a pixel become one picture of twice the width and height, every frame lined up and used', async () => {
  await switchTool('Super-resolution', 'superres'); await loadFrames(srFiles, 6); const sum = await text('[data-testid=make-summary]'); if (!/The picture will be 960 × 640/.test(sum)) throw new Error(sum);
  const r = await made('Super-resolution.jpg'); const m = await sharp(r.file).metadata(); if (m.width !== 960 || m.height !== 640) throw new Error(`${m.width}x${m.height}`); if (!/6 of 6 frames used/.test(r.text) || !/Every point of the fine grid/.test(r.text)) throw new Error(r.text); await page.waitForSelector('[data-testid=made-view]', { timeout: 30000 }); await shot('48-superres'); return r.text;
});
await step('The result comes with its details and with what became of every frame; holding the button shows the first frame, letting go shows the picture again', async () => {
  const d = await details(); if (!/^960 × 640 pixels/.test(d.Picture ?? '') || !/^Super-resolution\.jpg, /.test(d.File ?? '') || !/^6 of 6 used/.test(d.Frames ?? '') || !/^100% of the fine grid/.test(d['Real detail'] ?? '') || !/^\d+(\.\d)? s$|min/.test(d['Time taken'] ?? '')) throw new Error(JSON.stringify(d));
  if ('Movement' in d) throw new Error('movement reported in a scene where nothing moved: ' + d.Movement);
  const n = await notes(); if (n.length !== 6 || n[0].tone !== 'ref' || n[0].note !== 'the reference' || !n.slice(1).every((x) => x.tone === 'used' && /^moved back \d+(\.\d)? px$/.test(x.note))) throw new Error(JSON.stringify(n));
  const head = (await text('[data-testid=frame-strip] .strip-head')).replace(/\s+/g, ' '); if (!/6 frames.*6 went into the picture/.test(head)) throw new Error(head);
  const peek = page.locator('[data-testid=made-peek]'); const box = await peek.boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.waitForSelector('[data-testid=first-view]', { timeout: 15000 }); const held = await peek.textContent();
  await page.mouse.up(); await page.waitForSelector('[data-testid=made-view]', { timeout: 15000 }); await page.waitForFunction(() => !document.querySelector('[data-testid=first-view]'), null, { timeout: 5000 }); if (held !== 'The first frame') throw new Error('button while held: ' + held);
  return `${Object.entries(d).map(([k, v]) => `${k}: ${v}`).join(' | ')} || frames: ${n.map((x) => x.note).join(', ')}`;
});
await step('HDR merge, opened from the exposure bracket that Sort a shoot found: three exposures become one picture between the darkest and the brightest', async () => {
  await switchTool('Sort a shoot', 'sort'); setOpen([sortDir]); await page.click('[data-testid=tool-folder]'); await page.waitForSelector('[data-testid=series][data-kind=bracket] [data-testid=series-hdr]', { timeout: 120000 }); await page.click('[data-testid=series][data-kind=bracket] [data-testid=series-hdr]'); await page.waitForSelector('[data-testid=tool-hdr]');
  await page.waitForFunction(() => /^3 exposures from 1\/500 s to 1\/30 s/.test(document.querySelector('[data-testid=make-summary]')?.textContent ?? '') && !document.querySelector('[data-testid=tool-progress]'), null, { timeout: 120000 });
  const r = await made('HDR merge.jpg'); const lvl = async (f) => (await sharp(f).stats()).channels[0].mean; const m = await lvl(r.file), lo = await lvl(join(sortDir, 'hdr_500.jpg')), hi = await lvl(join(sortDir, 'hdr_30.jpg')); if (!(m > lo + 5 && m < hi - 5)) throw new Error(`merged ${m.toFixed(0)}, darkest ${lo.toFixed(0)}, brightest ${hi.toFixed(0)}`);
  const md = await sharp(r.file).metadata(); if (md.width !== 640 || md.height !== 426) throw new Error(`${md.width}x${md.height}`); const hn = await notes(); const shares = hn.map((x) => Number(/^(\d+)% of the blend/.exec(x.note)?.[1] ?? NaN)); if (hn.length !== 3 || shares.some(Number.isNaN) || Math.abs(shares.reduce((a, b) => a + b, 0) - 100) > 2 || hn.filter((x) => x.tone === 'ref').length !== 1) throw new Error(JSON.stringify(hn));
  await shot('49-hdr'); return `${r.text} Each exposure's part of the blend: ${shares.join('%, ')}%. Mean brightness ${m.toFixed(0)} (darkest exposure ${lo.toFixed(0)}, brightest ${hi.toFixed(0)}).`;
});
await step('Long exposure: the burst is averaged; with “Remove it” the moving subject is gone from the picture', async () => {
  await switchTool('Long exposure', 'smooth'); await loadFrames(burst, 5); const a = await made('Long exposure.jpg'); const ghost = await pixel(a.file, 480, 320); if (!(ghost.rgb[0] > 100 && ghost.rgb[0] < 200)) throw new Error('average at the ball: ' + ghost.rgb); // a fifth of the red ball over the background
  await page.locator('.tl-side .seg button', { hasText: 'Remove it' }).click(); const c = await made('Clean scene.jpg'); if (!/Something moved in 5 of them and was left out/.test(c.text) || /lined up/.test(c.text)) throw new Error(c.text); /* the camera stood still: nothing may be shifted */
  for (const x of ballX) { const p = await pixel(c.file, x, 320); if (p.rgb[0] > 170 || p.rgb[1] < 60) throw new Error(`the subject is still there at x=${x}: ${p.rgb}`); } const cn = await notes(); if (cn.length !== 5 || !cn.every((x) => /^\d+(\.\d)?% left out$/.test(x.note))) throw new Error(JSON.stringify(cn)); await shot('50-clean'); return `${c.text} Per frame: ${cn.map((x) => x.note).join(', ')}.`;
});
await step('A picture that is being made is stopped when the tool is changed: no result turns up in the other tool or after coming back, and nothing half-written is left', async () => {
  await clearToasts(); const before = readdirSync(saveDir).length; await page.click('[data-testid=make-go]'); await page.waitForSelector('[data-testid=make-progress]', { timeout: 20000 }).catch(() => {}); await switchTool('HDR merge', 'hdr');
  await page.waitForTimeout(2500); if (await count('[data-testid=make-progress]')) throw new Error('the other tool shows the progress of the stopped picture'); if (await count('[data-testid=made-result]')) throw new Error('the other tool shows a result');
  if (await count('[data-testid=make-go]') !== 1) throw new Error('no Make button in the other tool'); const parts = readdirSync(saveDir).filter((f) => f.endsWith('.part')); if (parts.length) throw new Error('left behind: ' + parts.join(', '));
  await switchTool('Long exposure', 'smooth'); await page.waitForTimeout(400); if (await count('[data-testid=made-result]')) throw new Error('a result of the stopped picture is shown after coming back');
  return `stopped; files in the save folder before and after: ${before} and ${readdirSync(saveDir).length} (the picture of that name made before stays, or is replaced only by a finished one)`;
});

await app.close();
await step('No source photograph was changed or deleted: every file has the same bytes, in its original place or in the subfolder it was moved to', async () => {
  for (const [f, d] of before) { const moved = join(cullDir, 'Rejected by StackFlow', f.split(/[\\/]/).pop()); const now = existsSync(f) ? f : moved; if (!existsSync(now)) throw new Error('missing: ' + f); if (digest(now) !== d) throw new Error('changed: ' + f); } return `${before.size} files checked`;
});
writeFileSync(join(SHOTS, 'tools-results.json'), JSON.stringify(results, null, 1));
console.log(`\n${results.length - failed} of ${results.length} tool checks passed`); process.exit(failed ? 1 : 0);
