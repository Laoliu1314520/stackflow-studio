import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { assessFrames } from '../src/shared/assess';
import type { Detection, Frame } from '../src/shared/types';
import { makeTrails, makeDeepSky } from './synth';
import { at, frames, makeEngine, psnr, runStack, tmp } from './helpers';

const raw = join(process.cwd(), 'tests/fixtures/iss030e122639.NEF'); // 12 megapixels; a full decode takes several tenths of a second
/** Runs the scan and returns the frames with what it found. */
async function scan(engine: any, events: { event: string; data: any }[], fr: Frame[], key = 'k') {
  const start = events.length; const r = await engine.scanTrails({ frames: fr.map(({ id, path }) => ({ id, path })), sigma: 6, minLength: 0.03, key });
  const by = new Map<string, Partial<Frame>>(); for (const e of events.slice(start)) if (e.event === 'frame') by.set(e.data.id, { ...(by.get(e.data.id) ?? {}), ...e.data.patch });
  return { r, frames: fr.map((f) => ({ ...f, ...(by.get(f.id) ?? {}) })) as Frame[], progress: events.slice(start).filter((e) => e.event === 'scan').map((e) => e.data) };
}
const kinds = (fr: Frame[]) => fr.filter((f) => f.detections?.length).map((f) => [f.id, f.detections!.map((d) => d.kind).join()]);

describe('trail scan before stacking', () => {
  it('finds exactly the frames with an aircraft or a satellite, says which, and reports full-resolution positions', async () => {
    const set = await makeTrails(tmp('scan'), 14); const { engine, events } = makeEngine(); const s = await scan(engine, events, frames(set.files), 'key-1');
    expect(s.r).toEqual({ state: 'done', scanned: 14, withTrails: 3 }); expect(s.frames.every((f) => f.scanKey === 'key-1')).toBe(true);
    expect(kinds(s.frames)).toEqual([[`light${set.planeFrame}`, 'airplane'], [`light${set.satFrame}`, 'satellite'], [`light${set.dashFrame}`, 'airplane']]);
    const d = s.frames[set.planeFrame].detections![0]; const [l, r] = d.x0 < d.x1 ? [[d.x0, d.y0], [d.x1, d.y1]] : [[d.x1, d.y1], [d.x0, d.y0]]; // drawn from (20,300) to (700,90), second light 6 px lower
    expect(l[0]).toBeLessThan(40); expect(Math.abs(l[1] - 302)).toBeLessThan(12); expect(r[0]).toBeGreaterThan(680); expect(Math.abs(r[1] - 94)).toBeLessThan(12);
    expect(s.progress.length).toBe(14); expect(s.progress[13]).toEqual({ done: 14, total: 14, withTrails: 3 });
    await engine.destroy();
  }, 120000);

  it('still finds them under drifting cloud and a brightening sky, and raises no false alarm', async () => {
    const set = await makeTrails(tmp('scan-cloud'), 14, 720, 480, { clouds: true }); const { engine, events } = makeEngine(); const s = await scan(engine, events, frames(set.files));
    expect(kinds(s.frames)).toEqual([[`light${set.planeFrame}`, 'airplane'], [`light${set.satFrame}`, 'satellite'], [`light${set.dashFrame}`, 'airplane']]);
    const plain = await makeTrails(tmp('scan-cloud-plain'), 14, 720, 480, { clouds: true, plain: true }); const p = await scan(engine, events, frames(plain.files));
    expect(kinds(p.frames)).toEqual([]); expect(p.r.withTrails).toBe(0);
    await engine.destroy();
  }, 180000);

  it('stacking uses what the scan found: erasing the trails matches the artifact-free ground truth, and so does leaving the frames out', async () => {
    const set = await makeTrails(tmp('scan-stack'), 14); const { engine, events } = makeEngine(); const s = await scan(engine, events, frames(set.files));
    const erased = await runStack(engine, events, 'trails', s.frames, (x) => { x.trails.cleanBackground = false; x.trails.equalize = false; });
    expect(erased.job.state).toBe('done'); expect(erased.job.accepted).toBe(14); expect(erased.job.airplanes).toBe(2); expect(erased.job.satellites).toBe(1);
    for (const x of [100, 250, 400, 550]) { const y = 300 - ((x - 20) * 210) / 680; expect(Math.abs(at(erased.result!, x, y, 0) - at(set.clean, x, y, 0))).toBeLessThan(0.03); }
    for (const t of [0.2, 0.5, 0.8]) { const x = 500 + 140 * t, y = 10 + 320 * t; expect(Math.abs(at(erased.result!, x, y) - at(set.clean, x, y))).toBeLessThan(0.03); }
    expect(psnr(erased.result!, set.clean)).toBeGreaterThan(38);
    // the same frames with the three trail frames rejected, as the "Reject the exposure" choice does
    const a = assessFrames(s.frames.map((f) => ({ ...f, quality: { stars: 100, sharpness: 1 } })), 'trails', { trails: 'reject' });
    const kept = s.frames.map((f) => (a.get(f.id)?.issues.some((i) => i.severity === 'reject' && i.code === 'trail') ? { ...f, flag: 'rejected' as const } : f)); expect(kept.filter((f) => f.flag === 'rejected').map((f) => f.id)).toEqual([`light${set.planeFrame}`, `light${set.satFrame}`, `light${set.dashFrame}`]);
    const rejected = await runStack(engine, events, 'trails', kept, (x) => { x.trails.cleanBackground = false; x.trails.equalize = false; });
    expect(rejected.job.accepted).toBe(11); expect(rejected.job.airplanes + rejected.job.satellites).toBe(0);
    for (const x of [100, 250, 400, 550]) { const y = 300 - ((x - 20) * 210) / 680; expect(at(rejected.result!, x, y, 0)).toBeLessThan(at(set.clean, x, y, 0) + 0.03); }
    await engine.destroy();
  }, 180000);

  it('a newer scan replaces a running one, and a scan can be cancelled', async () => {
    const set = await makeTrails(tmp('scan-cancel'), 14); const { engine, events } = makeEngine(); const fr = frames(set.files).map(({ id, path }) => ({ id, path }));
    const first = engine.scanTrails({ frames: fr, sigma: 6, minLength: 0.03, key: 'a' }); const second = engine.scanTrails({ frames: fr, sigma: 6, minLength: 0.03, key: 'b' });
    expect((await first).state).toBe('cancelled'); expect((await second).state).toBe('done');
    const third = engine.scanTrails({ frames: fr, sigma: 6, minLength: 0.03, key: 'c' }); engine.cancelScan(); expect((await third).state).toBe('cancelled');
    expect(events.filter((e) => e.event === 'frame' && e.data.patch.scanKey === 'a').length).toBeLessThan(14);
    await engine.destroy();
  }, 120000);

  it('deep-sky frames: the satellite frames are flagged and no star is mistaken for a trail', async () => {
    const set = await makeDeepSky(tmp('scan-deep'), 10, 640, 480, 'tiff'); const { engine, events } = makeEngine(); const s = await scan(engine, events, frames(set.files));
    expect(s.frames.filter((f) => f.detections?.length).map((f) => Number(f.id.replace('light', '')))).toEqual(set.satFrames);
    await engine.destroy();
  }, 120000);
});

describe('what a trail means for a frame', () => {
  const det = (id: string, kind: Detection['kind'], enabled = true): Detection => ({ id, kind, x0: 0, y0: 0, x1: 100, y1: 100, width: 3, strength: 10, enabled });
  const fr = (i: number, detections?: Detection[]): Frame => ({ id: 'f' + i, path: `/x/${i}.nef`, name: `${i}.nef`, kind: 'light', status: 'ready', flag: 'accepted', quality: { stars: 200, fwhm: 3, background: 0.05, noise: 0.004, sharpness: 0.2 }, meta: { width: 100, height: 100, format: 'NEF', digest: 'd' + i } as Frame['meta'], detections });
  const set = [fr(0), fr(1, [det('a', 'airplane')]), fr(2), fr(3, [det('b', 'satellite'), det('c', 'satellite')]), fr(4, [det('d', 'airplane', false)]), fr(5, [det('e', 'airplane'), det('f', 'satellite')])];
  const issue = (m: ReturnType<typeof assessFrames>, id: string) => m.get(id)!.issues.find((i) => i.code === 'trail');
  it('reject: every frame with a trail is rejected, with the reason in words; a trail the user marked as kept does not count', () => {
    const m = assessFrames(set, 'trails', { trails: 'reject' });
    expect(issue(m, 'f1')).toEqual({ code: 'trail', severity: 'reject', text: 'Airplane trail' }); expect(issue(m, 'f3')!.text).toBe('2 satellite trails');
    expect(issue(m, 'f5')!.text).toBe('Airplane trail and satellite trail'); expect(m.get('f1')!.issues[0].code).toBe('trail');
    expect(issue(m, 'f0')).toBeUndefined(); expect(issue(m, 'f4')).toBeUndefined();
  });
  it('erase and flag: the frame stays accepted and says what happens to the trail; off: trails are not mentioned', () => {
    const e = assessFrames(set, 'trails', { trails: 'erase' }); expect(issue(e, 'f1')).toEqual({ code: 'trail', severity: 'warn', text: 'Airplane trail: erased from this frame when stacking' });
    const f = assessFrames(set, 'deepsky', { trails: 'flag' }); expect(issue(f, 'f3')!.severity).toBe('warn'); expect(issue(f, 'f3')!.text).toMatch(/removed by outlier rejection/);
    expect(issue(assessFrames(set, 'trails', { trails: 'off' }), 'f1')).toBeUndefined(); expect(issue(assessFrames(set, 'trails'), 'f1')).toBeUndefined();
  });
});

describe('memory and cancelling with camera RAW frames', () => {
  it.skipIf(!existsSync(raw))('a sequence of RAW frames does not grow memory from frame to frame', async () => {
    const { engine, events } = makeEngine({ workers: 2 }); const fr = frames(Array.from({ length: 12 }, () => raw)); const rss: number[] = []; let seen = 0;
    const timer = setInterval(() => { const done = events.filter((e) => e.event === 'job').pop()?.data.done ?? 0; if (done > seen) { seen = done; rss[done] = process.memoryUsage().rss; } }, 40);
    const r = await runStack(engine, events, 'trails', fr, (x) => { x.trails.removeStreaks = false; }); clearInterval(timer);
    expect(r.job.state).toBe('done'); expect(r.job.accepted).toBe(12);
    const early = rss[3] ?? rss[4], late = Math.max(...rss.slice(5).filter(Boolean)); expect(early).toBeGreaterThan(0);
    expect((late - early) / 2 ** 20, `resident memory after frame 3: ${(early / 2 ** 20).toFixed(0)} MB, highest later: ${(late / 2 ** 20).toFixed(0)} MB`).toBeLessThan(160); // up to 1.1.0 every RAW frame leaked its decoder heap: about 200 MB per frame for this file, 430 MB at 26 megapixels
    await engine.destroy();
  }, 300000);

  it.skipIf(!existsSync(raw))('Cancel stops a stack in the middle of RAW decodes at once, and the engine stacks again afterwards', async () => {
    const { engine, events } = makeEngine({ workers: 2 }); const fr = frames(Array.from({ length: 40 }, () => raw));
    const run = runStack(engine, events, 'trails', fr); await new Promise((r) => setTimeout(r, 1500)); // 40 frames take far longer than this: decodes are in progress
    const t0 = Date.now(); engine.cancel(); const r = await run; const ms = Date.now() - t0;
    expect(r.job.state).toBe('cancelled'); expect(ms, `cancel took ${ms} ms`).toBeLessThan(400);
    const set = await makeTrails(tmp('after-cancel'), 6); const again = await runStack(engine, events, 'trails', frames(set.files)); expect(again.job.state).toBe('done'); expect(again.job.accepted).toBe(6);
    await engine.destroy();
  }, 300000);
});
