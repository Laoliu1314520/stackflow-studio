import { beforeAll, describe, expect, it } from 'vitest';
import { luminance, robustStats, type Img } from '../src/engine/image';
import { detectStars, registerStars } from '../src/engine/stars';
import { decodeImage } from '../src/engine/decode';
import { at, frames, makeEngine, runStack, tmp } from './helpers';
import { makeDeepSky, type DeepSet } from './synth';

const bgNoise = (im: Img) => { const vals: number[] = []; for (let y = 20; y < 120; y++) for (let x = 20; x < 120; x++) vals.push(im.data[(y * im.w + x) * im.c + 1]); return robustStats(vals).sigma; };

describe('deep sky', () => {
  let set: DeepSet;
  /** A point given in the pixel coordinates of frame f, expressed in reference-frame coordinates. */
  const toRef = (f: number, x: number, y: number): [number, number] => { const t = set.transforms[f], cx = (set.w - 1) / 2, cy = (set.h - 1) / 2, c = Math.cos(t.rot), s = Math.sin(t.rot); const ux = x - cx - t.dx, uy = y - cy - t.dy; return [c * ux + s * uy + cx, -s * ux + c * uy + cy]; };
  // points on the two satellite trails (frame coordinates) and the direction across each trail
  const trailPts = (): { p: [number, number]; q: [number, number] }[] => { const out: { p: [number, number]; q: [number, number] }[] = [];
    for (const t of [0.3, 0.5, 0.7]) { const a = toRef(set.satFrames[0], 40 + 720 * t, 80 + 340 * t); out.push({ p: a, q: [a[0] + 8, a[1] - 8] }); const b = toRef(set.satFrames[1], 100 + 520 * t, 560 - 530 * t); out.push({ p: b, q: [b[0] + 8, b[1] + 8] }); } return out; };
  const trailContrast = (im: Img): number => { let s = 0; const pts = trailPts(); for (const { p, q } of pts) s += at(im, p[0], p[1]) - at(im, q[0], q[1]); return s / pts.length; };
  beforeAll(async () => { set = await makeDeepSky(tmp('deep')); }, 120000);

  it('finds stars and recovers the known shift and rotation of every frame to sub-pixel accuracy', async () => {
    const ref = await decodeImage(set.files[0]); const rs = detectStars(luminance(ref.img), set.w, set.h, { sigma: 5, max: 200 }); expect(rs.stars.length).toBeGreaterThan(60);
    const cx = (set.w - 1) / 2, cy = (set.h - 1) / 2;
    for (let f = 1; f < set.files.length; f++) {
      const t = await decodeImage(set.files[f]); const ts = detectStars(luminance(t.img), set.w, set.h, { sigma: 5, max: 200 }); const r = registerStars(rs.stars, ts.stars, { model: 'similarity' });
      expect(r, `frame ${f}`).not.toBeNull(); expect(r!.inliers).toBeGreaterThan(30); expect(r!.rms).toBeLessThan(0.5);
      const tr = set.transforms[f]; const ex = [cx + tr.dx, cy + tr.dy]; const got = [r!.m[0] * cx + r!.m[1] * cy + r!.m[2], r!.m[3] * cx + r!.m[4] * cy + r!.m[5]];
      expect(Math.hypot(got[0] - ex[0], got[1] - ex[1])).toBeLessThan(0.25); expect(Math.abs(Math.atan2(r!.m[3], r!.m[0]) - tr.rot)).toBeLessThan(0.0006);
    }
  }, 120000);

  it('averaging aligns the frames, reduces noise as 1/sqrt(N), and keeps the satellite trails', async () => {
    const { engine, events } = makeEngine(); const r = await runStack(engine, events, 'deepsky', frames(set.files), (s) => { s.deepsky.method = 'average'; s.deepsky.normalize = false; });
    expect(r.job.state).toBe('done'); expect(r.job.accepted).toBe(10);
    const single = await decodeImage(set.files[0]); const n1 = bgNoise(single.img), nN = bgNoise(r.result!); expect(nN).toBeLessThan((n1 / Math.sqrt(10)) * 1.35); expect(nN).toBeGreaterThan((n1 / Math.sqrt(10)) * 0.6);
    // a satellite at (400, 250) on the first trail contributes amp/N to a plain average
    expect(trailContrast(r.result!)).toBeGreaterThan(0.012);
    await engine.destroy();
  }, 120000);

  it('trimmed average and kappa-sigma remove the satellite trails; kappa-sigma also reports them per frame', async () => {
    const { engine, events } = makeEngine();
    for (const method of ['trimmed', 'sigma'] as const) {
      const r = await runStack(engine, events, 'deepsky', frames(set.files), (s) => { s.deepsky.method = method; });
      expect(r.job.state).toBe('done');
      expect(Math.abs(trailContrast(r.result!)), method).toBeLessThan(0.003);
      if (method === 'sigma') {
        const det = [...r.patches.entries()].filter(([, p]) => p.detections?.length).map(([id]) => id).sort(); expect(det).toEqual(set.satFrames.map((f) => f === 0 ? 'light0' : `light${f}`).sort());
        expect(r.job.airplanes + r.job.satellites).toBe(2); expect(r.job.stageIndex).toBe(2);
        const single = await decodeImage(set.files[0]); expect(bgNoise(r.result!)).toBeLessThan((bgNoise(single.img) / Math.sqrt(10)) * 1.4);
      }
    }
    await engine.destroy();
  }, 240000);

  it('reports only the real trails when coverage is thin at the borders and calibration frames are used', async () => {
    const big = await makeDeepSky(tmp('deep8'), 8, 1000, 750); const { engine, events } = makeEngine();
    for (const calib of [false, true]) { const fr = calib ? [...frames(big.files), ...frames(big.darks, 'dark'), ...frames(big.flats, 'flat')] : frames(big.files);
      const r = await runStack(engine, events, 'deepsky', fr, (s) => { s.deepsky.method = 'sigma'; }); const det = [...r.patches.entries()].filter(([, p]) => p.detections?.length).map(([id, p]) => `${id}:${p.detections!.length}`).sort();
      expect(det, `calibrated: ${calib}`).toEqual(big.satFrames.map((f) => `light${f}:1`).sort()); }
    await engine.destroy();
  }, 300000);

  it('dark and flat calibration remove hot pixels and vignetting', async () => {
    const { engine, events } = makeEngine(); const fr = [...frames(set.files), ...frames(set.darks, 'dark'), ...frames(set.flats, 'flat')];
    const cal = await runStack(engine, events, 'deepsky', fr, (s) => { s.deepsky.method = 'average'; s.deepsky.normalize = false; }); expect(cal.job.state).toBe('done'); expect(cal.job.stageIndex).toBe(3);
    const raw = await runStack(engine, events, 'deepsky', frames(set.files), (s) => { s.deepsky.method = 'average'; s.deepsky.normalize = false; });
    const corner = (im: Img) => robustStats(Array.from({ length: 400 }, (_, i) => at(im, 12 + (i % 20), 12 + Math.floor(i / 20)))).median; const centre = (im: Img) => robustStats(Array.from({ length: 400 }, (_, i) => at(im, 150 + (i % 20), 290 + Math.floor(i / 20)))).median;
    expect(corner(raw.result!) / centre(raw.result!)).toBeLessThan(0.8); // vignetted without flats
    expect(Math.abs(corner(cal.result!) / centre(cal.result!) - 1)).toBeLessThan(0.06); // flat field restores an even background (0.05 everywhere)
    expect(Math.abs(centre(cal.result!) - 0.05)).toBeLessThan(0.006);
    await engine.destroy();
  }, 240000);

  it('rejects frames that cannot be aligned and explains why', async () => {
    const { engine, events } = makeEngine(); const { join } = await import('node:path'); const { writeFits } = await import('../src/engine/fits'); const { blank, rng, addNoise } = await import('./synth');
    const empty = blank(set.w, set.h, 0.05); addNoise(empty, 0.01, rng(5)); const p = join(set.dir, 'zz_clouds.fits'); await writeFits(p, empty);
    const r = await runStack(engine, events, 'deepsky', frames([...set.files.slice(0, 5), p])); expect(r.job.state).toBe('done'); expect(r.job.rejected).toBe(1); expect(r.patches.get('light5')?.autoReason).toMatch(/aligned/);
    const two = await runStack(engine, events, 'deepsky', frames([p, set.files[0]])); expect(two.job.state).toBe('error'); expect(two.job.error).toMatch(/stars/);
    await engine.destroy();
  }, 120000);
});
