// Acceptance tests of the Liquid Glass rendering, in the real application window. Every check takes screenshots of the window and
// measures them: where grid lines appear under a glass surface, how far apart the colours are, whether text moved, whether anything
// changes while nothing happens. Nothing here is judged from the code; what the window draws is what counts. Where a measurement is
// compared with "the model", that is the optical model the displacement pictures are made from (src/shared/liquid.ts), asked through
// the engine for the surface on screen.
// Usage: xvfb-run -a -s "-screen 0 3200x2000x24" node tests/e2e/glass.mjs      (SF_APP_DIR points it at a packaged tree, as for the
// other suites). The last check runs the program at twice the pixel density and needs a screen that holds the window at that density;
// on a smaller screen it is reported as not run.
import { writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { launch } from './launch.mjs';

let failed = 0, total = 0, skipped = 0; const check = (name, ok, detail = '') => { total++; if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const ONLY = process.env.SF_GLASS_ONLY ? new RegExp(process.env.SF_GLASS_ONLY, 'i') : null; // (to look at one check on its own while working on it)
const step = async (name, fn) => { if (ONLY && !ONLY.test(name)) return; try { const d = await fn(); check(name, true, typeof d === 'string' ? d : ''); } catch (e) { check(name, false, String(e.message ?? e).split('\n')[0].slice(0, 520)); } };
const f1 = (v) => (Math.round(v * 10) / 10).toFixed(1), f2 = (v) => v.toFixed(2);
const PERIOD = 40; // the grid of the laboratory: a 2-pixel line every 40 pixels
const SLAB = '[data-testid=lab-slab]';

/** Where a dark line crosses row y of a picture, between x0 and x1: the centre of its darkness, to a fraction of a pixel (NaN if there is none). `ch` picks one colour channel, default all three. */
function lineAt(im, y, x0, x1, ch = -1) {
  if (y < 0 || y >= im.h) return NaN; x0 = Math.max(0, x0); x1 = Math.min(im.w, x1); const v = (x) => { const i = (y * im.w + x) * 3; return 255 - (ch < 0 ? (im.d[i] + im.d[i + 1] + im.d[i + 2]) / 3 : im.d[i + ch]); };
  let floor = 255, top = 0; for (let x = x0; x < x1; x++) { const k = v(x); if (k < floor) floor = k; if (k > top) top = k; } if (top - floor < 18) return NaN;
  let sw = 0, sx = 0; for (let x = x0; x < x1; x++) { const k = Math.max(0, v(x) - floor - 0.25 * (top - floor)); sw += k; sx += k * (x + 0.5); } return sx / sw;
}
const lum = (im, x, y) => { const i = (y * im.w + x) * 3; return 0.2126 * im.d[i] + 0.7152 * im.d[i + 1] + 0.0722 * im.d[i + 2]; };
const meanLum = (im) => { let t = 0; for (let i = 0; i < im.w * im.h; i++) t += lum(im, i % im.w, Math.floor(i / im.w)); return t / (im.w * im.h); };
const median = (v) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : NaN; };

async function openLab(scale = 1) {
  const L = await launch({ scale }); const { page } = L; const wait = (ms) => page.waitForTimeout(ms);
  // (at a pixel density other than 1 the window has its real size: on a screen that does not hold it, there is nothing to measure)
  if (scale !== 1) { const fits = await page.evaluate(() => ({ dpr: devicePixelRatio, w: innerWidth, h: innerHeight })); if (fits.dpr !== scale || fits.w < 1300 || fits.h < 800) return { ...L, unfit: fits }; }
  /** Waits until the engine has nothing left to make and nothing is being driven, and that stays so. */
  const settle = async () => { let same = 0, last = ''; const t0 = Date.now(); while (Date.now() - t0 < 120000) { const s = await page.evaluate(() => { const s = window.__lg.stats(); return s.settled ? `${s.refracting}/${s.surfaces}/${s.filters}` : ''; }); same = s && s === last ? same + 1 : 0; last = s; if (same >= 3) break; await wait(140); } await wait(260); return Date.now() - t0; };
  await page.keyboard.press('Control+,'); await page.waitForSelector('.modal'); await settle(); await page.click('[data-testid=open-lab]'); await page.waitForSelector('[data-testid=lab]'); await wait(400); const opened = await settle();
  /** A region of the window as raw RGB, in device pixels. */
  const grab = async (box) => { const { data, info } = await sharp(await page.screenshot({ clip: box })).removeAlpha().raw().toBuffer({ resolveWithObject: true }); return { d: data, w: info.width, h: info.height }; };
  const box = (sel) => page.locator(sel).boundingBox();
  const back = async (name) => { await page.locator('[data-testid=lab-controls] .seg button', { hasText: name }).first().click(); await wait(500); };
  /** Sets a material (the Cinematic one with the given changes) and a rendering level directly on the engine. */
  const configure = async (p) => { await page.evaluate((p) => { const base = window.__lgBase ?? (window.__lgBase = JSON.parse(JSON.stringify(window.__lg.material))); window.__lg.configure({ ...(p.quality ? { quality: p.quality } : {}), material: { ...base, ...(p.material ?? {}) } }); }, p); await settle(); };
  const still = async (boxOf, ms) => { const a = await grab(boxOf); await wait(ms); const b = await grab(boxOf); let worst = 0, sum = 0; for (let i = 0; i < a.d.length; i++) { const e = Math.abs(a.d[i] - b.d[i]); sum += e; if (e > worst) worst = e; } return { worst, mean: sum / a.d.length }; };

  /** The slab and the grid: the vertical grid line just inside the slab's left edge, the one nearest its middle, and a row to measure along that is clear of the horizontal lines, of the top bezel and of the words. */
  const geometry = async () => {
    const s = await box(SLAB), b = await box('[data-testid=lab-back]'); const vx = (k) => b.x + PERIOD * k + 1, hy = (k) => b.y + b.height - PERIOD * k - 1; // centres of the lines (the horizontal ones are counted from the bottom)
    const nearX = vx(Math.ceil((s.x + 3 - b.x) / PERIOD)), midX = vx(Math.round((s.x + s.width / 2 - 1 - b.x) / PERIOD)); const fromLine = (y) => { let d = 1e9; for (let k = 0; k < 80; k++) d = Math.min(d, Math.abs(hy(k) - y)); return d; };
    let row = 0, clear = -1; for (let y = Math.round(s.y) + 44; y <= s.y + 62; y++) { const d = fromLine(y + 0.5); if (d > clear) { clear = d; row = y; } }
    return { s, b, nearX, midX, row, inside: nearX - s.x, fromLine };
  };
  /** Moves the slab so that a vertical grid line lies inX pixels inside its left edge and a horizontal one inY pixels below its top edge (negative: above it). */
  const place = async (inX = 12, inY = -6) => {
    const s = await box(SLAB), b = await box('[data-testid=lab-back]'); const mod = (v) => ((v % PERIOD) + PERIOD) % PERIOD; const dx = mod(b.x + 1 - inX - s.x), dy = mod(b.y + b.height - 1 - inY - s.y);
    const cx = Math.round(s.x + s.width / 2), cy = Math.round(s.y + s.height - 22); await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + Math.round(dx), cy + Math.round(dy), { steps: 5 }); await page.mouse.up(); await page.mouse.move(8, 400); await settle();
  };
  /** The model: a vertical line that truly lies `inside` pixels from the slab's left edge is seen where x + shift(x, y) = inside. For each [inside, y]: that x, or null where the glass hides the line (the edge shows what lies further in). */
  const model = (list) => page.evaluate(([sel, list]) => { const el = document.querySelector(sel); return list.map(([t0, y]) => { const f = (x) => { const s = window.__lg.shiftAt(el, x, y); return s ? x + s[0] : x; }; if (f(0.02) > t0) return null; let lo = 0.02, hi = t0; for (let k = 0; k < 44; k++) { const m = (lo + hi) / 2; if (f(m) < t0) lo = m; else hi = m; } const x = (lo + hi) / 2; return Math.abs(f(x) - t0) < 0.08 ? x : null; }); }, [SLAB, list]);
  /** Measures the slab over the grid. Lengths are in CSS pixels whatever the pixel density. */
  const measure = async () => {
    const g = await geometry(), { s } = g; const X0 = Math.floor(s.x) - 4, Y0 = Math.floor(s.y) - 4; const im = await grab({ x: X0, y: Y0, width: Math.ceil(s.width) + 8, height: Math.ceil(s.height) + 8 });
    const px = (x) => Math.round((x - X0) * scale), css = (p) => p / scale + X0, rowOf = (y) => Math.round((y + 0.5 - Y0) * scale - 0.5); // (picture column or row of a CSS position, and back)
    const near = (r, ch) => css(lineAt(im, r, px(s.x + 2), px(g.nearX + 6), ch)), centre = (r, ch) => css(lineAt(im, r, px(g.midX - 9), px(g.midX + 9), ch)); const r0 = rowOf(g.row);
    const [seen] = await model([[g.inside, g.row + 0.5 - s.y]]); const edge = near(r0);
    // down the left side, from just under the top edge to the middle (the rows near a horizontal grid line are left out)
    const rows = []; for (let r = Math.round((s.y + 2 - Y0) * scale); r <= rowOf(s.y + s.height / 2); r++) { const y = (r + 0.5) / scale + Y0; if (g.fromLine(y) < 7) continue; rows.push([r, y - s.y]); }
    const want = await model(rows.map(([, y]) => [g.inside, y])); const down = rows.map(([r, y], i) => ({ r, y, x: near(r) - s.x, want: want[i] }));
    let dark = 255; for (let x = px(g.midX - 4); x < px(g.midX + 4); x++) dark = Math.min(dark, lum(im, x, r0));
    return { g, s, inside: g.inside, shift: g.nearX - edge, want: seen === null ? null : g.inside - seen, centreOff: centre(r0) - g.midX, rgb: [near(r0, 0), near(r0, 1), near(r0, 2)], rgbCentre: [centre(r0, 0), centre(r0, 1), centre(r0, 2)], down, dark: 255 - dark };
  };
  const shot = async () => { const s = await box(SLAB); return grab({ x: Math.floor(s.x) - 4, y: Math.floor(s.y) - 4, width: Math.ceil(s.width) + 8, height: Math.ceil(s.height) + 30 }); };
  const optics = () => page.evaluate((sel) => { const o = window.__lg.opticsOf(document.querySelector(sel)); return o && { bezel: o.bezel, max: o.maxDisp, magnify: o.magnify, radius: o.radius, k: o.k, frost: o.frostPx }; }, SLAB);
  return { ...L, wait, settle, grab, box, back, configure, still, geometry, place, model, measure, shot, optics, opened };
}
const diff = (a, b) => { let t = 0; for (let i = 0; i < a.d.length; i++) t += Math.abs(a.d[i] - b.d[i]); return t / a.d.length; };

const T = await openLab(); const { page, wait, grab, box, back, configure, settle, still, place, measure, shot, optics } = T;
const toggle = (name) => page.locator('[data-testid=lab-controls]').getByRole('switch', { name, exact: true });

await step('The runtime supports the filter the engine relies on, and the laboratory opens with its surfaces refracting', async () => {
  const r = await page.evaluate((sel) => ({ ok: CSS.supports('backdrop-filter', 'url(#x)'), st: window.__lg.stats(), f: getComputedStyle(document.querySelector(sel)).backdropFilter, n: document.querySelectorAll('#lg-filters filter').length, ua: navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0], gl: (() => { try { const c = document.createElement('canvas').getContext('webgl'); const e = c.getExtension('WEBGL_debug_renderer_info'); return c.getParameter(e.UNMASKED_RENDERER_WEBGL); } catch { return 'unknown'; } })() }), SLAB);
  if (!r.ok || !/^url\(/.test(r.f) || r.st.refracting < 5 || r.n < 5 || !r.st.settled) throw new Error(JSON.stringify(r)); return `${r.ua}, drawing with ${String(r.gl).slice(0, 70)}; level ${r.st.quality}; ${r.st.refracting} of ${r.st.surfaces} surfaces refract through ${r.n} filters, ready ${f1(T.opened / 1000)} s after the page opened`;
});

let base;
await step('Grid lines are bent under the edge of the glass and stay where they are in its middle', async () => {
  await place(12, -6); const m = await measure(), o = await optics(); base = m; if (m.want === null) throw new Error('the model says the line is hidden');
  if (!(m.shift >= 2)) throw new Error(`the line near the edge is only ${f1(m.shift)} px from where it truly is`); if (Math.abs(m.shift - m.want) > 1.3) throw new Error(`moved ${f2(m.shift)} px, the model says ${f2(m.want)} px`); if (!(Math.abs(m.centreOff) <= 0.8)) throw new Error(`the line in the middle is ${f2(m.centreOff)} px off`);
  return `a line that truly lies ${f1(m.inside)} px inside the edge is seen ${f2(m.shift)} px nearer the edge (the model: ${f2(m.want)} px; bezel ${f1(o.bezel)} px wide, shift at the very edge ${f1(o.max)} px, enlargement of the body ${f1(o.magnify)} px at its border); the line in the middle of the glass is ${f2(Math.abs(m.centreOff))} px from its true place`;
});
if (process.env.SF_GLASS_DUMP) { writeFileSync(process.env.SF_GLASS_DUMP, JSON.stringify({ down: base.down, optics: await optics(), inside: base.inside })); await T.app.close(); process.exit(0); } // (the measured line, row by row, for a closer look)
await step('The line curves where the edge of the glass curves, runs straight along the straight edge, and follows the model all the way', async () => {
  const o = await optics(); const d = base.down.filter((p) => Number.isFinite(p.x) && p.want !== null); const corner = d.filter((p) => p.y >= 5 && p.y <= o.radius - 1), straight = d.filter((p) => p.y >= o.radius + 10); if (corner.length < 6 || straight.length < 18) throw new Error(`rows measured: ${corner.length} in the corner, ${straight.length} below it`);
  const range = (v) => Math.max(...v) - Math.min(...v); let jump = 0; for (let i = 1; i < d.length; i++) if (d[i].r - d[i - 1].r === 1) jump = Math.max(jump, Math.abs(d[i].x - d[i - 1].x)); const off = d.map((p) => Math.abs(p.x - p.want)).sort((a, b) => a - b), mid = off[off.length >> 1], p90 = off[Math.floor(off.length * 0.9)];
  const hidden = base.down.filter((p) => p.want === null && !Number.isFinite(p.x)).length; const towards = corner[0].x < straight[0].x; // (nearer the corner the line is pulled further towards the edge)
  if (range(corner.map((p) => p.x)) < 1.5 || !towards) throw new Error(`in the corner the line moves sideways by only ${f1(range(corner.map((p) => p.x)))} px${towards ? '' : ', and not towards the edge'}`); if (range(straight.map((p) => p.x)) > 0.8) throw new Error(`along the straight edge the line wanders by ${f2(range(straight.map((p) => p.x)))} px`); if (jump > 1.6) throw new Error(`the line jumps ${f1(jump)} px from one row to the next`); if (mid > 0.7 || p90 > 1.5) throw new Error(`distance from the model: half the rows within ${f2(mid)} px, nine in ten within ${f2(p90)} px`);
  return `through the corner the line swings ${f1(range(corner.map((p) => p.x)))} px further towards the edge over ${corner.length} rows${hidden ? `, then disappears behind the rim for ${hidden} rows where the model hides it too` : ''}; along the straight edge it stays within ${f2(range(straight.map((p) => p.x)))} px over ${straight.length} rows; largest step from one row to the next ${f2(jump)} px; from the model: half of the ${d.length} rows within ${f2(mid)} px, nine in ten within ${f2(p90)} px`;
});
await step('Red, green and blue are bent by slightly different amounts at the edge, by a fraction of a pixel, and not at all in the middle', async () => {
  const [r, g, b] = base.rgb, [cr, , cb] = base.rgbCentre; const split = r - b, mid = Math.abs(cr - cb); // blue is bent most, so it is seen nearest the edge: the smallest x
  if (!(split >= 0.12 && split <= 3)) throw new Error(`red to blue at the edge: ${f2(split)} px`); if (!(r >= g - 0.05 && g >= b - 0.05)) throw new Error(`order of the colours: red ${f2(r)}, green ${f2(g)}, blue ${f2(b)}`); if (mid > 0.15) throw new Error(`in the middle the colours are ${f2(mid)} px apart`);
  return `at the edge the red and the blue picture of the line lie ${f2(split)} px apart, green between them, blue nearest the edge; in the middle of the glass ${f2(mid)} px`;
});
await step('Switching refraction off puts the lines back where they truly are and leaves frost, tint and light as they were: the geometry changes, not the sharpness', async () => {
  await toggle('Refraction').click(); await settle(); const off = await measure(); await toggle('Refraction').click(); await settle(); const again = await measure();
  if (!(Math.abs(off.shift) <= 0.6)) throw new Error(`with refraction off the line near the edge is still ${f2(off.shift)} px away`); if (Math.abs(off.dark - base.dark) > 14) throw new Error(`the darkness of a line in the middle changed from ${f1(base.dark)} to ${f1(off.dark)}`); if (!(Math.abs(again.shift - base.shift) <= 0.5)) throw new Error(`switched on again: ${f2(again.shift)} px, before ${f2(base.shift)} px`);
  return `off: the line near the edge is ${f2(Math.abs(off.shift))} px from its true place (on: ${f2(base.shift)} px, and again ${f2(again.shift)} px when switched back); a line in the body of the glass is as dark and as soft as before (${f1(off.dark)} against ${f1(base.dark)} of 255)`;
});
await step('The words on the glass are not touched by the optics: the same pixels with refraction on and off, with and without frost, and sharp', async () => {
  await back('Bright'); const s = await box(SLAB); const band = { x: Math.round(s.x) + 22, y: Math.round(s.y) + 58, width: Math.round(s.width) - 44, height: 34 }; const ink = (im) => { const set = new Set(); for (let i = 0; i < im.w * im.h; i++) if (lum(im, i % im.w, Math.floor(i / im.w)) < 120) set.add(i); return set; };
  const iou = (a, b) => { let both = 0; for (const i of a) if (b.has(i)) both++; return both / Math.max(1, a.size + b.size - both); }; const on = await grab(band); await toggle('Refraction').click(); await settle(); const off = await grab(band); await toggle('Refraction').click(); await settle(); await configure({ material: { frost: 0.8 } }); const frosted = await grab(band); await configure({ material: {} });
  const a = ink(on), b = ink(off), c = ink(frosted); let edge = 0; for (let y = 0; y < on.h; y++) for (let x = 1; x < on.w; x++) edge = Math.max(edge, Math.abs(lum(on, x, y) - lum(on, x - 1, y))); await back('Grid');
  if (a.size < 150) throw new Error(`only ${a.size} ink pixels found`); if (iou(a, b) < 0.985 || iou(a, c) < 0.97) throw new Error(`ink pixels the same: ${Math.round(iou(a, b) * 100)}% with refraction off, ${Math.round(iou(a, c) * 100)}% with heavy frost`); if (edge < 90) throw new Error(`steepest step between two neighbouring pixels in the words: ${Math.round(edge)} of 255`);
  return `${a.size} ink pixels in "Drag me over the backdrop": ${f1(iou(a, b) * 100)}% the same with refraction off, ${f1(iou(a, c) * 100)}% the same with frost at 0.8; steepest step between two neighbouring pixels ${Math.round(edge)} of 255`;
});
await step('The refraction is live: it follows the glass when the glass is moved, and the backdrop when the backdrop moves; with nothing moving, nothing changes', async () => {
  await place(16, -6); const m = await measure(); if (m.want === null || Math.abs(m.shift - m.want) > 1.3 || !(m.shift >= 1) || Math.abs(m.inside - 16) > 0.6) throw new Error(`after moving the glass: line ${f1(m.inside)} px inside, seen ${f2(m.shift)} px from its place, the model says ${m.want === null ? 'hidden' : f2(m.want)}`); if (!(base.shift - m.shift > 0.4)) throw new Error(`a line further in should be bent less: ${f2(base.shift)} px at 12, ${f2(m.shift)} px at 16`);
  await back('Moving'); const s = await box(SLAB); const strip = { x: Math.round(s.x) + 2, y: Math.round(s.y) + 2, width: 26, height: Math.round(s.height) - 4 }; const run = await still(strip, 600);
  await toggle('Keep it moving').click(); await wait(900); const stop = await still(strip, 700); await toggle('Keep it moving').click(); await back('Grid'); await place(12, -6);
  if (run.mean < 1.5) throw new Error(`with the backdrop moving, the picture in the bezel changed by only ${f2(run.mean)} of 255`); if (stop.worst > 1) throw new Error(`with the backdrop stopped, the bezel still changed (largest difference ${stop.worst})`);
  return `glass moved 4 px to the left over the grid: the line now ${f1(m.inside)} px inside is seen ${f2(m.shift)} px from its true place (model ${f2(m.want)}; at 12 px it was ${f2(base.shift)}); backdrop moving: the picture in the bezel changes by ${f1(run.mean)} of 255 on average between two looks; backdrop stopped: largest change ${stop.worst}`;
});

await step('Every property of the material changes what is drawn (17 properties, each measured at two settings)', async () => {
  const out = []; const slab = () => box(SLAB); const region = async (dx, dy, w, h) => { const s = await slab(); return grab({ x: Math.round(s.x + dx), y: Math.round(s.y + dy), width: w, height: h }); };
  /** One property at two settings: the measurement must move the way it should, and the picture must change. `read` takes the measurement of the grid. */
  const pair = async (name, lo, hi, read, ok, unit = 'px') => { await configure({ material: lo }); const a = await measure(), sa = await shot(); await configure({ material: hi }); const b = await measure(), sb = await shot(); const va = read(a), vb = read(b), d = diff(sa, sb); if (!ok(va, vb) || d < 0.2) throw new Error(`${name}: ${f2(va)} → ${f2(vb)} ${unit}; the picture changed by ${f2(d)} of 255`); const model = a.want !== null && b.want !== null && unit === 'px' && read(a) === a.shift ? ` (model ${f1(a.want)} → ${f1(b.want)})` : ''; if (model && (Math.abs(a.shift - a.want) > 1.4 || Math.abs(b.shift - b.want) > 1.4)) throw new Error(`${name}: measured ${f2(va)} → ${f2(vb)}, the model says ${f2(a.want)} → ${f2(b.want)}`); out.push(`${name} ${f1(va)} → ${f1(vb)} ${unit}${model}`); };
  const shift = (m) => m.shift;
  // with a grid line 12 px inside the edge
  await pair('refraction 0.15 → 0.9: the line near the edge is moved by', { refraction: 0.15 }, { refraction: 0.9 }, shift, (a, b) => b > a + 1.5);
  await pair('refractive index 1.0 → 1.5: moved by', { ior: 1 }, { ior: 1.5 }, shift, (a, b) => Math.abs(a) < 0.6 && b > 2);
  await pair('dispersion 0 → 1: red to blue at the edge', { dispersion: 0 }, { dispersion: 1 }, (m) => m.rgb[0] - m.rgb[2], (a, b) => b > a + 0.25);
  await pair('frost 0 → 0.7: darkness of a line in the body', { frost: 0 }, { frost: 0.7 }, (m) => m.dark, (a, b) => a > b + 25, 'of 255');
  await pair('transparency 0.95 → 0.4: darkness of a line in the body', { transparency: 0.95 }, { transparency: 0.4 }, (m) => m.dark, (a, b) => a > b + 20, 'of 255');
  // with the line 20 px inside
  await place(20, -6);
  await pair('depth 0.15 → 0.9: a line 20 px inside is moved by', { depth: 0.15 }, { depth: 0.9 }, shift, (a, b) => b > a + 2);
  await pair('bezel width 0 → 1: moved by', { bezel: 0 }, { bezel: 1 }, shift, (a, b) => b > a + 1.2);
  await pair('splay 0.05 → 0.95: moved by', { splay: 0.05 }, { splay: 0.95 }, shift, (a, b) => b > a + 0.8);
  await pair('magnification 0 → 1: moved by', { magnify: 0 }, { magnify: 1 }, shift, (a, b) => b > a + 2.5);
  await place(12, -6);
  // light, read from plain backdrops
  const two = async (name, lo, hi, read, ok, unit) => { await configure({ material: lo }); const a = await read(); await configure({ material: hi }); const b = await read(); if (!ok(a, b)) throw new Error(`${name}: ${f2(a)} → ${f2(b)} ${unit}`); out.push(`${name} ${f1(a)} → ${f1(b)} ${unit}`); };
  await back('Dark');
  await two('light 0 → 1: brightness of the upper rim', { light: 0 }, { light: 1 }, async () => meanLum(await region(40, 0, 90, 2)), (a, b) => b > a + 12, 'of 255');
  await two('specular 0 → 1: brightness of the sheen', { specular: 0 }, { specular: 1 }, async () => meanLum(await region(14, 4, 100, 26)), (a, b) => b > a + 1.5, 'of 255');
  await two('light direction −90° → +90°: left rim minus right rim', { angle: -90, light: 1 }, { angle: 90, light: 1 }, async () => { const s = await slab(); return meanLum(await region(0, 50, 1, 50)) - meanLum(await region(Math.round(s.width) - 1, 50, 1, 50)); }, (a, b) => a > 6 && b < -6, 'of 255');
  await back('Bright');
  await two('ambient shadow 0 → 1: darkening under the glass', { shadow: 0 }, { shadow: 1 }, async () => { const s = await slab(); return 255 - meanLum(await region(60, Math.round(s.height) + 5, 130, 10)); }, (a, b) => b > a + 3, 'of 255');
  await two('surface tint off → red: red minus blue in the body', { tint: '' }, { tint: '#ff2a55' }, async () => { const im = await region(30, 18, 190, 26); let t = 0; for (let i = 0; i < im.w * im.h; i++) t += im.d[i * 3] - im.d[i * 3 + 2]; return t / (im.w * im.h); }, (a, b) => b > a + 6, 'of 255');
  await back('Grid');
  // (the corner the optics are built on must be the corner that is drawn)
  await two('roundness 0 → 1: corner radius, of the surface and of its optics alike', { roundness: 0 }, { roundness: 1 }, async () => { const r = await page.evaluate((sel) => { const e = document.querySelector(sel); return { css: parseFloat(getComputedStyle(e).borderTopLeftRadius), lens: window.__lg.opticsOf(e).r }; }, SLAB); if (Math.abs(r.css - r.lens) > 0.6) throw new Error(`the surface has a corner of ${r.css} px, its optics one of ${r.lens} px`); return r.css; }, (a, b) => b > a + 8, 'px');
  await two('spring stiffness 0 → 1: time the surface takes to change', { spring: 0 }, { spring: 1 }, () => page.evaluate((sel) => 1000 * parseFloat(getComputedStyle(document.querySelector(sel)).transitionDuration), SLAB), (a, b) => a > b + 100, 'ms');
  const thin = await box('[data-testid=lab-thin]'); const pressed = async () => { await page.mouse.move(thin.x + thin.width / 2, thin.y + thin.height / 2); await wait(250); await page.mouse.down(); let v = 1, same = 0; for (let i = 0; i < 40 && same < 3; i++) { await wait(120); const now = await page.evaluate(() => new DOMMatrixReadOnly(getComputedStyle(document.querySelector('[data-testid=lab-thin]')).transform).a); same = now < 0.9995 && Math.abs(now - v) < 1e-4 ? same + 1 : 0; v = now; } await page.mouse.up(); await page.mouse.move(8, 400); await wait(500); return 100 * (1 - v); };
  await two('animation 0.05 → 1: a pressed button shrinks by', { motion: 0.05 }, { motion: 1 }, pressed, (a, b) => a > 1.8 && a < 2.4 && b > 3.6 && b < 4.2, '%');
  await configure({ material: {} }); return out.join('; ');
});
await step('The sliders of the laboratory drive the engine: Refraction pulled to zero straightens the lines, the presets change the frost, Back to Cinematic restores it', async () => {
  await configure({ quality: 'high', material: {} }); const sl = page.locator('[data-testid=lab-controls]').getByRole('slider', { name: 'Refraction', exact: true }); await sl.scrollIntoViewIfNeeded(); await sl.focus();
  for (let i = 0; i < 12 && Number(await sl.getAttribute('aria-valuenow')) > 0; i++) { await page.keyboard.press('Shift+ArrowLeft'); await wait(160); } const v = Number(await sl.getAttribute('aria-valuenow')); await settle(); const m0 = await measure();
  if (v !== 0 || !(Math.abs(m0.shift) <= 0.6)) throw new Error(`slider at ${v}, line still ${f2(m0.shift)} px away`); const custom = await page.locator('[data-testid=lab-controls] .seg button', { hasText: 'Custom' }).count();
  await page.locator('[data-testid=lab-controls] .seg button', { hasText: 'Frosted' }).click(); await settle(); const fr = await measure(); await page.locator('[data-testid=lab-controls] .seg button', { hasText: 'Clear' }).click(); await settle(); const cl = await measure();
  await page.click('[data-testid=lab-reset]'); await settle(); const again = await measure(); if (!custom) throw new Error('the material was not shown as Custom'); if (!(cl.dark > fr.dark + 25)) throw new Error(`a line in the body: ${f1(fr.dark)} under Frosted, ${f1(cl.dark)} under Clear`); if (!(Math.abs(again.shift - base.shift) <= 0.5)) throw new Error(`Back to Cinematic: ${f2(again.shift)} px, at the start ${f2(base.shift)} px`);
  return `Refraction at 0: the line is ${f2(Math.abs(m0.shift))} px from its true place and the material is shown as Custom; a line in the body is ${f1(cl.dark)} of 255 dark under Clear and ${f1(fr.dark)} under Frosted; Back to Cinematic: bent ${f2(again.shift)} px again (${f2(base.shift)} at the start)`;
});
await step('The rendering levels differ as described: three displacements and a rim kept sharp, three, one, one, and none', async () => {
  const out = []; try { for (const q of ['ultra', 'high', 'balanced', 'performance', 'compatibility']) { await configure({ quality: q }); const r = await page.evaluate((sel) => { const e = document.querySelector(sel), f = getComputedStyle(e).backdropFilter, id = /#([\w-]+)/.exec(f)?.[1], node = id ? document.getElementById(id) : null; const thin = getComputedStyle(document.querySelector('[data-testid=lab-thin]')).backdropFilter; return { f, n: node ? node.querySelectorAll('feDisplacementMap').length : 0, rim: node ? node.querySelectorAll('feMerge').length : 0, thin: /^url/.test(thin), dangling: [...document.querySelectorAll('.glass, .btn, .seg, .select')].filter((x) => { const m = /#([\w-]+)/.exec(getComputedStyle(x).backdropFilter); return m && !document.getElementById(m[1]); }).length, st: window.__lg.stats() }; }, SLAB);
    const m = await measure(); const want = { ultra: [3, 1, true], high: [3, 0, true], balanced: [1, 0, false], performance: [1, 0, false], compatibility: [0, 0, false] }[q];
    if (r.n !== want[0] || r.rim !== want[1] || r.thin !== want[2] || r.dangling) throw new Error(`${q}: ${JSON.stringify(r)}`); if (q === 'compatibility' ? /url/.test(r.f) || !/blur/.test(r.f) || r.st.refracting !== 0 : !(Math.abs(m.shift - base.shift) <= 0.6)) throw new Error(`${q}: the line near the edge is ${f2(m.shift)} px from its true place (${r.f.slice(0, 60)})`);
    out.push(`${q}: ${r.n} displacement${r.n === 1 ? '' : 's'}${r.rim ? ', rim kept sharp' : ''}, ${r.st.refracting} of ${r.st.surfaces} surfaces refract${want[2] ? ', small controls among them' : ''}, ${q === 'compatibility' ? `the backdrop only blurred (${r.f.slice(0, 12)}…)` : `line bent ${f2(m.shift)} px`}`); } } finally { await configure({ quality: 'high' }); }
  return out.join('; ');
});
await step('Geometry and refraction change together: a surface that changes size keeps its optics from the first frame and gets the exact ones when it has come to rest', async () => {
  const read = () => page.evaluate(() => { const e = document.querySelector('[data-testid=lab-thick]'), id = /#([\w-]+)/.exec(getComputedStyle(e).backdropFilter)?.[1], n = id ? document.getElementById(id) : null; return { id, h: n ? Number(n.getAttribute('height')) : 0, w: n ? Number(n.getAttribute('width')) : 0, el: e.offsetHeight }; });
  const before = await read(); const t0 = Date.now(); await page.evaluate(() => { document.querySelector('[data-testid=lab-thick]').style.height = '300px'; }); let during = null, tOwn = 0; while (Date.now() - t0 < 6000) { const r = await read(); if (/^lg-own-/.test(r.id ?? '')) { during = r; tOwn = Date.now() - t0; break; } if (r.h === 300 && !/^lg-own-/.test(r.id ?? '')) break; await wait(15); }
  await settle(); const after = await read(); await page.evaluate(() => { document.querySelector('[data-testid=lab-thick]').style.height = ''; }); await settle(); const back0 = await read();
  if (before.h !== before.el || !during || during.h !== 300 || during.el !== 300 || after.h !== 300 || /^lg-own-/.test(after.id) || back0.h !== before.h) throw new Error(JSON.stringify({ before, during, after, back0 }));
  return `height ${before.el} → 300 px: ${tOwn} ms later the surface is drawn through a filter of its own, the picture it had stretched over the new shape (${during.w} × ${during.h}); at rest it has the exact filter for ${after.w} × ${after.h}; set back, the one for ${back0.w} × ${back0.h} again`;
});
await step('Hover lifts a control and press squeezes it by 2 to 4 per cent, the refraction answering both; released, it comes back to rest', async () => {
  await configure({ quality: 'high', material: {} }); const b = await box('[data-testid=lab-thin]'); const tf = () => page.evaluate(() => { const e = document.querySelector('[data-testid=lab-thin]'), m = new DOMMatrixReadOnly(getComputedStyle(e).transform), id = /#([\w-]+)/.exec(getComputedStyle(e).backdropFilter)?.[1] ?? '', n = id ? document.getElementById(id) : null; return { scale: m.a, y: m.f, own: /lg-own-/.test(id), bend: n ? Number(n.querySelector('feDisplacementMap:nth-of-type(2), feDisplacementMap')?.getAttribute('scale')) : 0, frames: window.__lg.stats().frames }; });
  const rest = await tf(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 }); await wait(350); await settle(); const hover = await tf(); await page.mouse.down(); await wait(500); const down = await tf(); await page.mouse.up(); await settle(); const up = await tf(); await page.mouse.move(8, 400); await wait(700); await settle(); const away = await tf();
  if (!(hover.y < -0.3 && hover.y > -3)) throw new Error(`hover: moved by ${hover.y} px`); if (!(hover.frames > rest.frames) || hover.own) throw new Error(`hover: ${hover.frames - rest.frames} frames of ripple, own filter ${hover.own}`); if (!(down.scale <= 0.981 && down.scale >= 0.959)) throw new Error(`pressed: scale ${down.scale}`); if (!down.own || !(down.bend > rest.bend * 1.05) || !(down.frames > hover.frames)) throw new Error(`pressed: the optics did not answer: ${JSON.stringify({ rest, down })}`);
  if (Math.abs(up.scale - 1) > 0.004 || up.own || Math.abs(up.bend - rest.bend) > 0.01 || Math.abs(away.y) > 0.05 || away.own) throw new Error(`not back at rest: ${JSON.stringify({ up, away })}`);
  return `hover: lifted ${f1(-hover.y)} px, a ripple of ${hover.frames - rest.frames} frames through the refraction, then still on the shared filter; pressed: ${(100 * (1 - down.scale)).toFixed(1)}% smaller, the bending ${Math.round(100 * (down.bend / rest.bend - 1))}% stronger while held; released: scale ${up.scale.toFixed(3)}, the bending as before`;
});
await step('At rest the interface is still: no animation is running, the engine draws nothing, and two pictures of the window a second and a half apart are identical', async () => {
  await page.mouse.move(8, 400); await wait(1200); const a = await page.evaluate(() => ({ frames: window.__lg.stats().frames, running: document.getAnimations().filter((x) => x.playState === 'running').length })); const st = await still({ x: 0, y: 0, width: 1480, height: 940 }, 1500); const b = await page.evaluate(() => window.__lg.stats().frames);
  if (a.running || b !== a.frames || st.worst > 0) throw new Error(`${a.running} animations running, engine frames ${a.frames} → ${b}, largest difference between the two pictures ${st.worst}`); return 'the laboratory: no animation running, no frame drawn by the engine, the two pictures identical pixel for pixel';
});
await step('Words on the glass stay readable over a bright backdrop, a dark one, a photograph and a busy moving pattern: the glass takes dark ink or light ink to suit', async () => {
  const out = []; const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  for (const name of ['Bright', 'Dark', 'Photograph', 'Moving']) { await back(name); if (name === 'Moving') { await toggle('Keep it moving').click(); await wait(900); } const p = await box('[data-testid=lab-thick] b'); const im = await grab({ x: Math.round(p.x) - 2, y: Math.round(p.y) - 1, width: Math.round(p.width) + 4, height: Math.round(p.height) + 2 }); const L = []; for (let i = 0; i < im.w * im.h; i++) L.push(0.2126 * lin(im.d[i * 3]) + 0.7152 * lin(im.d[i * 3 + 1]) + 0.0722 * lin(im.d[i * 3 + 2])); L.sort((x, y) => x - y);
    // The ink is the colour the heading is set in, and the ground is measured in the strip of glass just above the heading, where no
    // letter reaches; of that ground it is the part nearest to the ink that counts. (Neither is read from the letters themselves: how
    // their edges are smoothed, and how much of their box they fill, differs between systems.)
    const above = await grab({ x: Math.round(p.x), y: Math.round(p.y) - 7, width: Math.round(p.width), height: 5 }); const G = []; for (let i = 0; i < above.w * above.h; i++) G.push(0.2126 * lin(above.d[i * 3]) + 0.7152 * lin(above.d[i * 3 + 1]) + 0.0722 * lin(above.d[i * 3 + 2])); G.sort((x, y) => x - y);
    const rgb = (await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid=lab-thick] b')).color)).match(/[\d.]+/g).slice(0, 3).map(Number), ink = 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]), bg = G[G.length >> 1], light = ink > bg, worstBg = light ? G[Math.floor(G.length * 0.95)] : G[Math.floor(G.length * 0.05)], ratio = (Math.max(ink, worstBg) + 0.05) / (Math.min(ink, worstBg) + 0.05);
    // (and the ink must really be there: the strongest pixels of the heading stand out from that ground)
    const seen = light ? L[Math.floor(L.length * 0.995)] : L[Math.floor(L.length * 0.005)], drawn = (Math.max(seen, bg) + 0.05) / (Math.min(seen, bg) + 0.05);
    if (name === 'Moving') await toggle('Keep it moving').click(); if (ratio < 4.5 || drawn < 3) throw new Error(`${name}: contrast of the heading ${ratio.toFixed(1)} to 1 (its strongest pixels against the ground: ${drawn.toFixed(1)} to 1)`); out.push(`${name}: ${light ? 'light' : 'dark'} ink, contrast ${ratio.toFixed(1)} to 1`); }
  await back('Grid'); return out.join('; ') + ' (the colour of the heading on the thick panel against the glass measured just above it; 4.5 to 1 is the usual minimum for text)';
});
await step('Drawing speed with a moving backdrop under all the glass, at each rendering level', async () => {
  await back('Moving'); const out = []; const gaps = () => page.evaluate(() => new Promise((res) => { const g = []; let last = 0; const t0 = performance.now(); const tick = (t) => { if (last) g.push(t - last); last = t; if (performance.now() - t0 < 4000) requestAnimationFrame(tick); else { g.sort((a, b) => a - b); res({ n: g.length, median: g[g.length >> 1] ?? 0, p95: g[Math.floor(g.length * 0.95)] ?? 0 }); } }; requestAnimationFrame(tick); }));
  const stage = await box('[data-testid=lab-stage]'); let n = 0;
  try { for (const q of ['ultra', 'high', 'balanced', 'performance', 'compatibility']) { await configure({ quality: q }); const st = await page.evaluate(() => window.__lg.stats()); if (q === 'high') n = st.refracting; const r = await gaps(); if (!r.n) throw new Error(q + ': nothing was drawn'); out.push(`${q}: a picture every ${Math.round(r.median)} ms (${st.refracting} surfaces refracting)`); } } finally { await configure({ quality: 'high' }); await back('Grid'); }
  return out.join('; ') + ` (median over four seconds; the whole stage, ${Math.round(stage.width)} × ${Math.round(stage.height)} pixels, moves under the glass, and this machine draws without a graphics chip: a comparison between the levels, not the speed to expect on a computer with one)`;
});
await step('Leaving the laboratory, the settings hold the material and the level; Compatibility chosen there replaces the glass by frosted panels, Automatic brings it back', async () => {
  await page.click('[data-testid=lab-close]'); await page.waitForSelector('[data-testid=tools]'); await page.keyboard.press('Control+,'); await page.waitForSelector('.modal'); await settle();
  const look = () => page.evaluate(() => ({ modal: getComputedStyle(document.querySelector('.modal')).backdropFilter, bar: getComputedStyle(document.querySelector('.topbar')).backdropFilter, q: document.documentElement.dataset.lgQuality, note: document.querySelector('[data-testid=glass-quality-note]').textContent }));
  const choose = async (name) => { await page.locator('[data-testid=glass-quality] .select').first().click(); await page.locator('.menu-item', { hasText: name }).first().click(); await settle(); };
  const a = await look(); await choose('Compatibility'); const b = await look(); await choose('Automatic'); const c = await look(); await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('.modal'));
  if (!/^url/.test(a.modal) || !/^url/.test(a.bar) || /url/.test(b.modal) || !/blur/.test(b.modal) || b.q !== 'compatibility' || !/^url/.test(c.modal) || c.q !== 'high' || !/High at the moment/.test(c.note)) throw new Error(JSON.stringify({ a, b, c }));
  return `the dialog and the top bar refract (${a.q}); Compatibility: ${b.modal.slice(0, 34)}…, no filter; Automatic: refracting again, "${c.note.slice(0, 44)}…"`;
});
await step('The start page: its bars, plates and cards are glass, and at rest it is as still as the laboratory', async () => {
  await settle(); await page.mouse.move(8, 500); await wait(1500); const r = await page.evaluate(() => { const url = (sel) => [...document.querySelectorAll(sel)].filter((e) => /^url/.test(getComputedStyle(e).backdropFilter)).length + ' of ' + document.querySelectorAll(sel).length; return { bar: url('.topbar'), plates: url('.mode-plate'), st: window.__lg.stats(), running: document.getAnimations().filter((x) => x.playState === 'running').length }; });
  const st = await still({ x: 0, y: 0, width: 1480, height: 940 }, 1500); if (!/^1 of 1/.test(r.bar) || /^0 of/.test(r.plates) || r.plates.split(' of ')[0] !== r.plates.split(' of ')[1] || r.running || st.worst > 0) throw new Error(JSON.stringify({ r, st }));
  return `top bar ${r.bar}, mode plates ${r.plates} refract; ${r.st.refracting} of ${r.st.surfaces} surfaces on the page in all; no animation running; two pictures 1.5 s apart identical`;
});
await T.app.close();

// ---- a screen of twice the pixel density ----
const HD = 'On a screen of twice the pixel density the glass is drawn at full resolution: the same bending, a bent line that stays smooth from one device row to the next, sharp words';
if (ONLY && !ONLY.test(HD)) { console.log(`${total - failed} of ${total} glass checks passed (only those matching ${ONLY})`); process.exit(failed ? 1 : 0); }
const D = await openLab(2);
if (D.unfit) { skipped++; console.log(`NOT RUN  ${HD}  — this screen does not hold the window at twice the density (pixel ratio ${D.unfit.dpr}, window ${D.unfit.w} × ${D.unfit.h})`); }
else await step(HD, async () => {
  const dpr = await D.page.evaluate(() => devicePixelRatio); await D.place(12, -6); const m = await D.measure(); const probe = await D.grab({ x: 100, y: 100, width: 50, height: 10 }); if (dpr !== 2 || probe.w !== 100) throw new Error(`density ${dpr}; a picture of 50 px came out ${probe.w} pixels wide`);
  const d = m.down.filter((p) => Number.isFinite(p.x) && p.want !== null); let jump = 0; for (let i = 1; i < d.length; i++) if (d[i].r - d[i - 1].r === 1) jump = Math.max(jump, Math.abs(d[i].x - d[i - 1].x)); const off = d.map((p) => Math.abs(p.x - p.want)).sort((a, b) => a - b), p90 = off[Math.floor(off.length * 0.9)];
  await D.back('Bright'); const s = await D.box(SLAB); const im = await D.grab({ x: Math.round(s.x) + 22, y: Math.round(s.y) + 58, width: Math.round(s.width) - 44, height: 34 }); let edge = 0; for (let y = 0; y < im.h; y++) for (let x = 1; x < im.w; x++) edge = Math.max(edge, Math.abs(lum(im, x, y) - lum(im, x - 1, y))); await D.back('Grid');
  if (m.want === null || Math.abs(m.shift - m.want) > 1.3 || Math.abs(m.shift - base.shift) > 0.7) throw new Error(`bent ${f2(m.shift)} px; the model says ${m.want === null ? 'hidden' : f2(m.want)}; at single density it was ${f2(base.shift)}`); if (d.length < 60 || jump * 2 > 1.6 || p90 > 1.5) throw new Error(`${d.length} device rows; largest step ${f2(jump * 2)} device pixels; nine in ten rows within ${f2(p90)} px of the model`); if (edge < 90) throw new Error(`steepest step in the words ${Math.round(edge)} of 255`);
  return `device pixel ratio ${dpr}: the line ${f1(m.inside)} px inside the edge is seen ${f2(m.shift)} px from its true place, that is ${f1(m.shift * 2)} device pixels (single density: ${f2(base.shift)} px; model ${f2(m.want)}); over ${d.length} device rows down the corner and the edge the largest step from one row to the next is ${f2(jump * 2)} device pixels, nine rows in ten within ${f2(p90)} px of the model; steepest step between neighbouring device pixels in the words ${Math.round(edge)} of 255`;
});
await D.app.close();
console.log(`${total - failed} of ${total} glass checks passed` + (skipped ? `, ${skipped} not run` : '')); process.exit(failed ? 1 : 0);
