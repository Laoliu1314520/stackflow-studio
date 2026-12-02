import { beforeAll, describe, expect, it } from 'vitest';
import { at, frames, makeEngine, psnr, runStack, tmp } from './helpers';
import { makeTrails, type TrailsSet } from './synth';

describe('star trails', () => {
  let set: TrailsSet;
  beforeAll(async () => { set = await makeTrails(tmp('trails')); }, 120000);

  it('lighten-blends all frames and matches the artifact-free ground truth after trail removal', async () => {
    const { engine, events } = makeEngine(); const r = await runStack(engine, events, 'trails', frames(set.files));
    expect(r.job.state).toBe('done'); expect(r.job.accepted).toBe(set.files.length); expect(r.result!.w).toBe(set.w);
    // two airplanes (one with a steady and a blinking light, one with a blinking light only) and one satellite, each in its own frame, nothing else
    expect(r.job.airplanes).toBe(2); expect(r.job.satellites).toBe(1);
    const withDet = [...r.patches.entries()].filter(([, p]) => p.detections?.length).map(([id, p]) => [id, p.detections!.map((d) => d.kind).join()]);
    expect(withDet).toEqual([[`light${set.planeFrame}`, 'airplane'], [`light${set.satFrame}`, 'satellite'], [`light${set.dashFrame}`, 'airplane']]);
    for (const t of [0.1, 0.33, 0.6, 0.9]) { const x = 60 + 360 * t, y = 60 + 340 * t; expect(Math.abs(at(r.result!, x, y, 0) - at(set.clean, x, y, 0)), `dash at ${t}`).toBeLessThan(0.03); }
    // the airplane path (y = 300 - 0.309 (x-20)) and satellite path are gone: pixels there match the clean stack
    for (const x of [100, 250, 400, 550]) { const y = 300 - ((x - 20) * 210) / 680; expect(Math.abs(at(r.result!, x, y, 0) - at(set.clean, x, y, 0))).toBeLessThan(0.03); }
    for (const t of [0.2, 0.5, 0.8]) { const x = 500 + 140 * t, y = 10 + 320 * t; expect(Math.abs(at(r.result!, x, y) - at(set.clean, x, y))).toBeLessThan(0.03); }
    expect(psnr(r.result!, set.clean)).toBeGreaterThan(38);
    await engine.destroy();
  }, 120000);

  it('keeps the trails when removal is switched off, and when a detection is disabled by the user', async () => {
    const { engine, events } = makeEngine();
    const off = await runStack(engine, events, 'trails', frames(set.files), (s) => { s.trails.removeStreaks = false; });
    expect(off.job.airplanes + off.job.satellites).toBe(0); expect(at(off.result!, 250, 300 - (230 * 210) / 680 + 6, 0)).toBeGreaterThan(0.3); // the steady light of the airplane is in the picture
    const fr = frames(set.files); fr[set.satFrame].detections = [{ id: `light${set.satFrame}:0`, kind: 'satellite', x0: 0, y0: 0, x1: 0, y1: 0, width: 1, strength: 1, enabled: false }];
    const kept = await runStack(engine, events, 'trails', fr);
    expect(at(kept.result!, 570, 170)).toBeGreaterThan(0.2); // satellite restored
    expect(Math.abs(at(kept.result!, 250, 300 - (230 * 210) / 680, 0) - at(set.clean, 250, 300 - (230 * 210) / 680, 0))).toBeLessThan(0.03); // airplane still removed
    await engine.destroy();
  }, 120000);

  it('honours hand-painted masks, comet mode and gap filling', async () => {
    const { engine, events } = makeEngine(); const fr = frames(set.files);
    // mask the lit window in every frame: it must disappear from the stack
    for (const f of fr) f.masks = [{ points: [set.w * 0.7, set.h * 0.93], radius: 16 }];
    const masked = await runStack(engine, events, 'trails', fr); expect(at(masked.result!, set.w * 0.7, set.h * 0.93)).toBeLessThan(0.02);
    const lighten = await runStack(engine, events, 'trails', frames(set.files));
    const comet = await runStack(engine, events, 'trails', frames(set.files), (s) => { s.trails.blend = 'comet'; s.trails.cometDecay = 0.8; });
    const gap = await runStack(engine, events, 'trails', frames(set.files), (s) => { s.trails.blend = 'gapfill'; });
    const mean = (im: typeof lighten.result) => { let s = 0; for (let i = 0; i < im!.data.length; i += 3) s += im!.data[i + 1]; return s / (im!.data.length / 3); };
    expect(mean(comet.result)).toBeLessThan(mean(lighten.result) * 0.98); // early trails have faded
    expect(mean(gap.result)).toBeGreaterThan(mean(lighten.result)); // trails are slightly wider, gaps closed
    await engine.destroy();
  }, 180000);

  it('reports unreadable frames and still finishes; cancelling stops cleanly', async () => {
    const { engine, events } = makeEngine(); const { writeFileSync } = await import('node:fs'); const { join } = await import('node:path'); const bad = join(set.dir, 'zz_broken.tif'); writeFileSync(bad, 'garbage');
    const r = await runStack(engine, events, 'trails', frames([...set.files.slice(0, 4), bad])); expect(r.job.state).toBe('done'); expect(r.job.rejected).toBe(1); expect(r.job.warnings.join(' ')).toMatch(/zz_broken/);
    const p = runStack(engine, events, 'trails', frames(set.files)); setTimeout(() => engine.cancel(), 30); const c = await p; expect(c.job.state).toBe('cancelled');
    const again = await runStack(engine, events, 'trails', frames(set.files.slice(0, 3))); expect(again.job.state).toBe('done');
    await engine.destroy();
  }, 120000);
});
