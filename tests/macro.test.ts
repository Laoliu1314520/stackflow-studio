import { beforeAll, describe, expect, it } from 'vitest';
import { binPlane, luminance } from '../src/engine/image';
import { decodeImage } from '../src/engine/decode';
import { alignSimilarity } from '../src/engine/focus';
import { frames, makeEngine, psnr, runStack, sharpness, tmp } from './helpers';
import { makeMacro, type MacroSet } from './synth';

describe('macro focus stacking', () => {
  let set: MacroSet;
  beforeAll(async () => { set = await makeMacro(tmp('macro')); }, 180000);

  it('measures focus breathing (scale) and drift between neighbouring frames', async () => {
    const a = await decodeImage(set.files[2]), b = await decodeImage(set.files[3]);
    const r = alignSimilarity(luminance(a.img), luminance(b.img), set.w, set.h); expect(r.ok).toBe(true);
    const scale = Math.hypot(r.m[0], r.m[3]); expect(Math.abs(scale - set.scales[3] / set.scales[2])).toBeLessThan(0.0008);
    const cx = (set.w - 1) / 2, cy = (set.h - 1) / 2; const dx = r.m[0] * cx + r.m[1] * cy + r.m[2] - cx, dy = r.m[3] * cx + r.m[4] * cy + r.m[5] - cy; // centre moves by the per-frame drift (0.6, -0.4)
    expect(Math.abs(dx - 0.6)).toBeLessThan(0.15); expect(Math.abs(dy + 0.4)).toBeLessThan(0.15);
    // works on binned proxies too, as the pipeline uses them
    const pa = binPlane(luminance(a.img), set.w, set.h, 2), pb = binPlane(luminance(b.img), set.w, set.h, 2); expect(alignSimilarity(pa.data, pb.data, pa.w, pa.h).ok).toBe(true);
  }, 60000);

  for (const method of ['pyramid', 'weighted'] as const) {
    it(`${method} fusion is sharp everywhere and close to the all-in-focus best possible composite`, async () => {
      const { engine, events } = makeEngine(); const r = await runStack(engine, events, 'macro', frames(set.files), (s) => { s.macro.method = method; });
      expect(r.job.state).toBe('done'); expect(r.job.accepted).toBe(set.files.length);
      const singles = await Promise.all([0, 3, 7].map(async (i) => sharpness((await decodeImage(set.files[i])).img, 30))); const best = sharpness(set.oracle, 30), got = sharpness(r.result!, 30);
      expect(got).toBeGreaterThan(Math.max(...singles) * 1.5); // far sharper than any single frame
      // compared with the best composite that is physically possible from these frames
      expect(got).toBeGreaterThan(best * (method === 'pyramid' ? 0.9 : 0.85)); expect(got).toBeLessThan(best * 1.2); // sharp, and not over-sharpened
      expect(psnr(r.result!, set.oracle, 30)).toBeGreaterThan(method === 'pyramid' ? 31 : 30);
      // the breathing/drift leaves an unusable border, reported as a suggested crop
      const crop = r.events.find((e) => e.event === 'suggestCrop')?.data; expect(crop).toBeTruthy(); expect(crop.w).toBeLessThan(set.w); expect(crop.w).toBeGreaterThan(set.w * 0.9);
      await engine.destroy();
    }, 180000);
  }

  it('without alignment the result is visibly worse (alignment matters and is really applied)', async () => {
    const { engine, events } = makeEngine(); const on = await runStack(engine, events, 'macro', frames(set.files)); const a = psnr(on.result!, set.oracle, 30);
    const off = await runStack(engine, events, 'macro', frames(set.files), (s) => { s.macro.align = false; }); const b = psnr(off.result!, set.oracle, 30);
    expect(a).toBeGreaterThan(b + 2); await engine.destroy();
  }, 180000);
});
