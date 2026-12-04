// The tools beside the stacking workspaces: the decisions (shared/tools.ts) and the measurements behind them (engine/photo.ts).
import { describe, it, expect } from 'vitest';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { cull, deflickerGains, findSeries, groupSimilar, hamming, NOISY, xmpSidecar, type Photo } from '../src/shared/tools';
import { photoMetrics, videoFrame } from '../src/engine/photo';
import type { Img } from '../src/engine/image';
import { makeEngine, tmp } from './helpers';

function rng(seed: number) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/** A scene with crisp detail: blocks, lines and texture. `blur` softens it (Gaussian, in pixels); `noise` adds sensor noise. */
function scene(w: number, h: number, seed: number, blur = 0, noise = 0.004, gain = 1): Img {
  const r = rng(seed); const base = new Float32Array(w * h).fill(0.18);
  for (let k = 0; k < 60; k++) { const x0 = Math.floor(r() * w), y0 = Math.floor(r() * h), bw = 8 + Math.floor(r() * 90), bh = 8 + Math.floor(r() * 70), v = 0.05 + r() * 0.7; for (let y = y0; y < Math.min(h, y0 + bh); y++) for (let x = x0; x < Math.min(w, x0 + bw); x++) base[y * w + x] = v; }
  let src = base;
  if (blur > 0) { const rad = Math.ceil(blur * 3), k = Array.from({ length: 2 * rad + 1 }, (_v, i) => Math.exp(-((i - rad) ** 2) / (2 * blur * blur))); const ks = k.reduce((a, b) => a + b, 0); const tmpb = new Float32Array(w * h); src = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let i = -rad; i <= rad; i++) s += base[y * w + Math.max(0, Math.min(w - 1, x + i))] * k[i + rad]; tmpb[y * w + x] = s / ks; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let i = -rad; i <= rad; i++) s += tmpb[Math.max(0, Math.min(h - 1, y + i)) * w + x] * k[i + rad]; src[y * w + x] = s / ks; } }
  const g = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); const data = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) { const v = Math.max(0, Math.min(1, src[i] * gain + g() * noise)); data[i * 3] = v; data[i * 3 + 1] = v; data[i * 3 + 2] = v; }
  return { w, h, c: 3, data };
}
const photo = (id: string, m: Partial<Photo['m']> & { hash?: string }, time?: number, meta: Partial<NonNullable<Photo['meta']>> = {}): Photo => ({ id, path: `/p/${id}.NEF`, name: `${id}.NEF`, meta: { width: 6000, height: 4000, format: 'NEF', camera: 'Z 8', iso: 400, aperture: 4, focal: 24, exposure: 1 / 200, time, ...meta }, m: { sharp: 2, fine: 2.4, blown: 0, black: 0, level: 0.4, noise: 0.003, hash: '0000000000000000', ...m } as Photo['m'] });

describe('measuring a photograph', () => {
  it('sharpness: about 2 for crisp detail, falling toward 1 as the picture is blurred, whatever the noise and the brightness', () => {
    const crisp = photoMetrics(scene(1024, 680, 1)), soft1 = photoMetrics(scene(1024, 680, 1, 1.5)), soft3 = photoMetrics(scene(1024, 680, 1, 3)), soft6 = photoMetrics(scene(1024, 680, 1, 6));
    expect(crisp.sharp).toBeGreaterThan(2); expect(soft1.sharp).toBeLessThan(1.6); expect(soft1.sharp).toBeGreaterThan(1.25); expect(soft3.sharp).toBeLessThan(1.25); expect(soft6.sharp).toBeLessThan(1.1);
    expect(crisp.fine).toBeGreaterThan(soft1.fine * 1.3); // the fine measure tells a slightly soft shot from a crisp one
    const noisy = photoMetrics(scene(1024, 680, 1, 3, 0.015)); expect(noisy.sharp).toBeLessThan(1.25); expect(noisy.noiseShare).toBeLessThan(NOISY - 0.04); // moderate noise is not mistaken for detail
    expect(photoMetrics(scene(1024, 680, 1, 3, 0.06)).noiseShare).toBeGreaterThan(NOISY + 0.1); // ... and when the noise swamps the picture, the measurement says so
    const dark = photoMetrics(scene(1024, 680, 1, 0, 0.002, 0.25)); expect(dark.sharp).toBeGreaterThan(2); // a darker exposure of the same scene is as sharp
    const other = photoMetrics(scene(1024, 680, 5)); expect(other.sharp).toBeGreaterThan(2); // a different subject
  });

  it('exposure and fingerprint: burnt-out and black areas are measured; the same scene has nearly the same fingerprint, another scene does not', () => {
    const a = scene(800, 540, 2); for (let y = 0; y < 270; y++) for (let x = 0; x < 800; x++) for (let k = 0; k < 3; k++) a.data[(y * 800 + x) * 3 + k] = 1;
    const ma = photoMetrics(a); expect(ma.blown).toBeGreaterThan(0.48); expect(ma.blown).toBeLessThan(0.53);
    const b = scene(800, 540, 2); for (let i = 0; i < b.data.length; i++) b.data[i] = 0.0002; expect(photoMetrics(b).black).toBeGreaterThan(0.99);
    const h1 = photoMetrics(scene(800, 540, 3)).hash, h2 = photoMetrics(scene(800, 540, 3, 1.5, 0.006, 0.8)).hash, h3 = photoMetrics(scene(800, 540, 9)).hash;
    expect(h1).toMatch(/^[0-9a-f]{16}$/); expect(hamming(h1, h2)).toBeLessThanOrEqual(6); expect(hamming(h1, h3)).toBeGreaterThan(14);
  });

  it('a video frame fills the requested size, keeps the middle of the picture, and applies the brightness factor', () => {
    const img: Img = { w: 300, h: 300, c: 3, data: new Float32Array(300 * 300 * 3).fill(0.2) }; for (let y = 140; y < 160; y++) for (let x = 140; x < 160; x++) img.data[(y * 300 + x) * 3] = 0.9;
    const lut = new Uint8Array(4097); for (let i = 0; i <= 4096; i++) lut[i] = Math.round(255 * Math.pow(i / 4096, 1 / 2.2));
    const f = videoFrame(img, 160, 90, 1, lut); expect(f.length).toBe(160 * 90 * 4); const px = (x: number, y: number) => [...f.slice((y * 160 + x) * 4, (y * 160 + x) * 4 + 4)];
    expect(px(80, 45)[0]).toBeGreaterThan(px(80, 45)[1] + 60); expect(px(5, 5)).toEqual([lut[Math.floor(0.2 * 4096)], lut[Math.floor(0.2 * 4096)], lut[Math.floor(0.2 * 4096)], 255]);
    const brighter = videoFrame(img, 160, 90, 1.5, lut); expect(brighter[4 * 5]).toBe(lut[Math.floor(0.3 * 4096)]);
  });
});

describe('picking the best shots', () => {
  it('groups shots of one scene taken close together, and nothing else', () => {
    const p = [photo('a', { hash: 'ffff0000ffff0000' }, 1000), photo('b', { hash: 'ffff0000ffff0001' }, 3000), photo('c', { hash: 'ffff0000ffff0003' }, 5000), photo('d', { hash: '0123456789abcdef' }, 6000), photo('e', { hash: 'ffff0000ffff0000' }, 400000)];
    expect(groupSimilar(p)).toEqual([0, 0, 0, 1, 2]); // e shows the same scene as a, six minutes later: a new group
  });

  it('keeps the sharpest of similar shots, rejects blurred and burnt-out ones, and says why', () => {
    const p = [photo('a', { fine: 2.0, hash: 'ffff0000ffff0000' }, 1000), photo('b', { fine: 2.5, hash: 'ffff0000ffff0001' }, 2000), photo('c', { fine: 2.42, hash: 'ffff0000ffff0003' }, 3000),
      photo('blur', { sharp: 1.05, fine: 1.1, hash: '1111111111111111' }, 60000), photo('soft', { sharp: 1.45, fine: 1.6, hash: '2222222222222222' }, 120000), photo('white', { blown: 0.55, hash: '3333333333333333' }, 180000),
      photo('cap', { black: 0.999, level: 0.004, sharp: 0, fine: 0, hash: '4444444444444444' }, 240000), photo('ok', { hash: '5555555555555555' }, 300000), photo('iso', { noiseShare: 0.8, sharp: 1.1, hash: '6666666666666666' }, 360000), { id: 'bad', path: '/p/bad.NEF', name: 'bad.NEF', error: 'Unsupported file' } as Photo];
    const r = Object.fromEntries(cull(p, { strictness: 0.5 }).map((x) => [x.id, x]));
    expect(r.b).toMatchObject({ verdict: 'keep', reason: 'Sharpest of 3 similar shots', best: true, groupSize: 3 }); expect(r.a).toMatchObject({ verdict: 'reject', reason: 'Softer than the best of 3 similar shots' }); expect(r.c.verdict).toBe('maybe');
    expect(r.blur).toMatchObject({ verdict: 'reject', reason: 'Blurred: nothing in the picture is sharp' }); expect(r.soft).toMatchObject({ verdict: 'maybe', reason: 'Slightly soft' });
    expect(r.white).toMatchObject({ verdict: 'reject', reason: 'Overexposed: 55% of the picture is pure white' }); expect(r.cap).toMatchObject({ verdict: 'reject', reason: 'Almost entirely black' });
    expect(r.ok).toMatchObject({ verdict: 'keep', reason: 'Sharp', best: false }); expect(r.iso).toMatchObject({ verdict: 'maybe', reason: 'Too noisy to judge its sharpness' }); expect(r.bad).toMatchObject({ verdict: 'maybe', reason: 'Could not be read: Unsupported file' });
    expect(cull(p, { strictness: 0 }).find((x) => x.id === 'soft')!.verdict).toBe('keep'); expect(cull(p, { strictness: 1 }).find((x) => x.id === 'c')!.verdict).toBe('reject'); // the slider moves the limits
  });

  it('a dark night-sky photograph is not rejected for being dark', () => {
    expect(cull([photo('night', { black: 0.9, level: 0.05, sharp: 1.9 }, 1000)], { strictness: 0.5 })[0].verdict).toBe('keep');
  });

  it('the colour-label sidecar is well-formed XMP with the label and nothing else', () => {
    const x = xmpSidecar('Green'); expect(x).toContain('xmp:Label="Green"'); expect(x.startsWith('<?xml')).toBe(true); expect(x).toContain('</x:xmpmeta>'); expect(x).not.toContain('Rating');
  });
});

describe('sorting a shoot', () => {
  const T0 = Date.UTC(2026, 10, 20, 21, 0, 0);
  it('finds a night-sky sequence, a time-lapse, a burst, an exposure bracket and the single shots', () => {
    const p: Photo[] = []; let t = T0;
    for (let i = 0; i < 110; i++) { p.push(photo(`n${i}`, {}, t, { exposure: 25, iso: 1600, aperture: 2.8, focal: 14 })); t += 26000; }
    t += 600000; for (let i = 0; i < 3; i++) { p.push(photo(`s${i}`, {}, t, { exposure: 1 / 60 })); t += 95000 + i * 40000; }
    for (let i = 0; i < 40; i++) { p.push(photo(`t${i}`, {}, t, { exposure: 1 / 100, focal: 35 })); t += 5000; }
    t += 300000; for (let i = 0; i < 9; i++) { p.push(photo(`b${i}`, {}, t, { exposure: 1 / 1000, focal: 105 })); t += 110; }
    t += 200000; for (const e of [1 / 500, 1 / 125, 1 / 30, 1 / 8, 1 / 2]) { p.push(photo(`h${e}`, {}, t, { exposure: e, focal: 20 })); t += 900; }
    t += 500000; p.push(photo('last', {}, t)); p.push({ id: 'notime', path: '/p/x.jpg', name: 'x.jpg', meta: { width: 100, height: 100, format: 'JPEG' } });
    const s = findSeries(p.slice().reverse()); // order of the input does not matter
    expect(s.map((x) => [x.kind, x.ids.length])).toEqual([['night', 110], ['interval', 40], ['rapid', 9], ['bracket', 5], ['single', 5]]);
    expect(s[0].ids[0]).toBe('n0'); expect(s[0].title).toBe('Night-sky sequence'); expect(s[0].detail).toMatch(/^110 exposures of 25 s, /); expect(s[1].detail).toMatch(/^40 frames, one every 5 s, /);
    expect(s[2].detail).toBe('9 frames within 1 s at 1/1000 s (a burst or a focus bracket)'); expect(s[3].detail).toBe('5 frames from 1/500 s to 0.5 s'); expect(s[4].ids).toContain('notime');
  });

  it('a change of lens, ISO or rhythm ends a series; three long exposures are not yet a sequence', () => {
    const p: Photo[] = []; let t = T0; for (let i = 0; i < 8; i++) { p.push(photo(`a${i}`, {}, t, { exposure: 20, focal: 14 })); t += 21000; } for (let i = 0; i < 8; i++) { p.push(photo(`b${i}`, {}, t, { exposure: 20, focal: 24 })); t += 21000; }
    t += 21000 * 6; for (let i = 0; i < 3; i++) { p.push(photo(`c${i}`, {}, t, { exposure: 20, focal: 24 })); t += 21000; }
    expect(findSeries(p).map((x) => [x.kind, x.ids.length])).toEqual([['night', 8], ['night', 8], ['rapid', 3]].slice(0, 2).concat([['rapid', 3]]));
  });
});

describe('time-lapse flicker', () => {
  it('single frames that jump are brought back to their neighbours; a slow sunset stays', () => {
    const levels = Array.from({ length: 60 }, (_v, i) => 0.5 - i * 0.004); levels[20] *= 1.12; levels[41] *= 0.9; const g = deflickerGains(levels);
    const after = levels.map((v, i) => v * Math.pow(g[i], 1 / 2.2)); const jump = (a: number[]) => Math.max(...a.slice(1).map((v, i) => Math.abs(v - a[i])));
    expect(jump(levels)).toBeGreaterThan(0.04); expect(jump(after)).toBeLessThan(0.012); expect(after[0] - after[59]).toBeGreaterThan(0.18); // still darkens by the end
    expect(deflickerGains([0.4, 0.4, 0.001, 0.4])[2]).toBe(1); expect(Math.max(...deflickerGains([0.1, 0.9, 0.1]))).toBeLessThanOrEqual(1.7);
  });
});

describe('the engine measures real files', () => {
  it('scans a folder of pictures: capture data, measurements and thumbnails arrive per file; a broken file is reported, not fatal', async () => {
    const dir = tmp('photos'); mkdirSync(dir, { recursive: true }); const save = async (name: string, img: Img) => { const b = Buffer.alloc(img.w * img.h * 3); for (let i = 0; i < b.length; i++) b[i] = Math.round(255 * Math.pow(img.data[i], 1 / 2.2)); const f = join(dir, name); await sharp(b, { raw: { width: img.w, height: img.h, channels: 3 } }).jpeg({ quality: 92 }).toFile(f); return f; };
    const files = [await save('crisp.jpg', scene(1200, 800, 21)), await save('soft.jpg', scene(1200, 800, 21, 6)), await save('other.jpg', scene(1200, 800, 22))]; const broken = join(dir, 'broken.jpg'); await sharp({ create: { width: 4, height: 4, channels: 3, background: '#000' } }).png().toFile(broken + '.png');
    const { engine, events } = makeEngine(); const r = await engine.photoScan({ items: [...files.map((path, i) => ({ id: `p${i}`, path })), { id: 'x', path: join(dir, 'missing.jpg') }], key: 'k1' });
    expect(r).toEqual({ state: 'done', done: 4, failed: 1 }); const got = Object.fromEntries(events.filter((e) => e.event === 'photo').map((e) => [e.data.id, e.data.patch]));
    expect(got.p0.m.sharp).toBeGreaterThan(1.6); expect(got.p1.m.sharp).toBeLessThan(1.22); expect(hamming(got.p0.m.hash, got.p1.m.hash)).toBeLessThanOrEqual(8); expect(hamming(got.p0.m.hash, got.p2.m.hash)).toBeGreaterThan(12);
    expect(got.p0.meta.width).toBe(1200); expect(got.p0.thumb).toMatch(/\.jpg$/); expect(got.x.error).toBe('File not found');
    const picks = cull(files.map((path, i) => ({ id: `p${i}`, path, name: path, ...got[`p${i}`] })), { strictness: 0.5 }); expect(picks.map((p) => p.verdict)).toEqual(['keep', 'reject', 'keep']);
    const vf = await engine.videoFrame({ path: files[0], width: 320, height: 180, gain: 1 }); expect(new Uint8Array(vf.data).length).toBe(320 * 180 * 4);
    await engine.destroy();
  }, 120000);
});
