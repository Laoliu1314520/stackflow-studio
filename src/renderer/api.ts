// Typed access to the main process (window.sf) and to the engine (direct MessagePort RPC).
import type { Adjustments, BackgroundSettings, ExportOptions, Frame, JobProgress, Mode, Project, Rect, ResultInfo, RetouchStroke, Settings, StackSettings, SysInfo, SysStats, ViewInfo } from '../shared/types';

export interface SfApi {
  forceGlass: boolean; autosaveMs: number;
  connectEngine(): Promise<boolean>; restartEngine(): Promise<boolean>;
  openImages(title: string): Promise<string[]>; openFolder(): Promise<string[]>; openProject(): Promise<string | null>;
  save(o: { title: string; defaultName: string; ext: string; label: string }): Promise<string | null>;
  expandPaths(p: string[]): Promise<string[]>; pathOf(f: File): string;
  getSettings(): Promise<Settings>; setSettings(p: Partial<Settings>): Promise<Settings>;
  setChrome(dark: boolean): Promise<void>; showInFolder(p: string): Promise<void>; info(): Promise<{ version: string; platform: string; cacheDir: string }>;
  ask(o: { message: string; detail?: string; buttons: string[]; cancelId: number }): Promise<number>; setDirty(d: boolean): Promise<void>; closeNow(): Promise<void>; onRequestClose(cb: () => void): void;
  autosaveWrite(id: string, json: string): Promise<boolean>; autosaveList(): Promise<AutosaveEntry[]>; autosaveRead(id: string): Promise<{ project: Project; path: string | null; savedAt: number } | null>; autosaveClear(id: string): Promise<void>;
  cacheInfo(): Promise<{ bytes: number; files: number; path: string }>; cacheClear(): Promise<{ bytes: number; files: number }>; writeText(path: string, text: string): Promise<boolean>; notify(title: string, body: string): Promise<boolean>; openGuide(): Promise<boolean>; versions(): Promise<{ app: string; electron: string; chrome: string; node: string; os: string; arch: string }>;
  toolsApply(req: object): Promise<{ done: number; skipped: number; failed: number; ok: string[]; dest: string | null; firstError?: string }>; videoOpen(path: string): Promise<number>; videoWrite(id: number, position: number, data: Uint8Array): Promise<boolean>; videoClose(id: number, keep: boolean): Promise<number>;
  onEngineDown(cb: () => void): void; onOpenProject(cb: (p: string) => void): void;
}
export interface AutosaveEntry { id: string; name: string; mode: Mode; frames: number; path: string | null; savedAt: number }
export const sf: SfApi = (window as any).sf;

type Listener = (data: any) => void;
class EngineClient {
  private port: MessagePort | null = null; private seq = 1; private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>(); private listeners = new Map<string, Set<Listener>>();
  private ready!: Promise<void>; private setReady!: () => void; generation = 0; private epoch = 0;
  constructor() {
    this.arm();
    window.addEventListener('message', (ev) => { if (ev.source !== window || ev.data?.type !== 'sf-engine-port' || !ev.ports[0]) return;
      this.port?.close(); for (const p of this.pending.values()) p.reject(new Error('The processing engine restarted')); this.pending.clear();
      const restarted = this.epoch !== 0 && ev.data.epoch !== this.epoch; this.epoch = ev.data.epoch;
      this.port = ev.ports[0]; this.port.onmessage = (m) => this.onMessage(m.data); this.generation++; this.setReady(); this.fire('connected', restarted); });
  }
  private arm(): void { this.ready = new Promise((r) => { this.setReady = r; }); }
  down(): void { this.port?.close(); this.port = null; for (const p of this.pending.values()) p.reject(new Error('The processing engine stopped')); this.pending.clear(); this.arm(); }
  private onMessage(m: any): void { if (m.event) { this.fire(m.event, m.data); return; } const p = this.pending.get(m.id); if (!p) return; this.pending.delete(m.id); if (m.error) p.reject(new Error(m.error)); else p.resolve(m.result); }
  private fire(ev: string, data: any): void { this.listeners.get(ev)?.forEach((l) => l(data)); }
  on(ev: string, l: Listener): () => void { if (!this.listeners.has(ev)) this.listeners.set(ev, new Set()); this.listeners.get(ev)!.add(l); return () => this.listeners.get(ev)!.delete(l); }
  async call<T = any>(method: string, params: object = {}): Promise<T> { await this.ready; return new Promise<T>((resolve, reject) => { const id = this.seq++; this.pending.set(id, { resolve, reject }); this.port!.postMessage({ id, method, params }); }); }

  sysInfo = () => this.call<SysInfo>('sysInfo');
  addFrames = (items: { id: string; path: string }[]) => this.call('addFrames', { items });
  removeFrames = (ids: string[]) => this.call('removeFrames', { ids });
  stack = (p: { jobId: string; mode: Mode; frames: Frame[]; settings: StackSettings; referenceId?: string; slot?: 'main' | 'alt' }) => this.call('stack', p);
  setBackground = (background: BackgroundSettings) => this.call<{ version: number; median: number[]; mad: number[] }>('setBackground', { background });
  promoteAlt = (info: ResultInfo) => this.call<ResultInfo>('promoteAlt', { info }); dropAlt = () => this.call('dropAlt');
  cancel = () => this.call('cancel');
  scanTrails = (p: { frames: { id: string; path: string }[]; sigma: number; minLength: number; key: string; disabled?: string[] }) => this.call<{ state: 'done' | 'cancelled'; scanned: number; withTrails: number }>('scanTrails', p); cancelScan = () => this.call('cancelScan');
  photoScan = (p: { items: { id: string; path: string }[]; key: string }) => this.call<{ state: 'done' | 'cancelled'; done: number; failed: number }>('photoScan', p); cancelPhotoScan = () => this.call('cancelPhotoScan');
  timeSlice = (p: { paths: string[]; slices: number; direction: 'right' | 'left' | 'down' | 'up'; out: string }) => this.call<{ state: 'done' | 'cancelled'; width: number; height: number; bytes: number; slices: number }>('timeSlice', p);
  actionSequence = (p: { paths: string[]; out: string }) => this.call<{ state: 'done' | 'cancelled'; width: number; height: number; bytes: number; used: number; of: number; moved: number }>('actionSequence', p); cancelMake = () => this.call('cancelMake');
  superRes = (p: { paths: string[]; out: string }) => this.call<{ state: 'done' | 'cancelled'; width: number; height: number; bytes: number; used: number; of: number; skipped: number; filled: number; shifts: number[][] }>('superRes', p);
  hdrMerge = (p: { paths: string[]; out: string }) => this.call<{ state: 'done' | 'cancelled'; width: number; height: number; bytes: number; used: number; moved: number }>('hdrMerge', p);
  smoothStack = (p: { paths: string[]; out: string; clean: boolean }) => this.call<{ state: 'done' | 'cancelled'; width: number; height: number; bytes: number; used: number; moved: number; shift: number }>('smoothStack', p);
  finalStill = (p: { paths: string[]; gains: number[]; effect: 'none' | 'grow' | 'comet'; out: string }) => this.call<{ state: 'done' | 'cancelled'; width: number; height: number; bytes: number }>('finalStill', p);
  photoPreview = (p: { path: string }) => this.call<{ path: string; width: number; height: number }>('photoPreview', p);
  videoFrame = (p: { path: string; width: number; height: number; gain: number }) => this.call<{ data: ArrayBuffer }>('videoFrame', p); cancelVideo = () => this.call('cancelVideo');
  openView = (src: string, path?: string) => this.call<ViewInfo>('openView', { src, path });
  tile = (src: string, level: number, tx: number, ty: number, path?: string) => this.call<{ width: number; height: number; data: ArrayBuffer }>('tile', { src, level, tx, ty, path });
  proxy = (src: string, maxSize: number, path?: string) => this.call<{ width: number; height: number; data: ArrayBuffer }>('proxy', { src, maxSize, path });
  setRetouch = (strokes: RetouchStroke[]) => this.call<{ version: number; strokes: RetouchStroke[] }>('setRetouch', { strokes });
  exportImage = (options: ExportOptions, adjustments: Adjustments, crop: Rect | null) => this.call<{ path: string; width: number; height: number; bytes: number }>('exportImage', { options, adjustments, crop });
  saveProject = (path: string, project: Project) => this.call('saveProject', { path, project });
  loadProject = (path: string) => this.call<{ project: Project; resultLoaded: boolean; warning?: string }>('loadProject', { path });
  resetResult = () => this.call('resetResult');
  resultThumb = (id: string, adjustments: Adjustments) => this.call<string>('resultThumb', { id, adjustments });
  statsStart = () => this.call('statsStart'); statsStop = () => this.call('statsStop');
}
export const engine = new EngineClient();
// Calls that were in flight when the engine went away are expected to fail; the app reports the restart itself.
window.addEventListener('unhandledrejection', (e) => { if (/processing engine (stopped|restarted)/.test(String(e.reason?.message))) e.preventDefault(); });
export type { JobProgress, SysStats };
export const mediaUrl = (path: string): string => 'sfmedia://local/' + encodeURIComponent(path);
