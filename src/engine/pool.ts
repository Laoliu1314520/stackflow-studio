// Thread pool. Whole-frame tasks (decode, analyse) and row-band kernels share the same workers;
// band jobs jump the queue so the accumulation step never waits behind a backlog of decodes.
import { Worker } from 'node:worker_threads';
import { kernels } from './kernels';
import { tasks } from './tasks';

interface Job { id: number; msg: any; resolve: (v: any) => void; reject: (e: Error) => void }

export class Pool {
  readonly size: number;
  private workers: Worker[] = []; private idle: Worker[] = []; private queue: Job[] = []; private running = new Map<Worker, Job>(); private seq = 1; private dead = false;

  constructor(size: number, workerFile?: string) {
    this.size = workerFile ? Math.max(0, size) : 0;
    for (let i = 0; i < this.size; i++) this.spawn(workerFile!);
  }

  private spawn(file: string): void {
    const w = new Worker(file); this.workers.push(w); this.idle.push(w);
    w.on('message', (m: any) => { const job = this.running.get(w); this.running.delete(w); this.idle.push(w); if (job) { if (m.error) job.reject(new Error(m.error)); else job.resolve(m.result); } this.pump(); });
    w.on('error', (e) => { const job = this.running.get(w); this.running.delete(w); this.workers = this.workers.filter((x) => x !== w); this.idle = this.idle.filter((x) => x !== w);
      if (job) job.reject(e instanceof Error ? e : new Error(String(e))); if (!this.dead) this.spawn(file); this.pump(); });
  }

  private pump(): void {
    while (this.idle.length && this.queue.length) { const w = this.idle.pop()!; const job = this.queue.shift()!; this.running.set(w, job); w.postMessage(job.msg); }
  }

  private submit(msg: any, front: boolean): Promise<any> {
    return new Promise((resolve, reject) => { const job: Job = { id: this.seq++, msg, resolve, reject }; msg.id = job.id; if (front) { let i = 0; while (i < this.queue.length && this.queue[i].msg.band) i++; this.queue.splice(i, 0, job); } else this.queue.push(job); this.pump(); });
  }

  /** Runs a whole-frame task on one worker. */
  async run<T = any>(name: string, args: any): Promise<T> {
    if (this.size === 0) return (await tasks[name](args)).value as T;
    return this.submit({ name, args }, false);
  }

  /** Runs a kernel over `rows` destination rows, split into bands across the workers. */
  async bands(name: string, args: any, rows: number): Promise<any[]> {
    if (this.size === 0 || rows < 64) return [kernels[name](args, 0, rows)];
    const n = Math.min(this.size, Math.ceil(rows / 32)); const jobs: Promise<any>[] = [];
    for (let i = 0; i < n; i++) { const y0 = Math.floor((rows * i) / n), y1 = Math.floor((rows * (i + 1)) / n); jobs.push(this.submit({ band: true, name, args, y0, y1 }, true)); }
    return Promise.all(jobs);
  }

  /** Drops queued (not yet started) whole-frame tasks, e.g. on cancel. */
  clearQueue(reason = 'cancelled'): void { const rest = this.queue.filter((j) => j.msg.band); for (const j of this.queue) if (!j.msg.band) j.reject(new Error(reason)); this.queue = rest; }

  async destroy(): Promise<void> { this.dead = true; this.clearQueue('pool destroyed'); await Promise.all(this.workers.map((w) => w.terminate())); this.workers = []; this.idle = []; }
}
