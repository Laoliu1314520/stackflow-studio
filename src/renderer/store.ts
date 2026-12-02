// Application state. The project lives here; the engine is told what to do and reports back through events.
import { create } from 'zustand';
import { autoStretch } from '../shared/adjust';
import { defaultAdjustments, defaultSettings, type Adjustments, type ExportOptions, type Frame, type FrameKind, type JobProgress, type MaskStroke, type Mode, type Project, type Rect, type RetouchStroke, type Settings, type StackSettings, type SysInfo, type SysStats } from '../shared/types';
import { engine, sf } from './api';

export type Tool = 'pan' | 'crop' | 'mask' | 'heal' | 'clone';
export interface Toast { id: number; kind: 'info' | 'success' | 'error' | 'warn'; text: string; action?: { label: string; run: () => void } }
interface Snapshot { label: string; frames: Record<string, Pick<Frame, 'flag' | 'autoReason' | 'masks' | 'detections'>>; adjustments: Adjustments; crop: Rect | null; retouch: RetouchStroke[]; settings: StackSettings }

export const MODES: Record<Mode, { title: string; blurb: string; unit: string }> = {
  trails: { title: 'Star Trails', blurb: 'Blend a night of exposures into circling trails, with airplane and satellite streaks removed.', unit: 'exposures' },
  deepsky: { title: 'Deep Sky', blurb: 'Align the stars across your frames and average away the noise to reveal faint nebulae and galaxies.', unit: 'light frames' },
  macro: { title: 'Macro Focus', blurb: 'Fuse a focus bracket into one image that is sharp from front to back.', unit: 'focus slices' },
};

export interface State {
  ready: boolean; settings: Settings; sys: SysInfo | null; stats: SysStats | null; displayGpu: string; version: string;
  view: 'home' | 'editor'; project: Project | null; projectPath: string | null; dirty: boolean;
  selectedId: string | null; showResult: boolean; compare: boolean; tool: Tool; brush: number; cloneOffset: { dx: number; dy: number };
  job: JobProgress | null; preview: { width: number; height: number; data: Uint8ClampedArray } | null; resultVersion: number;
  panels: { left: boolean; right: boolean; film: boolean }; modal: null | 'settings' | 'export' | 'shortcuts'; rightTab: 'stack' | 'adjust' | 'artifacts'; filter: 'all' | 'accepted' | 'rejected'; importKind: FrameKind;
  inspector: boolean; toasts: Toast[]; undoStack: Snapshot[]; redoStack: Snapshot[]; busy: string | null; zoomLabel: string;
  init(): Promise<void>; setSettings(p: Partial<Settings>): Promise<void>; toast(kind: Toast['kind'], text: string, action?: Toast['action']): void; dismiss(id: number): void;
  newProject(mode: Mode): void; goHome(): void; importDialog(kind?: FrameKind, folder?: boolean): Promise<void>; addFiles(paths: string[], kind?: FrameKind): Promise<void>; removeFrames(ids: string[]): void;
  select(id: string | null): void; step(delta: number): void; setFlag(ids: string[], flag: Frame['flag']): void; toggleDetection(frameId: string, detId: string): void; addMask(frameId: string, s: MaskStroke): void; clearMasks(frameId: string): void;
  setAdjust(p: Partial<Adjustments>, commit?: boolean): void; autoAdjust(): void; resetAdjust(): void; setCrop(r: Rect | null): void; addRetouch(s: RetouchStroke): Promise<void>; clearRetouch(): Promise<void>;
  setStack(mut: (s: StackSettings) => void, commit?: boolean): void; setExperience(e: Project['experience']): void; rename(name: string): void; autoSelect(silent?: boolean): number;
  startStack(): Promise<void>; cancelStack(): void; undo(): Promise<void>; redo(): Promise<void>; commit(label: string): void;
  /** Offers to save unsaved work. Resolves false when the user cancels, so the caller must not continue. */
  guardUnsaved(): Promise<boolean>; startProject(mode: Mode, paths?: string[]): Promise<void>;
  save(saveAs?: boolean): Promise<boolean>; open(path?: string): Promise<void>; exportImage(o: Omit<ExportOptions, 'path'>): Promise<void>; set(p: Partial<State>): void;
}

let toastId = 1; let lastCommit = 0;
const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
const uid = () => crypto.randomUUID();
const KIND_ORDER: FrameKind[] = ['light', 'dark', 'flat', 'bias'];

/** Quality score 0..100 for every light frame, relative to the best frame of the project. */
export function scores(p: Project | null): Map<string, number> {
  const out = new Map<string, number>(); if (!p) return out; const lights = p.frames.filter((f) => f.kind === 'light' && f.quality);
  if (p.mode === 'macro') { const mx = Math.max(1e-9, ...lights.map((f) => f.quality!.sharpness ?? 0)); for (const f of lights) out.set(f.id, Math.round(100 * Math.min(1, (f.quality!.sharpness ?? 0) / mx))); return out; }
  // Night sky: star count relative to the typical frame (cloud, dew and haze lower it); deep sky also weighs star sharpness against the best frame.
  const stars = lights.map((f) => f.quality!.stars ?? 0).sort((a, b) => a - b); const medStars = Math.max(1, stars[stars.length >> 1] ?? 1); const fw = lights.map((f) => f.quality!.fwhm).filter((v): v is number => !!v); const minF = fw.length ? Math.min(...fw) : 0;
  for (const f of lights) { const q = f.quality!; const sN = Math.min(1, (q.stars ?? 0) / medStars); const w = q.fwhm && minF ? Math.min(1, minF / q.fwhm) : 0; out.set(f.id, Math.round(100 * (p.mode === 'deepsky' ? 0.5 * sN + 0.5 * w : sN))); }
  return out;
}
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };

export const useApp = create<State>((set, get) => {
  const touch = (mut: (p: Project) => void, dirty = true) => { const p = get().project; if (!p) return; const next = { ...p }; mut(next); set({ project: next, dirty: dirty || get().dirty }); };
  const snapshot = (label: string): Snapshot | null => { const p = get().project; if (!p) return null; const frames: Snapshot['frames'] = {}; for (const f of p.frames) frames[f.id] = { flag: f.flag, autoReason: f.autoReason, masks: f.masks, detections: f.detections };
    return structuredClone({ label, frames, adjustments: p.adjustments, crop: p.crop, retouch: p.retouch, settings: p.settings }); };
  const restore = async (s: Snapshot) => { const p = get().project; if (!p) return; const retouchChanged = JSON.stringify(p.retouch) !== JSON.stringify(s.retouch);
    touch((n) => { n.frames = n.frames.map((f) => (s.frames[f.id] ? { ...f, ...structuredClone(s.frames[f.id]) } : f)); n.adjustments = s.adjustments; n.crop = s.crop; n.retouch = s.retouch; n.settings = s.settings; });
    if (retouchChanged && p.result) { await engine.setRetouch(s.retouch); set({ resultVersion: get().resultVersion + 1 }); } };
  const patchFrame = (id: string, patch: Partial<Frame>) => { const p = get().project; if (!p) return; const i = p.frames.findIndex((f) => f.id === id); if (i < 0) return; const frames = p.frames.slice(); frames[i] = { ...frames[i], ...patch }; set({ project: { ...p, frames } }); };

  return {
    ready: false, settings: { theme: 'system', reducedMotion: 'system', reducedTransparency: false, experience: 'beginner', threads: 0, memoryGb: 0, exportFormat: 'tiff16', recent: [] }, sys: null, stats: null, displayGpu: '', version: '',
    view: 'home', project: null, projectPath: null, dirty: false, selectedId: null, showResult: false, compare: false, tool: 'pan', brush: 40, cloneOffset: { dx: 80, dy: 0 },
    job: null, preview: null, resultVersion: 0, panels: { left: true, right: true, film: true }, modal: null, rightTab: 'stack', filter: 'all', importKind: 'light', inspector: false, toasts: [], undoStack: [], redoStack: [], busy: null, zoomLabel: 'Fit',
    set: (p) => set(p),

    async init() {
      const [settings, info] = await Promise.all([sf.getSettings(), sf.info()]); set({ settings, version: info.version });
      engine.on('frame', ({ id, patch }: { id: string; patch: Partial<Frame> }) => patchFrame(id, patch));
      engine.on('sys', (stats: SysStats) => set({ stats }));
      engine.on('preview', (d: { width: number; height: number; data: ArrayBuffer }) => { if (get().job?.state === 'running') set({ preview: { width: d.width, height: d.height, data: new Uint8ClampedArray(d.data) } }); });
      engine.on('suggestCrop', (r: Rect) => { if (!get().project?.crop) touch((p) => { p.crop = r; }); });
      engine.on('engineError', (e: { message: string }) => get().toast('error', `Engine error: ${e.message}`));
      engine.on('job', (j: JobProgress) => {
        const prev = get().job; if (prev && prev.jobId !== j.jobId && prev.state === 'running') return; set({ job: j });
        if (j.state === 'running') return; void engine.statsStop();
        if (j.state === 'done' && j.result) { const res = j.result;
          touch((p) => { const fresh = !p.result; p.result = res; p.retouch = []; if (p.mode === 'deepsky' && (fresh || p.adjustments.stretch === 0)) p.adjustments = { ...p.adjustments, ...autoStretch(res.median, res.mad) }; });
          set({ showResult: true, preview: null, resultVersion: get().resultVersion + 1, rightTab: get().project?.experience === 'beginner' ? 'adjust' : get().rightTab, undoStack: [], redoStack: [] });
          get().toast('success', res.summary + (j.warnings.length ? `. ${j.warnings.length} warning${j.warnings.length === 1 ? '' : 's'} — see the processing panel.` : '.'));
        } else if (j.state === 'error') { set({ preview: null }); get().toast('error', j.error ?? 'Stacking failed'); }
        else if (j.state === 'cancelled') { set({ preview: null }); get().toast('info', 'Stacking cancelled. Nothing was changed.'); }
      });
      engine.on('connected', async (restarted: boolean) => { try { set({ sys: await engine.sysInfo() }); } catch { /* ignore */ }
        if (restarted) { const p = get().project; set({ job: null, preview: null }); if (p) { if (p.result) { touch((n) => { n.result = null; n.retouch = []; }); set({ showResult: false }); }
          void engine.addFrames(p.frames.filter((f) => f.status === 'pending').map((f) => ({ id: f.id, path: f.path }))); }
          get().toast('warn', 'The processing engine was restarted. Your project is intact' + (p?.result ? '; stack again to recreate the image.' : '.')); } });
      sf.onEngineDown(() => engine.down()); sf.onOpenProject((p) => void get().open(p));
      sf.onRequestClose(async () => { if (await get().guardUnsaved()) await sf.closeNow(); });
      useApp.subscribe((st, prev) => { if (st.dirty !== prev.dirty) void sf.setDirty(st.dirty); });
      await sf.connectEngine(); set({ ready: true });
    },
    async setSettings(p) { set({ settings: await sf.setSettings(p) }); },
    toast(kind, text, action) { const id = toastId++; set({ toasts: [...get().toasts, { id, kind, text, action }].slice(-4) }); setTimeout(() => get().dismiss(id), kind === 'error' ? 9000 : 5500); },
    dismiss(id) { set({ toasts: get().toasts.filter((t) => t.id !== id) }); },

    newProject(mode) {
      void engine.resetResult(); const now = Date.now();
      set({ project: { version: 1, id: uid(), name: `${MODES[mode].title} ${new Date(now).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`, mode, experience: get().settings.experience, frames: [], settings: defaultSettings(), adjustments: defaultAdjustments(), crop: null, retouch: [], result: null, createdAt: now, updatedAt: now },
        projectPath: null, dirty: false, view: 'editor', selectedId: null, showResult: false, compare: false, tool: 'pan', job: null, preview: null, undoStack: [], redoStack: [], rightTab: 'stack', filter: 'all', importKind: 'light' });
    },
    goHome() { set({ view: 'home', tool: 'pan' }); },
    async importDialog(kind, folder) { const k = kind ?? get().importKind; const paths = folder ? await sf.openFolder() : await sf.openImages(`Import ${k} frames`); if (paths.length) await get().addFiles(paths, k); },
    async addFiles(paths, kind) {
      const p = get().project; if (!p) return; const k = kind ?? get().importKind; const have = new Set(p.frames.filter((f) => f.kind === k).map((f) => f.path));
      const fresh: Frame[] = paths.filter((x) => !have.has(x)).map((path) => ({ id: uid(), path, name: path.split(/[\\/]/).pop() ?? path, kind: k, status: 'pending', flag: 'accepted' }));
      if (!fresh.length) { get().toast('info', paths.length ? 'Those files are already in the project.' : 'No supported image files were found.'); return; }
      touch((n) => { n.frames = [...n.frames, ...fresh].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || natural(a.name, b.name)); });
      if (!get().selectedId) set({ selectedId: get().project!.frames.find((f) => f.kind === 'light')?.id ?? null });
      await engine.addFrames(fresh.map((f) => ({ id: f.id, path: f.path })));
      get().toast('info', `${fresh.length} ${k} frame${fresh.length === 1 ? '' : 's'} added.` + (paths.length > fresh.length ? ` ${paths.length - fresh.length} already in the project.` : ''));
    },
    removeFrames(ids) { const s = new Set(ids); touch((n) => { n.frames = n.frames.filter((f) => !s.has(f.id)); }); void engine.removeFrames(ids); if (get().selectedId && s.has(get().selectedId!)) set({ selectedId: get().project?.frames.find((f) => f.kind === 'light')?.id ?? null }); },
    select(id) { set({ selectedId: id }); },
    step(delta) { const p = get().project; if (!p) return; const list = p.frames.filter((f) => f.kind === 'light' && (get().filter === 'all' || f.flag === get().filter)); if (!list.length) return; const i = list.findIndex((f) => f.id === get().selectedId); set({ selectedId: list[Math.max(0, Math.min(list.length - 1, (i < 0 ? 0 : i) + delta))].id }); },
    commit(label) {
      // Rapid repeats of the same action (key-repeat on a slider, a burst of brush dabs) collapse into one undo step.
      const now = Date.now(); const st = get().undoStack; if (st.length && st[st.length - 1].label === label && now - lastCommit < 900 && !get().redoStack.length) { lastCommit = now; return; }
      lastCommit = now; const s = snapshot(label); if (s) set({ undoStack: [...st.slice(-79), s], redoStack: [] });
    },
    setFlag(ids, flag) { const s = new Set(ids); get().commit(flag === 'rejected' ? 'Reject frames' : 'Restore frames'); touch((n) => { n.frames = n.frames.map((f) => (s.has(f.id) ? { ...f, flag, autoReason: undefined } : f)); }); },
    toggleDetection(frameId, detId) { get().commit('Toggle trail removal'); touch((n) => { n.frames = n.frames.map((f) => (f.id === frameId ? { ...f, detections: f.detections?.map((d) => (d.id === detId ? { ...d, enabled: !d.enabled } : d)) } : f)); }); },
    addMask(frameId, s) { get().commit('Paint mask'); touch((n) => { n.frames = n.frames.map((f) => (f.id === frameId ? { ...f, masks: [...(f.masks ?? []), s] } : f)); }); },
    clearMasks(frameId) { get().commit('Clear mask'); touch((n) => { n.frames = n.frames.map((f) => (f.id === frameId ? { ...f, masks: [] } : f)); }); },
    setAdjust(patch, commit) { if (commit) get().commit('Adjust image'); touch((n) => { n.adjustments = { ...n.adjustments, ...patch }; }); },
    autoAdjust() { const r = get().project?.result; if (!r) return; get().commit('Auto tone'); touch((n) => { n.adjustments = { ...n.adjustments, ...autoStretch(r.median, r.mad) }; }); },
    resetAdjust() { get().commit('Reset adjustments'); touch((n) => { n.adjustments = defaultAdjustments(); }); },
    setCrop(r) { get().commit(r ? 'Crop' : 'Remove crop'); touch((n) => { n.crop = r; }); },
    async addRetouch(s) { const p = get().project; if (!p?.result) return; get().commit(s.tool === 'heal' ? 'Heal' : 'Clone'); try { const r = await engine.setRetouch([...p.retouch, s]); touch((n) => { n.retouch = r.strokes; }); set({ resultVersion: get().resultVersion + 1 }); } catch (e: any) { get().toast('error', e.message); } },
    async clearRetouch() { const p = get().project; if (!p?.retouch.length) return; get().commit('Clear retouching'); await engine.setRetouch([]); touch((n) => { n.retouch = []; }); set({ resultVersion: get().resultVersion + 1 }); },
    setStack(mut, commit = true) { if (commit) get().commit('Change stacking settings'); touch((n) => { const s = structuredClone(n.settings); mut(s); n.settings = s; }); },
    setExperience(e) { touch((n) => { n.experience = e; }); void get().setSettings({ experience: e }); },
    rename(name) { touch((n) => { n.name = name.trim() || n.name; }); },

    /** Rejects clear outliers before stacking and says why. Returns how many frames were rejected. */
    autoSelect(silent) {
      const p = get().project; if (!p) return 0; const lights = p.frames.filter((f) => f.kind === 'light' && f.flag === 'accepted' && f.quality); const reasons = new Map<string, string>();
      if (p.mode === 'deepsky' && lights.length >= 4) { const mf = median(lights.map((f) => f.quality!.fwhm ?? 0).filter(Boolean)), ms = median(lights.map((f) => f.quality!.stars ?? 0));
        for (const f of lights) { const q = f.quality!; if (mf && q.fwhm && q.fwhm > mf * 1.6) reasons.set(f.id, `Stars are ${(q.fwhm / mf).toFixed(1)}× wider than usual (blur or wind)`); else if (ms >= 10 && (q.stars ?? 0) < ms * 0.4) reasons.set(f.id, 'Far fewer stars than the other frames (cloud or dew)'); } }
      if (p.mode === 'trails' && lights.length >= 4) { const mb = median(lights.map((f) => f.quality!.background ?? 0)); for (const f of lights) if (mb > 0 && (f.quality!.background ?? 0) > Math.max(mb * 4, mb + 0.08)) reasons.set(f.id, 'Much brighter than the other frames (stray light)'); }
      if (p.mode === 'macro' && lights.length >= 4) { const ms = median(lights.map((f) => f.quality!.sharpness ?? 0)); for (const f of lights) if (ms > 0 && (f.quality!.sharpness ?? 0) < ms * 0.2) reasons.set(f.id, 'No sharp area found (motion blur or missed focus)'); }
      if (reasons.size) { get().commit('Auto-select frames'); touch((n) => { n.frames = n.frames.map((f) => (reasons.has(f.id) ? { ...f, flag: 'rejected', autoReason: reasons.get(f.id) } : f)); }); }
      if (!silent) get().toast('info', reasons.size ? `${reasons.size} frame${reasons.size === 1 ? '' : 's'} rejected automatically. Open the library to see why.` : 'All frames look consistent — none rejected.');
      return reasons.size;
    },

    async startStack() {
      const p = get().project; if (!p || get().job?.state === 'running') return;
      if (p.frames.some((f) => f.status === 'pending')) { get().toast('info', 'Still reading your files. Stacking can start in a moment.'); return; }
      if (p.settings.common.autoReject) get().autoSelect(true);
      const cur = get().project!; const lights = cur.frames.filter((f) => f.kind === 'light' && f.flag === 'accepted' && f.status === 'ready');
      const need = cur.mode === 'trails' ? 2 : 2; if (lights.length < need) { get().toast('warn', `Add at least ${need} ${MODES[cur.mode].unit} to stack.`); return; }
      const sc = scores(cur); const best = cur.settings.deepsky.referenceId && lights.some((f) => f.id === cur.settings.deepsky.referenceId) ? cur.settings.deepsky.referenceId : [...lights].sort((a, b) => (sc.get(b.id) ?? 0) - (sc.get(a.id) ?? 0))[0]?.id;
      const jobId = uid(); set({ job: { jobId, state: 'running', stage: 'Preparing', stageIndex: 0, stageCount: 1, done: 0, total: lights.length, fraction: 0, accepted: 0, rejected: 0, airplanes: 0, satellites: 0, elapsed: 0, warnings: [] }, preview: null, tool: 'pan', compare: false });
      void engine.statsStart();
      try { await engine.stack({ jobId, mode: cur.mode, frames: cur.frames.filter((f) => f.status === 'ready'), settings: cur.settings, referenceId: best }); } catch (e: any) { set({ job: null }); get().toast('error', e.message); }
    },
    cancelStack() { void engine.cancel(); },

    async undo() { const st = get().undoStack; const s = st[st.length - 1]; if (!s) return; const cur = snapshot(s.label)!; set({ undoStack: st.slice(0, -1), redoStack: [...get().redoStack, cur] }); await restore(s); },
    async redo() { const st = get().redoStack; const s = st[st.length - 1]; if (!s) return; const cur = snapshot(s.label)!; set({ redoStack: st.slice(0, -1), undoStack: [...get().undoStack, cur] }); await restore(s); },

    async guardUnsaved() {
      const p = get().project; if (!p || !get().dirty || (!p.frames.length && !p.result)) return true;
      if (get().job?.state === 'running') { const r = await sf.ask({ message: 'Stacking is still running.', detail: 'Leaving now cancels it. The project itself is not changed.', buttons: ['Keep stacking', 'Cancel stacking and continue'], cancelId: 0 }); if (r !== 1) return false; get().cancelStack(); }
      const r = await sf.ask({ message: `Save changes to “${p.name}”?`, detail: 'Your changes will be lost if you do not save them.', buttons: ['Save', 'Do not save', 'Cancel'], cancelId: 2 });
      if (r === 2) return false; if (r === 0) return get().save(); return true;
    },
    async startProject(mode, paths) { if (!(await get().guardUnsaved())) return; get().newProject(mode); if (paths?.length) await get().addFiles(paths, 'light'); },
    async save(saveAs) {
      const p = get().project; if (!p) return false; let path = get().projectPath;
      if (!path || saveAs) { path = await sf.save({ title: 'Save project', defaultName: p.name.replace(/[<>:"/\\|?*]/g, '') + '.sfproj', ext: 'sfproj', label: 'StackFlow Studio project' }); if (!path) return false; }
      set({ busy: 'Saving project' });
      try { await engine.saveProject(path, p); let thumb = p.frames.find((f) => f.kind === 'light' && f.thumb)?.thumb; if (p.result) { try { thumb = await engine.resultThumb(p.id, p.adjustments); } catch { /* keep frame thumbnail */ } }
        const recent = [{ path, name: p.name, mode: p.mode, thumb, updatedAt: Date.now() }, ...get().settings.recent.filter((r) => r.path !== path)].slice(0, 12); await get().setSettings({ recent });
        set({ projectPath: path, dirty: false }); get().toast('success', 'Project saved.'); return true;
      } catch (e: any) { get().toast('error', `The project could not be saved: ${e.message}`); return false; } finally { set({ busy: null }); }
    },
    async open(pathArg) {
      if (!(await get().guardUnsaved())) return; const path = pathArg ?? (await sf.openProject()); if (!path) return; set({ busy: 'Opening project' });
      try { const r = await engine.loadProject(path); const p = r.project; p.frames = p.frames.map((f) => ({ ...f, status: 'pending' as const, thumb: undefined, error: undefined }));
        set({ project: p, projectPath: path, dirty: false, view: 'editor', selectedId: p.frames.find((f) => f.kind === 'light')?.id ?? null, showResult: r.resultLoaded, compare: false, tool: 'pan', job: null, preview: null, undoStack: [], redoStack: [], resultVersion: get().resultVersion + 1, rightTab: r.resultLoaded ? 'adjust' : 'stack' });
        await engine.addFrames(p.frames.map((f) => ({ id: f.id, path: f.path }))); if (r.warning) get().toast('warn', r.warning);
        await get().setSettings({ recent: [{ path, name: p.name, mode: p.mode, thumb: get().settings.recent.find((x) => x.path === path)?.thumb, updatedAt: Date.now() }, ...get().settings.recent.filter((x) => x.path !== path)].slice(0, 12) });
      } catch (e: any) { get().toast('error', e.message); if (/could not be read/.test(e.message)) await get().setSettings({ recent: get().settings.recent.filter((x) => x.path !== path) }); } finally { set({ busy: null }); }
    },
    async exportImage(o) {
      const p = get().project; if (!p?.result) return; const ext = o.format === 'jpeg' ? 'jpg' : o.format === 'png16' ? 'png' : o.format === 'fits' ? 'fits' : 'tif';
      const label = { tiff16: 'TIFF, 16-bit', tiff32: 'TIFF, 32-bit float', png16: 'PNG, 16-bit', jpeg: 'JPEG', fits: 'FITS, 32-bit float' }[o.format];
      const path = await sf.save({ title: 'Export image', defaultName: `${p.name.replace(/[<>:"/\\|?*]/g, '')}.${ext}`, ext, label }); if (!path) return; set({ busy: 'Exporting image', modal: null });
      try { const r = await engine.exportImage({ ...o, path }, p.adjustments, p.crop); await get().setSettings({ exportFormat: o.format });
        get().toast('success', `Exported ${r.width} × ${r.height} px, ${(r.bytes / 2 ** 20).toFixed(1)} MB.`, { label: 'Show in folder', run: () => void sf.showInFolder(r.path) }); }
      catch (e: any) { get().toast('error', `Export failed: ${e.message}`); } finally { set({ busy: null }); }
    },
  };
});
