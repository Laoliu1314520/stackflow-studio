// The tools beside the three stacking workspaces: pick the best shots, sort a shoot into its series, make a time-lapse.
// The measurements come from the engine, the decisions from shared/tools.ts; this file is the three screens and their state.
import { motion } from 'motion/react';
import { useEffect, useMemo, useRef } from 'react';
import { create } from 'zustand';
import type { Mode } from '../shared/types';
import { cull, deflickerGains, findSeries, isRawPath, LABEL, TIMELAPSE_DEFAULTS, VIDEO_SIZES, type Photo, type Pick, type Series, type TimelapseSettings, type TrailEffect, type Verdict, type VideoSize } from '../shared/tools';
import { engine, mediaUrl, sf } from './api';
import { AnimatedSegmentedControl, GlassCard, GlassDropdown, GlassProgressBar, GlassSlider, GlassToggle, LiquidGlassButton } from './glass';
import { useApp } from './store';
import { encodeVideo, pickFormat } from './video';

export type Tool = 'cull' | 'sort' | 'timelapse';
export const TOOLS: Record<Tool, { title: string; blurb: string; lead: string }> = {
  cull: { title: 'Pick the best', blurb: 'Finds the blurred and burnt-out shots, and the sharpest of every group of similar ones.', lead: 'Choose a folder from a shoot. Every photograph is measured for sharpness and exposure, shots of the same scene are compared, and each gets a verdict with the reason. You can overrule any of them before anything happens to a file.' },
  sort: { title: 'Sort a shoot', blurb: 'Finds the star-trail runs, time-lapses, bursts and brackets in a card full of files.', lead: 'Choose the folder you copied from the card. The capture times and settings show which files belong together; each series can be opened in the right workspace or copied into a folder of its own.' },
  timelapse: { title: 'Make a time-lapse', blurb: 'Turns a sequence into a video, with the flicker taken out and star trails that grow if you like.', lead: 'Choose the frames of a sequence. They are played in the order they were taken; frames that are brighter or darker than their neighbours are evened out.' },
};
const dirOf = (p: string) => p.slice(0, Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))); const sepOf = (p: string) => (p.includes('\\') ? '\\' : '/'); const baseOf = (p: string) => p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
const byTime = (a: Photo, b: Photo) => (a.meta?.time ?? Infinity) - (b.meta?.time ?? Infinity) || a.name.localeCompare(b.name, undefined, { numeric: true });

interface VideoResult { path: string; bytes: number; frames: number; seconds: number; width: number; height: number; fps: number; format: string }
interface ToolsState {
  tool: Tool; photos: Photo[]; key: string; progress: { done: number; total: number } | null; failed: number;
  strictness: number; override: Record<string, Verdict>; filter: 'all' | Verdict;
  tl: TimelapseSettings; video: { done: number; total: number } | null; videoResult: VideoResult | null; previewTick: number;
  open(tool: Tool, paths?: string[]): Promise<void>; choose(kind: 'folder' | 'files'): Promise<void>; load(paths: string[]): Promise<void>; clear(): void;
  setOverride(id: string, v: Verdict | null): void; set(p: Partial<ToolsState>): void;
  copyKeepers(): Promise<void>; moveRejects(): Promise<void>; writeLabels(): Promise<void>; copySeries(s: Series): Promise<void>; openIn(mode: Mode, s: Series): Promise<void>;
  makeVideo(): Promise<void>; cancelVideo(): void;
}
let seq = 0; let stopVideo = false; const preview: { data: Uint8ClampedArray | null; w: number; h: number } = { data: null, w: 0, h: 0 };
const toast = (kind: 'info' | 'success' | 'warn' | 'error', text: string, action?: { label: string; run: () => void }) => useApp.getState().toast(kind, text, action);
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

export const useTools = create<ToolsState>((set, get) => ({
  tool: 'cull', photos: [], key: '', progress: null, failed: 0, strictness: 0.5, override: {}, filter: 'all', tl: { ...TIMELAPSE_DEFAULTS }, video: null, videoResult: null, previewTick: 0,
  set: (p) => set(p),
  async open(tool, paths) { set({ tool, videoResult: null, filter: 'all' }); useApp.getState().set({ view: 'tools' }); if (paths) await get().load(paths); },
  async choose(kind) { const picked = kind === 'folder' ? await sf.openFolder() : await sf.openImages('Choose photographs'); if (picked.length) await get().load(await sf.expandPaths(picked)); },
  async load(paths) {
    const key = `scan${++seq}`; const photos: Photo[] = paths.map((path, i) => ({ id: `${key}-${i}`, path, name: baseOf(path) }));
    set({ photos, key, progress: paths.length ? { done: 0, total: paths.length } : null, failed: 0, override: {}, videoResult: null });
    if (!paths.length) return;
    try { const r = await engine.photoScan({ items: photos.map(({ id, path }) => ({ id, path })), key }); if (get().key === key) { set({ progress: null, failed: r.failed }); if (r.failed) toast('warn', `${plural(r.failed, 'file')} could not be read and ${r.failed === 1 ? 'is' : 'are'} marked in the list.`); } }
    catch (e: any) { if (get().key === key) { set({ progress: null }); toast('error', `The photographs could not be measured: ${e?.message ?? e}`); } }
  },
  clear() { void engine.cancelPhotoScan(); set({ photos: [], key: '', progress: null, override: {}, videoResult: null }); },
  setOverride(id, v) { const o = { ...get().override }; if (v) o[id] = v; else delete o[id]; set({ override: o }); },

  async copyKeepers() {
    const keep = decided(get()).filter((d) => d.verdict === 'keep').map((d) => d.photo.path); if (!keep.length) return;
    const dest = dirOf(keep[0]) + sepOf(keep[0]) + 'StackFlow picks'; const r = await sf.toolsApply({ action: 'copy', files: keep, dest });
    toast(r.failed ? 'warn' : 'success', `${plural(r.done, 'photograph')} copied to “StackFlow picks”.${r.skipped ? ` ${r.skipped} already there, left as they were.` : ''}${r.failed ? ` ${r.failed} could not be copied: ${r.firstError}` : ''} The originals are untouched.`, r.dest ? { label: 'Show the folder', run: () => void sf.showInFolder(r.dest!) } : undefined);
  },
  async moveRejects() {
    const rej = decided(get()).filter((d) => d.verdict === 'reject').map((d) => d.photo); if (!rej.length) return;
    const ok = await sf.ask({ message: `Move ${plural(rej.length, 'rejected photograph')} into a subfolder?`, detail: 'They are moved into a folder named “Rejected by StackFlow” beside where they are now. Nothing is deleted: to undo, move them back.', buttons: ['Move them', 'Cancel'], cancelId: 1 }); if (ok !== 0) return;
    const r = await sf.toolsApply({ action: 'move', files: rej.map((p) => p.path), folderName: 'Rejected by StackFlow' });
    const gone = new Set(rej.map((p) => p.id)); if (r.done) set({ photos: get().photos.filter((p) => !gone.has(p.id) || false) });
    toast(r.failed ? 'warn' : 'success', `${plural(r.done, 'photograph')} moved to “Rejected by StackFlow”. Nothing was deleted.${r.skipped ? ` ${r.skipped} left in place (a file of that name was already there).` : ''}${r.failed ? ` ${r.failed} could not be moved: ${r.firstError}` : ''}`, r.dest ? { label: 'Show the folder', run: () => void sf.showInFolder(r.dest!) } : undefined);
  },
  async writeLabels() {
    const files = decided(get()).filter((d) => isRawPath(d.photo.path)).map((d) => ({ path: d.photo.path, label: LABEL[d.verdict] })); const others = get().photos.length - files.length;
    if (!files.length) { toast('info', 'Colour labels are written as .xmp files beside raw files. There are no raw files in this list.'); return; }
    const r = await sf.toolsApply({ action: 'label', files });
    toast(r.failed ? 'warn' : 'success', `Colour labels written for ${plural(r.done, 'raw file')}: green to keep, yellow for maybe, red to reject.${r.skipped ? ` ${r.skipped} already had an .xmp file, left as it was.` : ''}${others ? ` ${plural(others, 'file')} that ${others === 1 ? 'is' : 'are'} not raw got no label.` : ''}${r.failed ? ` ${r.failed} failed: ${r.firstError}` : ''}`);
  },
  async copySeries(s) {
    const files = get().photos.filter((p) => s.ids.includes(p.id)).map((p) => p.path); if (!files.length) return;
    const stamp = s.start ? ' ' + new Date(s.start).toISOString().slice(11, 16).replace(':', '') : ''; const dest = dirOf(files[0]) + sepOf(files[0]) + s.title + stamp;
    const r = await sf.toolsApply({ action: 'copy', files, dest });
    toast(r.failed ? 'warn' : 'success', `${plural(r.done, 'file')} copied to “${baseOf(dest)}”.${r.skipped ? ` ${r.skipped} already there.` : ''}${r.failed ? ` ${r.failed} could not be copied: ${r.firstError}` : ''} The originals are untouched.`, r.dest ? { label: 'Show the folder', run: () => void sf.showInFolder(r.dest!) } : undefined);
  },
  async openIn(mode, s) { const paths = get().photos.filter((p) => s.ids.includes(p.id)).sort(byTime).map((p) => p.path); const app = useApp.getState(); await app.startProject(mode, paths); if (useApp.getState().project) useApp.getState().set({ view: 'editor' }); },

  async makeVideo() {
    const st = get(); const frames = st.photos.filter((p) => !p.error).sort(byTime); if (frames.length < 2 || st.video) return;
    const { w, h } = VIDEO_SIZES[st.tl.size]; const fps = st.tl.fps; const format = await pickFormat(w, h, fps, (window as any).__sfVideoPrefer ?? 'auto');
    if (!format) { toast('error', 'This computer cannot encode video at that size. Try Full HD.'); return; }
    const path = await sf.save({ title: 'Save the time-lapse', defaultName: `Time-lapse.${format.container}`, ext: format.container, label: format.container === 'mp4' ? 'MP4 video' : 'WebM video' }); if (!path) return;
    const gains = st.tl.deflicker ? deflickerGains(frames.map((p) => p.m?.level ?? 0)) : frames.map(() => 1); const effect = st.tl.effect; const decay = effect === 'comet' ? 0.93 : 1; let acc: Uint8ClampedArray | null = null;
    stopVideo = false; set({ video: { done: 0, total: frames.length }, videoResult: null }); const id = await sf.videoOpen(path); let keep = false;
    try {
      const r = await encodeVideo({ width: w, height: h, fps, count: frames.length, cancelled: () => stopVideo,
        async frame(i) {
          const cur = new Uint8ClampedArray((await engine.videoFrame({ path: frames[i].path, width: w, height: h, gain: gains[i] })).data); let out = cur;
          if (effect !== 'none') { if (!acc) acc = cur.slice(); else for (let k = 0; k < cur.length; k++) { if ((k & 3) === 3) continue; const a = acc[k] * decay; acc[k] = a > cur[k] ? a : cur[k]; } out = acc.slice(); }
          preview.data = out; preview.w = w; preview.h = h; return out;
        },
        onProgress: (done, total) => set({ video: { done, total }, previewTick: get().previewTick + 1 }) }, format, { write: (position, data) => sf.videoWrite(id, position, data) });
      keep = !stopVideo && r.frames === frames.length; const bytes = await sf.videoClose(id, keep);
      if (keep) { set({ videoResult: { path, bytes, frames: r.frames, seconds: r.duration, width: w, height: h, fps, format: format.label } }); toast('success', `Time-lapse saved: ${baseOf(path)}`, { label: 'Show in folder', run: () => void sf.showInFolder(path) }); }
      else toast('info', 'Cancelled. No video file was left behind.');
    } catch (e: any) { await sf.videoClose(id, false).catch(() => 0); if (stopVideo) toast('info', 'Cancelled. No video file was left behind.'); else toast('error', `The video could not be made: ${e?.message ?? e}`); }
    finally { set({ video: null }); }
  },
  cancelVideo() { stopVideo = true; void engine.cancelVideo(); },
}));
engine.on('photo', (d: { key: string; id: string; patch: Partial<Photo> }) => { const s = useTools.getState(); if (d.key !== s.key) return; useTools.setState({ photos: s.photos.map((p) => (p.id === d.id ? { ...p, ...d.patch } : p)) }); });
engine.on('photoProgress', (d: { key: string; done: number; total: number }) => { if (d.key === useTools.getState().key && useTools.getState().progress) useTools.setState({ progress: { done: d.done, total: d.total } }); });

interface Decided extends Pick { photo: Photo; yours: boolean }
/** The verdicts as they stand: the automatic ones, with the user's own choices on top. */
function decided(s: Pick_<ToolsState, 'photos' | 'strictness' | 'override'>): Decided[] {
  const picks = cull(s.photos, { strictness: s.strictness }); return s.photos.map((photo, i) => { const mine = s.override[photo.id]; return { ...picks[i], photo, yours: !!mine && mine !== picks[i].verdict, verdict: mine ?? picks[i].verdict, reason: mine && mine !== picks[i].verdict ? `Your choice (suggested: ${picks[i].verdict}, ${picks[i].reason.charAt(0).toLowerCase()}${picks[i].reason.slice(1)})` : picks[i].reason }; });
}
type Pick_<T, K extends keyof T> = { [P in K]: T[P] };
const VERDICT: Record<Verdict, { label: string; cls: string }> = { keep: { label: 'Keep', cls: 'ok' }, maybe: { label: 'Maybe', cls: 'warn' }, reject: { label: 'Reject', cls: 'err' } };

function Source({ empty }: { empty: string }) {
  const t = useTools(); const drop = async (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); const paths = [...e.dataTransfer.files].map((f) => sf.pathOf(f)).filter(Boolean); if (paths.length) await t.load(await sf.expandPaths(paths)); };
  return (
    <GlassCard flat className="tool-source" data-testid="tool-source" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
      <div><div style={{ fontWeight: 550 }}>{t.photos.length ? `${plural(t.photos.length, 'photograph')} from ${dirOf(t.photos[0].path) || 'your selection'}` : 'No photographs yet'}</div>
        <div className="hint">{t.photos.length ? 'Drop other files or a folder here to replace them.' : empty}</div></div>
      <div style={{ display: 'flex', gap: 8 }}>{t.photos.length > 0 && <LiquidGlassButton variant="ghost" onClick={() => t.clear()}>Clear</LiquidGlassButton>}<LiquidGlassButton onClick={() => t.choose('files')}>Choose photographs</LiquidGlassButton><LiquidGlassButton variant="primary" data-testid="tool-folder" onClick={() => t.choose('folder')}>Choose a folder</LiquidGlassButton></div>
    </GlassCard>
  );
}
const Measuring = () => { const p = useTools((s) => s.progress); return p ? <div data-testid="tool-progress"><GlassProgressBar value={p.total ? p.done / p.total : 0} label={`Measuring photograph ${Math.min(p.done + 1, p.total)} of ${p.total}`} /></div> : null; };
const Thumb = ({ p }: { p: Photo }) => <div className="ph-thumb">{p.thumb ? <img src={mediaUrl(p.thumb)} alt="" draggable={false} loading="lazy" /> : <span className="hint">{p.error ? 'Unreadable' : 'Measuring'}</span>}</div>;

function CullTool() {
  const t = useTools(); const all = useMemo(() => decided(t), [t.photos, t.strictness, t.override]); const n = (v: Verdict) => all.filter((d) => d.verdict === v).length;
  const shown = (t.filter === 'all' ? all : all.filter((d) => d.verdict === t.filter)).slice().sort((a, b) => a.group - b.group || byTime(a.photo, b.photo)); const busy = !!t.progress; const raws = t.photos.filter((p) => isRawPath(p.path)).length;
  return (<>
    <Source empty="Drop a folder here, or choose one. Raw files and JPEGs both work; raw files are judged by the preview the camera stored inside them." />
    <Measuring />
    {t.photos.length > 0 && <>
      <GlassCard flat className="tool-bar">
        <div className="tool-count num" data-testid="cull-summary"><b>{n('keep')}</b> keep<span> · </span><b>{n('maybe')}</b> maybe<span> · </span><b>{n('reject')}</b> reject</div>
        <AnimatedSegmentedControl label="Show" value={t.filter} onChange={(v) => t.set({ filter: v })} options={[{ value: 'all', label: 'All' }, { value: 'keep', label: 'Keep' }, { value: 'maybe', label: 'Maybe' }, { value: 'reject', label: 'Reject' }]} />
        <div style={{ width: 250 }}><GlassSlider label="How strict" value={t.strictness} min={0} max={1} step={0.05} defaultValue={0.5} format={(v) => (v < 0.3 ? 'Lenient' : v > 0.7 ? 'Strict' : 'Balanced')} onChange={(v) => t.set({ strictness: v })} /></div>
      </GlassCard>
      <div className="ph-grid" data-testid="cull-grid">{shown.map((d) => (
        <GlassCard flat key={d.id} className={`ph-card ${d.verdict}`} data-testid="cull-card" data-verdict={d.verdict} data-name={d.photo.name}>
          <Thumb p={d.photo} />
          <div className="ph-body"><div className="ph-name" title={d.photo.path}>{d.photo.name}</div>
            <div className="ph-reason">{d.reason}</div>
            <div className="ph-choice" role="group" aria-label={`Verdict for ${d.photo.name}`}>{(['keep', 'maybe', 'reject'] as Verdict[]).map((v) => <button key={v} className={`pill ${d.verdict === v ? VERDICT[v].cls + ' on' : ''}`} aria-pressed={d.verdict === v} onClick={() => t.setOverride(d.id, v)}>{VERDICT[v].label}</button>)}{d.groupSize > 1 && <span className="hint num" style={{ marginLeft: 'auto' }}>Group of {d.groupSize}</span>}</div>
          </div>
        </GlassCard>))}</div>
      <GlassCard flat className="tool-actions">
        <div className="hint" style={{ maxWidth: '64ch' }}>Judged: whether anything in the picture is sharp, how much is burnt out, and which of several similar shots is sharpest. Not judged: faces, closed eyes, expression, composition, or whether the sharp part is the part you wanted. Nothing here deletes a photograph.</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <LiquidGlassButton disabled={busy || raws === 0} tip={raws ? 'Writes a small .xmp file beside each raw file; Lightroom and Bridge show its colour label. Existing .xmp files are left alone.' : 'Only for raw files'} data-testid="cull-labels" onClick={() => t.writeLabels()}>Write colour labels for Lightroom</LiquidGlassButton>
          <LiquidGlassButton disabled={busy || n('reject') === 0} data-testid="cull-move" onClick={() => t.moveRejects()}>Move the rejects to a subfolder</LiquidGlassButton>
          <LiquidGlassButton variant="primary" disabled={busy || n('keep') === 0} data-testid="cull-copy" onClick={() => t.copyKeepers()}>Copy the keepers to a folder</LiquidGlassButton>
        </div>
      </GlassCard>
    </>}
  </>);
}

const ACTIONS: Record<Series['kind'], string> = { night: 'Stack it as star trails or deep sky, or turn it into a time-lapse.', interval: 'Turn it into a time-lapse.', rapid: 'If it is a focus bracket, stack it in Macro Focus; if it is a burst, pick the best frame.', bracket: 'StackFlow does not merge exposure brackets. Copy the frames into their own folder for your HDR program.', single: 'Pick the best of them.' };
function SortTool() {
  const t = useTools(); const series = useMemo(() => (t.progress ? [] : findSeries(t.photos)), [t.photos, t.progress]); const byId = useMemo(() => new Map(t.photos.map((p) => [p.id, p])), [t.photos]);
  return (<>
    <Source empty="Drop the folder from your card here, or choose it. Only capture times and settings are used to find the series; the pictures themselves are not compared." />
    <Measuring />
    {series.length > 0 && <div className="series" data-testid="series-list">{series.map((s, i) => { const ph = s.ids.map((id) => byId.get(id)!).filter(Boolean); const pickN = Math.min(6, ph.length); const strip = Array.from({ length: pickN }, (_v, k) => ph[Math.round((k * (ph.length - 1)) / Math.max(1, pickN - 1))]);
      const sub = () => t.open(s.kind === 'single' || s.kind === 'rapid' ? 'cull' : 'timelapse', ph.map((p) => p.path));
      return (
        <GlassCard flat key={i} className="series-card" data-testid="series" data-kind={s.kind}>
          <div className="series-strip">{strip.map((p) => <Thumb key={p.id} p={p} />)}</div>
          <div className="series-body"><h3>{s.title}</h3><div className="num" data-testid="series-detail">{s.detail}</div><div className="hint">{ACTIONS[s.kind]}</div></div>
          <div className="series-actions">
            {s.kind === 'night' && <><LiquidGlassButton variant="primary" onClick={() => t.openIn('trails', s)}>Open in Star Trails</LiquidGlassButton><LiquidGlassButton onClick={() => t.openIn('deepsky', s)}>Open in Deep Sky</LiquidGlassButton></>}
            {s.kind === 'rapid' && <LiquidGlassButton variant="primary" onClick={() => t.openIn('macro', s)}>Open in Macro Focus</LiquidGlassButton>}
            {(s.kind === 'night' || s.kind === 'interval') && <LiquidGlassButton variant={s.kind === 'interval' ? 'primary' : 'glass'} data-testid="series-timelapse" onClick={sub}>Make a time-lapse</LiquidGlassButton>}
            {(s.kind === 'rapid' || s.kind === 'single') && <LiquidGlassButton variant={s.kind === 'single' ? 'primary' : 'glass'} onClick={sub}>Pick the best</LiquidGlassButton>}
            {s.kind !== 'single' && <LiquidGlassButton variant={s.kind === 'bracket' ? 'primary' : 'ghost'} data-testid="series-copy" onClick={() => t.copySeries(s)}>Copy to its own folder</LiquidGlassButton>}
          </div>
        </GlassCard>); })}</div>}
    {!t.progress && t.photos.length > 0 && <div className="hint" style={{ maxWidth: '70ch' }}>How series are told apart: six or more exposures of 4 s or longer with the same settings at a steady rhythm are a night-sky sequence; eight or more shorter ones are a time-lapse; three or more within about a second of each other are a rapid series; three to nine where only the shutter time changes are an exposure bracket. Panoramas are not recognised.</div>}
  </>);
}

function TimelapseTool() {
  const t = useTools(); const frames = useMemo(() => t.photos.filter((p) => !p.error).sort(byTime), [t.photos]); const size = VIDEO_SIZES[t.tl.size]; const canvas = useRef<HTMLCanvasElement>(null); const setTl = (p: Partial<TimelapseSettings>) => t.set({ tl: { ...t.tl, ...p } });
  useEffect(() => { const c = canvas.current; if (!c || !preview.data) return; if (c.width !== preview.w || c.height !== preview.h) { c.width = preview.w; c.height = preview.h; } c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(preview.data), preview.w, preview.h), 0, 0); }, [t.previewTick]);
  const secs = frames.length / t.tl.fps; const r = t.videoResult;
  return (<>
    <Source empty="Drop the frames of a sequence here, or choose its folder. They are played in the order they were taken." />
    <Measuring />
    {frames.length > 1 && <div className="tl">
      <GlassCard flat className="tl-view"><div className="tl-stage" style={{ aspectRatio: `${size.w} / ${size.h}` }}>{t.video || r ? <canvas ref={canvas} data-testid="tl-canvas" /> : frames[0].thumb ? <img src={mediaUrl(frames[0].thumb)} alt="" draggable={false} /> : null}</div>
        {t.video ? <div data-testid="tl-progress"><GlassProgressBar value={t.video.done / t.video.total} label={`Encoding frame ${Math.min(t.video.done + 1, t.video.total)} of ${t.video.total}`} /></div>
          : r ? <div className="num" data-testid="tl-result">Saved <b>{baseOf(r.path)}</b>: {r.width} × {r.height}, {r.fps} frames per second, {r.seconds.toFixed(1)} s, {(r.bytes / 1048576).toFixed(1)} MB, {r.format}.</div>
            : <div className="hint num" data-testid="tl-summary">{frames.length} frames make {secs.toFixed(1)} s of video at {t.tl.fps} frames per second. The picture fills the frame; what does not fit its shape is cropped evenly from the edges.</div>}
      </GlassCard>
      <GlassCard flat className="tl-side">
        <GlassDropdown label="Video size" value={t.tl.size} onChange={(v: VideoSize) => setTl({ size: v })} options={(Object.keys(VIDEO_SIZES) as VideoSize[]).map((k) => ({ value: k, label: VIDEO_SIZES[k].label }))} disabled={!!t.video} />
        <div className="tl-field"><span>Frames per second</span><AnimatedSegmentedControl label="Frames per second" value={String(t.tl.fps)} onChange={(v) => setTl({ fps: Number(v) })} options={['24', '25', '30', '60'].map((v) => ({ value: v, label: v }))} /></div>
        <GlassToggle label="Take out the flicker" hint="Brings each frame to the brightness of the frames around it. A slow change such as a sunset stays." checked={t.tl.deflicker} onChange={(v) => setTl({ deflicker: v })} disabled={!!t.video} />
        <div className="tl-field"><span>Star trails in the video</span><AnimatedSegmentedControl label="Star trails in the video" value={t.tl.effect} onChange={(v: TrailEffect) => setTl({ effect: v })} options={[{ value: 'none', label: 'None', tip: 'Each frame as it was taken' }, { value: 'grow', label: 'Growing', tip: 'Every frame keeps the brightest of all frames so far: the trails grow through the video' }, { value: 'comet', label: 'Comet', tip: 'Like growing trails, but older light fades: each star draws a short tail' }]} /><div className="hint">{t.tl.effect === 'grow' ? 'Each frame keeps the brightest of all frames so far, so the trails grow through the video.' : t.tl.effect === 'comet' ? 'Like growing trails, but older light fades: every star draws a short tail.' : 'Each frame is shown as it was taken.'}</div></div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 6 }}>
          {r && !t.video && <LiquidGlassButton variant="ghost" onClick={() => sf.showInFolder(r.path)}>Show in folder</LiquidGlassButton>}
          {t.video ? <LiquidGlassButton data-testid="tl-cancel" onClick={() => t.cancelVideo()}>Cancel</LiquidGlassButton> : <LiquidGlassButton variant="primary" disabled={!!t.progress} data-testid="tl-make" onClick={() => t.makeVideo()}>Make the video</LiquidGlassButton>}
        </div>
      </GlassCard>
    </div>}
  </>);
}

export function ToolsView() {
  const t = useTools(); const app = useApp(); const info = TOOLS[t.tool];
  return (
    <motion.div className="home scroll tools" data-testid={`tool-${t.tool}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }}>
      <div className="home-inner">
        <header className="tool-head">
          <div><h1>{info.title}</h1><p className="home-lead">{info.lead}</p></div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <AnimatedSegmentedControl label="Tool" value={t.tool} onChange={(v: Tool) => t.set({ tool: v, videoResult: null })} options={(Object.keys(TOOLS) as Tool[]).map((k) => ({ value: k, label: TOOLS[k].title }))} />
            <LiquidGlassButton data-testid="tool-home" onClick={() => app.set({ view: 'home' })}>Back to the start page</LiquidGlassButton>
          </div>
        </header>
        {t.tool === 'cull' ? <CullTool /> : t.tool === 'sort' ? <SortTool /> : <TimelapseTool />}
      </div>
    </motion.div>
  );
}

/** The three tools on the start page. */
export function ToolCards() {
  const t = useTools();
  return (
    <section data-testid="tools">
      <div className="recent-head"><h2>More than stacking</h2></div>
      <div className="tool-cards">{(Object.keys(TOOLS) as Tool[]).map((k) => (
        <GlassCard flat key={k} className="tool-card" data-testid={`open-${k}`}>
          <h3>{TOOLS[k].title}</h3><p>{TOOLS[k].blurb}</p>
          <LiquidGlassButton onClick={() => t.open(k)}>Open</LiquidGlassButton>
        </GlassCard>))}</div>
    </section>
  );
}
