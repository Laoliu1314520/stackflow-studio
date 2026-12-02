import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { Engine, type StackRequest } from '../src/engine/engine';
import type { Img } from '../src/engine/image';
import { defaultSettings, type Frame, type FrameKind, type JobProgress, type Mode, type StackSettings } from '../src/shared/types';

export const tmp = (name: string) => mkdtempSync(join(tmpdir(), `sf-${name}-`));
export const WORKER = join(process.cwd(), 'dist/engine/worker.js');

export function makeEngine(opts: { workers?: number } = {}) {
  const events: { event: string; data: any }[] = [];
  const engine = new Engine({ cacheDir: tmp('cache'), threads: opts.workers ?? 0, workerFile: opts.workers ? WORKER : undefined, memoryGb: 2, emit: (event, data) => events.push({ event, data }) });
  return { engine, events };
}
export const frames = (paths: string[], kind: FrameKind = 'light'): Frame[] => paths.map((p, i) => ({ id: `${kind}${i}`, path: p, name: basename(p), kind, status: 'ready', flag: 'accepted' }));

export async function runStack(engine: Engine, events: { event: string; data: any }[], mode: Mode, fr: Frame[], patch: (s: StackSettings) => void = () => {}, referenceId?: string) {
  const settings = defaultSettings(); patch(settings); const req: StackRequest = { jobId: 'job-' + Math.random().toString(36).slice(2), mode, frames: fr, settings, referenceId };
  const start = events.length; await engine.stack(req);
  const mine = events.slice(start); const last = mine.filter((e) => e.event === 'job').pop()!.data as JobProgress;
  const patches = new Map<string, Partial<Frame>>(); for (const e of mine) if (e.event === 'frame') patches.set(e.data.id, { ...(patches.get(e.data.id) ?? {}), ...e.data.patch });
  return { job: last, result: engine.resultImage(), patches, events: mine };
}

export function psnr(a: Img, b: Img, margin = 0, region?: { x: number; y: number; w: number; h: number }): number {
  const r = region ?? { x: margin, y: margin, w: a.w - 2 * margin, h: a.h - 2 * margin }; let e = 0, n = 0;
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) for (let k = 0; k < 3; k++) { const d = a.data[(y * a.w + x) * a.c + k] - b.data[(y * b.w + x) * b.c + k]; e += d * d; n++; }
  return 10 * Math.log10(1 / (e / n + 1e-20));
}
/** Mean absolute gradient: a simple sharpness measure. */
export function sharpness(a: Img, margin = 8): number { let s = 0, n = 0; for (let y = margin; y < a.h - margin; y++) for (let x = margin; x < a.w - margin; x++) { const i = (y * a.w + x) * a.c + 1; s += Math.abs(a.data[i] - a.data[i - a.c]) + Math.abs(a.data[i] - a.data[i - a.w * a.c]); n++; } return s / n; }
export const at = (a: Img, x: number, y: number, k = 1): number => a.data[(Math.round(y) * a.w + Math.round(x)) * a.c + k];
