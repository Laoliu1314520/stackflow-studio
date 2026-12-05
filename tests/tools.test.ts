// The tools beside the stacking workspaces: the decisions (shared/tools.ts) and the measurements behind them (engine/photo.ts).
import { describe, it, expect } from 'vitest';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { coach, cull, deflickerGains, findSeries, groupSimilar, hamming, NOISY, xmpSidecar, type Photo } from '../src/shared/tools';
import { usageLimits, drawsSlowly, MotionPacing } from '../src/shared/types';
import { subjectMasks } from '../src/engine/action';
import { findFaces } from '../src/engine/faces';
import { Pool } from '../src/engine/pool';
import { existsSync, readdirSync } from 'node:fs';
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

  it('once the pictures are measured, a rapid series is told apart: focus bracket, burst of a still scene, or action burst', () => {
    const mk = (tag: string, m: (i: number) => Partial<NonNullable<Photo['m']>>, t0: number) => Array.from({ length: 6 }, (_v, i) => photo(`${tag}${i}`, { hash: 'ffff0000ffff0000', focus: [0.5, 0.5], ...m(i) }, t0 + i * 300, { exposure: 1 / 250, focal: 105 }));
    const p = [...mk('fb', (i) => ({ focus: [0.2 + i * 0.1, 0.5] }), T0), ...mk('st', (i) => ({ focus: [0.5 + (i % 2) * 0.02, 0.5] }), T0 + 600000), ...mk('ac', (i) => ({ hash: ['ffff0000ffff0000', 'ff0f00f0ffff0000', 'f00f00f0ff0f00f0', '000f0ff0ff0f00ff', '0f0f0ff00f0f00ff', '0f0ffff00f0ff0ff'][i] }), T0 + 1200000)];
    const s = findSeries(p); expect(s.map((x) => [x.title, x.sub, x.ids.length])).toEqual([['Focus bracket', 'focus', 6], ['Burst of a still scene', 'still', 6], ['Action burst', 'action', 6]]); expect(s[0].detail).toContain('the sharp zone travels');
  });

  it('frames taken as a set are kept as a set: the dark frame of an exposure bracket is not thrown out, nor are the frames of a time-lapse rejected as look-alikes', () => {
    const sharp = { sharp: 1.9, fine: 1.9, blown: 0, black: 0.1, level: 0.4, hash: 'ffff0000ffff0000' };
    const bracket = [1 / 500, 1 / 125, 1 / 30].map((e, i) => photo(`hdr${i}`, { ...sharp, ...(i === 0 ? { black: 0.99, level: 0.01 } : i === 2 ? { blown: 0.6 } : {}) }, T0 + i * 700, { exposure: e, focal: 24 }));
    const lapse = Array.from({ length: 12 }, (_v, i) => photo(`tl${i}`, { ...sharp, sharp: 1.9 - i * 0.02, fine: 1.9 - i * 0.02 }, T0 + 600000 + i * 5000, { exposure: 1 / 60, focal: 24 }));
    const focus = Array.from({ length: 5 }, (_v, i) => photo(`fb${i}`, { ...sharp, sharp: 1.4 + i * 0.1, fine: 1.4 + i * 0.1, focus: [0.2 + i * 0.12, 0.5] }, T0 + 1200000 + i * 300, { exposure: 1 / 250, focal: 105 }));
    const pair = [photo('a', { ...sharp, hash: '00ff00ff00ff00ff' }, T0 + 1800000, { exposure: 1 / 200, focal: 50 }), photo('b', { ...sharp, sharp: 1.5, fine: 1.5, hash: '00ff00ff00ff00ff' }, T0 + 1802000, { exposure: 1 / 200, focal: 50 })];
    const all = [...bracket, ...lapse, ...focus, ...pair]; const picks = cull(all, { strictness: 0.5, kind: 'general' }); const of = (id: string) => picks[all.findIndex((p) => p.id === id)];
    for (const p of [...bracket, ...lapse, ...focus]) expect(of(p.id).verdict, p.id).toBe('keep');
    expect(of('hdr0')).toMatchObject({ set: 'bracket', groupSize: 3 }); expect(of('hdr0').reason).toContain('exposure bracket'); expect(of('tl7')).toMatchObject({ set: 'interval', groupSize: 12 }); expect(of('fb0')).toMatchObject({ set: 'focus', groupSize: 5 });
    expect(new Set([of('hdr0').group, of('tl0').group, of('fb0').group, of('a').group]).size).toBe(4);
    // two ordinary look-alikes are still compared with each other
    expect(of('a').verdict).toBe('keep'); expect(of('b').verdict).toBe('reject'); expect(of('b').set).toBeUndefined();
    // judged alone, the frames of the bracket would have been thrown out: that is what the set saves them from
    const alone = cull([bracket[0], pair[0]], { strictness: 0.5, kind: 'general' }); expect(alone[0].verdict).toBe('reject');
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

describe('kinds of shoot', () => {
  const face = { faces: 2, faceSize: 0.12, faceSharp: 2.0, faceFine: 1.6 };
  it('events and people: the faces decide, not the background', () => {
    const p = [photo('sharpface', { ...face, sharp: 2.1, hash: '1111111111111111' }, 1000), photo('softface', { ...face, faceSharp: 1.1, faceFine: 1.0, sharp: 2.3, hash: '2222222222222222' }, 100000), photo('noface', { faces: 0, hash: '3333333333333333' }, 200000), photo('tiny', { faces: 1, faceSize: 0.02, faceSharp: 1.05, hash: '4444444444444444' }, 300000)];
    const r = Object.fromEntries(cull(p, { strictness: 0.5, kind: 'people' }).map((x) => [x.id, x]));
    expect(r.sharpface).toMatchObject({ verdict: 'keep', reason: 'The faces are sharp', basis: 'faces', value: 2.0 }); expect(r.softface).toMatchObject({ verdict: 'reject', reason: 'The faces are blurred; the focus is somewhere else', basis: 'faces' });
    expect(r.noface).toMatchObject({ verdict: 'keep', reason: 'Sharp (no face found looking at the camera)', basis: 'picture' }); expect(r.tiny).toMatchObject({ verdict: 'keep', basis: 'picture' }); // a face too small to judge does not decide
    expect(cull(p, { strictness: 0.5, kind: 'general' }).find((x) => x.id === 'softface')!.verdict).toBe('keep'); // the general kind does not look at faces
  });
  it('events and people: among similar shots the one with the sharpest faces wins, even when another is sharper elsewhere', () => {
    const p = [photo('a', { ...face, faceFine: 1.3, fine: 2.6, hash: 'ffff0000ffff0000' }, 1000), photo('b', { ...face, faceFine: 1.7, fine: 2.0, hash: 'ffff0000ffff0001' }, 3000)];
    const r = cull(p, { strictness: 0.5, kind: 'people' }); expect(r.map((x) => x.verdict)).toEqual(['reject', 'keep']); expect(r[1].reason).toBe('Sharpest faces of 2 similar shots'); expect(cull(p, { strictness: 0.5, kind: 'general' }).map((x) => x.verdict)).toEqual(['keep', 'reject']);
  });
  it('sports and action: a burst is one group although the subject moved; frames seconds apart are not', () => {
    const p = [photo('f1', { hash: 'ffff0000ffff0000', fine: 2.0 }, 1000), photo('f2', { hash: 'ffff0000f0a50f55', fine: 2.4 }, 1200), photo('f3', { hash: 'ff0f0000f0a50f5a', fine: 2.1 }, 1400), photo('later', { hash: 'ff0f0000f0a50f5a' }, 9000)];
    expect(groupSimilar(p, { strictness: 0.5, kind: 'action' })).toEqual([0, 0, 0, 1]); expect(groupSimilar(p, { strictness: 0.5, kind: 'general' })).toEqual([0, 1, 1, 1]); // 16 of 64 bits differ between the first two: too many for the general kind
    expect(cull(p, { strictness: 0.5, kind: 'action' }).map((x) => x.verdict)).toEqual(['reject', 'keep', 'reject', 'keep']);
  });
  it('landscape: soft over much of the frame is noted, burnt-out sky counts from 4%, re-takes minutes apart are compared', () => {
    const p = [photo('deep', { sharp: 2.1, even: 2.0, hash: '1111111111111111' }, 1000), photo('shallow', { sharp: 2.1, even: 1.2, hash: '2222222222222222' }, 600000), photo('sky', { blown: 0.06, even: 2, hash: '3333333333333333' }, 1200000), photo('retake1', { fine: 2.0, even: 2, hash: '4444444444444444' }, 2000000), photo('retake2', { fine: 2.5, even: 2, hash: '4444444444444445' }, 2000000 + 150000)];
    const r = Object.fromEntries(cull(p, { strictness: 0.5, kind: 'landscape' }).map((x) => [x.id, x]));
    expect(r.deep).toMatchObject({ verdict: 'keep', basis: 'whole picture', value: 2.0 }); expect(r.shallow).toMatchObject({ verdict: 'maybe', reason: 'Sharp in places, soft over much of the picture' }); expect(r.sky).toMatchObject({ verdict: 'maybe', reason: 'Burnt-out sky or highlights (6% pure white)' });
    expect(r.retake1.verdict).toBe('reject'); expect(r.retake2).toMatchObject({ verdict: 'keep', best: true }); expect(cull(p, { strictness: 0.5, kind: 'general' }).find((x) => x.id === 'retake1')!.verdict).toBe('keep');
  });
  it('night sky: a sequence is not thinned out, and dark or noisy frames are not rejected for that', () => {
    const p = Array.from({ length: 6 }, (_v, i) => photo(`n${i}`, { hash: 'ffff0000ffff0000', fine: 2 + i * 0.1, black: 0.99, level: 0.01, noiseShare: i === 2 ? 0.6 : 0.05 }, 1000 + i * 26000, { exposure: 25 }));
    const r = cull(p, { strictness: 0.5, kind: 'night' }); expect(r.map((x) => x.verdict)).toEqual(['keep', 'keep', 'keep', 'keep', 'keep', 'keep']); expect(new Set(r.map((x) => x.group)).size).toBe(6); expect(r[2].reason).toBe('Kept: too noisy to judge, as night pictures often are');
    // With any other kind of shoot the six long exposures at a steady rhythm are recognised as a night-sky sequence and kept as a set (before 1.4 they were
    // rejected as almost entirely black); two such frames on their own are still called black.
    const g = cull(p, { strictness: 0.5, kind: 'general' }); expect(g.map((x) => x.verdict)).toEqual(['keep', 'keep', 'keep', 'keep', 'keep', 'keep']); expect(g[0]).toMatchObject({ set: 'night', groupSize: 6 }); expect(g[0].reason).toContain('night-sky sequence');
    expect(cull(p.slice(0, 2), { strictness: 0.5, kind: 'general' }).filter((x) => x.verdict === 'reject').length).toBe(2);
    expect(cull([photo('oof', { sharp: 1.1 }, 1, { exposure: 20 })], { strictness: 0.5, kind: 'night' })[0]).toMatchObject({ verdict: 'maybe', reason: 'The stars are not sharp: out of focus, or the camera moved' });
  });
});

describe('how fast the window is drawn', () => {
  it('slow means fewer than about 33 pictures a second in the middle of the measurement; pauses do not count, and too few times give no answer', () => {
    const at = (ms: number, n = 90) => Array.from({ length: n }, (_v, i) => ms + (i % 5) * 0.4);
    expect(drawsSlowly(at(16.7))).toBe(false); expect(drawsSlowly(at(8.3))).toBe(false); expect(drawsSlowly(at(28))).toBe(false); expect(drawsSlowly(at(34))).toBe(true); expect(drawsSlowly(at(66))).toBe(true);
    expect(drawsSlowly([...at(16.7, 80), 400, 900, 1200, 300, 2000])).toBe(false); // a file being loaded held the window up five times: still a fast computer
    expect(drawsSlowly([...at(16.7, 30), ...at(45, 60)])).toBe(true); expect(drawsSlowly(at(45, 39))).toBeNull(); expect(drawsSlowly([])).toBeNull(); expect(drawsSlowly(Array(90).fill(600))).toBeNull(); // (nothing but pauses: the window was hidden)
  });
  it('drawing times are collected only while something moves, across separate bursts of movement', () => {
    const p = new MotionPacing(6, 100); expect(p.frame(0)).toBe(false); // nothing has moved yet: not interested in pictures
    p.touch(1000); for (const t of [1010, 1050, 1090]) expect(p.frame(t)).toBe(true); expect(p.take()).toBeNull(); // two times so far (40, 40)
    expect(p.frame(1300)).toBe(false); // the movement stopped 100 ms after the last touch: the pause is not a drawing time
    p.touch(5000); for (const t of [5005, 5025, 5045]) p.frame(t); p.touch(5050); for (const t of [5065, 5085, 5105]) expect(p.frame(t)).toBe(true); // touched again while moving: it goes on
    expect(p.take()).toEqual([40, 40, 20, 20, 20, 20, 20]); expect(p.take()).toBeNull(); // the time across the pause (1090 → 5005) is not among them
    const slowScroll = new MotionPacing(); slowScroll.touch(0); let t = 0; while (!slowScroll.frame((t += 45)) || true) { slowScroll.touch(t); const g = slowScroll.take(); if (g) { expect(drawsSlowly(g)).toBe(true); break; } }
  });
});

describe('finding faces', () => {
  const dir = '/tmp/pico/fa/examples/images';
  it.skipIf(!existsSync(dir))('real photographs (not in the repository): faces looking at the camera are found, also when blurred; pictures without people give none', async () => {
    const grey = async (f: string, blur = 0) => { const im = sharp(f).resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).greyscale(); const { data, info } = await (blur ? im.blur(blur) : im).raw().toBuffer({ resolveWithObject: true }); return findFaces(new Uint8Array(data), info.width, info.height); };
    expect((await grey(join(dir, 'bbt4.jpg'))).length).toBe(6); expect((await grey(join(dir, 'bbt3.jpg'))).length).toBe(5); expect((await grey(join(dir, 'bbt4.jpg'), 3)).length).toBe(6); expect((await grey(join(dir, 'sad.jpg'))).length).toBe(1);
    const one = (await grey(join(dir, 'sad.jpg')))[0]; expect(one.size).toBeGreaterThan(110); expect(one.size).toBeLessThan(190);
    for (const f of ['/tmp/ext/gd-codes_startrail-merger/data/JPEG/4J7A6520.jpg', '/tmp/ext/javierbyte_startrails/public/sample/example-startrail-00010.jpg']) if (existsSync(f)) expect((await grey(f)).length).toBe(0);
    expect(readdirSync(dir).length).toBeGreaterThan(5);
  }, 60000);
  it('drawn scenes of blocks and noise contain no face', () => { const img = scene(900, 600, 31); const px = new Uint8Array(900 * 600); for (let i = 0; i < px.length; i++) px[i] = Math.round(255 * Math.pow(img.data[i * 3], 1 / 2.2)); expect(findFaces(px, 900, 600)).toEqual([]); });
});

describe('shoot coach', () => {
  it('names camera shake when slow hand-held shots are the blurred ones, with the counts and a shutter speed to use', () => {
    const p: Photo[] = []; for (let i = 0; i < 12; i++) p.push(photo(`slow${i}`, { sharp: i < 9 ? 1.1 : 2 }, i * 1000, { exposure: 1 / 30, focal: 200 })); for (let i = 0; i < 30; i++) p.push(photo(`fast${i}`, { sharp: i < 2 ? 1.1 : 2 }, 50000 + i * 1000, { exposure: 1 / 500, focal: 200 }));
    const r = coach(p); expect(r.advice.map((a) => a.title)).toEqual(['Camera shake at slow shutter speeds']); expect(r.advice[0].detail).toMatch(/^9 of 12 shots taken slower than 1\/focal-length are blurred, against 2 of 30 of the faster ones\. Around 200 mm, use 1\/200 s or faster/); expect(r.advice[0].ids.length).toBe(9);
    expect(r.facts.find((f) => f.label === 'Sharp')!.value).toBe('31 of 42 that could be judged'); expect(r.facts.find((f) => f.label === 'Shutter')!.value).toBe('1/500 s to 1/30 s');
  });
  it('names missed focus, focus beside the faces, burnt-out highlights and noise, each only when the numbers carry it', () => {
    const p: Photo[] = []; for (let i = 0; i < 20; i++) p.push(photo(`a${i}`, { sharp: i < 5 ? 1.1 : 2, blown: i >= 14 ? 0.2 : 0, noiseShare: i >= 17 ? 0.5 : 0.02 }, i * 1000, { exposure: 1 / 1000, focal: 85, iso: i >= 17 ? 12800 : 200 }));
    for (let i = 0; i < 4; i++) p.push(photo(`f${i}`, { faces: 1, faceSize: 0.2, faceSharp: i < 3 ? 1.1 : 2, sharp: 2.1 }, 60000 + i * 1000, { exposure: 1 / 1000, focal: 85 }));
    const r = coach(p); expect(r.advice.map((a) => a.title)).toEqual(['Missed focus', 'Focus landed beside the faces', 'Highlights burnt out', 'Heavy noise']); expect(r.advice[3].detail).toContain('ISO 12800 or higher'); expect(r.advice[1].detail).toMatch(/^In 3 of 4 pictures with a face/);
  });
  it('says nothing it cannot support: a clean shoot gets praise, a tiny one gets neither', () => {
    const clean = Array.from({ length: 15 }, (_v, i) => photo(`c${i}`, {}, i * 1000, { exposure: 1 / 250, focal: 50 })); const r = coach(clean); expect(r.advice).toEqual([]); expect(r.good[0]).toBe('15 of 15 pictures are sharp.');
    const tiny = coach([photo('x', { sharp: 1.1 }, 1, { exposure: 1 / 10, focal: 200 }), photo('y', {}, 2)]); expect(tiny.advice).toEqual([]); expect(tiny.good).toEqual([]);
    const tripod = Array.from({ length: 10 }, (_v, i) => photo(`t${i}`, { sharp: 1.1, noiseShare: 0.02 }, i, { exposure: 20, focal: 14 })); expect(coach(tripod).advice.map((a) => a.title)).toEqual([]); // long exposures are not "hand-held too slow"
  });
});

describe('composites', () => {
  const W = 480, H = 320; const bgPix = (x: number, y: number) => [60 + ((x * 7 + y * 3) % 50), 80 + ((x * 3 + y * 5) % 40), 90 + ((x + y) % 30)];
  const frame = (cx: number | null, seed: number, tint = 0) => { const r = rng(seed); const b = new Uint8Array(W * H * 3); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = bgPix(x, y); const i = (y * W + x) * 3; const ball = cx !== null && (x - cx) ** 2 + (y - 160) ** 2 <= 22 * 22; for (let k = 0; k < 3; k++) b[i + k] = Math.max(0, Math.min(255, (ball ? [240, 60, 40][k] : c[k] + tint) + Math.round((r() - 0.5) * 6))); } return b; };
  it('action sequence: the moving subject is found in every frame, overlapping positions are skipped, a still scene gives nothing', () => {
    const xs = [40, 60, 130, 220, 310, 400]; const { masks, chosen, moved } = subjectMasks(xs.map((x, i) => frame(x, i + 1)), W, H);
    expect(moved).toBe(6); expect(chosen).toEqual([0, 2, 3, 4, 5]); // the ball at x=60 overlaps the one at x=40
    expect(masks[3][160 * W + 220]).toBeGreaterThan(0.95); expect(masks[3][160 * W + 130]).toBe(0); expect(masks[3][40 * W + 220]).toBe(0);
    const still = subjectMasks([1, 2, 3, 4].map((sd) => frame(null, sd)), W, H); expect(still.moved).toBe(0); expect(still.chosen).toEqual([0]);
  });
  it('the engine writes an action sequence and a time slice from files: the subject appears once per chosen frame, each band comes from its frame', async () => {
    const dir = tmp('comp'); mkdirSync(dir, { recursive: true }); const write = async (name: string, b: Uint8Array) => { const f = join(dir, name); await sharp(Buffer.from(b), { raw: { width: W, height: H, channels: 3 } }).png().toFile(f); return f; };
    const xs = [60, 150, 240, 330, 420]; const burst = await Promise.all(xs.map((x, i) => write(`burst${i}.png`, frame(x, i + 1)))); const { engine, events } = makeEngine();
    const out = join(dir, 'action.png'); const r = await engine.actionSequence({ paths: burst, out }); expect(r).toMatchObject({ state: 'done', width: W, height: H, used: 5, of: 5, moved: 5 }); const a = await sharp(out).raw().toBuffer();
    for (const x of xs) expect(a[(160 * W + x) * 3]).toBeGreaterThan(200); // the red ball at all five places
    expect(Math.abs(a[(40 * W + 240) * 3] - bgPix(240, 40)[0])).toBeLessThan(8); expect(events.some((e) => e.event === 'makeProgress')).toBe(true);
    const seq = await Promise.all([0, 40, 80, 120].map((tint, i) => write(`seq${i}.png`, frame(null, 10 + i, tint)))); const out2 = join(dir, 'slice.png'); const s = await engine.timeSlice({ paths: seq, slices: 4, direction: 'right', out: out2 }); expect(s).toMatchObject({ state: 'done', width: W, height: H, slices: 4 });
    const b = await sharp(out2).raw().toBuffer(); const lvl = (x: number) => b[(200 * W + x) * 3 + 1] - bgPix(x, 200)[1]; [60, 180, 300, 420].forEach((x, i) => expect(Math.abs(lvl(x) - i * 40)).toBeLessThan(8)); // band i is tinted like frame i
    const rev = await engine.timeSlice({ paths: seq, slices: 4, direction: 'left', out: out2 }); expect(rev.state).toBe('done'); const c = await sharp(out2).raw().toBuffer(); expect(Math.abs(c[(200 * W + 60) * 3 + 1] - bgPix(60, 200)[1] - 120)).toBeLessThan(8);
    await expect(engine.timeSlice({ paths: [seq[0], burst[0].replace('burst0', 'missing')], slices: 2, direction: 'right', out: out2 })).rejects.toThrow();
    await engine.destroy();
  }, 120000);
});

describe('use of the computer', () => {
  it('the usage setting sets threads and memory: a quarter, half, or all but one of the processor', () => {
    expect(usageLimits('light', 16, 32)).toEqual({ threads: 4, memoryGb: 6.4 }); expect(usageLimits(undefined, 16, 32)).toEqual({ threads: 8, memoryGb: 9.6 }); expect(usageLimits('full', 16, 32).threads).toBe(15); expect(usageLimits('full', 64, 128).threads).toBe(16); expect(usageLimits('light', 2, 4)).toEqual({ threads: 1, memoryGb: 1.5 });
  });
  it.skipIf(!existsSync(join(process.cwd(), 'dist/engine/worker.js')))('workers are started when there is work and stopped again when there has been none for a while', async () => {
    const { engine } = makeEngine({ workers: 2 }); const pool: Pool = (engine as any).pool; const old = Pool.IDLE_MS; Pool.IDLE_MS = 300;
    try { expect(pool.alive).toBe(0); const dir = tmp('idle'); mkdirSync(dir, { recursive: true }); const f = join(dir, 'a.png'); await sharp({ create: { width: 64, height: 64, channels: 3, background: '#456' } }).png().toFile(f);
      await engine.photoScan({ items: [{ id: 'a', path: f }], key: 'k' }); expect(pool.alive).toBeGreaterThan(0); await new Promise((r) => setTimeout(r, 700)); expect(pool.alive).toBe(0);
      const again = await engine.photoScan({ items: [{ id: 'b', path: f }], key: 'k2' }); expect(again.state).toBe('done'); // and they come back when needed
    } finally { Pool.IDLE_MS = old; await engine.destroy(); }
  }, 60000);
});
