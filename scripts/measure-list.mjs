// A measurement, not part of the test suites: how smoothly does Pick the best stay while several hundred photographs are measured,
// and while the finished list is scrolled? It records the time between drawn pictures in the application window.
// Usage (from the root of a built tree): xvfb-run -a node scripts/measure-list.mjs [number of photographs]
// It runs under software rendering, so the absolute figures say little about a real graphics chip; the comparison between two builds
// on the same machine is what it is for.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
const { launch } = await import(pathToFileURL(join(process.cwd(), 'tests/e2e/launch.mjs')).href);
// SF_GLASS=0 runs it as on a computer without a graphics chip, where the program turns the blur off by itself.
const N = Number(process.argv[2] ?? 400); const { app, page, setOpen, work } = await launch({ glass: process.env.SF_GLASS !== '0' }); const dir = join(work, 'many'); mkdirSync(dir, { recursive: true });
let seed = 5; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
for (let i = 0; i < N; i++) { const w = 240, h = 160, b = Buffer.alloc(w * h * 3); const base = 40 + rnd() * 150; for (let p = 0; p < w * h; p++) { const v = base + ((p % w) * (i % 7)) / 6 + rnd() * 40; b[p * 3] = v; b[p * 3 + 1] = v * 0.9; b[p * 3 + 2] = v * 0.8; } await sharp(b, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 80 }).toFile(join(dir, `p${String(i).padStart(4, '0')}.jpg`)); }
const stats = (g) => { const s = g.slice().sort((a, b) => a - b); const q = (f) => s[Math.min(s.length - 1, Math.floor(s.length * f))] ?? 0; return { pictures: g.length, median: +q(0.5).toFixed(1), p95: +q(0.95).toFixed(1), longest: +(s[s.length - 1] ?? 0).toFixed(0), over50: g.filter((v) => v > 50).length, over100: g.filter((v) => v > 100).length, stalled: +g.filter((v) => v > 50).reduce((a, v) => a + v, 0).toFixed(0) }; };
const record = () => page.evaluate(() => { window.__gaps = []; let last = 0; const tick = (t) => { if (last) window.__gaps.push(t - last); last = t; window.__raf = requestAnimationFrame(tick); }; window.__raf = requestAnimationFrame(tick); });
const stop = () => page.evaluate(() => { cancelAnimationFrame(window.__raf); return window.__gaps; });
if (process.env.SF_LG_QUALITY) await page.evaluate((q) => window.__lg.configure({ quality: q }), process.env.SF_LG_QUALITY); // (a rendering level of the glass other than High)
if (process.env.SF_CSS) await page.addStyleTag({ content: process.env.SF_CSS }); // (to try a variant of the styles without building again)
await page.click('[data-testid=open-cull] .btn'); await page.waitForSelector('[data-testid=tool-cull]'); setOpen([dir]); await record(); const t0 = Date.now(); await page.click('[data-testid=tool-folder]');
await page.waitForFunction((n) => document.querySelectorAll('[data-testid=cull-card]').length === n && !document.querySelector('[data-testid=tool-progress]'), N, { timeout: 600000 }); const measuring = stats(await stop()); const took = (Date.now() - t0) / 1000;
const cdp = await page.context().newCDPSession(page); await cdp.send('Performance.enable'); const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value])); // where the time goes: script, style, layout
await page.waitForTimeout(1500); const m0 = await metrics(); await record(); await page.evaluate(async () => { const el = document.querySelector('.tools'); const max = el.scrollHeight - el.clientHeight; for (let y = 0; y <= max; y += 240) { el.scrollTop = y; await new Promise((r) => requestAnimationFrame(() => r())); } for (let y = max; y >= 0; y -= 480) { el.scrollTop = y; await new Promise((r) => requestAnimationFrame(() => r())); } }); const scrolling = stats(await stop()); const m1 = await metrics(); for (const k of ['ScriptDuration', 'RecalcStyleDuration', 'LayoutDuration', 'TaskDuration', 'LayoutCount', 'RecalcStyleCount', 'Nodes']) scrolling[k] = +(m1[k] - (k === 'Nodes' ? 0 : m0[k])).toFixed(2);
console.log(JSON.stringify({ photographs: N, secondsToMeasure: +took.toFixed(1), whileMeasuring: measuring, whileScrolling: scrolling }, null, 1)); await app.close();
