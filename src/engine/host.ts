// Utility-process entry. The main process hands over a MessagePort that is connected straight to the UI,
// so tiles and progress never pass through (or block) the main process.
import { join } from 'node:path';
import os from 'node:os';
import { Engine } from './engine';

// Stacking uses every core. Running the whole engine process just below normal priority lets the interface,
// the compositor and the rest of the desktop pre-empt it, so the window stays smooth while all cores are busy.
try { os.setPriority(process.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not permitted: run at normal priority */ }

declare const process: NodeJS.Process & { parentPort: { on(ev: 'message', cb: (e: { data: any; ports: any[] }) => void): void; postMessage(m: any): void } };

let engine: Engine | null = null; let port: any = null;
const send = (m: any) => { try { port?.postMessage(m); } catch { /* UI went away */ } };

const methods: Record<string, (p: any) => any> = {
  sysInfo: () => engine!.sysInfo(),
  addFrames: (p) => engine!.addFrames(p.items),
  removeFrames: (p) => engine!.removeFrames(p.ids),
  stack: (p) => { void engine!.stack(p); return { started: true }; },
  cancel: () => engine!.cancel(),
  scanTrails: (p) => engine!.scanTrails(p),
  cancelScan: () => engine!.cancelScan(),
  photoScan: (p) => engine!.photoScan(p),
  cancelPhotoScan: () => engine!.cancelPhotoScan(),
  photoPreview: (p) => engine!.photoPreview(p),
  timeSlice: (p) => engine!.timeSlice(p),
  actionSequence: (p) => engine!.actionSequence(p),
  cancelMake: () => engine!.cancelMake(),
  superRes: (p) => engine!.superRes(p),
  hdrMerge: (p) => engine!.hdrMerge(p),
  smoothStack: (p) => engine!.smoothStack(p),
  finalStill: (p) => engine!.finalStill(p),
  videoFrame: (p) => engine!.videoFrame(p),
  cancelVideo: () => engine!.cancelVideo(),
  openView: (p) => engine!.openView(p.src, p.path),
  tile: (p) => engine!.tile(p.src, p.level, p.tx, p.ty, p.path),
  proxy: (p) => engine!.proxy(p.src, p.maxSize, p.path),
  setRetouch: (p) => engine!.setRetouch(p.strokes),
  setBackground: (p) => engine!.setBackground(p.background),
  promoteAlt: (p) => engine!.promoteAlt(p.info),
  dropAlt: () => engine!.dropAlt(),
  exportImage: (p) => engine!.exportImage(p.options, p.adjustments, p.crop),
  saveProject: (p) => engine!.saveProject(p.path, p.project),
  loadProject: (p) => engine!.loadProject(p.path),
  resetResult: () => engine!.resetResult(),
  resultThumb: (p) => engine!.resultThumb(p.id, p.adjustments),
  statsStart: () => engine!.startStats(),
  statsStop: () => engine!.stopStats(),
};

process.parentPort.on('message', (e) => {
  const msg = e.data;
  if (msg?.type === 'init') {
    engine = new Engine({ cacheDir: msg.cacheDir, threads: msg.threads, memoryGb: msg.memoryGb, usage: msg.usage, workerFile: join(__dirname, 'worker.js'), emit: (event, data) => send({ event, data }) });
    process.parentPort.postMessage({ type: 'ready' });
  } else if (msg?.type === 'port') {
    port?.close?.(); port = e.ports[0];
    port.on('message', async (ev: { data: any }) => {
      const { id, method, params } = ev.data ?? {};
      try { const fn = methods[method]; if (!fn) throw new Error(`Unknown engine method "${method}"`); if (!engine) throw new Error('Engine is not initialised'); send({ id, result: await fn(params ?? {}) }); }
      catch (err: any) { send({ id, error: err?.message ?? String(err) }); }
    });
    port.start();
  }
});
process.on('uncaughtException', (err) => { send({ event: 'engineError', data: { message: err?.message ?? String(err) } }); });
