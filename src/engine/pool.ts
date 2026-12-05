// Thread pool. Whole-frame tasks (decode, analyse) and row-band kernels share the same workers;
// band jobs jump the queue so the accumulation step never waits behind a backlog of decodes.
//
// Two properties matter for large camera RAW files:
//  - Memory. The RAW decoder keeps a heap of roughly 17 bytes per pixel alive in every worker that has ever used it (WebAssembly memory
//    cannot shrink). RAW tasks therefore run only on the first `rawSlots` workers, however many workers there are.
//  - Idle memory. Workers are started when there is work for them and stopped again after a quarter of a minute without any, so the
//    program holds no decoder heaps and no worker threads while you are only looking at a result.
//  - Cancelling. A decode cannot be interrupted from inside, so cancelling a group of jobs stops the workers that are running them and
//    starts fresh ones. The caller's promises reject at once; nothing waits for a decode to finish.
import { Worker } from 'node:worker_threads';
import { kernels } from './kernels';
import { tasks } from './tasks';

interface Job { id: number; msg: any; resolve: (v: any) => void; reject: (e: Error) => void; group: string; raw: boolean }
export interface RunOptions { /** The task uses the camera RAW decoder. */ raw?: boolean }

/** What pipelines see of the pool: the same operations, tagged with a group so that they can be cancelled together. */
export interface PoolApi {
  readonly size: number;
  run<T = any>(name: string, args: any, opts?: RunOptions): Promise<T>;
  bands(name: string, args: any, rows: number): Promise<any[]>;
  /** Drops queued (not yet started) whole-frame tasks of this group. */
  clearQueue(reason?: string): void;
}

export class Pool implements PoolApi {
  readonly size: number;
  private slots: (Worker | null)[] = []; private busy = new Map<number, Job>(); private usedRaw = new Set<number>(); private queue: Job[] = []; private seq = 1; private dead = false; private file?: string;
  private raw = 2; private idleTimer: ReturnType<typeof setTimeout> | null = null;
  /** Workers alive right now (for diagnostics and tests). */
  get alive(): number { return this.slots.filter(Boolean).length; }

  constructor(size: number, workerFile?: string) {
    this.size = workerFile ? Math.max(0, size) : 0; this.file = workerFile; this.raw = Math.min(2, Math.max(1, this.size));
    for (let i = 0; i < this.size; i++) this.slots[i] = null; // started on demand
  }

  /** Stops every worker once nothing has run for `IDLE_MS`; the next job starts fresh ones. */
  private rest(): void {
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; } if (this.dead || this.queue.length || this.busy.size) return;
    this.idleTimer = setTimeout(() => { this.idleTimer = null; if (this.dead || this.queue.length || this.busy.size) return; for (let i = 0; i < this.size; i++) { const w = this.slots[i]; if (!w) continue; this.slots[i] = null; this.usedRaw.delete(i); w.removeAllListeners(); void w.terminate().catch(() => {}); } }, Pool.IDLE_MS); this.idleTimer.unref?.();
  }
  static IDLE_MS = 15000;

  /** How many workers may hold a RAW decoder. */
  get rawSlots(): number { return this.raw; }
  /** Changes the number of RAW workers. Workers above the new limit that hold a decoder heap are replaced as soon as they are idle, which frees it. */
  setRawSlots(n: number): void {
    this.raw = Math.max(1, Math.min(this.size || 1, Math.floor(n)));
    for (const i of [...this.usedRaw]) if (i >= this.raw && !this.busy.has(i)) this.replace(i);
    this.pump();
  }

  private spawn(i: number): void {
    const w = new Worker(this.file!); this.slots[i] = w;
    w.on('message', (m: any) => {
      if (this.slots[i] !== w) return; const job = this.busy.get(i); if (!job || job.id !== m.id) return; this.busy.delete(i);
      if (m.error) job.reject(new Error(m.error)); else job.resolve(m.result);
      if (i >= this.raw && this.usedRaw.has(i)) this.replace(i);
      this.pump(); this.rest();
    });
    w.on('error', (e) => {
      if (this.slots[i] !== w) return; const job = this.busy.get(i); this.busy.delete(i); this.slots[i] = null; this.usedRaw.delete(i);
      if (job) job.reject(e instanceof Error ? e : new Error(String(e))); this.pump(); this.rest();
    });
  }

  /** Stops the worker in a slot (whatever it is doing) and starts a fresh one. */
  private replace(i: number): void {
    const w = this.slots[i]; this.slots[i] = null; this.usedRaw.delete(i);
    if (w) { w.removeAllListeners(); void w.terminate().catch(() => {}); } // (a fresh one starts when the slot is next needed)
  }

  private pump(): void {
    if (!this.queue.length) return;
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }
    const idle: number[] = []; for (let i = 0; i < this.size; i++) if (!this.busy.has(i)) idle.push(i);
    if (!idle.length) return;
    const rest: Job[] = [];
    for (const job of this.queue) {
      // RAW tasks take the lowest free RAW slot; everything else takes the highest free worker, leaving the RAW slots for RAW tasks.
      let k = -1;
      if (job.raw) { for (let j = 0; j < idle.length; j++) if (idle[j] < this.raw) { k = j; break; } }
      else if (idle.length) k = idle.length - 1;
      if (k < 0) { rest.push(job); continue; }
      const i = idle.splice(k, 1)[0]; if (!this.slots[i]) this.spawn(i); this.busy.set(i, job); if (job.raw) this.usedRaw.add(i); this.slots[i]!.postMessage(job.msg);
    }
    this.queue = rest;
  }

  private submit(msg: any, front: boolean, group: string, raw: boolean): Promise<any> {
    return new Promise((resolve, reject) => {
      const job: Job = { id: this.seq++, msg, resolve, reject, group, raw }; msg.id = job.id;
      if (front) { let i = 0; while (i < this.queue.length && this.queue[i].msg.band) i++; this.queue.splice(i, 0, job); } else this.queue.push(job);
      this.pump();
    });
  }

  private async runIn<T>(group: string, name: string, args: any, opts?: RunOptions): Promise<T> {
    if (this.size === 0) return (await tasks[name](args)).value as T;
    return this.submit({ name, args }, false, group, !!opts?.raw);
  }
  private async bandsIn(group: string, name: string, args: any, rows: number): Promise<any[]> {
    if (this.size === 0 || rows < 64) return [kernels[name](args, 0, rows)];
    const n = Math.min(this.size, Math.ceil(rows / 32)); const jobs: Promise<any>[] = [];
    for (let i = 0; i < n; i++) { const y0 = Math.floor((rows * i) / n), y1 = Math.floor((rows * (i + 1)) / n); jobs.push(this.submit({ band: true, name, args, y0, y1 }, true, group, false)); }
    return Promise.all(jobs);
  }
  private clearIn(group: string, reason: string): void { const keep: Job[] = []; for (const j of this.queue) { if (j.group === group && !j.msg.band) j.reject(new Error(reason)); else keep.push(j); } this.queue = keep; }

  /** Runs a whole-frame task on one worker. */
  run<T = any>(name: string, args: any, opts?: RunOptions): Promise<T> { return this.runIn<T>('', name, args, opts); }
  /** Runs a kernel over `rows` destination rows, split into bands across the workers. */
  bands(name: string, args: any, rows: number): Promise<any[]> { return this.bandsIn('', name, args, rows); }
  clearQueue(reason = 'cancelled'): void { this.clearIn('', reason); }

  /** The same pool, with every job tagged so that `abort(group)` can stop exactly these jobs. */
  scope(group: string): PoolApi {
    return { size: this.size, run: (name, args, opts) => this.runIn(group, name, args, opts), bands: (name, args, rows) => this.bandsIn(group, name, args, rows), clearQueue: (reason = 'cancelled') => this.clearIn(group, reason) };
  }

  /**
   * Stops every job of a group now: queued ones are dropped, and workers that are in the middle of one are stopped and replaced.
   * All their promises reject with `reason`. Jobs of other groups are not touched.
   */
  abort(group: string, reason = 'cancelled'): void {
    const keep: Job[] = []; for (const j of this.queue) { if (j.group === group) j.reject(new Error(reason)); else keep.push(j); } this.queue = keep;
    for (const [i, job] of [...this.busy]) if (job.group === group) { this.busy.delete(i); job.reject(new Error(reason)); this.replace(i); }
    this.pump(); this.rest();
  }

  /** Jobs running or waiting, for diagnostics and tests. */
  get pending(): number { return this.queue.length + this.busy.size; }

  async destroy(): Promise<void> {
    this.dead = true; if (this.idleTimer) clearTimeout(this.idleTimer); for (const j of this.queue) j.reject(new Error('pool destroyed')); this.queue = [];
    const ws = this.slots.filter(Boolean) as Worker[]; this.slots = []; for (const job of this.busy.values()) job.reject(new Error('pool destroyed')); this.busy.clear();
    await Promise.all(ws.map((w) => { w.removeAllListeners(); return w.terminate().catch(() => 0); }));
  }
}
