// Engine benchmark: real pipelines, real worker threads, synthetic frames at photographic resolutions.
// Usage: node scripts/run-bench.mjs <label>   → writes docs/bench/<label>.json
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join, basename } from 'node:path';
import sharp from 'sharp';
import { Engine } from '../src/engine/engine';
import { writeTiff } from '../src/engine/exporter';
import { linearToSrgb, type Img } from '../src/engine/image';
import { defaultSettings, type Frame, type Mode, type StackSettings } from '../src/shared/types';
import { addLine, addStar, rng } from '../tests/synth';

const label = process.argv[2] ?? 'run'; const DIR = process.env.SF_BENCH_DIR ?? '/tmp/sf-bench'; mkdirSync(DIR, { recursive: true });
const threads = Math.max(1, (os.availableParallelism?.() ?? os.cpus().length) - 1);
/** Cheap noise: a pre-generated tile added at a per-frame offset. */
function noiser(sigma: number) { const N = 1 << 20; const t = new Float32Array(N); const r = rng(77); for (let i = 0; i < N; i++) t[i] = r.g() * sigma; return (d: Float32Array, seed: number) => { let j = (seed * 7919) % N; for (let i = 0; i < d.length; i++) { d[i] += t[j]; if (++j === N) j = 0; } }; }
const enc8 = (im: Img): Buffer => { const b = Buffer.alloc(im.data.length); for (let i = 0; i < b.length; i++) b[i] = Math.round(linearToSrgb(im.data[i]) * 255); return b; };
const blankSky = (w: number, h: number): Img => { const d = new Float32Array(w * h * 3); for (let y = 0; y < h; y++) { const s = 0.015 + 0.02 * (y / h); for (let x = 0; x < w; x++) { const i = (y * w + x) * 3; d[i] = s; d[i + 1] = s * 1.05; d[i + 2] = s * 1.3; } } return { w, h, c: 3, data: d }; };

async function trailsSet(n: number, w: number, h: number): Promise<string[]> {
  const dir = join(DIR, `trails-${w}x${h}`); mkdirSync(dir, { recursive: true }); const files: string[] = []; const r = rng(3); const noise = noiser(0.004);
  const stars = Array.from({ length: 700 }, () => ({ rad: 100 + r.f() * w * 0.7, ang: r.f() * Math.PI * 2, amp: 0.1 + r.f() ** 2 * 0.85 })); const cx = w * 0.4, cy = h * 0.25, dth = 0.0016;
  for (let f = 0; f < n; f++) { const p = join(dir, `t${String(f).padStart(4, '0')}.jpg`); files.push(p); if (existsSync(p)) continue; const im = blankSky(w, h);
    for (const s of stars) { const a0 = s.ang + f * dth, a1 = a0 + dth * 0.85; addLine(im, cx + s.rad * Math.cos(a0), cy + s.rad * Math.sin(a0), cx + s.rad * Math.cos(a1), cy + s.rad * Math.sin(a1), s.amp, 1.3); }
    if (f % 17 === 5) addLine(im, 0, h * 0.6, w, h * 0.3, 0.6, 2.2, [1, 0.4, 0.3], 40); noise(im.data, f);
    await sharp(enc8(im), { raw: { width: w, height: h, channels: 3 }, limitInputPixels: false }).jpeg({ quality: 92 }).toFile(p); }
  return files;
}
async function deepSet(n: number, w: number, h: number): Promise<string[]> {
  const dir = join(DIR, `deep-${w}x${h}`); mkdirSync(dir, { recursive: true }); const files: string[] = []; const r = rng(9); const noise = noiser(0.012);
  const stars = Array.from({ length: 900 }, () => ({ x: r.f() * w, y: r.f() * h, amp: 0.04 + r.f() ** 3 * 0.9, sig: 1.6 + r.f() * 0.5 })); const sh = Array.from({ length: n }, (_, f) => (f ? [(r.f() - 0.5) * 40, (r.f() - 0.5) * 40] : [0, 0]));
  for (let f = 0; f < n; f++) { const p = join(dir, `d${String(f).padStart(3, '0')}.tif`); files.push(p); if (existsSync(p)) continue; const im: Img = { w, h, c: 3, data: new Float32Array(w * h * 3).fill(0.05) };
    for (const s of stars) addStar(im, s.x + sh[f][0], s.y + sh[f][1], s.amp, s.sig); if (f === 3) addLine(im, 0, h * 0.2, w, h * 0.7, 0.25, 1.2, [1, 1, 1], 0, 'add'); noise(im.data, f);
    for (let i = 0; i < im.data.length; i++) im.data[i] = linearToSrgb(im.data[i]); await writeTiff(p, im, 16, null); }
  return files;
}
function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array { // 2 passes of a running box: fast approximation of defocus
  if (r < 1) return src; let a = src; for (let pass = 0; pass < 2; pass++) { const t = new Float32Array(a.length), o = new Float32Array(a.length); const n = 2 * r + 1;
    for (let y = 0; y < h; y++) for (let c = 0; c < 3; c++) { let s = 0; for (let x = -r; x <= r; x++) s += a[(y * w + Math.min(w - 1, Math.max(0, x))) * 3 + c]; for (let x = 0; x < w; x++) { t[(y * w + x) * 3 + c] = s / n; s += a[(y * w + Math.min(w - 1, x + r + 1)) * 3 + c] - a[(y * w + Math.max(0, x - r)) * 3 + c]; } }
    for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) { let s = 0; for (let y = -r; y <= r; y++) s += t[(Math.min(h - 1, Math.max(0, y)) * w + x) * 3 + c]; for (let y = 0; y < h; y++) { o[(y * w + x) * 3 + c] = s / n; s += t[(Math.min(h - 1, y + r + 1) * w + x) * 3 + c] - t[(Math.max(0, y - r) * w + x) * 3 + c]; } }
    a = o; } return a;
}
async function macroSet(n: number, w: number, h: number): Promise<string[]> {
  const dir = join(DIR, `macro-${w}x${h}`); mkdirSync(dir, { recursive: true }); const files: string[] = []; const r = rng(5); if (Array.from({ length: n }, (_, f) => join(dir, `m${String(f).padStart(3, '0')}.tif`)).every(existsSync)) return Array.from({ length: n }, (_, f) => join(dir, `m${String(f).padStart(3, '0')}.tif`));
  const sharpIm: Img = { w, h, c: 3, data: new Float32Array(w * h * 3).fill(0.25) }; for (let i = 0; i < 9000; i++) addStar(sharpIm, r.f() * w, r.f() * h, (r.f() - 0.35) * 0.35, 1 + r.f() * 3, [0.6 + r.f() * 0.4, 0.6 + r.f() * 0.4, 0.6 + r.f() * 0.4]);
  for (let i = 0; i < sharpIm.data.length; i++) sharpIm.data[i] = Math.min(1, Math.max(0.01, sharpIm.data[i])); const radii = [0, 2, 5, 9]; const levels = radii.map((q) => boxBlur(sharpIm.data, w, h, q)); const noise = noiser(0.002);
  for (let f = 0; f < n; f++) { const p = join(dir, `m${String(f).padStart(3, '0')}.tif`); files.push(p); const focus = f / (n - 1); const im: Img = { w, h, c: 3, data: new Float32Array(w * h * 3) };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const need = Math.abs(x / w - focus) * 14; let li = 0; while (li < radii.length - 2 && radii[li + 1] < need) li++; const t = Math.min(1, Math.max(0, (need - radii[li]) / (radii[li + 1] - radii[li]))); const i = (y * w + x) * 3; for (let c = 0; c < 3; c++) im.data[i + c] = levels[li][i + c] * (1 - t) + levels[li + 1][i + c] * t; }
    noise(im.data, f); for (let i = 0; i < im.data.length; i++) im.data[i] = linearToSrgb(im.data[i]); await writeTiff(p, im, 16, null); }
  return files;
}

async function run(name: string, mode: Mode, files: string[], w: number, h: number, patch: (s: StackSettings) => void = () => {}) {
  let last: any = null; const engine = new Engine({ cacheDir: join(DIR, 'cache'), threads, workerFile: join(process.cwd(), 'dist/engine/worker.js'), emit: (e, d) => { if (e === 'job') last = d; } });
  const frames: Frame[] = files.map((p, i) => ({ id: 'f' + i, path: p, name: basename(p), kind: 'light', status: 'ready', flag: 'accepted' })); const settings = defaultSettings(); settings.common.autoReject = false; patch(settings);
  global.gc?.(); let peak = 0; const iv = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 50); const t0 = performance.now();
  await engine.stack({ jobId: name, mode, frames, settings }); const sec = (performance.now() - t0) / 1000; clearInterval(iv); const img = engine.resultImage();
  let mean = 0; const samples: number[] = []; if (img) { for (let i = 0; i < img.data.length; i += 997) mean += img.data[i]; mean /= Math.ceil(img.data.length / 997); for (const [fx, fy] of [[0.25, 0.25], [0.5, 0.5], [0.75, 0.4], [0.3, 0.8]]) samples.push(+img.data[(Math.floor(fy * img.h) * img.w + Math.floor(fx * img.w)) * 3 + 1].toFixed(5)); }
  const row = { name, mode, frames: files.length, resolution: `${w}×${h}`, megapixels: +((w * h) / 1e6).toFixed(1), seconds: +sec.toFixed(1), secondsPerFrame: +(sec / files.length).toFixed(2), peakRamGb: +(peak / 2 ** 30).toFixed(2), state: last?.state, summary: last?.result?.summary ?? last?.error, resultMean: +mean.toFixed(6), resultSamples: samples };
  console.log(JSON.stringify(row)); await engine.destroy(); return row;
}

const rows: any[] = []; const W = 6000, H = 4000;
// SF_BENCH_SET=classic: the processing options of 0.1.0 (none of the steps added since) on the current engine. Separates what the engine
// changes cost or saved from what the new default steps cost, and the result values can be compared with the 0.1.0 baseline directly.
const classic = process.env.SF_BENCH_SET === 'classic'; const old = (s: StackSettings) => { s.trails.cleanBackground = false; s.trails.equalize = false; s.deepsky.weighting = false; s.macro.haloClamp = false; };
if (process.env.SF_BENCH_SET === '500') { // long-sequence memory stability: the 100 files, five times over
  const t5 = await trailsSet(100, W, H); rows.push(await run('trails-500 (the 100 files, five times over)', 'trails', [...t5, ...t5, ...t5, ...t5, ...t5], W, H));
} else if (classic) {
  const t = await trailsSet(100, W, H); rows.push(await run('trails-10', 'trails', t.slice(0, 10), W, H, old)); rows.push(await run('trails-100', 'trails', t, W, H, old));
  const d = await deepSet(30, 4000, 3000); rows.push(await run('deepsky-10-trimmed', 'deepsky', d.slice(0, 10), 4000, 3000, old)); rows.push(await run('deepsky-10-kappa-sigma', 'deepsky', d.slice(0, 10), 4000, 3000, (s) => { old(s); s.deepsky.method = 'sigma'; }));
  const m = await macroSet(10, 4000, 3000); rows.push(await run('macro-10-pyramid', 'macro', m, 4000, 3000, old)); rows.push(await run('macro-10-weighted', 'macro', m, 4000, 3000, (s) => { old(s); s.macro.method = 'weighted'; }));
} else {
const t = await trailsSet(100, W, H); for (const n of [10, 50, 100]) rows.push(await run(`trails-${n}`, 'trails', t.slice(0, n), W, H));
rows.push(await run('trails-300 (the 100 files, three times over)', 'trails', [...t, ...t, ...t], W, H));
const d = await deepSet(30, 4000, 3000); rows.push(await run('deepsky-10-trimmed', 'deepsky', d.slice(0, 10), 4000, 3000)); rows.push(await run('deepsky-30-trimmed', 'deepsky', d, 4000, 3000)); rows.push(await run('deepsky-10-kappa-sigma', 'deepsky', d.slice(0, 10), 4000, 3000, (s) => { s.deepsky.method = 'sigma'; }));
const m = await macroSet(10, 4000, 3000); rows.push(await run('macro-10-pyramid', 'macro', m, 4000, 3000)); rows.push(await run('macro-10-weighted', 'macro', m, 4000, 3000, (s) => { s.macro.method = 'weighted'; }));
}
mkdirSync('docs/bench', { recursive: true });
writeFileSync(`docs/bench/${label}.json`, JSON.stringify({ label, date: new Date().toISOString(), machine: { cpu: os.cpus()[0].model, logicalCores: os.cpus().length, workerThreads: threads, ramGb: +(os.totalmem() / 2 ** 30).toFixed(1), gpu: 'none (no GPU in this environment)', os: `${os.type()} ${os.release()}` }, rows }, null, 1));
