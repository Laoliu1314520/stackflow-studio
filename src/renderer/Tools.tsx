// The tools beside the three stacking workspaces: pick the best shots, sort a shoot into its series, make a time-lapse.
// The measurements come from the engine, the decisions from shared/tools.ts; this file is the three screens and their state.
import { AnimatePresence, motion } from 'motion/react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import type { Mode } from '../shared/types';
import { coach, cull, deflickerGains, findSeries, isRawPath, LABEL, SHOOT_KINDS, TIMELAPSE_DEFAULTS, VIDEO_SIZES, type Photo, type Pick, type Series, type ShootKind, type TimelapseSettings, type TrailEffect, type Verdict, type VideoSize } from '../shared/tools';
import { engine, mediaUrl, sf } from './api';
import { AnimatedSegmentedControl, GlassCard, GlassDropdown, GlassProgressBar, GlassSlider, GlassToggle, LiquidGlassButton, SPRING } from './glass';
import { useApp } from './store';
import { encodeVideo, pickFormat } from './video';

export type Tool = 'cull' | 'sort' | 'timelapse' | 'coach' | 'slice' | 'action' | 'superres' | 'hdr' | 'smooth';
type PictureKind = 'slice' | 'action' | 'superres' | 'hdr' | 'smooth';
export const TOOLS: Record<Tool, { title: string; blurb: string; lead: string }> = {
  cull: { title: 'Pick the best', blurb: 'Finds the blurred and burnt-out shots, and the sharpest of every group of similar ones.', lead: 'Choose a folder from a shoot. Every photograph is measured for sharpness and exposure, shots of the same scene are compared, and each gets a verdict with the reason. You can overrule any of them before anything happens to a file.' },
  sort: { title: 'Sort a shoot', blurb: 'Finds the star-trail runs, time-lapses, bursts and brackets in a card full of files.', lead: 'Choose the folder you copied from the card. The capture times and settings show which files belong together; each series can be opened in the right workspace or copied into a folder of its own.' },
  coach: { title: 'Shoot coach', blurb: 'Reads a finished shoot and tells you which settings went with the shots that failed.', lead: 'Choose the folder of a shoot. The coach counts which shutter speeds, focus results and exposures went with the pictures that did not work, and says what to change next time. Every statement is a count over your own photographs.' },
  slice: { title: 'Time slice', blurb: 'One picture that runs through time: each band comes from a later frame of a sequence.', lead: 'Choose the frames of a sequence taken from one spot (a sunset, dusk over a city, a tide). The picture is cut into bands, and each band is taken from a later frame, so day turns to night across a single image.' },
  action: { title: 'Action sequence', blurb: 'A burst becomes one picture with the moving subject at every stage of the move.', lead: 'Choose the frames of a burst taken without moving the camera (a jump, a skateboard trick, a dive). The moving subject is found in each frame and placed into one picture, once per frame.' },
  superres: { title: 'Super-resolution', blurb: 'A burst of one still scene becomes a picture with twice the width and height: 45 megapixels become 180.', lead: 'Choose 4 to 32 frames of one still scene, taken in a burst by hand or as a pixel-shift series. Between frames the camera has moved by a fraction of a pixel, so together they hold finer detail than any one of them. The frames are lined up to within a tenth of a pixel and placed on a grid twice as fine.' },
  hdr: { title: 'HDR merge', blurb: 'An exposure bracket becomes one picture with detail in the brightest and the darkest parts.', lead: 'Choose the frames of an exposure bracket (2 to 12). Every part of the picture is taken mostly from the exposure that shows it best, and the joins are blended so that they do not show. The result looks like a photograph, not like an effect.' },
  smooth: { title: 'Long exposure', blurb: 'Many short frames become one long exposure with silky water, or a scene with the passers-by removed.', lead: 'Choose a series of frames of one scene. Averaged, they look like one long exposure: water and clouds turn smooth, without a filter on the lens. Or have everything that moved left out, and the square comes out empty.' },
  timelapse: { title: 'Make a time-lapse', blurb: 'Turns a sequence into a video, with the flicker taken out and star trails that grow if you like.', lead: 'Choose the frames of a sequence. They are played in the order they were taken; frames that are brighter or darker than their neighbours are evened out.' },
};
const dirOf = (p: string) => p.slice(0, Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))); const sepOf = (p: string) => (p.includes('\\') ? '\\' : '/'); const baseOf = (p: string) => p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
const byTime = (a: Photo, b: Photo) => (a.meta?.time ?? Infinity) - (b.meta?.time ?? Infinity) || a.name.localeCompare(b.name, undefined, { numeric: true });

/** What became of one frame, shown under its thumbnail once a picture has been made. */
interface FrameNote { tone: 'used' | 'out' | 'ref'; text: string }
interface Made { path: string; text: string; view?: string; /** the tool that made it */ kind: PictureKind; details: [string, string][]; notes: Record<string, FrameNote> }
interface VideoResult { path: string; bytes: number; frames: number; seconds: number; width: number; height: number; fps: number; format: string; details: [string, string][] }
interface ToolsState {
  tool: Tool; photos: Photo[]; key: string; progress: { done: number; total: number } | null; failed: number;
  strictness: number; kind: ShootKind; override: Record<string, Verdict>; filter: 'all' | Verdict; compare: { a: string; b: string } | null; big: Record<string, { path: string; width: number; height: number }>;
  slices: number; sliceDir: 'right' | 'left' | 'down' | 'up'; clean: boolean; make: { done: number; total: number; label: string } | null; made: Made | null;
  tl: TimelapseSettings; video: { done: number; total: number } | null; videoResult: VideoResult | null; previewTick: number;
  open(tool: Tool, paths?: string[]): Promise<void>; choose(kind: 'folder' | 'files'): Promise<void>; load(paths: string[]): Promise<void>; clear(): void;
  setOverride(id: string, v: Verdict | null): void; set(p: Partial<ToolsState>): void;
  copyKeepers(): Promise<void>; moveRejects(): Promise<void>; writeLabels(): Promise<void>; copySeries(s: Series): Promise<void>; openIn(mode: Mode, s: Series): Promise<void>;
  makeVideo(): Promise<void>; cancelVideo(): void; openCompare(id: string): void; loadBig(id: string): Promise<void>; makePicture(kind: PictureKind): Promise<void>; cancelMake(): void; switchTool(tool: Tool): void;
}
let seq = 0; let stopVideo = false; let makeSeq = 0;
/** A picture that is being made belongs to the frames and the tool it was started with. When either changes, it is stopped and its result is not shown. */
const stopMaking = () => { if (useTools.getState().make && !useTools.getState().video) { makeSeq++; void engine.cancelMake(); useTools.setState({ make: null }); } }; const preview: { data: Uint8ClampedArray | null; w: number; h: number } = { data: null, w: 0, h: 0 };
const toast = (kind: 'info' | 'success' | 'warn' | 'error', text: string, action?: { label: string; run: () => void }) => useApp.getState().toast(kind, text, action);
const mb = (b: number) => (b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`);
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

export const useTools = create<ToolsState>((set, get) => ({
  tool: 'cull', photos: [], key: '', progress: null, failed: 0, strictness: 0.5, kind: 'general', override: {}, filter: 'all', compare: null, big: {}, slices: 24, sliceDir: 'right', clean: false, make: null, made: null, tl: { ...TIMELAPSE_DEFAULTS }, video: null, videoResult: null, previewTick: 0,
  set: (p) => set(p),
  switchTool(tool) { if (tool === get().tool) return; stopMaking(); set({ tool, videoResult: null, made: null, compare: null }); },
  async open(tool, paths) { stopMaking(); set({ tool, videoResult: null, made: null, compare: null, filter: 'all' }); useApp.getState().set({ view: 'tools' }); if (paths) await get().load(paths); },
  async choose(kind) { const picked = kind === 'folder' ? await sf.openFolder() : await sf.openImages('Choose photographs'); if (picked.length) await get().load(await sf.expandPaths(picked)); },
  async load(paths) {
    stopMaking(); const key = `scan${++seq}`; const photos: Photo[] = paths.map((path, i) => ({ id: `${key}-${i}`, path, name: baseOf(path) }));
    set({ photos, key, progress: paths.length ? { done: 0, total: paths.length } : null, failed: 0, override: {}, videoResult: null, made: null, compare: null });
    if (!paths.length) return;
    try { const r = await engine.photoScan({ items: photos.map(({ id, path }) => ({ id, path })), key }); if (get().key === key) { set({ progress: null, failed: r.failed }); if (r.failed) toast('warn', `${plural(r.failed, 'file')} could not be read and ${r.failed === 1 ? 'is' : 'are'} marked in the list.`); } }
    catch (e: any) { if (get().key === key) { set({ progress: null }); toast('error', `The photographs could not be measured: ${e?.message ?? e}`); } }
  },
  clear() { stopMaking(); void engine.cancelPhotoScan(); set({ photos: [], key: '', progress: null, override: {}, videoResult: null, made: null, compare: null }); },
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
    const gone = new Set(r.ok); if (r.done) set({ photos: get().photos.filter((p) => !gone.has(p.path)) }); // only the ones that really moved leave the list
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
    const started = Date.now(); stopVideo = false; set({ video: { done: 0, total: frames.length }, videoResult: null }); const id = await sf.videoOpen(path); let keep = false;
    try {
      const r = await encodeVideo({ width: w, height: h, fps, count: frames.length, cancelled: () => stopVideo,
        async frame(i) {
          const cur = new Uint8ClampedArray((await engine.videoFrame({ path: frames[i].path, width: w, height: h, gain: gains[i] })).data); let out = cur;
          if (effect !== 'none') { if (!acc) acc = cur.slice(); else for (let k = 0; k < cur.length; k++) { if ((k & 3) === 3) continue; const a = acc[k] * decay; acc[k] = a > cur[k] ? a : cur[k]; } out = acc.slice(); }
          preview.data = out; preview.w = w; preview.h = h; return out;
        },
        onProgress: (done, total) => set({ video: { done, total }, previewTick: get().previewTick + 1 }) }, format, { write: (position, data) => sf.videoWrite(id, position, data) });
      keep = !stopVideo && r.frames === frames.length; const bytes = await sf.videoClose(id, keep);
      if (keep) {
        let still = '';
        if (st.tl.still !== false) { // the last picture of the video, at the full size of the frames
          const out = path.replace(/\.(mp4|webm)$/i, '') + ' - last frame.jpg'; set({ make: { done: 0, total: 1, label: 'Full-size picture of the last frame' } });
          try { const fr = await engine.finalStill({ paths: frames.map((p) => p.path), gains, effect, out, minLong: 3840 }); if (fr.state !== 'done') still = ' The full-size last frame was cancelled; the video is saved.'; else still = ` Last frame saved as ${baseOf(out)}, ${fr.width} × ${fr.height}${fr.from ? ` (enlarged from your ${fr.from.width} × ${fr.from.height} frames to 4K)` : ''}, ${fr.bytes < 1048576 ? `${Math.max(1, Math.round(fr.bytes / 1024))} KB` : `${(fr.bytes / 1048576).toFixed(1)} MB`}.`; } catch (e: any) { toast('warn', `The video was saved, but the full-size last frame could not be: ${e?.message ?? e}`); } finally { set({ make: null }); }
        }
        const took = (Date.now() - started) / 1000; const lastFrame = /Last frame saved as (.*)\.$/.exec(still.trim())?.[1];
        const details: [string, string][] = [['Video', `${w} × ${h} pixels, ${fps} frames per second`], ['Length', `${r.frames} frames, ${r.duration.toFixed(1)} s`], ['File', `${baseOf(path)}, ${mb(bytes)}, ${format.label}`], ['Flicker', st.tl.deflicker ? `taken out (largest correction ${Math.round(Math.max(...gains.map((g) => Math.abs(g - 1))) * 100)}%)` : 'left as it is'], ['Last frame', lastFrame ?? (st.tl.still === false ? 'not saved (switched off)' : 'not saved')], ['Time taken', took >= 60 ? `${Math.floor(took / 60)} min ${Math.round(took % 60)} s` : `${took.toFixed(1)} s`]];
        set({ videoResult: { path, bytes, frames: r.frames, seconds: r.duration, width: w, height: h, fps, format: format.label + '.' + still, details } }); toast('success', `Time-lapse saved: ${baseOf(path)}`, { label: 'Show in folder', run: () => void sf.showInFolder(path) });
      }
      else toast('info', 'Cancelled. No video file was left behind.');
    } catch (e: any) { await sf.videoClose(id, false).catch(() => 0); if (stopVideo) toast('info', 'Cancelled. No video file was left behind.'); else toast('error', `The video could not be made: ${e?.message ?? e}`); }
    finally { set({ video: null }); }
  },
  cancelVideo() { stopVideo = true; void engine.cancelVideo(); if (get().make) void engine.cancelMake(); /* the video may already be saved and the full-size last frame under way: Cancel stops that too */ },
  // Compare a photograph with the best other shot of its group (or, when it stands alone, with its neighbour in time).
  openCompare(id) {
    const all = decided(get()); const me = all.find((d) => d.id === id); if (!me || all.length < 2) return; const mates = all.filter((d) => d.group === me.group && d.id !== id);
    const order = all.slice().sort((x, y) => byTime(x.photo, y.photo)); const i = order.findIndex((d) => d.id === id); const other = mates.find((d) => d.best) ?? mates.sort((x, y) => y.value - x.value)[0] ?? order[i + 1] ?? order[i - 1];
    set({ compare: { a: id, b: other.id } }); void get().loadBig(id); void get().loadBig(other.id);
  },
  async loadBig(id) { if (get().big[id]) return; const p = get().photos.find((x) => x.id === id); if (!p || p.error) return; try { const r = await engine.photoPreview({ path: p.path }); set({ big: { ...get().big, [id]: r } }); } catch { /* the small picture stays */ } },
  async makePicture(kind) {
    const frames = get().photos.filter((p) => !p.error).sort(byTime); if (frames.length < (kind === 'action' ? 3 : 2) || get().make) return; const paths = frames.map((p) => p.path);
    if (get().video) { toast('info', 'A time-lapse is being made. Wait for it to finish, or cancel it, before making a picture.'); return; }
    const NAME: Record<PictureKind, string> = { slice: 'Time slice', action: 'Action sequence', superres: 'Super-resolution', hdr: 'HDR merge', smooth: get().clean ? 'Clean scene' : 'Long exposure' };
    const path = await sf.save({ title: `Save the ${NAME[kind].toLowerCase()} picture`, defaultName: `${NAME[kind]}.jpg`, ext: 'jpg', label: 'JPEG picture' }); if (!path || get().make) return;
    const my = ++makeSeq; const mine = () => my === makeSeq; // (the frames or the tool may change while the picture is made: then this run no longer counts)
    set({ make: { done: 0, total: 1, label: 'Starting' }, made: null }); const mp = (w: number, h: number) => `${((w * h) / 1e6).toFixed(w * h >= 1e7 ? 0 : 1)} megapixels`; const px = (v: number) => `${Math.abs(v) < 10 ? Math.round(v * 10) / 10 : Math.round(v)}`;
    const cancelled = () => { if (mine()) toast('info', 'Cancelled. No picture was saved.'); }; const notes: Record<string, FrameNote> = {}; const note = (k: number, tone: FrameNote['tone'], text: string) => { if (frames[k]) notes[frames[k].id] = { tone, text }; };
    const moved = (dx: number, dy: number) => (Math.hypot(dx, dy) >= 0.05 ? `moved back ${px(Math.hypot(dx, dy))} px` : 'in place');
    try {
      let text = ''; let size = { w: 0, h: 0, bytes: 0, seconds: 0 }; const rows: [string, string][] = [];
      if (kind === 'slice') { const r = await engine.timeSlice({ paths, slices: get().slices, direction: get().sliceDir, out: path }); if (r.state !== 'done') return cancelled(); size = { w: r.width, h: r.height, bytes: r.bytes, seconds: r.seconds ?? 0 };
        text = `Saved ${baseOf(path)}: ${r.width} × ${r.height}, ${r.slices} slices from ${frames.length} frames, ${mb(r.bytes)}.`; frames.forEach((_f, k) => note(k, 'out', 'not used')); (r.picked ?? []).forEach((k, band) => note(k, 'used', `band ${band + 1}`));
        rows.push(['Bands', `${r.slices}, each from a later frame; ${new Set(r.picked ?? []).size} of ${frames.length} frames used`]); }
      else if (kind === 'action') { const r = await engine.actionSequence({ paths, out: path }); if (r.state !== 'done') return cancelled(); size = { w: r.width, h: r.height, bytes: r.bytes, seconds: r.seconds ?? 0 };
        text = `Saved ${baseOf(path)}: ${r.width} × ${r.height}, ${mb(r.bytes)}. The subject was found moving in ${r.moved} of ${r.of} frames and placed ${r.used} time${r.used === 1 ? '' : 's'}${r.used < r.moved ? ' (frames where it would have covered an earlier position were left out)' : ''}.`;
        (r.frames ?? []).forEach((f, k) => note(k, k === 0 ? 'ref' : f.placed ? 'used' : 'out', k === 0 ? 'the base picture' : f.placed ? `subject placed${Math.hypot(f.dx, f.dy) >= 1 ? `, frame ${moved(f.dx, f.dy)}` : ''}` : f.found ? 'left out: would cover an earlier position' : 'nothing moved here'));
        rows.push(['Subject', `found moving in ${r.moved} of ${r.of} frames, placed ${r.used} time${r.used === 1 ? '' : 's'}`]);
        if (mine() && r.used < 2) toast('warn', 'Nothing was found moving from frame to frame, so the picture is just the first frame. This needs a subject that changes place.'); }
      else if (kind === 'superres') { const r = await engine.superRes({ paths, out: path }); if (r.state !== 'done') return cancelled(); size = { w: r.width, h: r.height, bytes: r.bytes, seconds: r.seconds ?? 0 }; const far = Math.max(0, ...r.shifts.map((v) => Math.hypot(v[0], v[1])));
        text = `Saved ${baseOf(path)}: ${r.width} × ${r.height} (${mp(r.width, r.height)}), ${mb(r.bytes)}. ${r.used} of ${r.of} frames used${r.skipped ? `; ${r.skipped} left out because they did not line up (the camera turned, or something moved)` : ''}. ${r.filled >= 0.995 ? 'Every point of the fine grid was filled from real samples' : `${Math.round(r.filled * 100)}% of the fine grid was filled from real samples; the rest comes from the first frame, enlarged`}. Largest shift between frames: ${far.toFixed(1)} pixels.`;
        (r.frames ?? []).forEach((f, k) => note(k, k === 0 ? 'ref' : f.used ? 'used' : 'out', k === 0 ? 'the reference' : f.used ? moved(f.dx, f.dy) : 'left out: did not line up'));
        rows.push(['Frames', `${r.used} of ${r.of} used${r.skipped ? `, ${r.skipped} left out` : ''}`], ['Real detail', `${Math.round(r.filled * 100)}% of the fine grid filled from the frames`], ['Largest shift', `${far.toFixed(1)} pixels`]);
        if ((r.ghost ?? 0) > 0.0005) rows.push(['Movement', `something moved in ${((r.ghost ?? 0) * 100).toFixed(1)}% of the picture; there the first frame is used alone`]);
        if (mine() && r.filled < 0.6) toast('warn', `Only ${Math.round(r.filled * 100)}% of the larger picture comes from real detail. The frames hardly differ in position (a camera locked on a tripod without pixel shift), or too few lined up. The picture is larger, but not much sharper than one frame enlarged.`); }
      else if (kind === 'hdr') { const r = await engine.hdrMerge({ paths, out: path }); if (r.state !== 'done') return cancelled(); size = { w: r.width, h: r.height, bytes: r.bytes, seconds: r.seconds ?? 0 };
        text = `Saved ${baseOf(path)}: ${r.width} × ${r.height}, ${mb(r.bytes)}, from ${r.used} exposures${r.moved >= 1 ? `, lined up (largest shift ${Math.round(r.moved)} pixels)` : ''}.`;
        (r.frames ?? []).forEach((f, k) => note(k, f.reference ? 'ref' : 'used', `${Math.round(f.share * 100)}% of the blend${f.reference ? ', the reference' : Math.hypot(f.dx, f.dy) >= 1 ? `, ${moved(f.dx, f.dy)}` : ''}`));
        rows.push(['Exposures', `${r.used}, blended by how well each shows every part`], ['Lining up', r.moved >= 1 ? `largest shift ${Math.round(r.moved)} pixels` : 'no frame had to be moved']); }
      else { const clean = get().clean; const r = await engine.smoothStack({ paths, out: path, clean }); if (r.state !== 'done') return cancelled(); size = { w: r.width, h: r.height, bytes: r.bytes, seconds: r.seconds ?? 0 };
        text = `Saved ${baseOf(path)}: ${r.width} × ${r.height}, ${mb(r.bytes)}, from ${r.used} frames${r.shift >= 1 ? `, lined up (largest shift ${Math.round(r.shift)} pixels)` : ''}${clean ? `. Something moved in ${r.moved} of them and was left out` : ''}.`;
        (r.frames ?? []).forEach((f, k) => note(k, 'used', `${clean ? (f.moved > 0 ? `${(f.moved * 100).toFixed(1)}% left out` : 'all of it used') : 'averaged in'}${Math.hypot(f.dx, f.dy) >= 1 ? `, ${moved(f.dx, f.dy)}` : ''}`));
        const total = frames.every((f) => f.meta?.exposure) ? frames.reduce((a, f) => a + f.meta!.exposure!, 0) : 0;
        rows.push(['Frames', `${r.used} ${clean ? 'compared; what moved was left out' : 'averaged'}`], ...(total ? [['Like one exposure of', `${total >= 10 ? Math.round(total) : total.toFixed(1)} s`] as [string, string]] : []), ['Lining up', r.shift >= 1 ? `largest shift ${Math.round(r.shift)} pixels` : 'no frame had to be moved']); }
      if (!mine()) return;
      const details: [string, string][] = [['Picture', `${size.w} × ${size.h} pixels (${mp(size.w, size.h)})`], ['File', `${baseOf(path)}, ${mb(size.bytes)}`], ...rows, ['Time taken', size.seconds >= 60 ? `${Math.floor(size.seconds / 60)} min ${Math.round(size.seconds % 60)} s` : `${size.seconds.toFixed(1)} s`]];
      set({ made: { path, text, kind, details, notes } }); toast('success', `Saved ${baseOf(path)}`, { label: 'Show in folder', run: () => void sf.showInFolder(path) }); void get().loadBig(frames[0].id);
      try { const v = await engine.photoPreview({ path }); if (get().made?.path === path) set({ made: { ...get().made!, view: v.path } }); } catch { /* no preview */ }
    } catch (e: any) { if (mine()) toast('error', `The picture could not be made: ${e?.message ?? e}`); }
    finally { if (mine()) set({ make: null }); }
  },
  cancelMake() { void engine.cancelMake(); },
}));
// Every measured photograph sends its figures. Taken one by one, each would rebuild the whole list: with a thousand photographs that is a
// thousand rebuilds of a thousand entries, and the window stutters on any computer. They are gathered and applied together a few times a second.
let waiting: Map<string, Partial<Photo>> | null = null;
engine.on('photo', (d: { key: string; id: string; patch: Partial<Photo> }) => {
  if (d.key !== useTools.getState().key) return; if (!waiting) { waiting = new Map(); setTimeout(() => { const m = waiting!; waiting = null; const s = useTools.getState(); useTools.setState({ photos: s.photos.map((p) => { const patch = m.get(p.id); return patch ? { ...p, ...patch } : p; }) }); }, 120); }
  waiting.set(d.id, { ...waiting.get(d.id), ...d.patch });
});
engine.on('makeProgress', (d: { done: number; total: number; label: string }) => { if (useTools.getState().make) useTools.setState({ make: d }); });
engine.on('photoProgress', (d: { key: string; done: number; total: number }) => { if (d.key === useTools.getState().key && useTools.getState().progress) useTools.setState({ progress: { done: d.done, total: d.total } }); });

interface Decided extends Pick { photo: Photo; yours: boolean }
/** The verdicts as they stand: the automatic ones, with the user's own choices on top. */
function decided(s: Pick_<ToolsState, 'photos' | 'strictness' | 'override' | 'kind'>): Decided[] {
  const picks = cull(s.photos, { strictness: s.strictness, kind: s.kind }); return s.photos.map((photo, i) => { const mine = s.override[photo.id]; return { ...picks[i], photo, yours: !!mine && mine !== picks[i].verdict, verdict: mine ?? picks[i].verdict, reason: mine && mine !== picks[i].verdict ? `Your choice (suggested: ${picks[i].verdict}, ${picks[i].reason.charAt(0).toLowerCase()}${picks[i].reason.slice(1)})` : picks[i].reason }; });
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
const fadeIn = (e: React.SyntheticEvent<HTMLImageElement>) => e.currentTarget.classList.add('in');
const Thumb = ({ p }: { p: Photo }) => <div className="ph-thumb">{p.thumb ? <img className="fade" src={mediaUrl(p.thumb)} alt="" draggable={false} loading="lazy" onLoad={fadeIn} /> : <span className="hint">{p.error ? 'Unreadable' : 'Measuring'}</span>}</div>;

/** One photograph in Pick the best. Drawn again only when something about this photograph changed, not whenever any other one did. */
const CullCard = memo(function CullCard({ d, setOverride, openCompare }: { d: Decided; setOverride: (id: string, v: Verdict | null) => void; openCompare: (id: string) => void }) {
  return (
        <GlassCard flat className={`ph-card ${d.verdict}`} data-testid="cull-card" data-verdict={d.verdict} data-name={d.photo.name}>
          <Thumb p={d.photo} />
          <div className="ph-body"><div className="ph-name" title={d.photo.path}>{d.photo.name}</div>
            <div className="ph-reason">{d.reason}</div>
            {d.value > 0 && <div className="ph-meter" title={`Sharpness ${d.value.toFixed(2)} on a scale where 1 is fully blurred and 2 or more is crisp, measured on the ${d.basis}`}><i style={{ width: `${Math.max(4, Math.min(100, ((d.value - 1) / 1.2) * 100))}%` }} /><span className="num">{d.value.toFixed(2)} · {d.basis}</span></div>}
            <div className="ph-choice" role="group" aria-label={`Verdict for ${d.photo.name}`}>{(['keep', 'maybe', 'reject'] as Verdict[]).map((v) => <button key={v} className={`pill ${d.verdict === v ? VERDICT[v].cls + ' on' : ''}`} aria-pressed={d.verdict === v} onClick={() => setOverride(d.id, v)}>{VERDICT[v].label}</button>)}<button className="pill" style={{ marginLeft: 'auto' }} data-testid="compare" title={d.groupSize > 1 ? `Look at it beside the best of its ${d.groupSize} similar shots` : 'Look at it beside the next photograph'} onClick={() => openCompare(d.id)}>{d.groupSize > 1 ? `Compare · ${d.groupSize}` : 'Compare'}</button></div>
          </div>
        </GlassCard>
  );
}, (a, b) => a.d.photo === b.d.photo && a.d.verdict === b.d.verdict && a.d.reason === b.d.reason && a.d.value === b.d.value && a.d.basis === b.d.basis && a.d.groupSize === b.d.groupSize && a.d.yours === b.d.yours);

function CullTool() {
  const t = useTools(); const all = useMemo(() => decided(t), [t.photos, t.strictness, t.override, t.kind]); const n = (v: Verdict) => all.filter((d) => d.verdict === v).length;
  const shown = (t.filter === 'all' ? all : all.filter((d) => d.verdict === t.filter)).slice().sort((a, b) => a.group - b.group || byTime(a.photo, b.photo)); const busy = !!t.progress; const raws = t.photos.filter((p) => isRawPath(p.path)).length;
  return (<>
    <Source empty="Drop a folder here, or choose one. Raw files and JPEGs both work; raw files are judged by the preview the camera stored inside them." />
    <Measuring />
    {t.photos.length > 0 && <>
      <GlassCard flat className="tool-bar">
        <div className="tool-count num" data-testid="cull-summary"><b>{n('keep')}</b> keep<span> · </span><b>{n('maybe')}</b> maybe<span> · </span><b>{n('reject')}</b> reject</div>
        <div style={{ width: 230 }}><GlassDropdown label="Kind of shoot" value={t.kind} onChange={(v: ShootKind) => t.set({ kind: v })} options={(Object.keys(SHOOT_KINDS) as ShootKind[]).map((k) => ({ value: k, label: SHOOT_KINDS[k].label }))} /></div>
        <AnimatedSegmentedControl label="Show" value={t.filter} onChange={(v) => t.set({ filter: v })} options={[{ value: 'all', label: 'All' }, { value: 'keep', label: 'Keep' }, { value: 'maybe', label: 'Maybe' }, { value: 'reject', label: 'Reject' }]} />
        <div style={{ width: 250 }}><GlassSlider label="How strict" value={t.strictness} min={0} max={1} step={0.05} defaultValue={0.5} format={(v) => (v < 0.3 ? 'Lenient' : v > 0.7 ? 'Strict' : 'Balanced')} onChange={(v) => t.set({ strictness: v })} /></div>
      </GlassCard>
      <div className="hint" data-testid="kind-note" style={{ marginTop: -8 }}>{SHOOT_KINDS[t.kind].note}</div>
      <div className="ph-grid" data-testid="cull-grid">{shown.map((d) => <CullCard key={d.id} d={d} setOverride={t.setOverride} openCompare={t.openCompare} />)}</div>
      <GlassCard flat className="tool-actions">
        <div className="hint" style={{ maxWidth: '64ch' }}>Judged: sharpness (on the faces, where the kind of shoot says so and faces look toward the camera), burnt-out areas, and which of several similar shots is sharpest. Frames taken as a set (an exposure bracket, a focus bracket, a time-lapse or a night-sky sequence) are kept together. Not judged: closed eyes, expression, composition. Nothing here deletes a photograph.</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <LiquidGlassButton disabled={busy || raws === 0} tip={raws ? 'Writes a small .xmp file beside each raw file; Lightroom and Bridge show its colour label. Existing .xmp files are left alone.' : 'Only for raw files'} data-testid="cull-labels" onClick={() => t.writeLabels()}>Write colour labels for Lightroom</LiquidGlassButton>
          <LiquidGlassButton disabled={busy || n('reject') === 0} data-testid="cull-move" onClick={() => t.moveRejects()}>Move the rejects to a subfolder</LiquidGlassButton>
          <LiquidGlassButton variant="primary" disabled={busy || n('keep') === 0} data-testid="cull-copy" onClick={() => t.copyKeepers()}>Copy the keepers to a folder</LiquidGlassButton>
        </div>
      </GlassCard>
    </>}
    {t.compare && <Compare all={all} />}
  </>);
}

/** Two photographs side by side, moved and zoomed together, so that the difference between two similar shots can be seen rather than guessed. */
function Compare({ all }: { all: Decided[] }) {
  const t = useTools(); const c = t.compare!; const A = all.find((d) => d.id === c.a), B = all.find((d) => d.id === c.b); const box = useRef<HTMLDivElement>(null); const [size, setSize] = useState({ w: 600, h: 500 });
  const [view, setView] = useState<{ zoom: number; x: number; y: number }>({ zoom: 0, x: 0.5, y: 0.5 }); const [marks, setMarks] = useState(true); const drag = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight })); ro.observe(el); setSize({ w: el.clientWidth, h: el.clientHeight }); return () => ro.disconnect(); }, []);
  useEffect(() => { const f = A?.photo.m?.focus ?? [0.5, 0.5]; setView({ zoom: 1, x: f[0], y: f[1] }); }, [c.a]); // start at 100%, on the faces or the sharpest part of the left picture
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { t.set({ compare: null }); e.stopPropagation(); } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { cycle(e.key === 'ArrowRight' ? 1 : -1); e.stopPropagation(); e.preventDefault(); } }; window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true); });
  if (!A || !B) return null;
  const mates = all.filter((d) => d.group === B.group && d.id !== A.id); const pool = mates.length > 1 ? mates : all.filter((d) => d.id !== A.id).sort((x, y) => byTime(x.photo, y.photo));
  const cycle = (dir: number) => { const i = pool.findIndex((d) => d.id === B.id); const n = pool[(i + dir + pool.length) % pool.length]; if (n && n.id !== B.id) { t.set({ compare: { a: A.id, b: n.id } }); void t.loadBig(n.id); } };
  const pane = (d: Decided, side: 'left' | 'right') => {
    const big = t.big[d.id]; const src = big?.path ?? d.photo.thumb; const m = d.photo.m; const W = big?.width ?? 360, H = big?.height ?? Math.round(360 * ((d.photo.meta?.height ?? 2) / (d.photo.meta?.width ?? 3))); const pw = size.w, ph = size.h; const fit = Math.min(pw / W, ph / H); const sc = view.zoom === 0 || !big ? fit : view.zoom; // (the small picture is shown whole until the large one has loaded)
    const tx = pw / 2 - view.x * W * sc, ty = ph / 2 - view.y * H * sc;
    return (
      <div className="cmp-side" data-testid={`cmp-${side}`}>
        <div className="cmp-head"><b title={d.photo.path}>{d.photo.name}</b><span className={`pill ${VERDICT[d.verdict].cls} on`}>{VERDICT[d.verdict].label}</span><span className="num cmp-val" data-testid={`cmp-value-${side}`}>{d.value > 0 ? `Sharpness ${d.value.toFixed(2)} (${d.basis})` : 'Not measured'}</span></div>
        <div className="cmp-pane" ref={side === 'left' ? box : undefined}
          onWheel={(e) => { const cur = view.zoom === 0 ? fit : view.zoom; const z = Math.max(fit * 0.8, Math.min(4, cur * Math.pow(1.0015, -e.deltaY))); setView({ ...view, zoom: z }); }}
          onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }} onPointerUp={() => { drag.current = null; }}
          onPointerMove={(e) => { const g = drag.current; if (!g) return; const k = view.zoom === 0 ? fit : view.zoom; setView((v) => ({ ...v, x: Math.max(0, Math.min(1, v.x - (e.clientX - g.x) / (W * k))), y: Math.max(0, Math.min(1, v.y - (e.clientY - g.y) / (H * k))) })); drag.current = { x: e.clientX, y: e.clientY }; }}>
          {src && <div className="cmp-img" style={{ width: W, height: H, transform: `translate(${tx}px, ${ty}px) scale(${sc})` }}><img src={mediaUrl(src)} alt="" draggable={false} style={{ width: W, height: H }} />
            {marks && (m?.faceBoxes ?? []).map((f, i) => <span key={i} className="cmp-face" style={{ left: (f[0] - f[2] / 2) * W, top: f[1] * H - (f[2] * W) / 2, width: f[2] * W, height: f[2] * W, borderWidth: Math.max(1, 1.5 / sc) }} />)}</div>}
          {!big && <span className="cmp-wait hint">Loading the large picture</span>}
        </div>
        <div className="cmp-foot"><span className="hint">{d.reason}</span><span style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>{(['keep', 'maybe', 'reject'] as Verdict[]).map((v) => <button key={v} className={`pill ${d.verdict === v ? VERDICT[v].cls + ' on' : ''}`} data-testid={`cmp-${side}-${v}`} aria-pressed={d.verdict === v} onClick={() => t.setOverride(d.id, v)}>{VERDICT[v].label}</button>)}</span></div>
      </div>);
  };
  const better = A.value > 0 && B.value > 0 && A.basis === B.basis ? (Math.abs(A.value - B.value) < 0.03 * Math.max(A.value, B.value) ? 'The two measure the same; choose by eye.' : `${(A.value > B.value ? A : B).photo.name} measures sharper by ${Math.round((Math.abs(A.value - B.value) / Math.min(A.value, B.value)) * 100)}% (on the ${A.basis}).`) : 'The two were measured on different things, so the figures do not compare directly.';
  return (
    <motion.div className="cmp" data-testid="compare-view" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
      <div className="cmp-bar"><span data-testid="cmp-verdict">{better}</span>
        <span style={{ display: 'flex', gap: 8, marginLeft: 'auto', alignItems: 'center' }}>
          <span className="hint">Scroll to zoom, drag to move; both sides move together.</span>
          <LiquidGlassButton size="sm" onClick={() => setView({ ...view, zoom: 0, x: 0.5, y: 0.5 })}>Whole picture</LiquidGlassButton>
          <LiquidGlassButton size="sm" data-testid="cmp-100" onClick={() => { const f = A.photo.m?.focus ?? [0.5, 0.5]; setView({ zoom: 1, x: f[0], y: f[1] }); }}>100% on the sharpest part</LiquidGlassButton>
          {((A.photo.m?.faces ?? 0) > 0 || (B.photo.m?.faces ?? 0) > 0) && <LiquidGlassButton size="sm" onClick={() => setMarks(!marks)}>{marks ? 'Hide face outlines' : 'Show face outlines'}</LiquidGlassButton>}
          {pool.length > 1 && <><LiquidGlassButton size="sm" tip="Previous shot on the right" kbd="←" onClick={() => cycle(-1)}>Previous</LiquidGlassButton><LiquidGlassButton size="sm" tip="Next shot on the right" kbd="→" data-testid="cmp-next" onClick={() => cycle(1)}>Next</LiquidGlassButton></>}
          <LiquidGlassButton size="sm" variant="primary" data-testid="cmp-close" kbd="Esc" onClick={() => t.set({ compare: null })}>Done</LiquidGlassButton>
        </span>
      </div>
      <div className="cmp-two">{pane(A, 'left')}{pane(B, 'right')}</div>
    </motion.div>);
}

const ACTIONS: Record<Series['kind'], string> = { night: 'Stack it as star trails or deep sky, or turn it into a time-lapse.', interval: 'Turn it into a time-lapse.', rapid: 'A focus bracket is stacked in Macro Focus; from a burst, pick the best frame, or merge it.', bracket: 'Merge it into one picture with detail in the bright and the dark parts.', single: 'Pick the best of them.' };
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
            {s.kind === 'rapid' && s.sub !== 'action' && s.sub !== 'still' && <LiquidGlassButton variant="primary" onClick={() => t.openIn('macro', s)}>Open in Macro Focus</LiquidGlassButton>}
            {s.kind === 'rapid' && s.sub === 'still' && <><LiquidGlassButton variant="primary" onClick={() => t.open('superres', ph.map((p) => p.path))}>Super-resolution</LiquidGlassButton><LiquidGlassButton onClick={() => t.open('smooth', ph.map((p) => p.path))}>Long exposure</LiquidGlassButton></>}
            {s.kind === 'rapid' && s.sub === 'action' && <LiquidGlassButton variant="primary" onClick={() => t.open('action', ph.map((p) => p.path))}>Action sequence</LiquidGlassButton>}
            {(s.kind === 'night' || s.kind === 'interval') && <LiquidGlassButton variant={s.kind === 'interval' ? 'primary' : 'glass'} data-testid="series-timelapse" onClick={sub}>Make a time-lapse</LiquidGlassButton>}
            {((s.kind === 'rapid' && s.sub !== 'focus') || s.kind === 'single') && <LiquidGlassButton variant={s.kind === 'single' ? 'primary' : 'glass'} onClick={sub}>Pick the best</LiquidGlassButton>}
            {s.kind === 'bracket' && <LiquidGlassButton variant="primary" data-testid="series-hdr" onClick={() => t.open('hdr', ph.map((p) => p.path))}>Merge as HDR</LiquidGlassButton>}
            {s.kind !== 'single' && <LiquidGlassButton variant="ghost" data-testid="series-copy" onClick={() => t.copySeries(s)}>Copy to its own folder</LiquidGlassButton>}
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
        {t.video ? <div data-testid="tl-progress"><GlassProgressBar value={t.make ? (t.make.total ? t.make.done / t.make.total : 0) : t.video.done / t.video.total} label={t.make ? t.make.label : `Encoding frame ${Math.min(t.video.done + 1, t.video.total)} of ${t.video.total}`} /></div>
          : r ? <div><div className="num" data-testid="tl-result">Saved <b>{baseOf(r.path)}</b>: {r.width} × {r.height}, {r.fps} frames per second, {r.seconds.toFixed(1)} s, {(r.bytes / 1048576).toFixed(1)} MB, {r.format}</div>
              <dl className="details" data-testid="tl-details">{r.details.map(([k, v], i) => <motion.div key={k} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ ...SPRING.hover, delay: 0.05 + i * 0.035 }}><dt>{k}</dt><dd className="num">{v}</dd></motion.div>)}</dl></div>
            : <div className="hint num" data-testid="tl-summary">{frames.length} frames make {secs.toFixed(1)} s of video at {t.tl.fps} frames per second. The picture fills the frame; what does not fit its shape is cropped evenly from the edges.</div>}
      </GlassCard>
      <GlassCard flat className="tl-side">
        <GlassDropdown label="Video size" value={t.tl.size} onChange={(v: VideoSize) => setTl({ size: v })} options={(Object.keys(VIDEO_SIZES) as VideoSize[]).map((k) => ({ value: k, label: VIDEO_SIZES[k].label }))} disabled={!!t.video} />
        <div className="tl-field"><span>Frames per second</span><AnimatedSegmentedControl label="Frames per second" value={String(t.tl.fps)} onChange={(v) => setTl({ fps: Number(v) })} options={['24', '25', '30', '60'].map((v) => ({ value: v, label: v }))} /></div>
        <GlassToggle label="Take out the flicker" hint="Brings each frame to the brightness of the frames around it. A slow change such as a sunset stays." checked={t.tl.deflicker} onChange={(v) => setTl({ deflicker: v })} disabled={!!t.video} />
        <GlassToggle label="Also save the last frame as a picture" hint="A JPEG at the full size of your frames, and never smaller than 4K (3840 pixels on the longer side): smaller frames are enlarged. From raw files the picture is developed from the raw data, not taken from the small preview inside the file. With growing trails it is the finished star-trail picture; it is not cropped to the video's shape." checked={t.tl.still !== false} onChange={(v) => setTl({ still: v })} disabled={!!t.video} />
        <div className="tl-field"><span>Star trails in the video</span><AnimatedSegmentedControl label="Star trails in the video" value={t.tl.effect} onChange={(v: TrailEffect) => setTl({ effect: v })} options={[{ value: 'none', label: 'None', tip: 'Each frame as it was taken' }, { value: 'grow', label: 'Growing', tip: 'Every frame keeps the brightest of all frames so far: the trails grow through the video' }, { value: 'comet', label: 'Comet', tip: 'Like growing trails, but older light fades: each star draws a short tail' }]} /><div className="hint">{t.tl.effect === 'grow' ? 'Each frame keeps the brightest of all frames so far, so the trails grow through the video.' : t.tl.effect === 'comet' ? 'Like growing trails, but older light fades: every star draws a short tail.' : 'Each frame is shown as it was taken.'}</div></div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 6 }}>
          {r && !t.video && <LiquidGlassButton variant="ghost" onClick={() => sf.showInFolder(r.path)}>Show in folder</LiquidGlassButton>}
          {t.video ? <LiquidGlassButton data-testid="tl-cancel" onClick={() => t.cancelVideo()}>Cancel</LiquidGlassButton> : <LiquidGlassButton variant="primary" disabled={!!t.progress} data-testid="tl-make" onClick={() => t.makeVideo()}>Make the video</LiquidGlassButton>}
        </div>
      </GlassCard>
    </div>}
  </>);
}

function CoachTool() {
  const t = useTools(); const report = useMemo(() => (t.progress || !t.photos.length ? null : coach(t.photos)), [t.photos, t.progress]); const byId = useMemo(() => new Map(t.photos.map((p) => [p.id, p])), [t.photos]);
  return (<>
    <Source empty="Drop the folder of a finished shoot here, or choose it. The more photographs, the more the counts mean; under about twenty, expect little advice." />
    <Measuring />
    {report && <>
      <GlassCard flat className="coach-facts" data-testid="coach-facts">{report.facts.map((f) => <div key={f.label}><span className="hint">{f.label}</span><b className="num">{f.value}</b></div>)}</GlassCard>
      {report.advice.map((a, i) => (
        <GlassCard flat key={i} className="coach-card" data-testid="advice">
          <div className="series-body"><h3>{a.title}</h3><div data-testid="advice-detail" style={{ maxWidth: '72ch', lineHeight: 1.5 }}>{a.detail}</div></div>
          <div className="coach-strip">{a.ids.slice(0, 8).map((id) => byId.get(id)).filter(Boolean).map((p) => <Thumb key={p!.id} p={p!} />)}</div>
          <div><LiquidGlassButton size="sm" onClick={() => t.open('cull', a.ids.map((id) => byId.get(id)!.path))}>Look at these {a.ids.length}</LiquidGlassButton></div>
        </GlassCard>))}
      {report.advice.length === 0 && <GlassCard flat className="coach-card" data-testid="coach-none"><div className="series-body"><h3>{report.good.length ? 'Nothing stands out' : 'Not enough to go on'}</h3><div style={{ maxWidth: '72ch', lineHeight: 1.5 }}>{report.good.length ? report.good.join(' ') : 'No pattern is strong enough to name. That takes at least a few photographs that failed in the same way.'}</div></div></GlassCard>}
      <div className="hint" style={{ maxWidth: '72ch' }}>The coach counts; it does not see what you were trying to do. A deliberately blurred pan or a dark silhouette will be counted like an accident. It knows shutter, aperture, ISO and focal length from the files, and sharpness, exposure and faces from the measurements; it does not know about stabilisation, flash or the crop factor of your camera.</div>
    </>}
  </>);
}

const shutterOf = (p: Photo) => { const e = p.meta?.exposure; const t = e ? (e >= 0.4 ? `${e >= 10 ? Math.round(e) : e.toFixed(1)} s` : `1/${Math.round(1 / e)} s`) : ''; const iso = (p.meta as any)?.iso ? `ISO ${(p.meta as any).iso}` : ''; return [t, iso].filter(Boolean).join(' · '); };
const STRIP_MAX = 96;
/** The chosen frames in the order they were taken, and, once a picture has been made, what became of each. */
function FrameStrip({ frames, notes }: { frames: Photo[]; notes?: Record<string, FrameNote> }) {
  const show = frames.slice(0, STRIP_MAX); const used = notes ? frames.filter((p) => notes[p.id] && notes[p.id].tone !== 'out').length : 0;
  return (
    <GlassCard flat className="strip-card" data-testid="frame-strip">
      <div className="strip-head"><b>{plural(frames.length, 'frame')}</b><span className="hint num">{notes ? `${used} went into the picture${frames.length - used ? `, ${frames.length - used} did not` : ''}` : 'in the order they were taken'}</span></div>
      <div className="strip scroll-x" role="list" aria-label="The frames, in the order they were taken">
        {show.map((p, i) => { const n = notes?.[p.id]; return (
          <motion.div role="listitem" key={p.id} className={`strip-item ${n?.tone ?? ''}`} data-testid="strip-item" data-tone={n?.tone ?? ''} title={p.path} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING.hover, delay: Math.min(i, 14) * 0.02 }}>
            <div className="strip-thumb">{p.thumb && <img className="fade" src={mediaUrl(p.thumb)} alt="" draggable={false} loading="lazy" onLoad={fadeIn} />}<span className="strip-no num">{i + 1}</span></div>
            <div className="strip-name" title={p.name}>{p.name}</div>
            <div className="strip-meta num">{shutterOf(p) || ' '}</div>
            <AnimatePresence initial={false}>{n && <motion.div key={n.text} className={`strip-note ${n.tone}`} data-testid="strip-note" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ ...SPRING.hover, delay: Math.min(i, 14) * 0.025 }}>{n.text}</motion.div>}</AnimatePresence>
          </motion.div>); })}
        {frames.length > STRIP_MAX && <div className="strip-more hint num">and {frames.length - STRIP_MAX} more</div>}
      </div>
    </GlassCard>
  );
}

function PictureTool({ kind }: { kind: PictureKind }) {
  const t = useTools(); const frames = useMemo(() => t.photos.filter((p) => !p.error).sort(byTime), [t.photos]); const need = kind === 'action' ? 3 : 2; const r = t.made && t.made.kind === kind ? t.made : null; const [peek, setPeek] = useState(false); const firstBig = frames[0] ? t.big[frames[0].id]?.path : undefined; const firstSmall = frames[0]?.thumb;
  const picture = r?.view && !(peek && firstBig) ? r.view : r?.view && peek ? firstBig! : firstSmall; const isResult = !!r?.view && !(peek && firstBig); const W = frames[0]?.meta?.width ?? 0, H = frames[0]?.meta?.height ?? 0;
  const EMPTY: Record<PictureKind, string> = { slice: 'Drop the frames of a sequence taken from one spot here, or choose its folder.', action: 'Drop the frames of one burst here, or choose them. Small hand movement between frames is corrected.', superres: 'Drop the frames of a burst of one still scene here, or choose them.', hdr: 'Drop the frames of one exposure bracket here, or choose them.', smooth: 'Drop a series of frames of one scene here, or choose its folder.' };
  const SUMMARY: Record<PictureKind, string> = { slice: `${frames.length} frames. The picture keeps the size of the frames; each of the ${Math.min(t.slices, frames.length)} bands comes from a later frame.`, action: `${frames.length} frames. The first frame is the base; the moving subject of the other frames is placed into it.`, superres: `${frames.length} frames of ${W} × ${H}. The picture will be ${2 * W} × ${2 * H}: ${((4 * W * H) / 1e6).toFixed(0)} megapixels.`, hdr: `${frames.length} exposures${frames.every((f) => f.meta?.exposure) ? ` from ${Math.min(...frames.map((f) => f.meta!.exposure!)) >= 0.4 ? Math.min(...frames.map((f) => f.meta!.exposure!)).toFixed(1) + ' s' : '1/' + Math.round(1 / Math.min(...frames.map((f) => f.meta!.exposure!))) + ' s'} to ${Math.max(...frames.map((f) => f.meta!.exposure!)) >= 0.4 ? Math.max(...frames.map((f) => f.meta!.exposure!)).toFixed(1) + ' s' : '1/' + Math.round(1 / Math.max(...frames.map((f) => f.meta!.exposure!))) + ' s'}` : ''}. The picture keeps the size of the frames.`, smooth: `${frames.length} frames${frames.every((f) => f.meta?.exposure) ? `, together ${frames.reduce((a, f) => a + f.meta!.exposure!, 0).toFixed(frames.reduce((a, f) => a + f.meta!.exposure!, 0) < 10 ? 1 : 0)} s of exposure` : ''}. The picture keeps the size of the frames.` };
  return (<>
    <Source empty={EMPTY[kind]} />
    <Measuring />
    {frames.length >= need && <div className="tl">
      <GlassCard flat className="tl-view"><div className="tl-stage stack" style={{ aspectRatio: `${frames[0].meta?.width ?? 3} / ${frames[0].meta?.height ?? 2}` }}>
          <AnimatePresence initial={false}>{picture && <motion.img key={picture} src={mediaUrl(picture)} alt="" draggable={false} data-testid={isResult ? 'made-view' : 'first-view'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.32, ease: [0.22, 0.61, 0.36, 1] }} />}</AnimatePresence>
          {r?.view && <button className="peek" data-testid="made-peek" aria-pressed={peek} title="Hold to see the first frame; let go to see the picture again" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setPeek(true); }} onPointerUp={() => setPeek(false)} onPointerCancel={() => setPeek(false)} onLostPointerCapture={() => setPeek(false)} onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') setPeek(true); }} onKeyUp={() => setPeek(false)} onBlur={() => setPeek(false)}>{peek ? 'The first frame' : 'Hold to compare with the first frame'}</button>}
          {t.make && <div className="stage-veil" aria-hidden />}
        </div>
        <AnimatePresence mode="wait" initial={false}>
          {t.make ? <motion.div key="progress" data-testid="make-progress" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.16 }}><GlassProgressBar value={t.make.total ? t.make.done / t.make.total : 0} label={t.make.label} /></motion.div>
            : r ? <motion.div key="result" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={SPRING.panel}><div className="num" data-testid="made-result">{r.text}</div>
                <dl className="details" data-testid="made-details">{r.details.map(([k, v], i) => <motion.div key={k} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ ...SPRING.hover, delay: 0.06 + i * 0.035 }}><dt>{k}</dt><dd className="num">{v}</dd></motion.div>)}</dl></motion.div>
            : <motion.div key="summary" className="hint num" data-testid="make-summary" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.14 }}>{SUMMARY[kind]}</motion.div>}
        </AnimatePresence>
      </GlassCard>
      <GlassCard flat className="tl-side">
        {kind === 'slice' ? <>
          <GlassSlider label="Number of slices" value={Math.min(t.slices, frames.length)} min={2} max={Math.min(120, frames.length)} step={1} format={(v) => String(Math.round(v))} onChange={(v) => t.set({ slices: Math.round(v) })} />
          <div className="tl-field"><span>Time runs</span><AnimatedSegmentedControl label="Time runs" value={t.sliceDir} onChange={(v) => t.set({ sliceDir: v })} options={[{ value: 'right', label: 'Left to right' }, { value: 'left', label: 'Right to left' }, { value: 'down', label: 'Top to bottom' }, { value: 'up', label: 'Bottom to top' }]} /></div>
          <div className="hint">Works when the camera stood still and the light changed: the bands then join up along every edge in the scene.</div>
        </> : kind === 'action' ? <div className="hint">Works when the subject is in a different place in most frames (the scene without the subject is worked out from what stays the same). Small hand movement between frames is taken out first (shift only, not rotation). Frames in which the subject would cover an earlier position are left out.</div>
          : kind === 'superres' ? <div className="hint">What it needs: a scene that does not move, and frames that differ by a small shift (hand-held bursts do, and so do pixel-shift series; a locked tripod without pixel shift gives nothing new). Frames that turned, or in which something moved, are left out. What you get: real detail finer than one frame holds, and less noise. It works from the full-size pictures stored inside raw files, not from the raw data, so it is not the same as the camera maker's pixel-shift merge.</div>
          : kind === 'hdr' ? <div className="hint">A tripod is best; a small shift between exposures is corrected (whole pixels, no rotation). Things that move between exposures can leave ghosts. The result is an ordinary JPEG with the bright and dark parts both visible, not a 32-bit HDR file.</div>
          : <><div className="tl-field"><span>What to do with what moves</span><AnimatedSegmentedControl label="What to do with what moves" value={t.clean ? 'clean' : 'blur'} onChange={(v) => t.set({ clean: v === 'clean' })} options={[{ value: 'blur', label: 'Blur it', tip: 'The average of all frames: water and clouds turn smooth, as in one long exposure' }, { value: 'clean', label: 'Remove it', tip: 'People and cars that are in a different place in most frames are left out' }]} /></div>
            <div className="hint">{t.clean ? 'Needs each spot to be free in most of the frames: ten or more frames taken a few seconds apart work well. Someone who stands still stays in the picture.' : 'More frames give a smoother result: thirty frames of 1/4 s look like one exposure of about 8 s. Noise goes down as well.'} Small movement of the camera between frames is corrected (shift only).</div></>}
        <div className="hint">Raw files contribute the full-size picture the camera stored inside them.</div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 6 }}>
          {r && !t.make && <LiquidGlassButton variant="ghost" onClick={() => sf.showInFolder(r.path)}>Show in folder</LiquidGlassButton>}
          {t.make ? <LiquidGlassButton data-testid="make-cancel" onClick={() => t.cancelMake()}>Cancel</LiquidGlassButton> : <LiquidGlassButton variant="primary" disabled={!!t.progress} data-testid="make-go" onClick={() => t.makePicture(kind)}>Make the picture</LiquidGlassButton>}
        </div>
      </GlassCard>
    </div>}
    {frames.length >= need && <FrameStrip frames={frames} notes={r?.notes} />}
  </>);
}

export function ToolsView() {
  const t = useTools(); const app = useApp(); const info = TOOLS[t.tool];
  return (
    <motion.div className="home scroll tools" data-testid={`tool-${t.tool}`} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={SPRING.panel}>
      <div className="home-inner">
        <header className="tool-head">
          <AnimatePresence mode="wait" initial={false}><motion.div key={t.tool} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 8 }} transition={{ duration: 0.16 }}><h1>{info.title}</h1><p className="home-lead">{info.lead}</p></motion.div></AnimatePresence>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <div style={{ width: 220 }} data-testid="tool-switch"><GlassDropdown label="Tool" value={t.tool} onChange={(v: Tool) => t.switchTool(v)} options={(Object.keys(TOOLS) as Tool[]).map((k) => ({ value: k, label: TOOLS[k].title }))} /></div>
            <LiquidGlassButton data-testid="tool-home" onClick={() => app.set({ view: 'home' })}>Back to the start page</LiquidGlassButton>
          </div>
        </header>
        <AnimatePresence mode="wait" initial={false}><motion.div key={t.tool} className="tool-body" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.17, ease: [0.22, 0.61, 0.36, 1] }}>
          {t.tool === 'cull' ? <CullTool /> : t.tool === 'sort' ? <SortTool /> : t.tool === 'timelapse' ? <TimelapseTool /> : t.tool === 'coach' ? <CoachTool /> : <PictureTool kind={t.tool} key={t.tool} />}
        </motion.div></AnimatePresence>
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
      <div className="tool-cards">{(Object.keys(TOOLS) as Tool[]).map((k, i) => (
        <motion.div key={k} className="tool-cell" initial={{ opacity: 0, y: 14 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '0px 0px -40px 0px' }} transition={{ ...SPRING.panel, delay: (i % 3) * 0.05 }}>
          <GlassCard flat className="tool-card" data-testid={`open-${k}`}>
            <h3>{TOOLS[k].title}</h3><p>{TOOLS[k].blurb}</p>
            <LiquidGlassButton onClick={() => t.open(k)}>Open</LiquidGlassButton>
          </GlassCard>
        </motion.div>))}</div>
    </section>
  );
}
