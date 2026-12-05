// Application state. The project lives here; the engine is told what to do and reports back through events.
import { create } from 'zustand';
import { autoStretch } from '../shared/adjust';
import { applyPreset, type Preset } from '../shared/presets';
import { adjustSelfTest } from './selftest';
import { assessFrames, type TrailPolicy, classifyFrames } from '../shared/assess';
import { defaultAdjustments, defaultSettings, withCurrentDefaults, type Adjustments, type BackgroundSettings, type ExportOptions, type Frame, type FrameAssessment, type FrameKind, type JobProgress, type MaskStroke, type Mode, type Project, type Rect, type ResultInfo, type RetouchStroke, type Settings, type StackSettings, type SysInfo, type SysStats } from '../shared/types';
import { engine, sf, type AutosaveEntry } from './api';
import { bumpHistory } from './historygen';

export type Tool = 'pan' | 'crop' | 'mask' | 'heal' | 'clone';
export interface Toast { id: number; kind: 'info' | 'success' | 'error' | 'warn'; text: string; action?: { label: string; run: () => void } }
interface Snapshot { label: string; frames: Record<string, Pick<Frame, 'flag' | 'autoReason' | 'masks' | 'detections'>>; adjustments: Adjustments; crop: Rect | null; retouch: RetouchStroke[]; settings: StackSettings; background: BackgroundSettings | null }

export const MODES: Record<Mode, { title: string; blurb: string; unit: string }> = {
  trails: { title: 'Star Trails', blurb: 'Blend a night of exposures into circling trails, with airplane and satellite streaks removed.', unit: 'exposures' },
  deepsky: { title: 'Deep Sky', blurb: 'Align the stars across your frames and average away the noise to reveal faint nebulae and galaxies.', unit: 'light frames' },
  macro: { title: 'Macro Focus', blurb: 'Fuse a focus bracket into one image that is sharp from front to back.', unit: 'focus slices' },
};

export interface State {
  ready: boolean; settings: Settings; sys: SysInfo | null; stats: SysStats | null; displayGpu: string; version: string; /** the blur behind the glass has been turned off for this session because the window was drawn slowly */ lite: boolean; /** the rendering level of the glass in effect when the setting is Automatic */ glassLevel: import('../shared/liquid').Quality;
  view: 'home' | 'editor' | 'tools' | 'lab'; project: Project | null; projectPath: string | null; dirty: boolean;
  selectedId: string | null; /** frames picked in the library with Shift-click, Ctrl-click or Ctrl+A */ picked: string[]; showResult: boolean; compare: boolean; tool: Tool; brush: number; cloneOffset: { dx: number; dy: number };
  job: JobProgress | null; preview: { width: number; height: number; data: Uint8ClampedArray } | null; resultVersion: number;
  panels: { left: boolean; right: boolean; film: boolean }; modal: null | 'settings' | 'export' | 'shortcuts' | 'report' | 'preset'; rightTab: 'stack' | 'adjust' | 'artifacts'; filter: 'all' | 'accepted' | 'rejected'; importKind: FrameKind;
  inspector: boolean; toasts: Toast[]; undoStack: Snapshot[]; redoStack: Snapshot[]; busy: string | null; zoomLabel: string;
  /** A second stack made with another method, for side-by-side comparison with the current result. */
  alt: { info: ResultInfo; label: string; settings: StackSettings } | null; compareAlt: boolean;
  /** What smart import recognised, shown until the user dismisses it. */
  smart: { reasons: string[]; pending: boolean } | null; autosaves: AutosaveEntry[];
  /** Progress of the trail scan, while one runs. */
  scan: { done: number; total: number; withTrails: number } | null;
  /** Cancel was pressed; the engine is stopping. */
  cancelling: boolean;
  setMode(mode: Mode): void; smartImport(paths?: string[]): Promise<void>; setBackground(bg: BackgroundSettings): Promise<void>; stackAlt(label: string, mut: (s: StackSettings) => void): Promise<void>; useAlt(): Promise<void>; dropAlt(): void;
  saveReport(): Promise<void>; recover(id: string): Promise<void>; discardAutosave(id: string): Promise<void>;
  init(): Promise<void>; setSettings(p: Partial<Settings>): Promise<void>; toast(kind: Toast['kind'], text: string, action?: Toast['action']): void; dismiss(id: number): void;
  newProject(mode: Mode): void; goHome(): void; importDialog(kind?: FrameKind, folder?: boolean): Promise<void>; addFiles(paths: string[], kind?: FrameKind): Promise<void>; removeFrames(ids: string[]): void;
  select(id: string | null): void; pick(id: string, how: 'range' | 'toggle'): void; pickAll(): void; pickClean(): void; copyPicked(): Promise<void>; step(delta: number): void; setFlag(ids: string[], flag: Frame['flag']): void; toggleDetection(frameId: string, detId: string): void; addMask(frameId: string, s: MaskStroke): void; clearMasks(frameId: string): void;
  setAdjust(p: Partial<Adjustments>, commit?: boolean): void; autoAdjust(): void; resetAdjust(): void; setCrop(r: Rect | null): void; addRetouch(s: RetouchStroke): Promise<void>; clearRetouch(): Promise<void>;
  applyPreset(p: Preset): void; savePreset(name: string): Promise<void>; deletePreset(id: string): Promise<void>; saveDiagnostics(): Promise<void>;
  setStack(mut: (s: StackSettings) => void, commit?: boolean): void; setExperience(e: Project['experience']): void; rename(name: string): void; autoSelect(silent?: boolean, derived?: boolean): number;
  startStack(): Promise<void>; cancelStack(): void; runScan(): Promise<boolean>; syncAuto(): void; undo(): Promise<void>; redo(): Promise<void>; commit(label: string): void;
  /** Offers to save unsaved work. Resolves false when the user cancels, so the caller must not continue. */
  guardUnsaved(): Promise<boolean>; startProject(mode: Mode, paths?: string[]): Promise<void>;
  save(saveAs?: boolean): Promise<boolean>; open(path?: string): Promise<void>; exportImage(o: Omit<ExportOptions, 'path'>): Promise<void>; set(p: Partial<State>): void;
}

const TRAIL_REASON = /^(?:\d+ )?(?:airplane|satellite) trails?(?: and (?:\d+ )?(?:airplane|satellite) trails?)?$/i;
let stackWaiting = false; let toastId = 1; let lastCommit = 0; let scanning: Promise<boolean> | null = null; let scanningKey = ''; let scanTimer: ReturnType<typeof setTimeout> | null = null; let pendingAlt: { label: string; settings: StackSettings } | null = null;
const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
const uid = () => crypto.randomUUID();
const KIND_ORDER: FrameKind[] = ['light', 'dark', 'flat', 'bias'];

/** Score and reasons for every light frame (see shared/assess.ts). Memoised on the frame list. */
let lastAssess: { frames: Frame[]; mode: Mode; trails: TrailPolicy; out: Map<string, FrameAssessment> } | null = null;
/** What a trail in a frame means in this project. Star Trails: the user's choice. Deep Sky: the stacking method removes trails, except plain averaging. */
export function trailPolicy(p: Project): TrailPolicy {
  if (p.mode === 'trails') return p.settings.trails.removeStreaks ? (p.settings.trails.trailFrames ?? 'reject') : 'off';
  if (p.mode === 'deepsky') return p.settings.deepsky.method === 'average' ? 'reject' : 'flag';
  return 'off';
}
export function assess(p: Project | null): Map<string, FrameAssessment> {
  if (!p) return new Map(); const trails = trailPolicy(p); if (lastAssess && lastAssess.frames === p.frames && lastAssess.mode === p.mode && lastAssess.trails === trails) return lastAssess.out;
  const out = assessFrames(p.frames, p.mode, { trails }); lastAssess = { frames: p.frames, mode: p.mode, trails, out }; return out;
}

// ---- trail scan: every light frame is compared with its neighbours before stacking, so frames can be accepted or rejected up front.
const hash = (s: string): string => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
/** The frames a scan covers, in sequence order, and the key that identifies this exact scan. Null when the project does not look for trails. */
export function scanPlan(p: Project | null): { frames: Frame[]; key: string } | null {
  if (!p || trailPolicy(p) === 'off') return null; const frames = p.frames.filter((f) => f.kind === 'light' && f.status === 'ready'); if (frames.length < 2) return null;
  return { frames, key: hash(`${p.settings.trails.streakSigma}|${p.settings.trails.streakMinLength}|${frames.map((f) => f.id).join(',')}`) };
}
export const shownLights = (p: Project, filter: string): Frame[] => p.frames.filter((f) => f.kind === 'light' && (filter === 'all' || f.flag === filter));
export const needsScan = (p: Project | null): boolean => { const plan = scanPlan(p); return !!plan && !p!.frames.some((f) => f.status === 'pending') && plan.frames.some((f) => f.scanKey !== plan.key); };
export function scores(p: Project | null): Map<string, number> { const out = new Map<string, number>(); for (const [id, a] of assess(p)) out.set(id, a.score); return out; }
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };

export const useApp = create<State>((set, get) => {
  const touch = (mut: (p: Project) => void, dirty = true) => { const p = get().project; if (!p) return; const next = { ...p }; mut(next); set({ project: next, dirty: dirty || get().dirty }); };
  const snapshot = (label: string): Snapshot | null => { const p = get().project; if (!p) return null; const frames: Snapshot['frames'] = {}; for (const f of p.frames) frames[f.id] = { flag: f.flag, autoReason: f.autoReason, masks: f.masks, detections: f.detections };
    return structuredClone({ label, frames, adjustments: p.adjustments, crop: p.crop, retouch: p.retouch, settings: p.settings, background: p.background ?? null }); };
  const restore = async (s: Snapshot) => { const p = get().project; if (!p) return; const retouchChanged = JSON.stringify(p.retouch) !== JSON.stringify(s.retouch);
    touch((n) => { n.frames = n.frames.map((f) => (s.frames[f.id] ? { ...f, ...structuredClone(s.frames[f.id]) } : f)); n.adjustments = s.adjustments; n.crop = s.crop; n.retouch = s.retouch; n.settings = s.settings; });
    if (retouchChanged && p.result) { await engine.setRetouch(s.retouch); set({ resultVersion: get().resultVersion + 1 }); }
    const bgNow = p.background ?? null, bgThen = s.background ?? null;
    if (JSON.stringify(bgNow) !== JSON.stringify(bgThen)) {
      if (p.result) { set({ busy: 'Modelling the sky background' }); try { const r = await engine.setBackground(bgThen ?? { enabled: false, degree: bgNow?.degree ?? 2 }); touch((n) => { n.background = bgThen ?? undefined; if (n.result) n.result = { ...n.result, median: r.median, mad: r.mad }; }); set({ resultVersion: get().resultVersion + 1 }); } catch (e: any) { get().toast('error', e.message); } finally { set({ busy: null }); } }
      else touch((n) => { n.background = bgThen ?? undefined; });
    } };
  const patchFrame = (id: string, patch: Partial<Frame>) => { const p = get().project; if (!p) return; const i = p.frames.findIndex((f) => f.id === id); if (i < 0) return; const frames = p.frames.slice(); frames[i] = { ...frames[i], ...patch }; set({ project: { ...p, frames } }); };

  return {
    ready: false, settings: { theme: 'system', reducedMotion: 'system', reducedTransparency: false, experience: 'beginner', threads: 0, memoryGb: 0, exportFormat: 'tiff16', recent: [] }, sys: null, stats: null, displayGpu: '', version: '', lite: false, glassLevel: 'high',
    view: 'home', project: null, projectPath: null, dirty: false, selectedId: null, picked: [], showResult: false, compare: false, tool: 'pan', brush: 40, cloneOffset: { dx: 80, dy: 0 },
    job: null, preview: null, resultVersion: 0, panels: { left: true, right: true, film: true }, modal: null, rightTab: 'stack', filter: 'all', importKind: 'light', inspector: false, toasts: [], undoStack: [], redoStack: [], busy: null, zoomLabel: 'Fit', alt: null, compareAlt: false, smart: null, autosaves: [], scan: null, cancelling: false,
    set: (p) => set(p),

    async init() {
      const [settings, info] = await Promise.all([sf.getSettings(), sf.info()]); set({ settings, version: info.version });
      engine.on('frame', ({ id, patch }: { id: string; patch: Partial<Frame> }) => {
        patchFrame(id, patch); const st = get(); const p = st.project;
        if (st.smart?.pending && p && p.frames.length && p.frames.every((f) => f.status !== 'pending')) { // smart import: everything is measured, now sort and recognise
          const c = classifyFrames(p.frames); const kinds: FrameKind[] = ['light', 'dark', 'flat', 'bias'];
          touch((n) => { n.mode = c.mode; n.name = `${MODES[c.mode].title} ${new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`; n.frames = n.frames.map((f) => ({ ...f, kind: c.mode === 'macro' ? 'light' : c.kinds.get(f.id) ?? f.kind })).sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || natural(a.name, b.name)); });
          set({ smart: { reasons: c.reasons, pending: false }, selectedId: get().project!.frames.find((f) => f.kind === 'light')?.id ?? null, rightTab: 'stack' }); get().toast('success', `Recognised as ${MODES[c.mode].title}. ${c.counts.light} light frame${c.counts.light === 1 ? '' : 's'} ready.`);
        }
      });
      engine.on('sys', (stats: SysStats) => set({ stats }));
      engine.on('scan', (d: { done: number; total: number; withTrails: number }) => { if (get().scan) set({ scan: d }); });
      engine.on('preview', (d: { width: number; height: number; data: ArrayBuffer }) => { if (get().job?.state === 'running') set({ preview: { width: d.width, height: d.height, data: new Uint8ClampedArray(d.data) } }); });
      engine.on('suggestCrop', (r: Rect) => { if (!get().project?.crop) touch((p) => { p.crop = r; }); });
      engine.on('engineError', (e: { message: string }) => get().toast('error', `Engine error: ${e.message}`));
      engine.on('job', (j: JobProgress) => {
        const prev = get().job; if (prev && prev.jobId !== j.jobId && prev.state === 'running') return; set(j.state === 'running' ? { job: j } : { job: j, cancelling: false });
        if (j.state === 'running') return; void engine.statsStop();
        if (j.jobId.startsWith('alt:')) { const pend = pendingAlt; pendingAlt = null; set({ preview: null });
          if (j.state === 'done' && j.result && pend) { set({ alt: { info: j.result, label: pend.label, settings: pend.settings }, compareAlt: true, compare: false, showResult: true, resultVersion: get().resultVersion + 1 }); get().toast('success', `Comparison ready: ${pend.label} on the left, the current result on the right.`); }
          else if (j.state === 'error') get().toast('error', j.error ?? 'The comparison stack failed'); else if (j.state === 'cancelled') get().toast('info', 'Comparison cancelled.');
          return; }
        if (j.state === 'done' && j.result) { const res = j.result;
          touch((p) => { const fresh = !p.result; p.result = res; p.retouch = []; if (p.mode === 'deepsky' && (fresh || p.adjustments.stretch === 0)) p.adjustments = { ...p.adjustments, ...autoStretch(res.median, res.mad) }; });
          set({ alt: null, compareAlt: false, showResult: true, preview: null, resultVersion: get().resultVersion + 1, rightTab: get().project?.experience === 'beginner' ? 'adjust' : get().rightTab, undoStack: [], redoStack: [] });
          if (get().settings.notifyDone !== false) void sf.notify('Stack finished', res.summary);
          get().toast('success', res.summary + (j.warnings.length ? `. ${j.warnings.length} warning${j.warnings.length === 1 ? '' : 's'} — see the processing panel.` : '.'));
        } else if (j.state === 'error') { set({ preview: null }); get().toast('error', j.error ?? 'Stacking failed'); if (get().settings.notifyDone !== false) void sf.notify('Stacking failed', j.error ?? 'The stack could not be completed.'); }
        else if (j.state === 'cancelled') { set({ preview: null }); get().toast('info', 'Stacking cancelled. Nothing was changed.'); }
      });
      engine.on('connected', async (restarted: boolean) => { try { set({ sys: await engine.sysInfo() }); } catch { /* ignore */ }
        if (restarted) { const p = get().project; set({ job: null, preview: null }); if (p) { if (p.result) { touch((n) => { n.result = null; n.retouch = []; }); set({ showResult: false }); }
          void engine.addFrames(p.frames.filter((f) => f.status === 'pending').map((f) => ({ id: f.id, path: f.path }))); }
          get().toast('warn', 'The processing engine was restarted. Your project is intact' + (p?.result ? '; stack again to recreate the image.' : '.')); } });
      sf.onEngineDown(() => engine.down()); sf.onOpenProject((p) => void get().open(p));
      sf.onRequestClose(async () => { if (await get().guardUnsaved()) await sf.closeNow(); });
      useApp.subscribe((st, prev) => { if (st.dirty !== prev.dirty) void sf.setDirty(st.dirty); });
      await sf.connectEngine(); set({ ready: true, autosaves: await sf.autosaveList() });
      // Autosave: the project description (not the stacked pixels) is written every 45 seconds while there are unsaved changes.
      // If the app or the computer goes down, Home offers to recover it at the next start.
      setInterval(() => { const st = get(); const p = st.project; if (p && st.dirty && p.frames.length) void sf.autosaveWrite(p.id, JSON.stringify({ project: { ...p, result: null, retouch: [] }, path: st.projectPath, savedAt: Date.now() })); }, sf.autosaveMs || 45000);
    },
    async setSettings(p) { set({ settings: await sf.setSettings(p) }); },
    toast(kind, text, action) { const id = toastId++; set({ toasts: [...get().toasts, { id, kind, text, action }].slice(-4) }); setTimeout(() => get().dismiss(id), kind === 'error' ? 9000 : 5500); },
    dismiss(id) { set({ toasts: get().toasts.filter((t) => t.id !== id) }); },

    newProject(mode) {
      void engine.resetResult(); const now = Date.now();
      set({ project: { version: 1, id: uid(), name: `${MODES[mode].title} ${new Date(now).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`, mode, experience: get().settings.experience, frames: [], settings: defaultSettings(), adjustments: defaultAdjustments(), crop: null, retouch: [], result: null, createdAt: now, updatedAt: now },
        projectPath: null, dirty: false, view: 'editor', selectedId: null, showResult: false, compare: false, tool: 'pan', job: null, preview: null, undoStack: [], redoStack: [], rightTab: 'stack', filter: 'all', importKind: 'light', alt: null, compareAlt: false, smart: null });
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
    removeFrames(ids) { const s = new Set(ids); touch((n) => { n.frames = n.frames.filter((f) => !s.has(f.id)); }); set({ picked: get().picked.filter((x) => !s.has(x)) }); void engine.removeFrames(ids); if (get().selectedId && s.has(get().selectedId!)) set({ selectedId: get().project?.frames.find((f) => f.kind === 'light')?.id ?? null }); },
    select(id) { set({ selectedId: id, picked: [] }); },
    // The frames the library is showing right now (the filter applies), in order.
    pick(id, how) {
      const p = get().project; if (!p) return; const list = shownLights(p, get().filter).map((f) => f.id); const cur = get().picked.length ? get().picked : get().selectedId ? [get().selectedId!] : [];
      if (how === 'toggle') { const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]; set({ picked: next, selectedId: next.includes(id) ? id : next[next.length - 1] ?? get().selectedId }); return; }
      const a = list.indexOf(get().selectedId ?? id), b = list.indexOf(id); if (b < 0) return; const from = a < 0 ? b : Math.min(a, b), to = a < 0 ? b : Math.max(a, b); set({ picked: list.slice(from, to + 1) }); // the anchor (selectedId) stays, so a second Shift-click re-does the range
    },
    pickAll() { const p = get().project; if (!p) return; const ids = shownLights(p, get().filter).map((f) => f.id); set({ picked: ids, selectedId: get().selectedId && ids.includes(get().selectedId!) ? get().selectedId : ids[0] ?? null }); },
    pickClean() { const p = get().project; if (!p) return; if (get().scan || needsScan(p) || p.frames.some((f) => f.status === 'pending')) { get().toast('info', 'The frames are still being checked for trails. Try again in a moment.'); return; } const ids = p.frames.filter((f) => f.kind === 'light' && f.status === 'ready' && !(f.detections ?? []).some((d) => d.enabled)).map((f) => f.id); set({ filter: 'all', picked: ids, selectedId: ids[0] ?? get().selectedId }); if (!ids.length) get().toast('info', 'Every frame has a trail.'); },
    async copyPicked() {
      const p = get().project; if (!p) return; const ids = new Set(get().picked); const files = p.frames.filter((f) => ids.has(f.id)).map((f) => f.path); if (!files.length) return;
      const first = files[0]; const cut = Math.max(first.lastIndexOf('/'), first.lastIndexOf('\\')); const dest = first.slice(0, cut) + (first.includes('\\') ? '\\' : '/') + 'StackFlow selection';
      try { const r = await sf.toolsApply({ action: 'copy', files, dest }); const n = (c: number) => `${c} photograph${c === 1 ? '' : 's'}`;
        get().toast(r.failed ? 'warn' : 'success', `${n(r.done)} copied to “StackFlow selection”, beside the originals.${r.skipped ? ` ${r.skipped} already there, left as they were.` : ''}${r.failed ? ` ${r.failed} could not be copied: ${r.firstError}` : ''}`, r.dest ? { label: 'Show the folder', run: () => void sf.showInFolder(r.dest!) } : undefined); }
      catch (e: any) { get().toast('error', `The photographs could not be copied: ${e?.message ?? e}`); }
    },
    step(delta) { const p = get().project; if (!p) return; const list = p.frames.filter((f) => f.kind === 'light' && (get().filter === 'all' || f.flag === get().filter)); if (!list.length) return; const i = list.findIndex((f) => f.id === get().selectedId); set({ selectedId: list[Math.max(0, Math.min(list.length - 1, (i < 0 ? 0 : i) + delta))].id }); },
    commit(label) {
      // Rapid repeats of the same action (key-repeat on a slider, a burst of brush dabs) collapse into one undo step.
      // The pause that separates two steps is measured from when the screen has caught up with the previous change, not from when the change was
      // requested: on a slow computer the redraw after one key press can take longer than the pause itself, and a held key must still be one step.
      const settle = () => { if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(() => { lastCommit = Date.now(); }, 0)); };
      const now = Date.now(); const st = get().undoStack; if (st.length && st[st.length - 1].label === label && now - lastCommit < 900 && !get().redoStack.length) { lastCommit = now; settle(); return; }
      lastCommit = now; settle(); const s = snapshot(label); if (s) set({ undoStack: [...st.slice(-79), s], redoStack: [] });
    },
    setFlag(ids, flag) { const s = new Set(ids); get().commit(flag === 'rejected' ? 'Reject frames' : 'Restore frames'); touch((n) => { n.frames = n.frames.map((f) => (s.has(f.id) ? { ...f, flag, autoReason: undefined, userKeep: flag === 'accepted' && (f.autoReason || f.userKeep) ? true : f.userKeep } : f)); }); },
    toggleDetection(frameId, detId) { get().commit('Toggle trail removal'); touch((n) => { n.frames = n.frames.map((f) => (f.id === frameId ? { ...f, detections: f.detections?.map((d) => (d.id === detId ? { ...d, enabled: !d.enabled } : d)) } : f)); }); },
    addMask(frameId, s) { get().commit('Paint mask'); touch((n) => { n.frames = n.frames.map((f) => (f.id === frameId ? { ...f, masks: [...(f.masks ?? []), s] } : f)); }); },
    clearMasks(frameId) { get().commit('Clear mask'); touch((n) => { n.frames = n.frames.map((f) => (f.id === frameId ? { ...f, masks: [] } : f)); }); },
    setAdjust(patch, commit) { if (commit) get().commit('Adjust image'); touch((n) => { n.adjustments = { ...n.adjustments, ...patch }; }); },
    autoAdjust() { const r = get().project?.result; if (!r) return; get().commit('Auto tone'); touch((n) => { n.adjustments = { ...n.adjustments, ...autoStretch(r.median, r.mad) }; }); },
    resetAdjust() { get().commit('Reset adjustments'); touch((n) => { n.adjustments = defaultAdjustments(); }); },
    setCrop(r) { get().commit(r ? 'Crop' : 'Remove crop'); touch((n) => { n.crop = r; }); },
    async addRetouch(s) { const p = get().project; if (!p?.result) return; get().commit(s.tool === 'heal' ? 'Heal' : 'Clone'); try { const r = await engine.setRetouch([...p.retouch, s]); touch((n) => { n.retouch = r.strokes; }); set({ resultVersion: get().resultVersion + 1 }); } catch (e: any) { get().toast('error', e.message); } },
    async clearRetouch() { const p = get().project; if (!p?.retouch.length) return; get().commit('Clear retouching'); await engine.setRetouch([]); touch((n) => { n.retouch = []; }); set({ resultVersion: get().resultVersion + 1 }); },
    applyPreset(pr) { const p = get().project; if (!p || pr.mode !== p.mode) return; get().commit(`Apply preset “${pr.name}”`); touch((n) => { const s = structuredClone(n.settings); applyPreset(s, pr); n.settings = s; }); },
    async savePreset(name) { const p = get().project; const nm = name.trim(); if (!p || !nm) return; const mine = (get().settings.presets ?? []).filter((x) => !(x.mode === p.mode && x.name.toLowerCase() === nm.toLowerCase()));
      await get().setSettings({ presets: [...mine, { id: uid(), name: nm, mode: p.mode, description: 'Saved by you.', builtin: false, settings: structuredClone(p.settings) }] }); set({ modal: null }); get().toast('success', `Preset “${nm}” saved.`); },
    async deletePreset(id) { await get().setSettings({ presets: (get().settings.presets ?? []).filter((x) => x.id !== id) }); },
    async saveDiagnostics() {
      const path = await sf.save({ title: 'Save diagnostics report', defaultName: 'StackFlow Studio diagnostics.md', ext: 'md', label: 'Markdown document' }); if (!path) return;
      const st = get(); const sys = st.sys; const v = await sf.versions(); const cache = await sf.cacheInfo(); let colour: string;
      try { const r = adjustSelfTest(); colour = `${r.ok ? 'agree' : 'DO NOT AGREE'} — largest difference ${r.maxDiff} of 255 over ${r.cases} test colours (renderer: ${r.renderer})`; } catch (e: any) { colour = `could not be checked (${e.message})`; }
      const s = st.settings; const job = st.job; const p = st.project;
      const lines = ['# StackFlow Studio diagnostics', '', `Created ${new Date().toISOString()}. This report contains no file names, folder names or photographs.`, '',
        '## Application', '', `- Version: ${v.app}`, `- Runtime: Electron ${v.electron}, Chromium ${v.chrome}, Node ${v.node}`, `- System: ${v.os} (${v.arch})`, '',
        '## Hardware', '', `- Processor: ${sys?.cpuModel ?? 'unknown'} (${sys?.threads ?? '?'} logical cores)`, `- Memory: ${sys ? (sys.ramTotal / 2 ** 30).toFixed(1) + ' GB' : 'unknown'}`, `- Display GPU: ${st.displayGpu || 'unknown'}`,
        ...(sys?.gpus ?? []).map((g) => `- GPU reported by the engine: ${g.name}${g.vramTotal ? `, ${(g.vramTotal / 2 ** 30).toFixed(1)} GB` : ''}`), `- Stacking runs on: ${sys?.compute.gpuNote ?? 'the CPU'}`, '',
        '## Checks', '', `- Viewer and export colour maths: ${colour}`, `- Processing engine: ${sys ? 'running' : 'not connected'}`, '',
        '## Settings', '', `- Theme: ${s.theme}; motion: ${s.reducedMotion}; reduced transparency: ${s.reducedTransparency ? 'on' : 'off'}; lighter look when drawing is slow: ${s.autoLite === false ? 'off' : 'automatic'}${get().lite ? ' (in effect in this session)' : ''}`, `- Worker threads: ${s.threads || 'automatic'}; memory for stacking: ${s.memoryGb ? s.memoryGb + ' GB' : 'automatic'}`, `- Default experience: ${s.experience}; export format: ${s.exportFormat}; notify when finished: ${s.notifyDone === false ? 'off' : 'on'}`, `- Saved presets: ${(s.presets ?? []).length}`, `- Thumbnail cache: ${(cache.bytes / 2 ** 20).toFixed(1)} MB in ${cache.files} files`, '',
        '## Current session', '', p ? `- Open project: ${MODES[p.mode].title}, ${p.frames.length} frames (${p.frames.filter((f) => f.status === 'error').length} unreadable), ${p.result ? `result ${p.result.width} × ${p.result.height} px` : 'no result yet'}` : '- No project open',
        job ? `- Last job: ${job.state}${job.stage ? `, stage “${job.stage}”` : ''}${job.error ? `, error: ${job.error}` : ''}; ${job.warnings.length} warnings` : '- No stacking job in this session', p?.result?.seconds ? `- Last stack took ${hms(p.result.seconds)}` : ''].filter((x) => x !== '');
      try { await sf.writeText(path, lines.join('\n') + '\n'); get().toast('success', 'Diagnostics report saved.'); } catch (e: any) { get().toast('error', `The report could not be saved: ${e.message}`); } },
    setStack(mut, commit = true) { if (commit) get().commit('Change stacking settings'); touch((n) => { const s = structuredClone(n.settings); mut(s); n.settings = s; }); },
    setExperience(e) { touch((n) => { n.experience = e; }); void get().setSettings({ experience: e }); },
    rename(name) { touch((n) => { n.name = name.trim() || n.name; }); },

    /** Rejects the frames the assessment found unusable, and says why. Frames the user restored are left alone. */
    autoSelect(silent, derived) {
      const p = get().project; if (!p) return 0; const a = assess(p); const reasons = new Map<string, string>();
      for (const f of p.frames) { if (f.kind !== 'light' || f.flag !== 'accepted' || f.userKeep) continue; const bad = a.get(f.id)?.issues.find((i) => i.severity === 'reject'); if (bad) reasons.set(f.id, bad.text); }
      if (reasons.size) { if (!derived) get().commit('Auto-select frames'); touch((n) => { n.frames = n.frames.map((f) => (reasons.has(f.id) ? { ...f, flag: 'rejected', autoReason: reasons.get(f.id) } : f)); }); }
      if (!silent) get().toast('info', reasons.size ? `${reasons.size} frame${reasons.size === 1 ? '' : 's'} rejected automatically. The library shows why; restore any of them with P.` : 'All frames look usable — none rejected.');
      return reasons.size;
    },

    /**
     * Keeps the automatic accept/reject marks in step with what is known about the frames. Runs when the files have been read and checked for
     * trails, and whenever a finding or an option changes. Frames you restored yourself (P) are never rejected again, and frames you rejected
     * yourself stay rejected.
     */
    syncAuto() {
      const p = get().project; if (!p || get().job?.state === 'running' || get().scan || p.frames.some((f) => f.status === 'pending') || needsScan(p)) return;
      const policy = trailPolicy(p); const auto = p.settings.common.autoReject;
      const back = new Set(p.frames.filter((f) => f.flag === 'rejected' && TRAIL_REASON.test(f.autoReason ?? '') && (policy !== 'reject' || !auto || !(f.detections ?? []).some((d) => d.enabled))).map((f) => f.id));
      if (back.size) touch((n) => { n.frames = n.frames.map((f) => (back.has(f.id) ? { ...f, flag: 'accepted' as const, autoReason: undefined } : f)); });
      if (auto) get().autoSelect(true, true);
    },

    async startStack() {
      const p = get().project; if (!p || get().job?.state === 'running') return;
      // The button is live as soon as the light frames are read; darks, flats and bias frames may still be on their way (on a slow disk they
      // can take a while). Stack then waits for them and starts by itself, instead of answering with a note and doing nothing.
      if (p.frames.some((f) => f.status === 'pending')) {
        if (stackWaiting) return; stackWaiting = true; get().toast('info', 'Still reading your files. Stacking starts as soon as they are read.');
        try { for (let t = 0; t < 4500 && get().project?.id === p.id && get().project!.frames.some((f) => f.status === 'pending'); t++) await new Promise((r) => setTimeout(r, 200)); } finally { stackWaiting = false; }
        if (get().project?.id !== p.id || get().job?.state === 'running') return;
        if (get().project!.frames.some((f) => f.status === 'pending')) { get().toast('warn', 'Your files are still being read, so nothing was stacked yet. Press Stack again when the library shows them all.'); return; }
      }
      // Trails are looked for before anything is stacked, so that frames with a trail can be left out or have it erased.
      // A check that is already running may be stopped and started again when the project changes under it (files still arriving, a setting
      // moved). Stack waits for a check that matches the project as it is now, instead of giving up quietly when the first one was stopped.
      if (needsScan(get().project) || get().scan) {
        get().toast('info', 'Checking the frames for trails first. Stacking starts right after.');
        for (let tries = 0; tries < 6 && (needsScan(get().project) || get().scan); tries++) { const ok = await get().runScan(); if (get().job?.state === 'running' || get().project?.id !== p.id) return; if (!ok && !needsScan(get().project)) break; }
        if (needsScan(get().project)) { get().toast('warn', 'The frames could not be checked for trails, so nothing was stacked. Press Stack again; if this repeats, set “Exposures with a trail” so that trails are not looked for.'); return; }
      }
      get().syncAuto();
      const cur = get().project!; const lights = cur.frames.filter((f) => f.kind === 'light' && f.flag === 'accepted' && f.status === 'ready');
      const need = cur.mode === 'trails' ? 2 : 2; if (lights.length < need) { get().toast('warn', `Add at least ${need} ${MODES[cur.mode].unit} to stack.`); return; }
      const sc = scores(cur); const best = cur.settings.deepsky.referenceId && lights.some((f) => f.id === cur.settings.deepsky.referenceId) ? cur.settings.deepsky.referenceId : [...lights].sort((a, b) => (sc.get(b.id) ?? 0) - (sc.get(a.id) ?? 0))[0]?.id;
      void engine.dropAlt(); const jobId = uid(); set({ alt: null, compareAlt: false, job: { jobId, state: 'running', stage: 'Preparing', stageIndex: 0, stageCount: 1, done: 0, total: lights.length, fraction: 0, accepted: 0, rejected: 0, airplanes: 0, satellites: 0, elapsed: 0, warnings: [] }, preview: null, tool: 'pan', compare: false });
      void engine.statsStart();
      try { await engine.stack({ jobId, mode: cur.mode, frames: cur.frames.filter((f) => f.status === 'ready'), settings: cur.settings, referenceId: best }); } catch (e: any) { set({ job: null }); get().toast('error', e.message); }
    },
    cancelStack() { if (get().job?.state !== 'running' || get().cancelling) return; set({ cancelling: true }); void engine.cancel(); },
    /** Scans the light frames for aircraft and satellite trails. Resolves true when every frame carries a current result. */
    async runScan() {
      if (scanning) return scanning;
      const p = get().project; const plan = scanPlan(p); if (!p || !plan) return true; if (!needsScan(p)) return true;
      const disabled = p.frames.flatMap((f) => (f.detections ?? []).filter((d) => !d.enabled).map((d) => d.id));
      set({ scan: { done: 0, total: plan.frames.length, withTrails: 0 } }); scanningKey = plan.key;
      scanning = (async () => {
        try { const r = await engine.scanTrails({ frames: plan.frames.map((f) => ({ id: f.id, path: f.path })), sigma: p.settings.trails.streakSigma, minLength: p.settings.trails.streakMinLength, key: plan.key, disabled }); return r.state === 'done' && get().project?.id === p.id; }
        catch (e: any) { get().toast('error', `Looking for trails failed: ${e.message}`); return false; }
        finally { scanning = null; scanningKey = ''; set({ scan: null }); }
      })();
      return scanning;
    },

    setMode(mode) { const p = get().project; if (!p || p.mode === mode) return; if (p.result) void engine.resetResult(); touch((n) => { n.mode = mode; n.result = null; n.retouch = []; n.crop = null; if (mode === 'macro') n.frames = n.frames.map((f) => ({ ...f, kind: 'light' as const })); }); set({ showResult: false, compare: false, alt: null, compareAlt: false, undoStack: [], redoStack: [] }); },
    async smartImport(pathsArg) {
      const paths = pathsArg ?? (await sf.openFolder()); if (!paths.length) { if (pathsArg) get().toast('info', 'No supported image files were found.'); return; } if (!(await get().guardUnsaved())) return;
      get().newProject('deepsky'); set({ smart: { reasons: [], pending: true } }); await get().addFiles(paths, 'light');
    },
    async setBackground(bg) { const p = get().project; if (!p?.result) return; get().commit(bg.enabled ? 'Remove sky gradient' : 'Restore sky gradient'); set({ busy: 'Modelling the sky background' });
      try { const r = await engine.setBackground(bg); touch((n) => { n.background = bg; if (n.result) n.result = { ...n.result, median: r.median, mad: r.mad }; if (n.mode === 'deepsky') n.adjustments = { ...n.adjustments, ...autoStretch(r.median, r.mad) }; }); set({ resultVersion: get().resultVersion + 1 }); }
      catch (e: any) { get().toast('error', e.message); } finally { set({ busy: null }); } },
    async stackAlt(label, mut) {
      const p = get().project; if (!p?.result || get().job?.state === 'running') return; const settings = structuredClone(p.settings); mut(settings); const lights = p.frames.filter((f) => f.kind === 'light' && f.flag === 'accepted' && f.status === 'ready');
      const sc = scores(p); const best = [...lights].sort((a, b) => (sc.get(b.id) ?? 0) - (sc.get(a.id) ?? 0))[0]?.id; const jobId = 'alt:' + uid(); pendingAlt = { label, settings };
      set({ job: { jobId, state: 'running', stage: 'Preparing', stageIndex: 0, stageCount: 1, done: 0, total: lights.length, fraction: 0, accepted: 0, rejected: 0, airplanes: 0, satellites: 0, elapsed: 0, warnings: [] }, preview: null, tool: 'pan', compare: false, compareAlt: false }); void engine.statsStart();
      try { await engine.stack({ jobId, mode: p.mode, frames: p.frames.filter((f) => f.status === 'ready'), settings, referenceId: p.settings.deepsky.referenceId ?? best, slot: 'alt' }); } catch (e: any) { pendingAlt = null; set({ job: null }); get().toast('error', e.message); }
    },
    async useAlt() { const a = get().alt; const p = get().project; if (!a || !p) return; try { const info = await engine.promoteAlt(a.info); touch((n) => { n.result = info; n.settings = a.settings; n.retouch = []; }); set({ alt: null, compareAlt: false, resultVersion: get().resultVersion + 1, undoStack: [], redoStack: [] }); get().toast('success', `${a.label} is now the result.`); } catch (e: any) { get().toast('error', e.message); } },
    dropAlt() { void engine.dropAlt(); set({ alt: null, compareAlt: false }); },
    async saveReport() { const p = get().project; if (!p?.result) return; const path = await sf.save({ title: 'Save processing report', defaultName: `${p.name.replace(/[<>:"/\\|?*]/g, '')} report.md`, ext: 'md', label: 'Markdown document' }); if (!path) return;
      try { await sf.writeText(path, reportMarkdown(p, get().job)); get().toast('success', 'Report saved.', { label: 'Show in folder', run: () => void sf.showInFolder(path) }); } catch (e: any) { get().toast('error', `The report could not be saved: ${e.message}`); } },
    async recover(id) { const a = await sf.autosaveRead(id); if (!a) { get().toast('error', 'That autosave can no longer be read.'); set({ autosaves: await sf.autosaveList() }); return; } if (!(await get().guardUnsaved())) return; void engine.resetResult();
      const p = a.project; p.adjustments = { ...defaultAdjustments(), ...p.adjustments }; p.settings = withCurrentDefaults(p.settings); p.frames = p.frames.map((f) => ({ ...f, status: 'pending' as const, thumb: undefined, error: undefined })); p.result = null; p.retouch = [];
      set({ project: p, projectPath: a.path, dirty: true, view: 'editor', selectedId: p.frames.find((f) => f.kind === 'light')?.id ?? null, showResult: false, compare: false, tool: 'pan', job: null, preview: null, undoStack: [], redoStack: [], rightTab: 'stack', alt: null, compareAlt: false, smart: null });
      await engine.addFrames(p.frames.map((f) => ({ id: f.id, path: f.path }))); get().toast('info', 'Recovered. Frames, selections, masks and settings are back; stack again to recreate the image.'); },
    async discardAutosave(id) { await sf.autosaveClear(id); set({ autosaves: await sf.autosaveList() }); },

    async undo() { const st = get().undoStack; const s = st[st.length - 1]; if (!s) return; const cur = snapshot(s.label)!; set({ undoStack: st.slice(0, -1), redoStack: [...get().redoStack, cur] }); await restore(s); },
    async redo() { const st = get().redoStack; const s = st[st.length - 1]; if (!s) return; const cur = snapshot(s.label)!; set({ redoStack: st.slice(0, -1), undoStack: [...get().undoStack, cur] }); await restore(s); },

    async guardUnsaved() {
      const p = get().project; if (!p || !get().dirty || (!p.frames.length && !p.result)) return true;
      if (get().job?.state === 'running') { const r = await sf.ask({ message: 'Stacking is still running.', detail: 'Leaving now cancels it. The project itself is not changed.', buttons: ['Keep stacking', 'Cancel stacking and continue'], cancelId: 0 }); if (r !== 1) return false; get().cancelStack(); }
      const r = await sf.ask({ message: `Save changes to “${p.name}”?`, detail: 'Your changes will be lost if you do not save them.', buttons: ['Save', 'Do not save', 'Cancel'], cancelId: 2 });
      if (r === 2) return false; if (r === 0) return get().save(); await sf.autosaveClear(p.id); set({ autosaves: await sf.autosaveList() }); return true;
    },
    async startProject(mode, paths) { if (!(await get().guardUnsaved())) return; get().newProject(mode); if (paths?.length) await get().addFiles(paths, 'light'); },
    async save(saveAs) {
      const p = get().project; if (!p) return false; let path = get().projectPath;
      if (!path || saveAs) { path = await sf.save({ title: 'Save project', defaultName: p.name.replace(/[<>:"/\\|?*]/g, '') + '.sfproj', ext: 'sfproj', label: 'StackFlow Studio project' }); if (!path) return false; }
      set({ busy: 'Saving project' });
      try { await engine.saveProject(path, p); let thumb = p.frames.find((f) => f.kind === 'light' && f.thumb)?.thumb; if (p.result) { try { thumb = await engine.resultThumb(p.id, p.adjustments); } catch { /* keep frame thumbnail */ } }
        const recent = [{ path, name: p.name, mode: p.mode, thumb, updatedAt: Date.now() }, ...get().settings.recent.filter((r) => r.path !== path)].slice(0, 12); await get().setSettings({ recent });
        set({ projectPath: path, dirty: false }); void sf.autosaveClear(p.id).then(async () => set({ autosaves: await sf.autosaveList() })); get().toast('success', 'Project saved.'); return true;
      } catch (e: any) { get().toast('error', `The project could not be saved: ${e.message}`); return false; } finally { set({ busy: null }); }
    },
    async open(pathArg) {
      if (!(await get().guardUnsaved())) return; const path = pathArg ?? (await sf.openProject()); if (!path) return; set({ busy: 'Opening project' });
      try { const r = await engine.loadProject(path); const p = r.project; p.adjustments = { ...defaultAdjustments(), ...p.adjustments }; p.settings = withCurrentDefaults(p.settings); p.frames = p.frames.map((f) => ({ ...f, status: 'pending' as const, thumb: undefined, error: undefined }));
        set({ alt: null, compareAlt: false, smart: null, project: p, projectPath: path, dirty: false, view: 'editor', selectedId: p.frames.find((f) => f.kind === 'light')?.id ?? null, showResult: r.resultLoaded, compare: false, tool: 'pan', job: null, preview: null, undoStack: [], redoStack: [], resultVersion: get().resultVersion + 1, rightTab: r.resultLoaded ? 'adjust' : 'stack' });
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
useApp.subscribe((s, prev) => { if (s.undoStack !== prev.undoStack || s.redoStack !== prev.redoStack) bumpHistory(); });
// Start the trail scan by itself once every file has been read, and again when the sequence or the sensitivity changes. A scan that no
// longer matches the project is stopped.
useApp.subscribe((s, prev) => {
  if (s.project === prev.project && s.job === prev.job && s.scan === prev.scan) return;
  const plan = scanPlan(s.project);
  if (scanning && (!plan || plan.key !== scanningKey)) void engine.cancelScan(); // the running scan no longer matches the project
  if (scanTimer) { clearTimeout(scanTimer); scanTimer = null; }
  if (s.job?.state === 'running') return;
  if (!needsScan(s.project)) { if (s.project && !s.scan) queueMicrotask(() => useApp.getState().syncAuto()); return; }
  if (scanning && plan && plan.key === scanningKey) return; // already being scanned
  scanTimer = setTimeout(function again() { scanTimer = null; const st = useApp.getState(); if (st.job?.state === 'running' || !needsScan(st.project)) return; if (scanning) { scanTimer = setTimeout(again, 120); return; } void st.runScan(); }, 400);
});

const hms = (sec: number) => { const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), r = Math.round(sec % 60); return h ? `${h} h ${m} min` : m ? `${m} min ${r} s` : `${r} s`; };
export { hms };
/** Processing report as Markdown: what was stacked, how, what was left out and why. */
export function reportMarkdown(p: Project, job: JobProgress | null): string {
  const r = p.result!; const a = assess(p); const lights = p.frames.filter((f) => f.kind === 'light'); const used = lights.filter((f) => f.flag === 'accepted'), rejected = lights.filter((f) => f.flag === 'rejected'); const st = p.settings;
  const cal = (['dark', 'flat', 'bias'] as const).map((k) => [k, p.frames.filter((f) => f.kind === k).length] as const).filter(([, n]) => n);
  const method = p.mode === 'trails' ? `Blend: ${st.trails.blend}; clean background: ${st.trails.cleanBackground ? 'on' : 'off'}; sky equalisation: ${st.trails.equalize ? 'on' : 'off'}; trail removal: ${st.trails.removeStreaks ? `on (threshold ${st.trails.streakSigma} sigma)` : 'off'}`
    : p.mode === 'deepsky' ? `Method: ${st.deepsky.method}${st.deepsky.method === 'sigma' ? ` (kappa ${st.deepsky.kappa})` : ''}; transform: ${st.deepsky.transform}; resampling: ${st.deepsky.interpolation}; background matching: ${st.deepsky.normalize ? 'on' : 'off'}; quality weighting: ${st.deepsky.weighting ? 'on' : 'off'}`
    : `Method: ${st.macro.method}; alignment: ${st.macro.align ? 'on' : 'off'}; exposure matching: ${st.macro.matchExposure ? 'on' : 'off'}; halo suppression: ${st.macro.haloClamp ? 'on' : 'off'}`;
  const lines = [`# ${p.name}`, '', `Processing report from StackFlow Studio, ${new Date(r.createdAt).toLocaleString()}.`, '', '## Result', '', `- ${r.summary}.`, `- Image size: ${r.width} × ${r.height} pixels.`];
  if (r.seconds) lines.push(`- Processing time: ${hms(r.seconds)}.`); if (r.integration) lines.push(`- Total exposure of the frames used: ${hms(r.integration)}.`);
  if (r.noiseGain) lines.push(`- Measured background noise: ${r.noiseGain.toFixed(1)} times lower than in a typical single frame${p.mode === 'deepsky' ? ` (the ideal for ${r.frames} equal frames is ${Math.sqrt(r.frames).toFixed(1)})` : ''}.`);
  if (p.background?.enabled) lines.push(`- Sky gradient removed (polynomial of order ${p.background.degree}).`); if (p.crop) lines.push(`- Crop: ${Math.round(p.crop.w)} × ${Math.round(p.crop.h)} pixels.`); if (p.retouch.length) lines.push(`- ${p.retouch.length} retouching stroke${p.retouch.length === 1 ? '' : 's'}.`);
  lines.push('', '## Settings', '', `- Mode: ${MODES[p.mode].title} (${p.experience === 'beginner' ? 'automatic settings' : 'professional settings'}).`, `- ${method}.`, `- RAW demosaicing: ${st.common.demosaic}.`); if (cal.length) lines.push(`- Calibration frames: ${cal.map(([k, n]) => `${n} ${k}`).join(', ')}.`);
  lines.push('', '## Frames', '', `${used.length} used, ${rejected.length} rejected, of ${lights.length}.`, '', '| Frame | Score | Status | Notes |', '|---|---|---|---|');
  for (const f of lights) { const as = a.get(f.id); const notes = [f.autoReason, ...(as?.issues.map((i) => i.text) ?? []), ...(f.detections ?? []).map((d) => `${d.kind} trail ${d.enabled ? 'removed' : 'kept'}`), f.masks?.length ? 'painted mask' : '', f.userKeep ? 'restored by you' : ''].filter((x, i, arr) => x && arr.indexOf(x) === i);
    lines.push(`| ${f.name} | ${as?.score ?? ''} | ${f.status === 'error' ? 'unreadable' : f.flag} | ${notes.join('; ')} |`); }
  if (r.dropped?.length) { lines.push('', '## Left out during stacking', ''); for (const d of r.dropped) lines.push(`- ${d.name}: ${d.reason}`); }
  if (job?.state === 'done' && job.warnings.length) { lines.push('', '## Warnings', ''); for (const w of job.warnings) lines.push(`- ${w}`); }
  lines.push('', 'Source photographs were only read. Adjustments, crop and retouching are stored in the project and do not alter the stacked data.', ''); return lines.join('\n');
}
