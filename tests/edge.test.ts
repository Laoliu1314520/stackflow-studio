// The picture tools on awkward input: very small, odd-sized, grey, transparent, turned, very wide, all black, all white and 16-bit
// frames; frames that do not belong together; files that are damaged, empty or gone; a cancel; a failure while something is already
// saved under the same name. Every case writes real files and runs the engine on them.
import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { makeEngine, tmp } from './helpers';

function rng(seed: number) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/** A textured scene with a red ball that is further right in every frame. */
const scene = (W: number, H: number, k: number, ch = 3) => { const r = rng(3); const tex = new Float32Array(W * H); for (let i = 0; i < tex.length; i++) tex[i] = 60 + r() * 100; const o = Buffer.alloc(W * H * ch); const bx = Math.round((W * (k + 1)) / 7); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const ball = (x - bx) ** 2 + (y - H / 2) ** 2 <= (Math.min(W, H) / 8) ** 2; for (let c = 0; c < ch; c++) o[(y * W + x) * ch + c] = c === 3 ? (x < W / 2 ? 255 : 120) : ball ? (c === 0 ? 240 : 40) : tex[y * W + x]; } return sharp(o, { raw: { width: W, height: H, channels: ch as 3 | 4 } }); };
const four = (dir: string, tag: string, ext: string, make: (k: number) => ReturnType<typeof sharp>, n = 4) => Promise.all(Array.from({ length: n }, async (_v, k) => { const f = join(dir, `${tag}${k}.${ext}`); await make(k).toFile(f); return f; }));
type E = ReturnType<typeof makeEngine>['engine'];
const TOOLS: Record<string, (e: E, paths: string[], out: string) => Promise<{ state: string; width: number; height: number }>> = {
  'time slice': (e, paths, out) => e.timeSlice({ paths, slices: Math.min(4, paths.length), direction: 'right', out }), 'action sequence': (e, paths, out) => e.actionSequence({ paths, out }), 'super-resolution': (e, paths, out) => e.superRes({ paths, out }),
  'HDR merge': (e, paths, out) => e.hdrMerge({ paths, out }), 'long exposure': (e, paths, out) => e.smoothStack({ paths, out, clean: false }), 'clean scene': (e, paths, out) => e.smoothStack({ paths, out, clean: true }), 'last frame': (e, paths, out) => e.finalStill({ paths, gains: paths.map(() => 1), effect: 'grow', out }),
};

describe('the picture tools on awkward frames', () => {
  it('every tool makes a sound picture of the right size from tiny, odd-sized, grey, transparent, turned, very wide, black, white and 16-bit frames', async () => {
    const root = tmp('edge'); const { engine } = makeEngine(); const flat = (c: string) => () => sharp({ create: { width: 320, height: 200, channels: 3, background: c } });
    const sets: [string, string, (k: number) => ReturnType<typeof sharp>, number, number][] = [
      ['tiny', 'png', (k) => scene(24, 16, k).png(), 24, 16], ['small', 'png', (k) => scene(70, 50, k).png(), 70, 50], ['odd', 'jpg', (k) => scene(301, 201, k).jpeg(), 301, 201], ['grey', 'png', (k) => scene(320, 200, k).greyscale().png(), 320, 200],
      ['transparent', 'png', (k) => scene(320, 200, k, 4).png(), 320, 200], ['turned', 'jpg', (k) => scene(320, 200, k).withMetadata({ orientation: 6 }).jpeg(), 200, 320], ['wide', 'jpg', (k) => scene(1600, 90, k).jpeg(), 1600, 90],
      ['black', 'png', (k) => (void k, flat('#000')().png()), 320, 200], ['white', 'png', (k) => (void k, flat('#fff')().png()), 320, 200], ['deep', 'tif', (k) => scene(320, 200, k).toColourspace('rgb16').tiff(), 320, 200]];
    for (const [tag, ext, make, w, h] of sets) { const paths = await four(root, tag, ext, make);
      for (const [tool, run] of Object.entries(TOOLS)) { const out = join(root, `${tag}-${tool.replace(/\W/g, '')}.jpg`); const r = await run(engine, paths, out); const f = tool === 'super-resolution' ? 2 : 1; expect(r, `${tag}, ${tool}`).toMatchObject({ state: 'done', width: w * f, height: h * f });
        const m = await sharp(out).metadata(); expect([m.width, m.height], `${tag}, ${tool}`).toEqual([w * f, h * f]); const st = await sharp(out).stats(); for (const c of st.channels) expect(Number.isFinite(c.mean), `${tag}, ${tool}`).toBe(true);
        if (tag === 'black') expect(st.channels[0].mean, `${tag}, ${tool}`).toBeLessThan(2); if (tag === 'white') expect(st.channels[0].mean, `${tag}, ${tool}`).toBeGreaterThan(253); } }
    expect(readdirSync(root).filter((f) => f.endsWith('.part'))).toEqual([]); await engine.destroy();
  }, 300000);

  it('frames that do not belong together, and files that are damaged, empty or gone, are refused with the name of the file; too few frames are refused in words', async () => {
    const root = tmp('edge-bad'); const { engine } = makeEngine(); const good = await four(root, 'ok', 'jpg', (k) => scene(320, 200, k).jpeg(), 3); const other = join(root, 'other size.jpg'); await scene(300, 200, 2).jpeg().toFile(other);
    const broken = join(root, 'broken.jpg'); writeFileSync(broken, Buffer.from('this is not a picture at all, just some text pretending')); const empty = join(root, 'empty.jpg'); writeFileSync(empty, Buffer.alloc(0)); const gone = join(root, 'gone.jpg');
    for (const [tool, run] of Object.entries(TOOLS)) { const out = join(root, tool.replace(/\W/g, '') + '.jpg'); writeFileSync(out, 'what was here before'); const keep = () => { expect(readFileSync(out, 'utf8'), tool).toBe('what was here before'); expect(readdirSync(root).filter((f) => f.endsWith('.part')), tool).toEqual([]); };
      await expect(run(engine, [good[0], good[1], other, good[2]], out), tool).rejects.toThrow(/not all the same size \(other size\.jpg is 300 × 200/); keep();
      await expect(run(engine, [good[0], good[1], broken, good[2]], out), tool).rejects.toThrow(/broken\.jpg could not be read: it is damaged, empty, or not a picture/); keep();
      await expect(run(engine, [good[0], empty, good[1], good[2]], out), tool).rejects.toThrow(/empty\.jpg could not be read/); keep();
      await expect(run(engine, [good[0], good[1], gone, good[2]], out), tool).rejects.toThrow(/gone\.jpg is no longer where it was/); keep(); }
    await expect(engine.timeSlice({ paths: [good[0]], slices: 2, direction: 'right', out: join(root, 'x.jpg') })).rejects.toThrow('at least two frames'); await expect(engine.actionSequence({ paths: good.slice(0, 2), out: join(root, 'x.jpg') })).rejects.toThrow('at least three frames');
    await expect(engine.superRes({ paths: [good[0]], out: join(root, 'x.jpg') })).rejects.toThrow('at least two frames'); await expect(engine.hdrMerge({ paths: [good[0]], out: join(root, 'x.jpg') })).rejects.toThrow('at least two exposures'); await expect(engine.smoothStack({ paths: [good[0]], out: join(root, 'x.jpg'), clean: true })).rejects.toThrow('at least two frames');
    await expect(engine.finalStill({ paths: [], gains: [], effect: 'none', out: join(root, 'x.jpg') })).rejects.toThrow('no frames'); expect(existsSync(join(root, 'x.jpg'))).toBe(false); await engine.destroy();
  }, 300000);

  it('Cancel means no file: a picture already saved under that name stays as it was, nothing half-written is left, and the tool works again afterwards', async () => {
    const root = tmp('edge-cancel'); const { engine } = makeEngine(); const paths = await four(root, 'c', 'jpg', (k) => scene(640, 400, k).jpeg(), 6);
    for (const [tool, run] of Object.entries(TOOLS)) { const out = join(root, tool.replace(/\W/g, '') + '.jpg'); writeFileSync(out, 'what was here before');
      for (const after of [0, 15, 60]) { const p = run(engine, paths, out); if (after) await new Promise((r) => setTimeout(r, after)); engine.cancelMake(); const r = await p; if (r.state === 'cancelled') expect(readFileSync(out, 'utf8'), `${tool}, cancelled after ${after} ms`).toBe('what was here before'); else writeFileSync(out, 'what was here before'); /* it finished before the cancel arrived */ }
      expect(readdirSync(root).filter((f) => f.endsWith('.part')), tool).toEqual([]); expect((await run(engine, paths, out)).state, tool).toBe('done'); expect((await sharp(out).metadata()).width, tool).toBeGreaterThan(0); }
    // starting a second picture while the first is being made: the first gives way, the second is made
    const a = engine.smoothStack({ paths, out: join(root, 'first.jpg'), clean: false }), b = engine.hdrMerge({ paths, out: join(root, 'second.jpg') }); expect((await a).state).toBe('cancelled'); expect((await b).state).toBe('done'); expect(existsSync(join(root, 'first.jpg'))).toBe(false); expect(existsSync(join(root, 'second.jpg'))).toBe(true);
    await engine.destroy();
  }, 300000);
});

describe('super-resolution when something moves', () => {
  it('a ball that crosses the scene during the burst is not laid over itself: it stays where the first frame has it, the other places show the background, and the still part gains detail as before', async () => {
    const W = 960, H = 640, w = W / 2, h = H / 2; const r = rng(8); const truth = new Float32Array((W + 8) * (H + 8)); for (let i = 0; i < truth.length; i++) truth[i] = 90; for (let k = 0; k < 260; k++) { const x0 = Math.floor(r() * W), y0 = Math.floor(r() * H), bw = 3 + Math.floor(r() * 50), bh = 3 + Math.floor(r() * 40), v = 40 + r() * 170; for (let y = y0; y < Math.min(H + 8, y0 + bh); y++) for (let x = x0; x < Math.min(W + 8, x0 + bw); x++) truth[y * (W + 8) + x] = v; }
    const dir = tmp('sr-ghost'); mkdirSync(dir, { recursive: true }); const offs = [[0, 0], [1, 0], [0, 1], [1, 1], [3, 2], [2, 3]]; const ballX = [60, 130, 200, 270, 340, 410]; const files: string[] = [];
    for (let k = 0; k < offs.length; k++) { const [ox, oy] = offs[k]; const f = new Uint8Array(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const ball = (x - ballX[k]) ** 2 + (y - 160) ** 2 <= 18 * 18; let s = 0; for (let yy = 0; yy < 2; yy++) for (let xx = 0; xx < 2; xx++) s += truth[(2 * y + yy + oy) * (W + 8) + 2 * x + xx + ox]; const v = s / 4; f[(y * w + x) * 3] = ball ? 250 : v; f[(y * w + x) * 3 + 1] = ball ? 30 : v; f[(y * w + x) * 3 + 2] = ball ? 30 : v; } const out = join(dir, `g${k}.png`); await sharp(Buffer.from(f), { raw: { width: w, height: h, channels: 3 } }).png().toFile(out); files.push(out); }
    const { engine } = makeEngine(); const out = join(dir, 'merged.png'); const res = await engine.superRes({ paths: files, out }); expect(res).toMatchObject({ state: 'done', width: W, height: H, used: 6, skipped: 0 }); expect(res.ghost).toBeGreaterThan(0.005); expect(res.frames!.every((f) => f.used)).toBe(true);
    const d = new Uint8Array(await sharp(out).raw().toBuffer()); const at = (x: number, y: number) => [d[(2 * y * W + 2 * x) * 3], d[(2 * y * W + 2 * x) * 3 + 1]];
    expect(at(ballX[0], 160)[0]).toBeGreaterThan(220); expect(at(ballX[0], 160)[1]).toBeLessThan(70); // the ball of the first frame is there, whole
    for (const x of ballX.slice(1)) { const [red, green] = at(x, 160); expect(Math.abs(red - green), `no trace of the ball at ${x}: ${red}, ${green}`).toBeLessThan(25); } // and nowhere else: red and green agree, as in the grey scene
    // away from the ball the fine grid is still filled from all frames
    expect(res.filled).toBeGreaterThan(0.9); await engine.destroy();
  }, 180000);
});
