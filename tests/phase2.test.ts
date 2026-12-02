import { describe, expect, it } from 'vitest';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeImage } from '../src/engine/decode';
import { luminance, robustStats, type Img } from '../src/engine/image';
import { assessFrames } from '../src/shared/assess';
import type { Frame, FrameQuality } from '../src/shared/types';
import { at, frames, makeEngine, psnr, runStack, sharpness, tmp } from './helpers';
import { makeDeepSky, makeMacro, makeTrails } from './synth';

const patch = (im: Img, x0: number, y0: number, n = 30): number[] => { const v: number[] = []; for (let y = y0; y < y0 + n; y++) for (let x = x0; x < x0 + n; x++) v.push(at(im, x, y)); return v; };
const std = (v: number[]) => { const m = v.reduce((a, b) => a + b, 0) / v.length; return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length); };
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

describe('star trails, phase 2', () => {
  it('clean background averages static areas: no noise bias, less noise, trails intact', async () => {
    const set = await makeTrails(tmp('t2'), 12, 720, 480, { plain: true }); const { engine, events } = makeEngine();
    const plain = await runStack(engine, events, 'trails', frames(set.files), (s) => { s.trails.cleanBackground = false; s.trails.equalize = false; });
    const clean = await runStack(engine, events, 'trails', frames(set.files), (s) => { s.trails.equalize = false; }); expect(clean.job.result!.summary).toMatch(/clean background/);
    const fg = [40, 440] as const; const a = patch(plain.result!, ...fg), b = patch(clean.result!, ...fg); // foreground: true value 0.004, frame noise 0.004
    expect(mean(a)).toBeGreaterThan(0.004 + 0.004); // a lighten blend of 12 noisy frames is biased upwards by ~1.6 sigma
    expect(Math.abs(mean(b) - 0.004)).toBeLessThan(0.001); expect(std(b)).toBeLessThan(std(a) * 0.75); expect(std(b)).toBeLessThan((0.004 / Math.sqrt(12)) * 1.6);
    expect(psnr(clean.result!, set.clean)).toBeGreaterThan(psnr(plain.result!, set.clean) + 1.5); // closer to the noise-free ground truth overall
    // the trails themselves keep their full brightness
    let worst = 0, n = 0; for (let i = 0; i < set.clean.data.length; i += 3) if (set.clean.data[i + 1] > 0.3) { worst = Math.max(worst, set.clean.data[i + 1] - clean.result!.data[i + 1]); n++; } expect(n).toBeGreaterThan(500); expect(worst).toBeLessThan(0.05);
    await engine.destroy();
  }, 180000);

  it('sky equalisation stops one brighter exposure from washing out the sky', async () => {
    const set = await makeTrails(tmp('t3'), 10, 720, 480, { plain: true, brightFrame: 6 }); const { engine, events } = makeEngine(); const sky = [600, 200] as const;
    const off = await runStack(engine, events, 'trails', frames(set.files), (s) => { s.trails.equalize = false; s.trails.cleanBackground = false; }); const on = await runStack(engine, events, 'trails', frames(set.files), (s) => { s.trails.cleanBackground = false; });
    const normal = (await decodeImage(set.files[0])).img; const base = robustStats(patch(normal, ...sky)).median; // sky level of an ordinary exposure
    expect(robustStats(patch(off.result!, ...sky)).median).toBeGreaterThan(base + 0.04); expect(robustStats(patch(on.result!, ...sky)).median).toBeLessThan(base + 0.012);
    await engine.destroy();
  }, 180000);

  it('reverse comet fades the trails the other way round', async () => {
    const set = await makeTrails(tmp('t4'), 10, 720, 480, { plain: true }); const { engine, events } = makeEngine();
    const first = (await decodeImage(set.files[0])).img, last = (await decodeImage(set.files[9])).img; const peak = (im: Img) => { let b = 0, bi = 0; for (let y = 20; y < 380; y++) for (let x = 20; x < 700; x++) { const v = at(im, x, y); if (v > b) { b = v; bi = y * im.w + x; } } return [bi % im.w, Math.floor(bi / im.w)] as const; };
    const p0 = peak(first), pL = peak(last);
    const fwd = await runStack(engine, events, 'trails', frames(set.files), (s) => { s.trails.blend = 'comet'; s.trails.cometDecay = 0.75; }); const rev = await runStack(engine, events, 'trails', frames(set.files), (s) => { s.trails.blend = 'comet-reverse'; s.trails.cometDecay = 0.75; });
    expect(at(fwd.result!, ...pL)).toBeGreaterThan(at(fwd.result!, ...p0) * 2); expect(at(rev.result!, ...p0)).toBeGreaterThan(at(rev.result!, ...pL) * 2); expect(rev.job.result!.summary).toMatch(/reverse comet/);
    await engine.destroy();
  }, 180000);
});

describe('deep sky, phase 2', () => {
  it('quality weighting lowers the noise when one frame is much noisier, and the report carries integration time and measured noise gain', async () => {
    const set = await makeDeepSky(tmp('d2'), 8, 640, 480, 'fits', { noisyFrame: 5 }); const { engine, events } = makeEngine(); const bg = (im: Img) => robustStats(patch(im, 30, 30, 80)).sigma;
    const plain = await runStack(engine, events, 'deepsky', frames(set.files), (s) => { s.deepsky.method = 'average'; s.deepsky.weighting = false; }); const wtd = await runStack(engine, events, 'deepsky', frames(set.files), (s) => { s.deepsky.method = 'average'; });
    expect(bg(wtd.result!)).toBeLessThan(bg(plain.result!) * 0.9); expect(wtd.job.result!.summary).toMatch(/quality-weighted/);
    const info = wtd.job.result!; expect(info.integration).toBe(8 * 30); expect(info.seconds).toBeGreaterThan(0); expect(info.noiseGain).toBeGreaterThan(2); expect(info.noiseGain).toBeLessThan(4.5); // ideal sqrt(8) = 2.8 without the noisy frame
    const sig = await runStack(engine, events, 'deepsky', frames(set.files), (s) => { s.deepsky.method = 'sigma'; }); expect(bg(sig.result!)).toBeLessThan(bg(plain.result!) * 0.95);
    await engine.destroy();
  }, 240000);

  it('gradient removal flattens a light-pollution gradient, keeps the nebula, and is reversible', async () => {
    // calibrated with flats, as a gradient model should not have to absorb vignetting as well
    const set = await makeDeepSky(tmp('d3'), 6, 640, 480, 'fits', { gradient: true }); const { engine, events } = makeEngine(); const r = await runStack(engine, events, 'deepsky', [...frames(set.files), ...frames(set.darks, 'dark'), ...frames(set.flats, 'flat')], (s) => { s.deepsky.method = 'average'; s.deepsky.normalize = false; }); expect(r.job.state).toBe('done');
    const corner = (im: Img, x: number, y: number) => robustStats(patch(im, x, y, 40)).median; const before = engine.resultImage()!; const g0 = corner(before, 580, 420) - corner(before, 20, 20); expect(g0).toBeGreaterThan(0.045);
    const neb = (im: Img) => robustStats(patch(im, 340, 228, 24)).median - robustStats(patch(im, 340, 30, 24)).median; const n0 = neb(set.truth);
    const st = engine.setBackground({ enabled: true, degree: 2 }); const after = engine.resultImage()!; const g1 = corner(after, 580, 420) - corner(after, 20, 20);
    expect(Math.abs(g1)).toBeLessThan(g0 * 0.1); expect(Math.abs(corner(after, 20, 420) - corner(after, 580, 20))).toBeLessThan(0.006); expect(st.median.length).toBe(3);
    expect(neb(after)).toBeGreaterThan(n0 * 0.8); expect(neb(after)).toBeLessThan(n0 * 1.15); // the nebula survives (a very large object is partly absorbed: here it spans a quarter of the frame)
    expect(Math.abs(corner(after, 20, 20, ) - corner(before, 300, 20))).toBeLessThan(0.03); // typical background level is kept, not zeroed
    engine.setBackground({ enabled: false, degree: 2 }); expect(at(engine.resultImage()!, 580, 420)).toBe(at(before, 580, 420));
    await engine.destroy();
  }, 240000);

  it('a second method can be stacked for comparison and promoted to the main result', async () => {
    const set = await makeDeepSky(tmp('d4'), 6, 480, 360); const { engine, events } = makeEngine(); const fr = frames(set.files);
    const main = await runStack(engine, events, 'deepsky', fr, (s) => { s.deepsky.method = 'trimmed'; }); const mainPx = at(engine.resultImage()!, 200, 150);
    const { defaultSettings } = await import('../src/shared/types'); const s2 = defaultSettings(); s2.deepsky.method = 'average'; const start = events.length;
    await engine.stack({ jobId: 'alt', mode: 'deepsky', frames: fr, settings: s2, slot: 'alt' }); const job = events.slice(start).filter((e) => e.event === 'job').pop()!.data; expect(job.state).toBe('done'); expect(job.result.summary).toMatch(/average/);
    expect(events.slice(start).some((e) => e.event === 'frame')).toBe(false); expect(at(engine.resultImage()!, 200, 150)).toBe(mainPx); // the main result and frame annotations are untouched
    const v = await engine.openView('alt'); expect(v.width).toBe(480); const info = engine.promoteAlt(job.result); expect(info.summary).toMatch(/average/); expect(at(engine.resultImage()!, 200, 150)).not.toBe(mainPx); await expect(engine.openView('alt')).rejects.toThrow();
    expect(main.job.state).toBe('done'); await engine.destroy();
  }, 240000);
});

describe('macro, phase 2', () => {
  it('halo suppression keeps the fused image inside the range of its sources without losing sharpness', async () => {
    const set = await makeMacro(tmp('m2'), 7, 560, 420); const { engine, events } = makeEngine();
    const off = await runStack(engine, events, 'macro', frames(set.files), (s) => { s.macro.haloClamp = false; }); const on = await runStack(engine, events, 'macro', frames(set.files));
    let hi = 0; for (const f of set.files) { const im = (await decodeImage(f)).img; for (let i = 0; i < im.data.length; i++) if (im.data[i] > hi) hi = im.data[i]; }
    let mOff = 0, mOn = 0; for (let i = 0; i < on.result!.data.length; i++) { mOff = Math.max(mOff, off.result!.data[i]); mOn = Math.max(mOn, on.result!.data[i]); }
    expect(mOn).toBeLessThanOrEqual(hi * 1.02 + 0.01); expect(mOff).toBeGreaterThanOrEqual(mOn); // pyramid fusion alone may overshoot; the clamp never does
    expect(psnr(on.result!, set.oracle, 30)).toBeGreaterThan(psnr(off.result!, set.oracle, 30) - 0.2); expect(sharpness(on.result!, 30)).toBeGreaterThan(sharpness(set.oracle, 30) * 0.9); expect(on.job.result!.summary).toMatch(/halo suppression/);
    await engine.destroy();
  }, 240000);
});

describe('frame assessment', () => {
  const mk = (i: number, q: Partial<FrameQuality>, meta: Partial<Frame['meta']> = {}): Frame => ({ id: 'f' + i, path: '/x/f' + i, name: `f${i}.nef`, kind: 'light', status: 'ready', flag: 'accepted', meta: { width: 6000, height: 4000, format: 'NEF', bytes: 1000 + i, digest: 'd' + i, ...meta } as Frame['meta'],
    quality: { stars: 200, fwhm: 3, background: 0.05, noise: 0.01, sharpness: 0.2, clipped: 0, eccentricity: 0.3, elongCoherence: 0.2, ...q } });
  const codes = (m: ReturnType<typeof assessFrames>, id: string) => m.get(id)!.issues.map((x) => `${x.code}:${x.severity}`);

  it('explains deep-sky problems in plain language and scores them', () => {
    const fr = [mk(0, {}), mk(1, {}), mk(2, { fwhm: 5.4 }), mk(3, { stars: 60, background: 0.07 }), mk(4, { eccentricity: 0.8, elongCoherence: 0.9 }), mk(5, { clipped: 0.2 }), mk(6, { background: 0.004 }), mk(7, { noise: 0.03 }), mk(8, {}), mk(9, { fwhm: 4.3 }), mk(10, {}, { bytes: 1000, digest: 'd0' })];
    const a = assessFrames(fr, 'deepsky');
    expect(codes(a, 'f0')).toEqual([]); expect(a.get('f0')!.score).toBe(100);
    expect(codes(a, 'f2')).toEqual(['blurred:reject']); expect(a.get('f2')!.issues[0].text).toMatch(/1\.8× wider/); expect(a.get('f2')!.score).toBeLessThanOrEqual(25);
    expect(codes(a, 'f9')).toEqual(['blurred:warn']); expect(a.get('f9')!.score).toBeLessThan(80); expect(a.get('f9')!.score).toBeGreaterThan(40);
    expect(codes(a, 'f3')).toEqual(['clouds:reject']); expect(a.get('f3')!.issues[0].text).toMatch(/70% fewer stars/);
    expect(codes(a, 'f4')).toEqual(['tracking:reject']); expect(codes(a, 'f5')).toEqual(['overexposed:warn']); expect(codes(a, 'f6')).toEqual(['underexposed:reject']); expect(codes(a, 'f7')).toEqual(['noisy:warn']);
    expect(codes(a, 'f10')).toEqual(['duplicate:reject']); expect(a.get('f10')!.issues[0].text).toBe('Duplicate of f0.nef');
  });
  it('star trails: stray light and cloud; consecutive near-identical exposures are not called duplicates', () => {
    const fr = Array.from({ length: 8 }, (_, i) => mk(i, {})); fr[3] = mk(3, { background: 0.4 }); fr[5] = mk(5, { stars: 40, background: 0.07 }); const a = assessFrames(fr, 'trails');
    expect(codes(a, 'f3')).toEqual(['straylight:reject']); expect(codes(a, 'f5')).toEqual(['clouds:reject']); expect(codes(a, 'f1')).toEqual([]); expect([...a.values()].filter((x) => x.issues.some((i) => i.code === 'duplicate')).length).toBe(0);
  });
  it('macro: a slice far less sharp than its neighbours is camera shake; end slices with little in focus are not', () => {
    const sh = [0.04, 0.14, 0.2, 0.22, 0.04, 0.21, 0.15, 0.05]; const fr = sh.map((s, i) => mk(i, { sharpness: s, stars: 0 })); const a = assessFrames(fr, 'macro');
    expect(codes(a, 'f4')).toEqual(['shake:reject']); expect(codes(a, 'f0')).toEqual([]); expect(codes(a, 'f7')).toEqual([]); expect(a.get('f3')!.score).toBe(100);
  });
  it('lens fogging is recognised as a trend over the sequence', () => {
    const fr = Array.from({ length: 12 }, (_, i) => mk(i, { stars: Math.round(220 - i * 9), fwhm: 3 + i * 0.07 })); const a = assessFrames(fr, 'deepsky');
    expect(codes(a, 'f11')).toContain('fog:warn'); expect(codes(a, 'f1')).toEqual([]);
  });
  it('measures real files: a blurred frame, a cloudy frame, trailed stars and a duplicated file are each found for the right reason', async () => {
    const set = await makeDeepSky(tmp('a2'), 9, 800, 600, 'fits', { blurFrame: 2, cloudFrame: 4, trailFrame: 6 }); const dup = join(set.dir, 'light_000 (copy).fits'); copyFileSync(set.files[0], dup);
    const { engine, events } = makeEngine(); const list = [...set.files, dup]; engine.addFrames(list.map((p, i) => ({ id: 'f' + i, path: p })));
    for (let i = 0; i < 600 && events.filter((e) => e.event === 'frame').length < list.length; i++) await new Promise((r) => setTimeout(r, 25));
    const by = new Map(events.filter((e) => e.event === 'frame').map((e) => [e.data.id, e.data.patch])); const fr: Frame[] = list.map((p, i) => ({ id: 'f' + i, path: p, name: p.split('/').pop()!, kind: 'light', status: 'ready', flag: 'accepted', ...by.get('f' + i) }));
    expect(fr.every((f) => f.meta?.digest?.length === 40 && f.meta?.bytes! > 1000)).toBe(true); const a = assessFrames(fr, 'deepsky');
    expect(codes(a, 'f2')).toContain('blurred:reject'); expect(codes(a, 'f4')).toContain('clouds:reject'); expect(codes(a, 'f6')).toContain('tracking:reject'); expect(codes(a, 'f9')).toEqual(['duplicate:reject']);
    for (const ok of ['f0', 'f1', 'f3', 'f5', 'f7', 'f8']) expect(codes(a, ok), ok).toEqual([]);
    await engine.destroy();
  }, 180000);
});
