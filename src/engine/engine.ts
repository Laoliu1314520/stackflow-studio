// The engine: frame analysis queue, stacking jobs with measured progress, the tile server for the viewer,
// retouching, export and project files. It is UI-agnostic; host.ts exposes it over a message port.
import { usageLimits, type Usage } from '../shared/types';
import { createHash } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync, statSync } from 'node:fs';
import { mkdir, open, readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { join, basename } from 'node:path';
import type { Adjustments, BackgroundSettings, Detection, ExportOptions, Frame, FrameKind, JobProgress, Mode, Project, Rect, ResultInfo, RetouchStroke, StackSettings, SysInfo, SysStats, ViewInfo } from '../shared/types';
import { fitBackground, removeBackground } from './background';
import sharp from 'sharp';
import { adjustParams, applyAdjust, autoStretch, mtf, stretchToMtf } from '../shared/adjust';
import { encodeSrgbInPlace, watchStream, writeExport } from './exporter';
import { stackMacro } from './focus';
import { allocImg, binImg, encodeLut, luminance, noiseEstimate, robustStats, sharedF32, toHalf, type Img } from './image';
import { CancelError, stackDeepSky, stackTrails, type FrameRef, type JobCtx, type StackOutput } from './pipelines';
import { kindOf } from './decode';
import { confirmTrails, type Candidate } from './streaks';
import { Pool, type PoolApi } from './pool';
import { applyStroke } from './retouch';
import type { AnalyzeResult, DecodeResult, PhotoResult, ScanProxy } from './tasks';
import { subjectMasks } from './action';
import { estimateShift, partsBetter, prepLuma, shiftRgb8, soften8 } from './shift';

export interface EngineOptions { cacheDir: string; workerFile?: string; threads?: number; memoryGb?: number; usage?: Usage; emit: (event: string, data: any, transfer?: ArrayBuffer[]) => void }
export interface StackRequest { jobId: string; mode: Mode; frames: (Pick<Frame, 'id' | 'path' | 'name' | 'kind' | 'flag' | 'masks' | 'detections'> & Partial<Pick<Frame, 'scanKey' | 'meta'>>)[]; settings: StackSettings; referenceId?: string;
  /** 'alt' stacks into a second slot for comparing methods; the main result and the frame annotations are left alone. */
  slot?: 'main' | 'alt' }

const TILE = 512;
interface View { img: Img; levels: Img[]; version: number }

export class Engine {
  readonly pool: Pool; readonly threads: number; memBytes: number;
  private emit: EngineOptions['emit']; private cacheDir: string;
  private views = new Map<string, View>(); private frameViewOrder: string[] = []; private version = 1;
  private base: Img | null = null; private flat: Img | null = null; private result: Img | null = null; private resultInfo: ResultInfo | null = null; private strokes: RetouchStroke[] = []; private background: BackgroundSettings = { enabled: false, degree: 2 };
  private alt: Img | null = null;
  private cancelFlag = false; private jobRunning = false;
  private analyzeQueue: { id: string; path: string }[] = []; private analyzing = 0; private removed = new Set<string>();
  private statsTimer: NodeJS.Timeout | null = null; private lastCpu = os.cpus(); private smi: ChildProcess | null = null; private gpu: SysStats['gpu'];

  constructor(o: EngineOptions) {
    this.emit = o.emit; this.cacheDir = o.cacheDir;
    const cores = os.availableParallelism?.() ?? os.cpus().length;
    // Automatic: one core is left for the interface, and no more than 16 workers. The band kernels are limited by memory speed well before
    // that, and every worker costs memory of its own.
    const auto = usageLimits(o.usage, cores, os.totalmem() / 2 ** 30);
    this.threads = Math.max(1, o.threads && o.threads > 0 ? Math.min(o.threads, cores) : auto.threads);
    this.memBytes = (o.memoryGb && o.memoryGb > 0 ? o.memoryGb : auto.memoryGb) * 2 ** 30;
    this.pool = new Pool(this.threads, o.workerFile); this.pool.setRawSlots(Math.min(4, this.threads));
  }

  sysInfo(): SysInfo {
    return { cpuModel: os.cpus()[0]?.model?.trim() ?? 'CPU', threads: this.threads, ramTotal: os.totalmem(), platform: `${os.type()} ${os.release()}`, gpus: this.gpu ? [{ name: this.gpu.name, vramTotal: this.gpu.vramTotal }] : [],
      compute: { device: 'cpu', threads: this.threads, gpuCompute: false, gpuNote: 'Stacking runs on the CPU across worker threads in this version. The GPU renders the viewer; GPU-accelerated stacking is not implemented yet.' } };
  }

  // ---- system statistics ---------------------------------------------------------------------
  startStats(): void {
    if (this.statsTimer) return;
    this.statsTimer = setInterval(() => {
      const now = os.cpus(); let idle = 0, total = 0;
      for (let i = 0; i < now.length; i++) { const a = this.lastCpu[i]?.times, b = now[i].times; if (!a) continue; const t = (k: keyof typeof b) => b[k] - a[k]; const sum = t('user') + t('nice') + t('sys') + t('idle') + t('irq'); idle += t('idle'); total += sum; }
      this.lastCpu = now;
      const s: SysStats = { cpu: total > 0 ? 1 - idle / total : 0, ramUsed: os.totalmem() - os.freemem(), ramTotal: os.totalmem(), ramFree: os.freemem(), engineRss: process.memoryUsage().rss, gpu: this.gpu };
      this.emit('sys', s);
    }, 1000);
    // GPU load and memory come from the NVIDIA driver's own tool when it exists; otherwise they are simply not shown.
    try {
      const p = spawn('nvidia-smi', ['--query-gpu=name,utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits', '-l', '1'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      p.on('error', () => { this.smi = null; }); p.on('exit', () => { this.smi = null; this.gpu = undefined; });
      p.stdout!.on('data', (b: Buffer) => { const line = b.toString().trim().split('\n').pop() ?? ''; const f = line.split(',').map((x) => x.trim());
        if (f.length >= 4 && !Number.isNaN(Number(f[1]))) this.gpu = { name: f[0], util: Number(f[1]) / 100, vramUsed: Number(f[2]) * 2 ** 20, vramTotal: Number(f[3]) * 2 ** 20 }; });
      this.smi = p;
    } catch { this.smi = null; }
  }
  stopStats(): void { if (this.statsTimer) clearInterval(this.statsTimer); this.statsTimer = null; this.smi?.kill(); this.smi = null; }

  // ---- frame analysis (thumbnails + quality) --------------------------------------------------
  addFrames(items: { id: string; path: string }[]): void { for (const it of items) { this.removed.delete(it.id); this.analyzeQueue.push(it); } this.pumpAnalyze(); }
  removeFrames(ids: string[]): void { for (const id of ids) { this.removed.add(id); this.views.delete('frame:' + id); } this.analyzeQueue = this.analyzeQueue.filter((q) => !this.removed.has(q.id)); }

  private pumpAnalyze(): void {
    const limit = this.jobRunning ? 1 : Math.max(1, this.threads - 1);
    while (this.analyzing < limit && this.analyzeQueue.length) {
      const it = this.analyzeQueue.shift()!; this.analyzing++;
      this.analyzeOne(it).catch((e) => this.emit('frame', { id: it.id, patch: { status: 'error', error: e?.message ?? String(e) } })).finally(() => { this.analyzing--; this.pumpAnalyze(); });
    }
  }
  private async analyzeOne(it: { id: string; path: string }): Promise<void> {
    const st = await stat(it.path).catch(() => null); if (!st) throw new Error('File not found');
    const key = createHash('sha1').update(`${it.path}|${st.size}|${st.mtimeMs}|v3`).digest('hex'); const thumbPath = join(this.cacheDir, 'thumbs', key + '.jpg'), metaPath = join(this.cacheDir, 'thumbs', key + '.json');
    let r: AnalyzeResult | null = null;
    if (existsSync(thumbPath) && existsSync(metaPath)) { try { r = JSON.parse(await readFile(metaPath, 'utf8')); } catch { r = null; } }
    if (!r) { r = await this.pool.run<AnalyzeResult>('analyze', { path: it.path, thumbPath, thumbSize: 360 }, { raw: kindOf(it.path) === 'raw' }); await writeFile(metaPath, JSON.stringify(r)); }
    if (this.removed.has(it.id)) return;
    // Content fingerprint from the start, middle and end of the file: identical for copies of the same file, whatever their names.
    const fh = await open(it.path, 'r'); const hash = createHash('sha1').update(String(st.size)); const chunk = Buffer.alloc(131072);
    try { for (const pos of [0, Math.max(0, Math.floor(st.size / 2) - 65536), Math.max(0, st.size - 131072)]) { const { bytesRead } = await fh.read(chunk, 0, chunk.length, pos); hash.update(chunk.subarray(0, bytesRead)); } } finally { await fh.close(); }
    this.emit('frame', { id: it.id, patch: { status: 'ready', meta: { ...r.meta, bytes: st.size, digest: hash.digest('hex') }, quality: r.quality, thumb: r.thumb } });
  }

  // ---- stacking -------------------------------------------------------------------------------
  /** Stops the running stack now. Workers in the middle of a frame are stopped and replaced; nothing waits for a decode to finish. */
  cancel(): void { if (!this.jobRunning) return; this.cancelFlag = true; this.pool.abort('job', 'Cancelled'); }

  /**
   * Memory plan for a job. The budget is what the user allowed (or 45% of the installed memory), but never more than most of what is
   * actually free right now. Camera RAW frames need a decoder heap of about 32 bytes per pixel in every thread that decodes them, so the
   * number of RAW decoders is chosen first and the rest is left for frames in flight.
   */
  private plan(frames: { path: string; meta?: Frame['meta'] }[]): { budget: number; decodes: number; rawSlots: number; pixels: number } {
    let pixels = 0; for (const f of frames) pixels = Math.max(pixels, (f.meta?.width ?? 0) * (f.meta?.height ?? 0)); if (!pixels) pixels = 24e6;
    const mine = process.memoryUsage().rss; const budget = Math.max(1.5 * 2 ** 30, Math.min(this.memBytes, (os.freemem() + mine) * 0.8));
    const anyRaw = frames.some((f) => kindOf(f.path) === 'raw'); if (!anyRaw) return { budget, decodes: this.threads, rawSlots: this.pool.rawSlots, pixels };
    const perDecoder = pixels * 32; const rawSlots = Math.max(1, Math.min(this.threads, 6, Math.floor((budget * 0.4) / perDecoder)));
    return { budget: Math.max(pixels * 12 * 4, budget - rawSlots * perDecoder), decodes: rawSlots, rawSlots, pixels };
  }

  // ---- trail scan before stacking -------------------------------------------------------------
  private scanGen = 0;
  /**
   * Looks for aircraft and satellite trails in every frame by comparing it with its neighbours in the sequence, on reduced-size pictures,
   * so the frames can be accepted or rejected before anything is stacked. Results arrive as frame patches (`detections`, `scanKey`).
   */
  async scanTrails(req: { frames: { id: string; path: string }[]; sigma: number; minLength: number; key: string; disabled?: string[] }): Promise<{ state: 'done' | 'cancelled'; scanned: number; withTrails: number }> {
    const gen = ++this.scanGen; this.pool.abort('scan', 'Cancelled'); const pool = this.pool.scope('scan'); const n = req.frames.length; const disabled = new Set(req.disabled ?? []);
    const SIZE = 1400, AHEAD = Math.max(2, Math.min(this.threads, 6)); const started: (Promise<ScanProxy | null> | undefined)[] = new Array(n); const got: (ScanProxy | null | undefined)[] = new Array(n); let next = 0, withTrails = 0;
    const get = async (i: number): Promise<ScanProxy | null> => { if (i < 0 || i >= n) return null; if (got[i] !== undefined) return got[i]!; const r = await started[i]!; got[i] = r; return r; };
    const alive = () => gen === this.scanGen;
    const cands: (Candidate[] | null)[] = new Array(n).fill(null); const geo: (ScanProxy | null)[] = new Array(n).fill(null);
    // A frame's trails are decided once its neighbours' candidates are known, so results lag one frame behind the comparison.
    const finish = (k: number) => {
      const g = geo[k]; const streaks = g && cands[k] ? confirmTrails(cands[k]!, k > 0 ? cands[k - 1] : null, k + 1 < n ? cands[k + 1] : null, req.minLength * Math.max(g.w, g.h)) : [];
      const dets: Detection[] = streaks.map((s, m) => { const id = `${req.frames[k].id}:${m}`; return { id, kind: s.kind, x0: s.x0 * g!.sx + g!.ox, y0: s.y0 * g!.sy + g!.oy, x1: s.x1 * g!.sx + g!.ox, y1: s.y1 * g!.sy + g!.oy, width: s.width * Math.max(g!.sx, g!.sy), strength: s.strength, enabled: !disabled.has(id) }; });
      if (dets.length) withTrails++;
      this.emit('frame', { id: req.frames[k].id, patch: { detections: dets, scanKey: req.key } }); this.emit('scan', { done: k + 1, total: n, withTrails });
      if (k > 0) { cands[k - 1] = cands[k - 1] ? [] : null; } // only what the next frame's decision needs is kept
    };
    // The comparisons run side by side on the worker threads; frames are decided in order as their neighbours' results come in.
    const jobs: Promise<void>[] = []; let decided = 0; const WIDE = Math.max(1, Math.min(pool.size, 8));
    const settle = async (upto: number) => { while (decided < upto) { const k = decided; await jobs[k]; if (k + 1 < n) await jobs[k + 1]; if (!alive()) return; finish(k); decided++; } };
    try {
      for (let i = 0; i < n; i++) {
        while (next < Math.min(n, i + 1 + AHEAD)) { const it = req.frames[next]; started[next] = pool.run<ScanProxy>('scanProxy', { path: it.path, size: SIZE }, { raw: kindOf(it.path) === 'raw' }).catch((e) => { if (!alive() || /Cancelled/.test(String(e?.message))) throw e; return null; }); next++; }
        const cur = await get(i); if (!alive()) return { state: 'cancelled', scanned: decided, withTrails };
        if (cur) {
          const same = (q: ScanProxy | null) => (q && q.w === cur.w && q.h === cur.h ? q.data : null); const prev = same(i > 0 ? await get(i - 1) : null), nx = same(await get(i + 1)); geo[i] = { ...cur, data: new Float32Array(0) };
          jobs[i] = prev || nx ? pool.run<Candidate[]>('candidates', { cur: cur.data, prev, next: nx, w: cur.w, h: cur.h, sigma: req.sigma, minLength: req.minLength * Math.max(cur.w, cur.h) }).then((c) => { cands[i] = c; }) : Promise.resolve().then(() => { cands[i] = []; });
        } else jobs[i] = Promise.resolve();
        jobs[i].catch(() => {});
        if (!alive()) return { state: 'cancelled', scanned: decided, withTrails };
        if (i >= WIDE) await settle(i - WIDE + 1);
        if (!alive()) return { state: 'cancelled', scanned: decided, withTrails };
        if (i > 0) { got[i - 1] = null; started[i - 1] = undefined; } // the window moves on; proxies behind it are released (a running comparison keeps its own)
      }
      await settle(n); if (!alive()) return { state: 'cancelled', scanned: decided, withTrails };
      return { state: 'done', scanned: n, withTrails };
    } catch (e: any) {
      for (const p of started) p?.catch(() => {});
      if (!alive() || /Cancelled/.test(String(e?.message))) return { state: 'cancelled', scanned: 0, withTrails };
      throw e;
    } finally { pool.clearQueue('Cancelled'); }
  }
  cancelScan(): void { this.scanGen++; this.pool.abort('scan', 'Cancelled'); }

  // ---- tools beside the stacking workspaces -------------------------------------------------------------------------------------
  private photoGen = 0;
  /** Measures ordinary photographs (sharpness, exposure, scene fingerprint, capture data) and makes thumbnails; one `photo` event per file. */
  async photoScan(req: { items: { id: string; path: string }[]; key: string }): Promise<{ state: 'done' | 'cancelled'; done: number; failed: number }> {
    const gen = ++this.photoGen; this.pool.abort('photo', 'Cancelled'); const pool = this.pool.scope('photo'); const alive = () => gen === this.photoGen; let done = 0, failed = 0; const n = req.items.length;
    const one = async (it: { id: string; path: string }) => {
      try {
        const st = await stat(it.path).catch(() => null); if (!st) throw new Error('File not found');
        const key = createHash('sha1').update(`${it.path}|${st.size}|${st.mtimeMs}|p3`).digest('hex'); const thumbPath = join(this.cacheDir, 'thumbs', 'p' + key + '.jpg'), metaPath = join(this.cacheDir, 'thumbs', 'p' + key + '.json');
        let r: PhotoResult | null = null; if (existsSync(thumbPath) && existsSync(metaPath)) { try { r = JSON.parse(await readFile(metaPath, 'utf8')); } catch { r = null; } }
        if (!r) { r = await pool.run<PhotoResult>('photo', { path: it.path, thumbPath }, { raw: kindOf(it.path) === 'raw' }); r.meta.bytes = st.size; await writeFile(metaPath, JSON.stringify(r)); }
        if (alive()) this.emit('photo', { key: req.key, id: it.id, patch: { meta: r.meta, m: r.m, thumb: r.thumb } });
      } catch (e: any) { if (!alive() || /Cancelled/.test(String(e?.message))) throw e; failed++; this.emit('photo', { key: req.key, id: it.id, patch: { error: e?.message ?? String(e) } }); }
      done++; if (alive()) this.emit('photoProgress', { key: req.key, done, total: n });
    };
    try {
      const wide = Math.max(1, Math.min(this.threads - 1, 8)); let next = 0;
      await Promise.all(Array.from({ length: Math.min(wide, n) }, async () => { while (alive() && next < n) await one(req.items[next++]); }));
      return { state: alive() ? 'done' : 'cancelled', done, failed };
    } catch (e: any) { if (!alive() || /Cancelled/.test(String(e?.message))) return { state: 'cancelled', done, failed }; throw e; }
  }
  /** A copy of a photograph up to 2400 pixels wide for close comparison; made once and kept in the cache. */
  async photoPreview(req: { path: string }): Promise<{ path: string; width: number; height: number }> {
    const st = await stat(req.path); const key = createHash('sha1').update(`${req.path}|${st.size}|${st.mtimeMs}|v1`).digest('hex'); const out = join(this.cacheDir, 'thumbs', 'v' + key + '.jpg'), info = out + '.json';
    if (existsSync(out) && existsSync(info)) { try { return JSON.parse(await readFile(info, 'utf8')); } catch { /* make it again */ } }
    const r = await this.pool.scope('photo').run<{ path: string; width: number; height: number }>('pview', { path: req.path, out, size: 2400 }, { raw: kindOf(req.path) === 'raw' }); await writeFile(info, JSON.stringify(r)); return r;
  }
  cancelPhotoScan(): void { this.photoGen++; this.pool.abort('photo', 'Cancelled'); }
  /**
   * Time slice: one picture made of bands, each taken from a later frame of a sequence, so that the picture runs through time from one
   * edge to the other. `slices` bands, spread evenly over the frames; the frames must all have the same size.
   */
  async timeSlice(req: { paths: string[]; slices: number; direction: 'right' | 'left' | 'down' | 'up'; out: string }): Promise<{ state: 'done' | 'cancelled'; width: number; height: number; bytes: number; slices: number; /** which frame each band came from, in the order of the bands across the picture */ picked?: number[]; seconds?: number }> {
    const t0 = Date.now(); const gen = ++this.makeGen; this.pool.abort('make', 'Cancelled'); const stop = this.newStop(); const pool = this.pool.scope('make'); const alive = () => gen === this.makeGen; const n = req.paths.length; if (n < 2) throw new Error('A time slice needs at least two frames');
    const S = Math.max(2, Math.min(n, Math.round(req.slices))); const raw = (p: string) => ({ raw: kindOf(p) === 'raw' });
    try {
      const { w, h } = await pool.run<{ w: number; h: number }>('psize', { path: req.paths[0] }, raw(req.paths[0])); this.room(w * h * 6 + 200 * 2 ** 20, 'A picture this large'); const out = new Uint8Array(new SharedArrayBuffer(w * h * 3)); const along = req.direction === 'right' || req.direction === 'left' ? w : h; let done = 0; const picked: number[] = new Array(S).fill(0);
      const one = async (i: number) => { const k = req.direction === 'left' || req.direction === 'up' ? S - 1 - i : i; const a = Math.round((along * k) / S), b = Math.round((along * (k + 1)) / S); const src = Math.round((i * (n - 1)) / (S - 1)); const path = req.paths[src]; picked[k] = src;
        await pool.run('sliceBand', { path, out, w, h, x0: along === w ? a : 0, x1: along === w ? b : w, y0: along === w ? 0 : a, y1: along === w ? h : b }, raw(path)); if (alive()) this.emit('makeProgress', { done: ++done, total: S + 1, label: `Slice ${done} of ${S}` }); };
      let next = 0; const wide = Math.max(1, Math.min(this.pool.rawSlots, 3, S)); await Promise.all(Array.from({ length: wide }, async () => { while (alive() && next < S) await one(next++); }));
      if (!alive()) return { state: 'cancelled', width: w, height: h, bytes: 0, slices: S };
      const bytes = await pool.run<number>('saveRgb', { stop, data: out, w, h, out: req.out }); if (bytes < 0) return { state: 'cancelled', width: w, height: h, bytes: 0, slices: S }; return { state: 'done', width: w, height: h, bytes, slices: S, picked, seconds: (Date.now() - t0) / 1000 };
    } catch (e: any) { if (!alive() || /Cancelled/.test(String(e?.message))) return { state: 'cancelled', width: 0, height: 0, bytes: 0, slices: S }; throw e; }
  }
  private makeGen = 0;
  /** Stops the picture being made. A save that is already under way is told not to put its file in place, so "cancelled" means no file. */
  cancelMake(): void { this.makeGen++; Atomics.store(this.makeStop, 0, 1); this.pool.abort('make', 'Cancelled'); }
  private makeStop = new Int32Array(new SharedArrayBuffer(4));
  private newStop(): Int32Array { Atomics.store(this.makeStop, 0, 1); return (this.makeStop = new Int32Array(new SharedArrayBuffer(4))); }

  /**
   * Action sequence: the frames of a burst taken from one spot become one picture in which the moving subject appears once per frame.
   * The scene without the subject is the median of the frames (reduced size); where a frame differs clearly from it, that is the subject
   * in that frame. Frames whose subject would cover one already placed are left out. The first frame is the base, at full size; the
   * subject of every other chosen frame is blended in with a soft edge.
   */
  async actionSequence(req: { paths: string[]; out: string; overlap?: number }): Promise<{ state: 'done' | 'cancelled'; width: number; height: number; bytes: number; used: number; of: number; moved: number; frames?: { dx: number; dy: number; found: boolean; placed: boolean }[]; seconds?: number }> {
    const t0 = Date.now(); const gen = ++this.makeGen; this.pool.abort('make', 'Cancelled'); const stop = this.newStop(); const pool = this.pool.scope('make'); const alive = () => gen === this.makeGen; const n = req.paths.length; if (n < 3) throw new Error('An action sequence needs at least three frames');
    const raw = (p: string) => ({ raw: kindOf(p) === 'raw' }); const none = { state: 'cancelled' as const, width: 0, height: 0, bytes: 0, used: 0, of: n, moved: 0 };
    try {
      const L = await this.lineUp(pool, req.paths, 0, alive, 2 * n + 1); if (!L) return none; const { w, h, sw, sh } = L; const scale = w / sw; const sx = L.shifts.map((s) => Math.round(s.dx)), sy = L.shifts.map((s) => Math.round(s.dy)); // hand-held: shifted back by whole pixels
      const small = L.small.map((s, k) => shiftRgb8(s, sw, sh, sx[k] / scale, sy[k] / scale)); const { masks, chosen, moved, areas } = subjectMasks(small, sw, sh, req.overlap ?? 0.15); if (!alive()) return none;
      this.room(w * h * 6 + 200 * 2 ** 20, 'A picture this large'); const out = new Uint8Array(new SharedArrayBuffer(w * h * 3));
      for (let c = 0; c < chosen.length; c++) { const k = chosen[c]; await pool.run('pasteFrame', { path: req.paths[k], out, w, h, mask: c === 0 ? null : masks[k], mw: sw, mh: sh, sx: sx[k], sy: sy[k] }, raw(req.paths[k])); if (!alive()) return none; this.emit('makeProgress', { done: n + c + 1, total: n + chosen.length + 1, label: `Placing the subject from frame ${k + 1}` }); }
      const bytes = await pool.run<number>('saveRgb', { stop, data: out, w, h, out: req.out }); if (bytes < 0) return none;
      return { state: 'done', width: w, height: h, bytes, used: chosen.length, of: n, moved, frames: L.shifts.map((v, k) => ({ dx: sx[k], dy: sy[k], found: areas[k] > 0, placed: chosen.includes(k) })), seconds: (Date.now() - t0) / 1000 };
    } catch (e: any) { if (!alive() || /Cancelled/.test(String(e?.message))) return none; throw e; }
  }
  /**
   * Reads every frame once at reduced size and works out how each is shifted against the reference frame: roughly from the reduced
   * copies, then to a fraction of a pixel from five full-size patches. `spread` is how much the five patches disagree (in pixels):
   * small for a pure shift, large when the camera turned or the subject moved.
   */
  private async lineUp(pool: PoolApi, paths: string[], pick: number | ((small: Uint8Array[]) => number), alive: () => boolean, total: number): Promise<{ small: Uint8Array[]; sw: number; sh: number; w: number; h: number; shifts: { dx: number; dy: number; spread: number; err: number; se: number; ok: boolean }[]; ref: number } | null> {
    type A = { small: Uint8Array; sw: number; sh: number; w: number; h: number; crop: number; patches: Float32Array[] }; type S = { dx: number; dy: number; spread: number; err: number; se: number; ok: boolean };
    const data: A[] = []; const shifts: S[] = []; const raw = (p: string) => ({ raw: kindOf(p) === 'raw' }); const med = (v: number[]) => v.slice().sort((a, b) => a - b)[v.length >> 1];
    let read = 0; const one = async (i: number) => { data[i] = await pool.run<A>('alignData', { path: paths[i], size: 960, crop: 640 }, raw(paths[i])); read++; if (alive()) this.emit('makeProgress', { done: read, total, label: `Reading frame ${read} of ${paths.length}` }); };
    let ref = -1, R!: A, scale = 1, refLuma!: Float32Array; const setRef = (k: number) => { ref = k; R = data[k]; scale = R.w / R.sw; refLuma = prepLuma(R.small, R.sw, R.sh); };
    const shiftOf = (d: A, k: number): S => {
      if (k === ref) return { dx: 0, dy: 0, spread: 0, err: 0, se: 0, ok: true };
      if (d.w !== R.w || d.h !== R.h) throw new Error(`The frames are not all the same size (${basename(paths[k])} is ${d.w} × ${d.h}, ${basename(paths[ref])} is ${R.w} × ${R.h})`);
      // Roughly, from the whole reduced picture. This can be led astray: by a subject that moves across a plain background (it is then the
      // only thing to hold on to), or by a pattern that repeats. So the rough answer is only a starting point.
      const luma = prepLuma(d.small, d.sw, d.sh); const coarse = estimateShift(refLuma, luma, R.sw, R.sh); const cx = coarse.dx * scale, cy = coarse.dy * scale; const far = Math.hypot(cx, cy) > R.crop * 0.25, near = Math.hypot(cx, cy) < 0.5;
      // Exactly, on five full-size patches, each started both from "not shifted" and from the rough answer; the rough answer has to explain
      // a patch clearly better to be believed. The camera's shift is what most patches agree on: a patch with the moving subject in it
      // says something else and is outvoted.
      const fine = far ? [] : d.patches.map((p, j) => { const z = estimateShift(R.patches[j], p, R.crop, R.crop); if (near) return z; const c = estimateShift(R.patches[j], p, R.crop, R.crop, { dx: cx, dy: cy }); return c.err < z.err * 0.95 ? c : z; });
      // A patch has a say only if the two frames have something in common there once lined up. Plain sky has not (each frame holds only
      // its own noise), and neither has a patch in which the subject is in two different places.
      const votes = fine.filter((f) => f.shared >= 0.5);
      if (votes.length >= 3) { const mx = med(votes.map((f) => f.dx)), my = med(votes.map((f) => f.dy)); const agree = votes.filter((f) => Math.hypot(f.dx - mx, f.dy - my) <= 1.5);
        if (agree.length >= 3 && agree.length * 2 > votes.length) { const dx = agree.reduce((a, f) => a + f.dx, 0) / agree.length, dy = agree.reduce((a, f) => a + f.dy, 0) / agree.length; return { dx, dy, spread: Math.max(...votes.map((f) => Math.hypot(f.dx - dx, f.dy - dy))), err: med(agree.map((f) => f.err)), se: Math.max(...agree.map((f) => f.se)), ok: true }; } }
      // No agreement on the patches (a large shift, or little to hold on to). The rough answer is used, to whole pixels, only if most of the
      // reduced picture matches clearly better with it than without; otherwise the frame is taken as it is.
      const sdx = Math.round(coarse.dx), sdy = Math.round(coarse.dy); const better = (sdx || sdy) && partsBetter(refLuma, luma, R.sw, R.sh, sdx, sdy) >= 5;
      return better ? { dx: sdx * scale, dy: sdy * scale, spread: 99, err: coarse.err, se: 99, ok: true } : { dx: 0, dy: 0, spread: 99, err: coarse.err, se: 99, ok: false };
    };
    // The frames are read side by side, as many at a time as the usage setting allows (the pool sees to that), four handed over at a time.
    // When the reference frame is known beforehand it is read first, and every other frame is measured against it as soon as it arrives;
    // its full-size patches are then let go, so that a long series does not sit in memory.
    if (typeof pick === 'number') { await one(pick); if (!alive()) return null; setRef(pick); }
    const rest = paths.map((_p, k) => k).filter((k) => k !== ref);
    for (let i = 0; i < rest.length; i += 4) { const part = rest.slice(i, i + 4); await Promise.all(part.map(one)); if (!alive()) return null; if (ref >= 0) for (const k of part) { shifts[k] = shiftOf(data[k], k); data[k].patches = []; } }
    if (ref < 0) { setRef((pick as (small: Uint8Array[]) => number)(data.map((d) => d.small))); for (let k = 0; k < data.length; k++) shifts[k] = shiftOf(data[k], k); } else shifts[ref] = shiftOf(R, ref);
    return { small: data.map((d) => d.small), sw: R.sw, sh: R.sh, w: R.w, h: R.h, shifts, ref };
  }
  private room(bytes: number, what: string): void { const free = os.freemem(); if (bytes > free * 0.85) throw new Error(`${what} needs about ${(bytes / 2 ** 30).toFixed(1)} GB of memory and ${(free / 2 ** 30).toFixed(1)} GB are free. Close other programs, or use fewer or smaller frames.`); }

  /**
   * Super-resolution: the frames of a burst of one still scene become one picture with twice the width and height. Between frames the
   * camera has moved by a fraction of a pixel (hand-held, or a pixel-shift series), so together the frames sample the scene more finely
   * than any one of them. Each frame's pixels are put at their true place on a grid twice as fine; the reference frame, enlarged, fills
   * the places that stay empty. Frames that do not line up to within a third of a pixel everywhere (the camera turned, or something in
   * the scene moved) are left out.
   */
  async superRes(req: { paths: string[]; out: string }): Promise<{ state: 'done' | 'cancelled'; width: number; height: number; bytes: number; used: number; of: number; skipped: number; filled: number; shifts: number[][]; frames?: { dx: number; dy: number; used: boolean }[]; /** the share of the picture in which something moved between the frames; there the first frame is used alone */ ghost?: number; seconds?: number }> {
    const t0 = Date.now(); const gen = ++this.makeGen; this.pool.abort('make', 'Cancelled'); const stop = this.newStop(); const pool = this.pool.scope('make'); const alive = () => gen === this.makeGen; const n = req.paths.length; if (n < 2) throw new Error('Super-resolution needs at least two frames'); if (n > 64) throw new Error('Super-resolution takes at most 64 frames');
    const none = { state: 'cancelled' as const, width: 0, height: 0, bytes: 0, used: 0, of: n, skipped: 0, filled: 0, shifts: [] as number[][] }; const raw = (p: string) => ({ raw: kindOf(p) === 'raw' });
    try {
      const L = await this.lineUp(pool, req.paths, 0, alive, 2 * n + 1); if (!L) return none; const { w, h } = L; const W = 2 * w, H = 2 * h; this.room(W * H * 7 + w * h * 6 + 300 * 2 ** 20, 'A picture this large'); // sums and weights of the fine grid, a frame being read, and the band being sharpened
      const sum = new Uint16Array(new SharedArrayBuffer(W * H * 6)), cnt = new Uint8Array(new SharedArrayBuffer(W * H));
      // Something that moved between the frames (a person, a leaf, a car) would be laid over itself in several places. Where a frame differs
      // from what most frames show, or where the first frame does, that frame's pixels are not placed: the first frame alone decides there.
      const ok = L.shifts.map((v, k) => k === 0 || v.spread <= 0.35); const lined = L.shifts.map((v, k) => (ok[k] ? k : -1)).filter((k) => k >= 0); const { sw, sh } = L; const scale = w / sw; let masks: (Float32Array | null)[] = L.shifts.map(() => null), ghost = 0;
      if (lined.length >= 3) { const m = subjectMasks(lined.map((k) => soften8(shiftRgb8(L.small[k], sw, sh, L.shifts[k].dx / scale, L.shifts[k].dy / scale), sw, sh)), sw, sh, 1, 0.6); /* softened first, and with an allowance along the scene's own edges: the false patterns of very fine detail must not count as movement, they are the detail this merge is after */ const first = m.masks[0]; ghost = Math.max(...m.areas);
        if (ghost > 0) lined.forEach((k, j) => { if (j === 0) return; const both = new Float32Array(first.length); const mine = m.masks[j]; for (let i = 0; i < both.length; i++) both[i] = mine[i] > first[i] ? mine[i] : first[i]; masks[k] = both; }); }
      if (!alive()) return none;
      let used = 1, skipped = 0;
      for (let k = 0; k < n; k++) { const s = L.shifts[k]; if (!ok[k]) { skipped++; } else { await pool.run('srSplat', { path: req.paths[k], sum, cnt, w, h, dx: s.dx, dy: s.dy, mask: masks[k], mw: sw, mh: sh }, raw(req.paths[k])); if (k > 0) used++; } if (!alive()) return none; this.emit('makeProgress', { done: n + k + 1, total: 2 * n + 1, label: `Placing frame ${k + 1} of ${n}` }); }
      const empty = await pool.run<number>('srBase', { path: req.paths[0], sum, cnt, w, h }, raw(req.paths[0])); if (!alive()) return none; const filled = 1 - empty / (W * H); // what no frame reached comes from the first frame, enlarged
      this.emit('makeProgress', { done: 2 * n, total: 2 * n + 1, label: 'Sharpening and saving the picture' });
      const bytes = await pool.run<number>('srFinish', { stop, sum, cnt, W, H, out: req.out }); if (bytes < 0) return none; const r2 = (v: number) => Math.round(v * 100) / 100;
      return { state: 'done', width: W, height: H, bytes, used, of: n, skipped, filled, shifts: L.shifts.map((s) => [r2(s.dx), r2(s.dy), r2(s.spread)]), frames: L.shifts.map((v, k) => ({ dx: r2(v.dx), dy: r2(v.dy), used: ok[k] })), ghost, seconds: (Date.now() - t0) / 1000 };
    } catch (e: any) { if (!alive() || /Cancelled/.test(String(e?.message))) return none; throw e; }
  }

  /**
   * HDR merge by exposure fusion: every part of the picture comes mostly from the exposure that shows it best. The blend is worked out
   * on reduced copies (band by band, so that no joins show); the fine detail of each exposure is then carried over at full size. The
   * exposures are lined up by whole pixels first (shift only).
   */
  async hdrMerge(req: { paths: string[]; out: string }): Promise<{ state: 'done' | 'cancelled'; width: number; height: number; bytes: number; used: number; moved: number; frames?: { dx: number; dy: number; reference: boolean; /** how much of the picture's blend comes from this exposure, 0 to 1 */ share: number }[]; seconds?: number }> {
    const t0 = Date.now(); const gen = ++this.makeGen; this.pool.abort('make', 'Cancelled'); const stop = this.newStop(); const pool = this.pool.scope('make'); const alive = () => gen === this.makeGen; const n = req.paths.length; if (n < 2) throw new Error('An HDR merge needs at least two exposures'); if (n > 12) throw new Error('An HDR merge takes at most 12 exposures');
    const none = { state: 'cancelled' as const, width: 0, height: 0, bytes: 0, used: 0, moved: 0 }; const raw = (p: string) => ({ raw: kindOf(p) === 'raw' });
    try {
      // the reference is the exposure of middle brightness (it shares the most detail with both ends)
      const middle = (small: Uint8Array[]) => { const level = small.map((p) => { let t = 0; for (let i = 0; i < p.length; i += 31) t += p[i]; return t; }); return level.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0])[n >> 1][1]; };
      const L = await this.lineUp(pool, req.paths, middle, alive, 2 * n + 2); if (!L) return none; const { sw, sh, w, h } = L; const scale = w / sw;
      const sx = L.shifts.map((v) => Math.round(v.dx)), sy = L.shifts.map((v) => Math.round(v.dy)); const small = L.small.map((p, k) => shiftRgb8(p, sw, sh, sx[k] / scale, sy[k] / scale)); const moved = Math.max(...sx.map((v, k) => Math.hypot(v, sy[k])));
      const fusion = await pool.run<{ fused: Float32Array[]; weights: Float32Array[] }>('hdrSmall', { frames: small, w: sw, h: sh }); if (!alive()) return none; this.emit('makeProgress', { done: n + 1, total: 2 * n + 2, label: 'Blending the exposures' });
      this.room(w * h * 6 + w * h * 3, 'A picture this large'); const acc = new Int16Array(new SharedArrayBuffer(w * h * 6));
      for (let k = 0; k < n; k++) { await pool.run('hdrDetail', { path: req.paths[k], acc, w, h, small: small[k], weight: fusion.weights[k], mw: sw, mh: sh, sx: sx[k], sy: sy[k] }, raw(req.paths[k])); if (!alive()) return none; this.emit('makeProgress', { done: n + 2 + k, total: 2 * n + 2, label: `Detail from exposure ${k + 1} of ${n}` }); }
      const bytes = await pool.run<number>('hdrFinish', { stop, acc, fused: fusion.fused, mw: sw, mh: sh, w, h, out: req.out }); if (bytes < 0) return none;
      const share = fusion.weights.map((wt) => { let t = 0; for (let i = 0; i < wt.length; i++) t += wt[i]; return t / wt.length; }); const all = share.reduce((a, b) => a + b, 0) || 1;
      return { state: 'done', width: w, height: h, bytes, used: n, moved, frames: share.map((v, k) => ({ dx: sx[k], dy: sy[k], reference: k === L.ref, share: Math.round((v / all) * 1000) / 1000 })), seconds: (Date.now() - t0) / 1000 };
    } catch (e: any) { if (!alive() || /Cancelled/.test(String(e?.message))) return none; throw e; }
  }

  /**
   * Long exposure from many short ones: the average of the frames, which blurs water and clouds the way a long exposure does. With
   * `clean`, what moved (people, cars) is left out of the average instead, so the scene comes out empty: per frame, the parts that
   * differ from the scene's median are skipped. Frames are lined up by whole pixels first (shift only).
   */
  async smoothStack(req: { paths: string[]; out: string; clean: boolean }): Promise<{ state: 'done' | 'cancelled'; width: number; height: number; bytes: number; used: number; moved: number; shift: number; frames?: { dx: number; dy: number; /** the share of the picture in which something moved in this frame (Remove it only) */ moved: number }[]; seconds?: number }> {
    const t0 = Date.now(); const gen = ++this.makeGen; this.pool.abort('make', 'Cancelled'); const stop = this.newStop(); const pool = this.pool.scope('make'); const alive = () => gen === this.makeGen; const n = req.paths.length; if (n < 2) throw new Error('This needs at least two frames'); if (n > 250) throw new Error('At most 250 frames can be averaged');
    const none = { state: 'cancelled' as const, width: 0, height: 0, bytes: 0, used: 0, moved: 0, shift: 0 }; const raw = (p: string) => ({ raw: kindOf(p) === 'raw' });
    try {
      const L = await this.lineUp(pool, req.paths, 0, alive, 2 * n + 1); if (!L) return none; const { w, h, sw, sh } = L; const scale = w / sw; const sx = L.shifts.map((s) => Math.round(s.dx)), sy = L.shifts.map((s) => Math.round(s.dy)); const small = L.small.map((s, k) => shiftRgb8(s, sw, sh, sx[k] / scale, sy[k] / scale));
      let masks: Float32Array[] | null = null, moved = 0, fallback: Uint8Array | null = null, areas: number[] = sx.map(() => 0);
      if (req.clean) { const m = subjectMasks(small, sw, sh, 1); masks = m.masks; moved = m.moved; fallback = m.background; areas = m.areas; }
      this.room(w * h * 7 + w * h * 3, 'A picture this large'); const sum = new Uint16Array(new SharedArrayBuffer(w * h * 6)), cnt = req.clean ? new Uint8Array(new SharedArrayBuffer(w * h)) : null;
      for (let k = 0; k < n; k++) { await pool.run('accAdd', { path: req.paths[k], sum, cnt, w, h, mask: masks ? masks[k] : null, mw: sw, mh: sh, sx: sx[k], sy: sy[k] }, raw(req.paths[k])); if (!alive()) return none; this.emit('makeProgress', { done: n + k + 1, total: 2 * n + 1, label: `Adding frame ${k + 1} of ${n}` }); }
      const bytes = await pool.run<number>('accFinish', { stop, sum, cnt, n, w, h, fallback, mw: sw, mh: sh, out: req.out }); if (bytes < 0) return none;
      return { state: 'done', width: w, height: h, bytes, used: n, moved, shift: Math.max(...sx.map((v, k) => Math.hypot(v, sy[k]))), frames: sx.map((v, k) => ({ dx: v, dy: sy[k], moved: Math.round(areas[k] * 10000) / 10000 })), seconds: (Date.now() - t0) / 1000 };
    } catch (e: any) { if (!alive() || /Cancelled/.test(String(e?.message))) return none; throw e; }
  }

  /** The last picture of a time-lapse at the full size of the frames: the last frame itself, or (growing and comet trails) everything the video has built up by its end. */
  async finalStill(req: { paths: string[]; gains: number[]; effect: 'none' | 'grow' | 'comet'; out: string; /** the longer side of the saved picture is at least this: smaller frames are enlarged (they gain pixels, not detail) */ minLong?: number }): Promise<{ state: 'done' | 'cancelled'; width: number; height: number; bytes: number; seconds?: number; /** the size of the frames, when the picture was enlarged */ from?: { width: number; height: number } }> {
    const t0 = Date.now(); const gen = ++this.makeGen; this.pool.abort('make', 'Cancelled'); const stop = this.newStop(); const pool = this.pool.scope('make'); const alive = () => gen === this.makeGen; const n = req.paths.length; if (!n) throw new Error('There are no frames'); const raw = (p: string) => ({ raw: kindOf(p) === 'raw' }); const none = { state: 'cancelled' as const, width: 0, height: 0, bytes: 0 };
    try {
      const list = req.effect === 'none' ? [n - 1] : req.paths.map((_p, i) => i); const { w, h } = await pool.run<{ w: number; h: number }>('psize', { path: req.paths[list[0]] }, raw(req.paths[list[0]])); this.room(w * h * 6, 'A picture this large'); const acc = new Uint8Array(new SharedArrayBuffer(w * h * 3));
      for (let j = 0; j < list.length; j++) { const k = list[j]; await pool.run('stillAcc', { path: req.paths[k], acc, w, h, gain: req.gains[k] ?? 1, decay: req.effect === 'comet' ? 0.93 : 1, first: j === 0 }, raw(req.paths[k])); if (!alive()) return none; this.emit('makeProgress', { done: j + 1, total: list.length + 1, label: `Full-size picture: frame ${j + 1} of ${list.length}` }); }
      const f = req.minLong && Math.max(w, h) < req.minLong ? req.minLong / Math.max(w, h) : 1, toW = Math.round(w * f), toH = Math.round(h * f); if (f > 1) this.room(toW * toH * 8, 'A picture this large');
      const bytes = await pool.run<number>('saveRgb', { stop, data: acc, w, h, out: req.out, toW, toH }); if (bytes < 0) return none; return { state: 'done', width: toW, height: toH, bytes, seconds: (Date.now() - t0) / 1000, ...(f > 1 ? { from: { width: w, height: h } } : {}) };
    } catch (e: any) { if (!alive() || /Cancelled/.test(String(e?.message))) return none; throw e; }
  }
  /** One frame of a time-lapse as RGBA bytes. */
  async videoFrame(req: { path: string; width: number; height: number; gain: number }): Promise<{ data: ArrayBuffer }> {
    return this.pool.scope('video').run<{ data: ArrayBuffer }>('vframe', req, { raw: kindOf(req.path) === 'raw' });
  }
  cancelVideo(): void { this.pool.abort('video', 'Cancelled'); }

  async stack(req: StackRequest): Promise<void> {
    if (this.jobRunning) throw new Error('A stacking job is already running');
    this.jobRunning = true; this.cancelFlag = false; const t0 = Date.now();
    const by = (k: FrameKind) => req.frames.filter((f) => f.kind === k && (k !== 'light' || f.flag === 'accepted'));
    const lights: FrameRef[] = by('light').map((f) => ({ id: f.id, path: f.path, name: f.name, masks: f.masks, detections: f.detections, scanned: !!f.scanKey }));
    const plan = this.plan(req.frames.filter((f) => f.flag === 'accepted' || f.kind !== 'light')); this.pool.setRawSlots(plan.rawSlots); let tightWarned = false; const paths = (k: FrameKind) => by(k).map((f) => f.path);
    const s = req.settings; const sigmaPass = req.mode === 'deepsky' && s.deepsky.method === 'sigma' && lights.length >= 4;
    const units = req.mode === 'trails' ? paths('dark').length + lights.length : req.mode === 'deepsky' ? paths('bias').length + paths('dark').length + paths('flat').length + lights.length * (sigmaPass ? 2 : 1) : lights.length + (s.macro.method === 'pyramid' ? 1 : 0);
    const p: JobProgress = { jobId: req.jobId, state: 'running', stage: 'Preparing', stageIndex: 0, stageCount: 1, done: 0, total: 0, fraction: 0, accepted: 0, rejected: 0, airplanes: 0, satellites: 0, elapsed: 0, warnings: [] };
    let unitsDone = 0, lastEmit = 0, lastPreview = 0; const ticks: number[] = [];
    const push = (force = false) => { const now = Date.now(); if (!force && now - lastEmit < 120) return; lastEmit = now; p.elapsed = (now - t0) / 1000; p.fraction = units ? Math.min(1, unitsDone / units) : 0;
      // ETA from the measured rate of the most recent frames
      if (ticks.length >= 3) { const win = ticks.slice(-12); const rate = (win.length - 1) / Math.max(1e-3, (win[win.length - 1] - win[0]) / 1000); p.eta = rate > 0 ? Math.max(0, (units - unitsDone) / rate) : undefined; } else p.eta = undefined;
      this.emit('job', { ...p, warnings: [...p.warnings] }); };
    const ctx: JobCtx = {
      pool: this.pool.scope('job'), threads: this.threads, memBytes: plan.budget, decodes: plan.decodes, isCancelled: () => this.cancelFlag,
      // Other programs can take memory while a long stack runs. When almost none is free, stop decoding ahead rather than push the system into swapping.
      tight: () => { const low = os.freemem() < Math.max(0.6 * 2 ** 30, os.totalmem() * 0.03); if (low && !tightWarned) { tightWarned = true; ctx.warn('The computer is almost out of free memory. Frames are now processed one at a time; closing other programs will speed this up.'); } return low; },
      stage: (name, total) => { p.stage = name; p.stageIndex++; p.done = 0; p.total = total; push(true); },
      tick: () => { p.done++; unitsDone++; ticks.push(Date.now()); push(); },
      count: (c) => { p.accepted += c.accepted ?? 0; p.rejected += c.rejected ?? 0; p.airplanes += c.airplanes ?? 0; p.satellites += c.satellites ?? 0; },
      warn: (m) => { if (p.warnings.length < 200) p.warnings.push(m); push(true); },
      frame: (id, patch) => { if (req.slot !== 'alt') this.emit('frame', { id, patch }); },
      preview: (img, weight) => { const now = Date.now(); if (now - lastPreview < 1200) return; lastPreview = now; this.emitPreview(img, weight, req.mode === 'deepsky'); },
    };
    p.stageCount = req.mode === 'deepsky' ? (paths('bias').length ? 1 : 0) + (paths('dark').length ? 1 : 0) + (paths('flat').length ? 1 : 0) + (sigmaPass ? 2 : 1) : req.mode === 'trails' ? (paths('dark').length ? 2 : 1) : s.macro.method === 'pyramid' ? 2 : 1;
    try {
      if (!lights.length) throw new Error('There are no accepted light frames to stack');
      const disabled = req.frames.flatMap((f) => (f.detections ?? []).filter((d) => !d.enabled).map((d) => d.id));
      let out: StackOutput;
      if (req.mode === 'trails') out = await stackTrails(ctx, { lights, darks: paths('dark'), settings: s.trails, common: s.common, disabledDetections: disabled });
      else if (req.mode === 'deepsky') out = await stackDeepSky(ctx, { lights, darks: paths('dark'), flats: paths('flat'), biases: paths('bias'), settings: s.deepsky, common: s.common, referenceId: req.referenceId });
      else out = await stackMacro(ctx, { lights, settings: s.macro, common: s.common });
      const seconds = (Date.now() - t0) / 1000; const noise = noiseEstimate(luminance(out.img), out.img.w, out.img.h);
      const extra = { seconds, integration: out.integration || undefined, noiseGain: out.frameNoise && noise > 0 ? out.frameNoise / noise : undefined, dropped: out.dropped?.length ? out.dropped : undefined };
      let info: ResultInfo;
      if (req.slot === 'alt') { this.alt = out.img; this.views.delete('alt'); this.version++; info = { width: out.img.w, height: out.img.h, channels: out.img.c, frames: out.frames, mode: req.mode, createdAt: Date.now(), summary: out.summary, ...this.stats(out.img), ...extra }; }
      else { info = this.setResult(out.img, { mode: req.mode, frames: out.frames, summary: out.summary }, extra); if (out.suggestedCrop) this.emit('suggestCrop', out.suggestedCrop); }
      p.state = 'done'; p.result = info; p.fraction = 1; p.eta = 0; p.stage = 'Finished'; push(true);
    } catch (e: any) {
      if (e instanceof CancelError || this.cancelFlag) { p.state = 'cancelled'; p.stage = 'Cancelled'; } else { p.state = 'error'; p.error = e?.message ?? String(e); p.stage = 'Failed'; }
      p.eta = undefined; push(true);
    } finally { this.jobRunning = false; this.cancelFlag = false; this.pool.setRawSlots(Math.min(4, this.threads)); this.pumpAnalyze(); }
  }

  private emitPreview(img: Img, weight: Float32Array | undefined, stretch: boolean): void {
    const f = Math.max(1, Math.ceil(Math.max(img.w, img.h) / 1100)); const w = Math.floor(img.w / f), h = Math.floor(img.h / f); if (w < 2 || h < 2) return;
    const lin = new Float32Array(w * h * 3); const perCh = weight ? weight.length === img.w * img.h * img.c : false;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const p = (y * f) * img.w + x * f, i = p * img.c, o = (y * w + x) * 3;
      for (let k = 0; k < 3; k++) { const kk = Math.min(k, img.c - 1); let v = img.data[i + kk]; if (weight) { const wt = perCh ? weight[i + kk] : weight[p]; v = wt > 0 ? v / wt : 0; } lin[o + k] = v; } }
    let black = 0, m = 0.5;
    if (stretch) { const lum = new Float32Array(w * h); for (let i = 0; i < w * h; i++) lum[i] = 0.2126 * lin[i * 3] + 0.7152 * lin[i * 3 + 1] + 0.0722 * lin[i * 3 + 2]; const st = robustStats(lum); const a = autoStretch([st.median], [st.mad]); black = a.blacks; m = stretchToMtf(a.stretch); }
    const out = new Uint8ClampedArray(w * h * 4); const lut = encodeLut();
    for (let i = 0, n = w * h; i < n; i++) { for (let k = 0; k < 3; k++) { let v = lin[i * 3 + k]; if (stretch) v = mtf((v - black) / (1 - black), m); out[i * 4 + k] = lut[v <= 0 ? 0 : v >= 1 ? 4096 : (v * 4096) | 0]; } out[i * 4 + 3] = 255; }
    this.emit('preview', { width: w, height: h, data: out.buffer }, [out.buffer as ArrayBuffer]);
  }

  private stats(img: Img): { median: number[]; mad: number[] } {
    const median: number[] = [], mad: number[] = []; for (let k = 0; k < img.c; k++) { const s = robustStats(img.data, img.data.length, k, img.c); median.push(s.median); mad.push(s.mad); } return { median, mad };
  }

  private setResult(img: Img, meta: { mode: Mode; frames: number; summary: string; createdAt?: number }, extra: Partial<ResultInfo> = {}): ResultInfo {
    this.base = img; this.flat = null; this.strokes = []; this.alt = null; this.views.delete('alt');
    this.resultInfo = { width: img.w, height: img.h, channels: img.c, frames: meta.frames, mode: meta.mode, createdAt: meta.createdAt ?? Date.now(), summary: meta.summary, median: [], mad: [], ...extra };
    this.rebuild(); return this.resultInfo;
  }

  /** stack output -> gradient removal (optional) -> retouch strokes. The stack output itself is never modified. */
  private rebuild(): RetouchStroke[] {
    if (!this.base) throw new Error('There is no stacked image yet'); let cur = this.base; const used: RetouchStroke[] = [];
    if (this.background.enabled) { if (!this.flat) { const model = fitBackground(this.base, this.background.degree); this.flat = model ? removeBackground(this.base, model, sharedF32) : this.base; } cur = this.flat; } else this.flat = null;
    if (this.strokes.length) { const copy = allocImg(cur.w, cur.h, cur.c); copy.data.set(cur.data); for (const s of this.strokes) { const r = applyStroke(copy, s); used.push({ ...s, dx: r.dx, dy: r.dy }); } cur = copy; }
    this.result = cur; this.version++; this.views.delete('result'); if (this.resultInfo) Object.assign(this.resultInfo, this.stats(cur)); return used;
  }

  /** Switches gradient removal on or off (or changes its order). Returns the new image statistics. */
  setBackground(bg: BackgroundSettings): { version: number; median: number[]; mad: number[] } {
    if (bg.degree !== this.background.degree || !bg.enabled) this.flat = null; this.background = { ...bg }; this.rebuild(); return { version: this.version, median: this.resultInfo!.median, mad: this.resultInfo!.mad };
  }

  /** Makes the comparison stack the main result. */
  promoteAlt(info: ResultInfo): ResultInfo { if (!this.alt) throw new Error('There is no comparison stack'); const img = this.alt; return this.setResult(img, { mode: info.mode, frames: info.frames, summary: info.summary }, { seconds: info.seconds, integration: info.integration, noiseGain: info.noiseGain, dropped: info.dropped }); }
  dropAlt(): void { this.alt = null; this.views.delete('alt'); }

  // ---- retouch --------------------------------------------------------------------------------
  /** Re-applies the stroke list to the untouched stack output. Returns strokes with the offsets that were used. */
  setRetouch(strokes: RetouchStroke[]): { version: number; strokes: RetouchStroke[] } {
    if (!this.base) throw new Error('There is no stacked image to retouch'); this.strokes = strokes; const out = this.rebuild(); return { version: this.version, strokes: out };
  }

  // ---- viewer ---------------------------------------------------------------------------------
  private async view(src: string, path?: string): Promise<View> {
    let v = this.views.get(src); if (v) return v;
    let img: Img;
    if (src === 'result') { if (!this.result) throw new Error('No stacked image yet'); img = this.result; }
    else if (src === 'alt') { if (!this.alt) throw new Error('No comparison stack yet'); img = this.alt; }
    else { if (!path) throw new Error('Unknown image source'); const r = await this.pool.run<DecodeResult>('decode', { path, demosaic: 'quality' }); img = r.img;
      this.frameViewOrder = this.frameViewOrder.filter((s) => s !== src); this.frameViewOrder.push(src); while (this.frameViewOrder.length > 2) this.views.delete(this.frameViewOrder.shift()!); }
    v = { img, levels: [img], version: this.version }; this.views.set(src, v); return v;
  }
  private level(v: View, l: number): Img { while (v.levels.length <= l) v.levels.push(binImg(v.levels[v.levels.length - 1], 2)); return v.levels[l]; }

  async openView(src: string, path?: string): Promise<ViewInfo> {
    const v = await this.view(src, path); let levels = 1; while (Math.max(v.img.w, v.img.h) / 2 ** (levels - 1) > TILE) levels++;
    return { src, width: v.img.w, height: v.img.h, levels, tile: TILE, version: v.version };
  }

  /** One viewer tile as half-float RGBA. */
  async tile(src: string, level: number, tx: number, ty: number, path?: string): Promise<{ width: number; height: number; data: ArrayBuffer }> {
    const v = await this.view(src, path); const im = this.level(v, level); const x0 = tx * TILE, y0 = ty * TILE; const w = Math.min(TILE, im.w - x0), h = Math.min(TILE, im.h - y0);
    if (w <= 0 || h <= 0) throw new Error('Tile outside the image');
    const out = new Uint16Array(w * h * 4); const one = toHalf(1);
    for (let y = 0; y < h; y++) { let i = ((y0 + y) * im.w + x0) * im.c, o = y * w * 4;
      for (let x = 0; x < w; x++, i += im.c, o += 4) { out[o] = toHalf(im.data[i]); out[o + 1] = toHalf(im.data[i + (im.c > 1 ? 1 : 0)]); out[o + 2] = toHalf(im.data[i + (im.c > 2 ? 2 : 0)]); out[o + 3] = one; } }
    return { width: w, height: h, data: out.buffer as ArrayBuffer };
  }

  /** Small linear RGB copy (float) for the histogram and pixel inspector. */
  async proxy(src: string, maxSize: number, path?: string): Promise<{ width: number; height: number; data: ArrayBuffer }> {
    const v = await this.view(src, path); let l = 0; while (Math.max(v.img.w, v.img.h) / 2 ** l > maxSize) l++;
    const im = this.level(v, l); const out = new Float32Array(im.w * im.h * 3);
    for (let i = 0, n = im.w * im.h; i < n; i++) for (let k = 0; k < 3; k++) out[i * 3 + k] = im.data[i * im.c + Math.min(k, im.c - 1)];
    return { width: im.w, height: im.h, data: out.buffer as ArrayBuffer };
  }

  /** Writes a small display-ready JPEG of the current result (used for the recent-projects list). */
  async resultThumb(id: string, adj: Adjustments): Promise<string> {
    const px = await this.proxy('result', 720); const lin = new Float32Array(px.data); const n = px.width * px.height; const out = Buffer.alloc(n * 3); const p = adjustParams(adj); const tmp = [0, 0, 0];
    for (let i = 0; i < n; i++) { applyAdjust(lin[i * 3], lin[i * 3 + 1], lin[i * 3 + 2], p, tmp); out[i * 3] = Math.round(tmp[0] * 255); out[i * 3 + 1] = Math.round(tmp[1] * 255); out[i * 3 + 2] = Math.round(tmp[2] * 255); }
    const dir = join(this.cacheDir, 'projects'); await mkdir(dir, { recursive: true }); const file = join(dir, `${id.replace(/[^a-z0-9-]/gi, '')}-${Date.now()}.jpg`);
    await sharp(out, { raw: { width: px.width, height: px.height, channels: 3 } }).jpeg({ quality: 86 }).toFile(file); return file;
  }

  // ---- export ---------------------------------------------------------------------------------
  async exportImage(o: ExportOptions, adj: Adjustments, crop: Rect | null): Promise<{ path: string; width: number; height: number; bytes: number }> {
    const src = this.result; if (!src) throw new Error('There is no stacked image to export');
    const r = o.applyCrop && crop ? { x: Math.max(0, Math.round(crop.x)), y: Math.max(0, Math.round(crop.y)), w: Math.round(crop.w), h: Math.round(crop.h) } : { x: 0, y: 0, w: src.w, h: src.h };
    r.w = Math.min(r.w, src.w - r.x); r.h = Math.min(r.h, src.h - r.y); if (r.w < 1 || r.h < 1) throw new Error('The crop area is empty');
    const out = allocImg(r.w, r.h, 3);
    for (let y = 0; y < r.h; y++) { let i = ((r.y + y) * src.w + r.x) * src.c, q = y * r.w * 3; for (let x = 0; x < r.w; x++, i += src.c, q += 3) { out.data[q] = src.data[i]; out.data[q + 1] = src.data[i + (src.c > 1 ? 1 : 0)]; out.data[q + 2] = src.data[i + (src.c > 2 ? 2 : 0)]; } }
    const linear = o.format === 'tiff32' || o.format === 'fits';
    if (!linear) { if (o.applyAdjustments) await this.pool.bands('adjust', { img: out.data, w: out.w, params: adjustParams(adj) }, out.h); else encodeSrgbInPlace(out); }
    await writeExport(o.path, o.format, out, o.quality);
    return { path: o.path, width: out.w, height: out.h, bytes: statSync(o.path).size };
  }

  // ---- project files --------------------------------------------------------------------------
  /** Saves the project description as JSON and the stacked image (if any) beside it as raw 32-bit float data. */
  async saveProject(path: string, project: Project): Promise<void> {
    const body: Project = { ...project, result: this.resultInfo && project.result ? this.resultInfo : null, updatedAt: Date.now() };
    await writeFile(path + '.tmp', JSON.stringify(body, null, 1)); const { rename } = await import('node:fs/promises'); await rename(path + '.tmp', path);
    if (this.base && body.result) {
      const img = this.base; const head = Buffer.alloc(16); head.write('SFR1', 0, 'latin1'); head.writeUInt32LE(img.w, 4); head.writeUInt32LE(img.h, 8); head.writeUInt32LE(img.c, 12);
      const ws = createWriteStream(path + '.data.tmp'); const { done, failed } = watchStream(ws); ws.write(head); const step = 8 << 20;
      for (let o = 0; o < img.data.byteLength; o += step) { const buf = Buffer.from(new Uint8Array(img.data.buffer, img.data.byteOffset + o, Math.min(step, img.data.byteLength - o))); if (!ws.write(buf)) await Promise.race([new Promise((r) => ws.once('drain', r)), failed]); }
      ws.end(); await done; await rename(path + '.data.tmp', path + '.data');
    }
  }

  async loadProject(path: string): Promise<{ project: Project; resultLoaded: boolean; warning?: string }> {
    let project: Project; try { project = JSON.parse(await readFile(path, 'utf8')); } catch (e: any) { throw new Error(`The project file could not be read (${e?.message ?? e})`); }
    if (project?.version !== 1 || !Array.isArray(project.frames)) throw new Error('This is not a StackFlow Studio project file');
    this.base = null; this.flat = null; this.alt = null; this.result = null; this.resultInfo = null; this.strokes = []; this.background = project.background ?? { enabled: false, degree: 2 }; this.views.clear(); this.version++;
    let resultLoaded = false, warning: string | undefined;
    if (project.result) {
      const dataPath = path + '.data';
      try {
        const st = await stat(dataPath); const head = Buffer.alloc(16); const fh = await open(dataPath, 'r'); await fh.read(head, 0, 16, 0); await fh.close();
        const w = head.readUInt32LE(4), h = head.readUInt32LE(8), c = head.readUInt32LE(12);
        if (head.toString('latin1', 0, 4) !== 'SFR1' || st.size !== 16 + w * h * c * 4) throw new Error('image data is incomplete');
        const img = allocImg(w, h, c); const bytes = new Uint8Array(img.data.buffer); let o = 0;
        for await (const chunk of createReadStream(dataPath, { start: 16, highWaterMark: 8 << 20 })) { bytes.set(chunk as Buffer, o); o += (chunk as Buffer).length; }
        const keepBg = this.background; this.setResult(img, { mode: project.result.mode, frames: project.result.frames, summary: project.result.summary, createdAt: project.result.createdAt }, { seconds: project.result.seconds, integration: project.result.integration, noiseGain: project.result.noiseGain, dropped: project.result.dropped });
        this.background = keepBg; this.strokes = project.retouch ?? []; this.rebuild(); resultLoaded = true; project.result = this.resultInfo;
      } catch (e: any) { warning = `The stacked image could not be restored (${e?.message ?? e}). Stack again to recreate it.`; project.result = null; }
    }
    return { project, resultLoaded, warning };
  }

  /** The current stacked image (after retouching), for export and tests. */
  resultImage(): Img | null { return this.result; }

  resetResult(): void { this.base = null; this.flat = null; this.alt = null; this.result = null; this.resultInfo = null; this.strokes = []; this.background = { enabled: false, degree: 2 }; this.views.delete('result'); this.views.delete('alt'); this.version++; }

  async destroy(): Promise<void> { this.stopStats(); await this.pool.destroy(); }
}

export async function ensureDir(p: string): Promise<void> { await mkdir(p, { recursive: true }); }
