import { describe, expect, it } from 'vitest';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { decodeImage } from '../src/engine/decode';
import { applyAdjust, adjustParams, autoStretch, mtf, stretchToMtf } from '../src/shared/adjust';
import { defaultAdjustments, type Project } from '../src/shared/types';
import { defaultSettings } from '../src/shared/types';
import { at, frames, makeEngine, runStack, tmp, WORKER } from './helpers';
import { makeDeepSky, makeMacro, makeTrails } from './synth';

describe('engine services', () => {
  it('worker threads give the same pixels as the single-threaded path, for all three engines', async () => {
    expect(existsSync(WORKER), 'run "npm run build" first').toBe(true);
    const t = await makeTrails(tmp('t'), 8, 480, 320), d = await makeDeepSky(tmp('d'), 6, 480, 360), m = await makeMacro(tmp('m'), 5, 400, 300);
    const a = makeEngine(), b = makeEngine({ workers: 3 });
    for (const [mode, files] of [['trails', t.files], ['deepsky', d.files], ['macro', m.files]] as const) {
      const ra = await runStack(a.engine, a.events, mode, frames(files), (s) => { s.deepsky.method = 'sigma'; }), rb = await runStack(b.engine, b.events, mode, frames(files), (s) => { s.deepsky.method = 'sigma'; });
      expect(rb.job.state, mode).toBe('done'); expect(rb.result!.w).toBe(ra.result!.w); let worst = 0; for (let i = 0; i < ra.result!.data.length; i++) worst = Math.max(worst, Math.abs(ra.result!.data[i] - rb.result!.data[i]));
      expect(worst, mode).toBeLessThan(1e-6); expect(rb.job.fraction).toBe(1); expect(rb.job.airplanes + rb.job.satellites).toBe(ra.job.airplanes + ra.job.satellites);
    }
    await a.engine.destroy(); await b.engine.destroy();
  }, 300000);

  it('reports measured progress: monotonic fraction, real frame counts, an ETA once throughput is known, previews', async () => {
    const t = await makeTrails(tmp('p'), 10, 480, 320); const { engine, events } = makeEngine({ workers: 2 }); const r = await runStack(engine, events, 'trails', frames(t.files));
    const jobs = r.events.filter((e) => e.event === 'job').map((e) => e.data); let last = -1; for (const j of jobs) { expect(j.fraction).toBeGreaterThanOrEqual(last); last = j.fraction; }
    expect(jobs.some((j) => j.fraction > 0 && j.fraction < 1)).toBe(true); expect(jobs.some((j) => typeof j.eta === 'number' && j.eta > 0)).toBe(true);
    expect(jobs[jobs.length - 1].done).toBe(10); expect(jobs[jobs.length - 1].total).toBe(10); expect(r.job.result?.frames).toBe(10); expect(r.job.result?.median.length).toBe(3);
    await engine.destroy();
  }, 120000);

  it('analyses imported frames: thumbnail on disk, metadata, star count and sharpness; bad files become errors', async () => {
    const d = await makeDeepSky(tmp('a'), 3, 640, 480); const { writeFileSync } = await import('node:fs'); const bad = join(d.dir, 'bad.jpg'); writeFileSync(bad, 'nope');
    const { engine, events } = makeEngine({ workers: 2 }); engine.addFrames([...d.files.map((p, i) => ({ id: 'f' + i, path: p })), { id: 'bad', path: bad }, { id: 'gone', path: join(d.dir, 'missing.tif') }]);
    for (let i = 0; i < 400 && events.filter((e) => e.event === 'frame').length < 5; i++) await new Promise((r) => setTimeout(r, 25));
    const by = new Map(events.filter((e) => e.event === 'frame').map((e) => [e.data.id, e.data.patch]));
    for (const id of ['f0', 'f1', 'f2']) { const p = by.get(id); expect(p.status).toBe('ready'); expect(p.meta.width).toBe(640); expect(p.meta.format).toBe('FITS'); expect(p.quality.stars).toBeGreaterThan(40); expect(p.quality.fwhm).toBeGreaterThan(2); expect(p.quality.fwhm).toBeLessThan(6); expect(statSync(p.thumb).size).toBeGreaterThan(2000); const tm = await sharp(p.thumb).metadata(); expect(Math.max(tm.width!, tm.height!)).toBeLessThanOrEqual(360); }
    expect(by.get('bad').status).toBe('error'); expect(by.get('gone').error).toMatch(/not found/i);
    await engine.destroy();
  }, 120000);

  it('serves viewer tiles and proxies, applies and undoes retouching, exports every format, and saves/reopens projects', async () => {
    const t = await makeTrails(tmp('v'), 5, 700, 520); const { engine, events } = makeEngine(); const fr = frames(t.files); const r = await runStack(engine, events, 'trails', fr); const res = r.result!;
    const info = await engine.openView('result'); expect(info.width).toBe(700); expect(info.levels).toBe(2); expect(info.tile).toBe(512);
    const tile = await engine.tile('result', 0, 1, 1); expect(tile.width).toBe(700 - 512); expect(tile.height).toBe(520 - 512); expect(tile.data.byteLength).toBe(188 * 8 * 8);
    const l1 = await engine.tile('result', 1, 0, 0); expect(l1.width).toBe(350); const px = await engine.proxy('result', 256); expect(Math.max(px.width, px.height)).toBeLessThanOrEqual(256);
    const fv = await engine.openView('frame:light0', t.files[0]); expect(fv.width).toBe(700);
    // retouch: heal the lit window, then undo by sending an empty stroke list
    const wx = 700 * 0.7, wy = 520 * 0.93; const before = at(res, wx, wy); expect(before).toBeGreaterThan(0.3);
    const rt = engine.setRetouch([{ tool: 'heal', points: [wx, wy], radius: 14, dx: 0, dy: 0 }]); expect(at(engine.resultImage()!, wx, wy)).toBeLessThan(0.05); expect(Math.hypot(rt.strokes[0].dx, rt.strokes[0].dy)).toBeGreaterThan(10);
    engine.setRetouch([{ tool: 'clone', points: [100, 100, 140, 100], radius: 8, dx: 30, dy: 40 }]); expect(at(engine.resultImage()!, 120, 100)).toBeCloseTo(at(res, 150, 140), 5);
    engine.setRetouch([]); expect(at(engine.resultImage()!, wx, wy)).toBe(before);
    // export
    const dir = tmp('x'); const adj = { ...defaultAdjustments(), exposure: 0.5, contrast: 0.2 }; const crop = { x: 100, y: 50, w: 400, h: 300 };
    for (const [format, ext] of [['tiff16', 'tif'], ['tiff32', 'tif'], ['png16', 'png'], ['jpeg', 'jpg'], ['fits', 'fits']] as const) {
      const p = join(dir, `out_${format}.${ext}`); const o = await engine.exportImage({ path: p, format, quality: 92, applyAdjustments: true, applyCrop: true }, adj, crop); expect(o.width).toBe(400); expect(o.height).toBe(300); expect(o.bytes).toBeGreaterThan(1000);
      const back = await decodeImage(p); expect(back.img.w).toBe(400); expect(back.meta.bitDepth).toBe(format === 'jpeg' ? 8 : format === 'tiff16' || format === 'png16' ? 16 : 32);
      if (format === 'tiff32' || format === 'fits') expect(at(back.img, 10, 10)).toBeCloseTo(at(res, 110, 60), 6); // linear master: untouched stack values
      if (format === 'tiff16') { const exp = [0, 0, 0]; const s = (110 + 60 * 700) * 3; applyAdjust(res.data[s], res.data[s + 1], res.data[s + 2], adjustParams(adj), exp); const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); expect(at(back.img, 10, 10)).toBeCloseTo(lin(exp[1]), 3); }
    }
    await expect(engine.exportImage({ path: join(dir, 'no', 'such', 'dir', 'x.tif'), format: 'tiff16', quality: 90, applyAdjustments: false, applyCrop: false }, adj, null)).rejects.toThrow();
    // project round trip, including the stacked image and retouch strokes
    const strokes = engine.setRetouch([{ tool: 'heal', points: [wx, wy], radius: 14, dx: 0, dy: 0 }]).strokes;
    const project: Project = { version: 1, id: 'p1', name: 'Test', mode: 'trails', experience: 'pro', frames: fr, settings: defaultSettings(), adjustments: adj, crop, retouch: strokes, result: r.job.result!, createdAt: 1, updatedAt: 1 };
    const pp = join(dir, 'test.sfproj'); await engine.saveProject(pp, project); expect(statSync(pp + '.data').size).toBe(16 + 700 * 520 * 3 * 4);
    const fresh = makeEngine(); const loaded = await fresh.engine.loadProject(pp); expect(loaded.resultLoaded).toBe(true); expect(loaded.project.frames.length).toBe(5); expect(loaded.project.adjustments.exposure).toBe(0.5); expect(loaded.project.crop).toEqual(crop);
    const again = fresh.engine.resultImage()!; expect(at(again, 300, 200)).toBe(at(res, 300, 200)); expect(at(again, wx, wy)).toBeLessThan(0.05); // retouch re-applied
    // a damaged data file is reported, not fatal; a non-project file is refused
    const { truncateSync, writeFileSync } = await import('node:fs'); truncateSync(pp + '.data', 1000); const dmg = await makeEngine().engine.loadProject(pp); expect(dmg.resultLoaded).toBe(false); expect(dmg.warning).toMatch(/could not be restored/); expect(dmg.project.result).toBeNull();
    const junk = join(dir, 'junk.sfproj'); writeFileSync(junk, '{"hello":1}'); await expect(makeEngine().engine.loadProject(junk)).rejects.toThrow(/not a StackFlow/);
    await engine.destroy();
  }, 240000);

  it('adjustment maths: identity defaults, monotonic stretch, auto-stretch lifts a dark sky background', () => {
    const out = [0, 0, 0]; applyAdjust(0.18, 0.18, 0.18, adjustParams(defaultAdjustments()), out); expect(out[0]).toBeCloseTo(0.4614, 3); // plain sRGB encoding of 18% grey
    let prev = -1; for (let x = 0; x <= 1.0001; x += 0.05) { const v = mtf(x, stretchToMtf(0.6)); expect(v).toBeGreaterThanOrEqual(prev); prev = v; } expect(mtf(0, 0.1)).toBe(0); expect(mtf(1, 0.1)).toBe(1);
    const a = autoStretch([0.01, 0.01, 0.01], [0.001, 0.001, 0.001]); expect(a.blacks).toBeGreaterThan(0.004); expect(a.blacks).toBeLessThan(0.01); expect(a.stretch).toBeGreaterThan(0.3);
    const o2 = [0, 0, 0]; applyAdjust(0.01, 0.01, 0.01, adjustParams({ ...defaultAdjustments(), ...a }), o2); expect(o2[0]).toBeGreaterThan(0.2); expect(o2[0]).toBeLessThan(0.45);
  });
});
