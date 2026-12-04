// Editing workspace: library (left), viewer (centre), controls (right), filmstrip (bottom), floating toolbar, processing panel.
import { AnimatePresence, motion } from 'motion/react';
import { Bandage, Check, Columns2, Crop, Download, FolderOpen, Hand, Home as HomeIcon, ImagePlus, Maximize, Minus, PanelBottom, PanelLeft, PanelRight, Pipette, Plane, Plus, Redo2, RotateCcw, Satellite, Save, Settings as Cog, Sparkles, SquareDashedMousePointer, Stamp, Undo2, X } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import type { Frame, FrameAssessment, FrameKind } from '../shared/types';
import { mediaUrl, sf } from './api';
import { AnimatedSegmentedControl, FloatingToolbar, GlassCard, GlassMenuButton, GlassPopover, GlassProgressBar, GlassSidebar, GlassSlider, LiquidGlassButton, SPRING, useContextMenu, useVirtual, type MenuItem } from './glass';
import { AdjustPanel, ArtifactsPanel, StackPanel } from './Panels';
import { assess, MODES, scores, useApp, type Tool } from './store';
import { Viewer, viewerRef } from './Viewer';

export const BrandMark = () => (
  <svg className="brand-mark" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M12 3 21 8l-9 5-9-5 9-5Z" fill="var(--accent)" opacity=".95" /><path d="m3 12 9 5 9-5" stroke="var(--ink)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" opacity=".55" /><path d="m3 16 9 5 9-5" stroke="var(--ink)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" opacity=".28" />
  </svg>
);

const Thumb = memo(function Thumb({ path }: { path?: string }) { const [ok, setOk] = useState(false); return path ? <img src={mediaUrl(path)} alt="" draggable={false} className={ok ? 'in' : ''} onLoad={() => setOk(true)} /> : <div className="shimmer" />; });

function frameMenu(f: Frame): MenuItem[] {
  const s = useApp.getState(); const p = s.project!;
  return [
    { label: f.flag === 'accepted' ? 'Reject frame' : 'Restore frame', kbd: f.flag === 'accepted' ? 'X' : 'P', icon: f.flag === 'accepted' ? <X /> : <Check />, onSelect: () => s.setFlag([f.id], f.flag === 'accepted' ? 'rejected' : 'accepted') },
    ...(p.mode === 'deepsky' && f.kind === 'light' ? [{ label: 'Use as alignment reference', onSelect: () => s.setStack((x) => { x.deepsky.referenceId = f.id; }) }] : []),
    ...(f.masks?.length ? [{ label: 'Remove painted masks', onSelect: () => s.clearMasks(f.id) }] : []),
    { separator: true, label: '' }, { label: 'Show in folder', icon: <FolderOpen />, onSelect: () => void sf.showInFolder(f.path) }, { label: 'Remove from project', danger: true, onSelect: () => s.removeFrames([f.id]) },
  ];
}

function detail(f: Frame, mode: string, a?: FrameAssessment): string {
  if (f.status === 'error') return f.error ?? 'Could not be read'; if (f.status === 'pending') return 'Reading'; if (f.autoReason) return f.autoReason; if (a?.issues.length) return a.issues[0].text; const q = f.quality; if (!q) return '';
  if (mode === 'macro') return f.meta ? `${f.meta.width} × ${f.meta.height}` : ''; return mode === 'deepsky' && q.fwhm ? `Star width ${q.fwhm.toFixed(1)} px` : `${q.stars ?? 0} stars`;
}

/** Why a frame has its score: the reasons in words, then the measurements behind them. */
function ScoreDetails({ f, a }: { f: Frame; a?: FrameAssessment }) {
  const q = f.quality; const rows: [string, string][] = []; if (q) { if (q.stars !== undefined) rows.push(['Stars found', String(q.stars)]); if (q.fwhm) rows.push(['Star width', `${q.fwhm.toFixed(1)} px`]); if (q.eccentricity !== undefined) rows.push(['Star elongation', q.eccentricity.toFixed(2)]);
    if (q.background !== undefined) rows.push(['Sky brightness', `${(q.background * 100).toFixed(1)}%`]); if (q.noise !== undefined) rows.push(['Noise', `${(q.noise * 100).toFixed(2)}%`]); if (q.clipped !== undefined) rows.push(['Clipped pixels', `${(q.clipped * 100).toFixed(1)}%`]); if (q.sharpness !== undefined) rows.push(['Detail contrast', q.sharpness.toFixed(3)]); }
  const m = f.meta; const cap = m ? [m.camera, m.focal ? `${Math.round(m.focal)} mm` : '', m.aperture ? `f/${m.aperture.toFixed(1)}` : '', m.exposure ? (m.exposure >= 1 ? `${m.exposure.toFixed(0)} s` : `1/${Math.round(1 / m.exposure)} s`) : '', m.iso ? `ISO ${m.iso}` : ''].filter(Boolean).join(', ') : '';
  return (
    <div style={{ padding: '10px 12px', display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 }}><strong style={{ fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis' }}>{f.name}</strong>{a && <span className="pill accent num">Score {a.score}</span>}</div>
      {f.autoReason && <div className="hint" style={{ color: 'var(--warn)' }}>Rejected automatically: {f.autoReason}. Press P to use it anyway.</div>}
      {a?.issues.length ? <ul style={{ paddingLeft: 16, display: 'grid', gap: 4 }} className="hint">{a.issues.map((i) => <li key={i.code} style={{ color: i.severity === 'reject' ? 'var(--err)' : 'var(--warn)' }}>{i.text}</li>)}</ul> : <div className="hint">No problems found in this frame.</div>}
      {rows.length > 0 && <div className="kbd-list num" style={{ fontSize: 12.5, gap: '3px 16px' }}>{rows.map(([k, v]) => [<span key={k} className="muted">{k}</span>, <span key={k + 'v'} style={{ justifySelf: 'end' }}>{v}</span>])}</div>}
      {m && <div className="hint num">{m.format}, {m.width} × {m.height}{m.bitDepth ? `, ${m.bitDepth}-bit` : ''}{cap ? `. ${cap}` : ''}</div>}
    </div>
  );
}

function Library() {
  const s = useApp(); const p = s.project!; const ctx = useContextMenu(); const sc = useMemo(() => scores(p), [p.frames, p.mode]); const as = assess(p); const [pop, setPop] = useState<{ id: string; rect: DOMRect } | null>(null); const popFrame = pop ? p.frames.find((f) => f.id === pop.id) : null;
  const lights = p.frames.filter((f) => f.kind === 'light'); const list = lights.filter((f) => s.filter === 'all' || f.flag === s.filter); const v = useVirtual(list.length, 56);
  const rej = lights.filter((f) => f.flag === 'rejected').length;
  return (
    <GlassSidebar side="left" title="Library" actions={<LiquidGlassButton size="sm" icon variant="ghost" tip="Import photographs" kbd="Ctrl+I" onClick={() => s.importDialog('light')}><ImagePlus /></LiquidGlassButton>}>
      <div style={{ padding: '0 14px 10px 16px' }}>
        <AnimatedSegmentedControl label="Show frames" value={s.filter} onChange={(f) => s.set({ filter: f })} options={[{ value: 'all', label: `All ${lights.length}` }, { value: 'accepted', label: `Accepted ${lights.length - rej}` }, { value: 'rejected', label: `Rejected ${rej}` }]} />
      </div>
      <div ref={v.ref} className="side-body scroll" style={{ paddingRight: 8 }} data-testid="library">
        {list.length === 0 && <p className="hint" style={{ padding: '8px 2px' }}>{lights.length ? 'No frames match this filter.' : 'No photographs yet. Import files or drop them on the window.'}</p>}
        <div className="lib-list" style={{ height: v.total }}>
          {list.slice(v.start, v.end).map((f, i) => (
            <div key={f.id} role="option" aria-selected={f.id === s.selectedId || s.picked.includes(f.id)} tabIndex={0} className={`lib-row${f.flag === 'rejected' ? ' rejected' : ''}`} style={{ top: (v.start + i) * 56 }}
              onClick={(e) => { if (e.shiftKey) { e.preventDefault(); s.pick(f.id, 'range'); return; } if (e.ctrlKey || e.metaKey) { s.pick(f.id, 'toggle'); return; } s.select(f.id); if (!p.result) s.set({ showResult: false }); }} onDoubleClick={() => s.set({ showResult: false, compare: false })} onContextMenu={(e) => ctx(e, frameMenu(f))}>
              <div className="lib-thumb"><Thumb path={f.thumb} /></div>
              <div className="lib-meta"><div className="n">{f.name}</div><div className="d" style={f.status === 'error' || as.get(f.id)?.issues.some((i) => i.severity === 'reject') ? { color: 'var(--err)' } : f.autoReason || as.get(f.id)?.issues.length ? { color: 'var(--warn)' } : undefined} title={detail(f, p.mode, as.get(f.id))}>{detail(f, p.mode, as.get(f.id))}</div></div>
              {sc.has(f.id) && <button className={`pill num${as.get(f.id)?.issues.some((i) => i.severity === 'reject') ? ' err' : as.get(f.id)?.issues.length ? ' warn' : ''}`} title="Why this score?" aria-label={`Score ${sc.get(f.id)}: show the reasons`} onClick={(e) => { e.stopPropagation(); setPop({ id: f.id, rect: e.currentTarget.getBoundingClientRect() }); }}>{sc.get(f.id)}</button>}
              <button className="flag" aria-label={f.flag === 'accepted' ? 'Reject frame' : 'Restore frame'} onClick={(e) => { e.stopPropagation(); s.setFlag([f.id], f.flag === 'accepted' ? 'rejected' : 'accepted'); }}>{f.flag === 'accepted' ? <X /> : <RotateCcw />}</button>
            </div>))}
        </div>
      </div>
      <div className="lib-foot" data-testid="lib-foot">
        {s.picked.length > 0
          ? <><span className="num" data-testid="picked-count">{s.picked.length} selected</span><LiquidGlassButton size="sm" variant="ghost" onClick={() => s.set({ picked: [] })}>Clear</LiquidGlassButton><LiquidGlassButton size="sm" variant="primary" data-testid="copy-picked" tip="Copies the selected photographs into a folder named “StackFlow selection” beside the originals. The originals stay where they are." onClick={() => s.copyPicked()}>Copy to a folder</LiquidGlassButton></>
          : <><span className="hint">Shift-click, Ctrl-click or Ctrl+A to select</span>{p.mode !== 'macro' && <LiquidGlassButton size="sm" data-testid="pick-clean" tip="Selects every frame in which no trail was found" onClick={() => s.pickClean()}>Select frames without trails</LiquidGlassButton>}</>}
      </div>
      <AnimatePresence>{pop && popFrame && <GlassPopover anchor={pop.rect} onClose={() => setPop(null)}><ScoreDetails f={popFrame} a={as.get(popFrame.id)} /></GlassPopover>}</AnimatePresence>
    </GlassSidebar>
  );
}

function Filmstrip() {
  const s = useApp(); const p = s.project!; const ctx = useContextMenu(); const sc = useMemo(() => scores(p), [p.frames, p.mode]); const lights = p.frames.filter((f) => f.kind === 'light'); const v = useVirtual(lights.length, 120, true, 4);
  return (
    <GlassCard flat className="film" style={{ borderRadius: 18 }}>
      <div ref={v.ref} className="film-scroll" data-testid="filmstrip" onWheel={(e) => { if (e.deltaY && !e.deltaX) e.currentTarget.scrollLeft += e.deltaY; }}>
        <div style={{ width: v.total + 12, height: 1 }} />
        {lights.slice(v.start, v.end).map((f, i) => (
          <button key={f.id} role="option" aria-selected={f.id === s.selectedId} aria-label={f.name} title={`${f.name}${f.autoReason ? ' — ' + f.autoReason : ''}`} className={`film-item${f.flag === 'rejected' ? ' rejected' : ''}`} style={{ left: 10 + (v.start + i) * 120 }}
            onClick={() => s.select(f.id)} onDoubleClick={() => s.set({ showResult: false, compare: false })} onContextMenu={(e) => ctx(e, frameMenu(f))}>
            <Thumb path={f.thumb} />
            {sc.has(f.id) && <span className="score">{sc.get(f.id)}</span>}
            {f.flag === 'rejected' ? <span className="badge x"><X /></span> : f.detections?.length ? <span className="badge" title={`${f.detections.length} trail${f.detections.length === 1 ? '' : 's'} detected`}>{f.detections.some((d) => d.kind === 'airplane') ? <Plane /> : <Satellite />}</span> : null}
          </button>))}
        {lights.length === 0 && <div className="hint" style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>Imported photographs appear here in shooting order.</div>}
      </div>
    </GlassCard>
  );
}

function Toolbar() {
  const s = useApp(); const p = s.project!; const hasResult = !!p.result; const v = () => viewerRef.current; const painting = s.tool === 'mask' || s.tool === 'heal' || s.tool === 'clone';
  const tool = (t: Tool, icon: React.ReactNode, tip: string, kbd: string, disabled = false) => <LiquidGlassButton key={t} size="sm" icon variant="ghost" active={s.tool === t} disabled={disabled} tip={tip} kbd={kbd} onClick={() => s.set({ tool: s.tool === t ? 'pan' : t })}>{icon}</LiquidGlassButton>;
  return (
    <FloatingToolbar>
      {hasResult && <><AnimatedSegmentedControl label="Shown image" value={s.showResult ? 'result' : 'frame'} onChange={(x) => s.set({ showResult: x === 'result', compare: x === 'result' ? s.compare : false })} options={[{ value: 'frame', label: 'Frame' }, { value: 'result', label: 'Result' }]} /><span className="sep" /></>}
      {tool('pan', <Hand />, 'Pan and zoom', 'H')}
      {tool('crop', <Crop />, 'Crop the result', 'C', !hasResult || !s.showResult)}
      {tool('mask', <SquareDashedMousePointer />, 'Paint a mask on a source frame', 'M', p.mode !== 'trails')}
      {tool('heal', <Bandage />, 'Heal a blemish on the result', 'J', !hasResult)}
      {tool('clone', <Stamp />, 'Clone: Alt-click a source, then paint', 'S', !hasResult)}
      {painting && <div className="brush"><span>Brush</span><div style={{ flex: 1 }}><GlassSlider bare label="Brush size" value={s.brush} min={6} max={240} step={2} onChange={(b) => s.set({ brush: b })} /></div></div>}
      {s.tool === 'crop' && p.crop && <LiquidGlassButton size="sm" variant="ghost" onClick={() => s.setCrop(null)}>Remove crop</LiquidGlassButton>}
      <span className="sep" />
      <LiquidGlassButton size="sm" icon variant="ghost" tip="Zoom out" kbd="−" onClick={() => v()?.zoomBy(1 / 1.5)}><Minus /></LiquidGlassButton>
      <span className="zoom num" data-testid="zoom">{s.zoomLabel}</span>
      <LiquidGlassButton size="sm" icon variant="ghost" tip="Zoom in" kbd="+" onClick={() => v()?.zoomBy(1.5)}><Plus /></LiquidGlassButton>
      <LiquidGlassButton size="sm" icon variant="ghost" tip="Fit to window" kbd="F" onClick={() => v()?.fit()}><Maximize /></LiquidGlassButton>
      <LiquidGlassButton size="sm" variant="ghost" tip="Actual pixels" kbd="1" onClick={() => v()?.zoomTo(1)}>1:1</LiquidGlassButton>
      <span className="sep" />
      <LiquidGlassButton size="sm" icon variant="ghost" active={s.compare} disabled={!hasResult} tip="Compare a single frame with the result" kbd="B" onClick={() => s.set({ compare: !s.compare, compareAlt: false, showResult: true })}><Columns2 /></LiquidGlassButton>
      <LiquidGlassButton size="sm" icon variant="ghost" active={s.inspector} tip="Pixel inspector" kbd="I" onClick={() => s.set({ inspector: !s.inspector })}><Pipette /></LiquidGlassButton>
      <span className="sep" />
      <LiquidGlassButton size="sm" icon variant="ghost" disabled={!s.undoStack.length} tip={s.undoStack.length ? `Undo ${s.undoStack[s.undoStack.length - 1].label.toLowerCase()}` : 'Nothing to undo'} kbd="Ctrl+Z" onClick={s.undo}><Undo2 /></LiquidGlassButton>
      <LiquidGlassButton size="sm" icon variant="ghost" disabled={!s.redoStack.length} tip="Redo" kbd="Ctrl+Y" onClick={s.redo}><Redo2 /></LiquidGlassButton>
    </FloatingToolbar>
  );
}

const time = (sec: number) => { const m = Math.floor(sec / 60), r = Math.round(sec % 60); return m ? `${m} min ${String(r).padStart(2, '0')} s` : `${r} s`; };
const gb = (b: number) => `${(b / 2 ** 30).toFixed(1)} GB`;

/** Processing panel. Every number shown is reported by the engine or the operating system; nothing is simulated. */
function ProcessingHud() {
  const s = useApp(); const j = s.job; const st = s.stats; if (!j || j.state !== 'running') return null; const trails = j.airplanes + j.satellites;
  return (
    <GlassCard raised className="hud dense" initial={{ opacity: 0, y: 18, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10 }} transition={SPRING.panel} data-testid="hud" onPointerDown={(e) => e.stopPropagation()}>
      <div><h3>{s.cancelling ? 'Cancelling' : j.stage}</h3><div className="sub num">Step {Math.max(1, j.stageIndex)} of {Math.max(j.stageCount, j.stageIndex, 1)}{j.total ? `, frame ${Math.min(j.done + 1, j.total)} of ${j.total}` : ''}</div></div>
      <GlassProgressBar value={j.fraction} label="Stacking progress" />
      <div className="stat-grid">
        <div className="stat"><span className="k">Elapsed</span><span className="v">{time(j.elapsed)}</span></div>
        <div className="stat"><span className="k">Remaining</span><span className="v">{j.eta === undefined ? 'Measuring' : time(j.eta)}</span></div>
        <div className="stat"><span className="k">Frames used</span><span className="v">{j.accepted}{j.rejected ? <span className="muted"> , {j.rejected} left out</span> : null}</span></div>
        <div className="stat"><span className="k">Trails found</span><span className="v">{trails ? `${j.airplanes} airplane, ${j.satellites} satellite` : '0'}</span></div>
        {st && <div className="stat"><span className="k">CPU</span><span className="v">{Math.round(st.cpu * 100)}%</span><div className="meter"><i style={{ width: `${st.cpu * 100}%` }} /></div></div>}
        {st && <div className="stat" data-testid="hud-memory" title={`StackFlow Studio's processing engine uses ${gb(st.engineRss ?? 0)}. In total ${gb(st.ramUsed)} of the computer's ${gb(st.ramTotal)} are in use, by all programs.`}><span className="k">Memory, this app</span><span className="v">{gb(st.engineRss ?? 0)}</span><span className="v2">All programs: {(st.ramUsed / 2 ** 30).toFixed(1)} of {gb(st.ramTotal)}</span><div className="meter two"><i style={{ width: `${(st.ramUsed / st.ramTotal) * 100}%` }} /><b style={{ width: `${((st.engineRss ?? 0) / st.ramTotal) * 100}%` }} /></div></div>}
        {st?.gpu && <div className="stat"><span className="k">GPU</span><span className="v">{Math.round(st.gpu.util * 100)}%</span><div className="meter"><i style={{ width: `${st.gpu.util * 100}%` }} /></div></div>}
        {st?.gpu && <div className="stat"><span className="k">Video memory</span><span className="v">{gb(st.gpu.vramUsed)} <span className="muted">of {gb(st.gpu.vramTotal)}</span></span><div className="meter"><i style={{ width: `${(st.gpu.vramUsed / st.gpu.vramTotal) * 100}%` }} /></div></div>}
      </div>
      {j.warnings.length > 0 && <div className="warns scroll">{j.warnings.slice(-30).map((w, i) => <div key={i}>{w}</div>)}</div>}
      <LiquidGlassButton block disabled={s.cancelling} onClick={s.cancelStack} tip="Stops at once. Your project and your previous result are not changed." kbd="Esc" data-testid="cancel">{s.cancelling ? 'Cancelling…' : 'Cancel'}</LiquidGlassButton>
    </GlassCard>
  );
}

export function TopBar() {
  const s = useApp(); const p = s.view === 'editor' ? s.project : null; const kinds: FrameKind[] = p?.mode === 'deepsky' ? ['light', 'dark', 'flat', 'bias'] : p?.mode === 'trails' ? ['light', 'dark'] : ['light'];
  const names: Record<FrameKind, string> = { light: 'Photographs', dark: 'Dark frames', flat: 'Flat frames', bias: 'Bias frames' };
  const importItems: MenuItem[] = [...kinds.map((k) => ({ label: `${names[k]}…`, kbd: k === 'light' ? 'Ctrl+I' : undefined, onSelect: () => void s.importDialog(k) })), { separator: true, label: '' }, { label: 'A whole folder…', icon: <FolderOpen />, onSelect: () => void s.importDialog('light', true) }];
  const quick: MenuItem[] = (Object.keys(MODES) as (keyof typeof MODES)[]).map((m) => ({ label: `${MODES[m].title} from files…`, onSelect: async () => { await s.startProject(m); if (useApp.getState().view === 'editor') await useApp.getState().importDialog('light'); } }));
  return (
    <GlassCard flat className="topbar drag" style={{ borderRadius: 16 }}>
      {p ? <LiquidGlassButton size="sm" icon variant="ghost" tip="Home" onClick={s.goHome}><HomeIcon /></LiquidGlassButton> : <div className="brand"><BrandMark />StackFlow Studio</div>}
      {p && <><input className="proj-name nodrag" aria-label="Project name" value={p.name} spellCheck={false} onChange={(e) => useApp.setState({ project: { ...p, name: e.target.value }, dirty: true })} onBlur={(e) => s.rename(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        <span className="pill accent">{MODES[p.mode].title}</span>{s.dirty && <span className="pill" title="There are unsaved changes">Edited</span>}</>}
      <div className="spacer" />
      {p && <AnimatedSegmentedControl label="Experience" value={p.experience} onChange={s.setExperience} options={[{ value: 'beginner', label: 'Beginner', tip: 'Automatic settings' }, { value: 'pro', label: 'Professional', tip: 'Every stacking parameter' }]} />}
      {p ? <GlassMenuButton size="sm" items={importItems}><ImagePlus />Import</GlassMenuButton> : <><LiquidGlassButton size="sm" variant="primary" tip="Pick a folder: frames are sorted and the type is recognised" onClick={() => s.smartImport()} data-testid="smart-import"><Sparkles />Smart import</LiquidGlassButton><GlassMenuButton size="sm" items={quick} tip="Choose a mode and pick files in one step"><ImagePlus />Quick import</GlassMenuButton></>}
      {!p && <LiquidGlassButton size="sm" onClick={() => s.open()} kbd="Ctrl+O" tip="Open a saved project"><FolderOpen />Open project</LiquidGlassButton>}
      {p && <LiquidGlassButton size="sm" icon variant="ghost" tip="Save project" kbd="Ctrl+S" onClick={() => s.save()}><Save /></LiquidGlassButton>}
      {p && <LiquidGlassButton size="sm" variant="primary" disabled={!p.result} tip={p.result ? 'Export the stacked image' : 'Stack first, then export'} kbd="Ctrl+E" onClick={() => s.set({ modal: 'export' })}><Download />Export</LiquidGlassButton>}
      {p && <><LiquidGlassButton size="sm" icon variant="ghost" active={s.panels.left} tip="Library" onClick={() => s.set({ panels: { ...s.panels, left: !s.panels.left } })}><PanelLeft /></LiquidGlassButton>
        <LiquidGlassButton size="sm" icon variant="ghost" active={s.panels.film} tip="Filmstrip" onClick={() => s.set({ panels: { ...s.panels, film: !s.panels.film } })}><PanelBottom /></LiquidGlassButton>
        <LiquidGlassButton size="sm" icon variant="ghost" active={s.panels.right} tip="Controls" kbd="Tab hides all" onClick={() => s.set({ panels: { ...s.panels, right: !s.panels.right } })}><PanelRight /></LiquidGlassButton></>}
      <LiquidGlassButton size="sm" icon variant="ghost" tip="Settings" kbd="Ctrl+," onClick={() => s.set({ modal: 'settings' })}><Cog /></LiquidGlassButton>
    </GlassCard>
  );
}

export function Editor() {
  const s = useApp(); const { left, right, film } = s.panels;
  return (
    <motion.div className={`editor${left ? '' : ' no-left'}${right ? '' : ' no-right'}${film ? '' : ' no-film'}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
      <Library />
      <motion.div layoutId={`ws-${s.project!.mode}`} transition={SPRING.space} style={{ gridArea: 'view', position: 'relative', minWidth: 0, minHeight: 0, display: 'grid' }}>
        <Viewer />
        {s.job?.state !== 'running' && <div className="toolbar-dock"><Toolbar /></div>}
        <AnimatePresence>{s.alt && s.job?.state !== 'running' && (
          <motion.div className="alt-dock" key="alt" initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={SPRING.panel}>
            <GlassCard raised className="alt-bar dense" data-testid="alt-bar">
              <span className="num">Comparing <strong>{s.alt.label}</strong> with the current result</span>
              <LiquidGlassButton size="sm" active={s.compareAlt} onClick={() => s.set({ compareAlt: !s.compareAlt, compare: false, showResult: true })}>{s.compareAlt ? 'Hide comparison' : 'Show comparison'}</LiquidGlassButton>
              <LiquidGlassButton size="sm" variant="primary" onClick={s.useAlt}>Use {s.alt.label}</LiquidGlassButton>
              <LiquidGlassButton size="sm" variant="ghost" onClick={s.dropAlt}>Discard</LiquidGlassButton>
            </GlassCard>
          </motion.div>)}</AnimatePresence>
        <AnimatePresence>{s.job?.state === 'running' && <ProcessingHud />}</AnimatePresence>
      </motion.div>
      <GlassSidebar side="right" title={<AnimatedSegmentedControl label="Controls" value={s.rightTab} onChange={(t) => s.set({ rightTab: t })} options={[{ value: 'stack', label: 'Stack' }, { value: 'adjust', label: 'Adjust' }, { value: 'artifacts', label: 'Artifacts' }]} />}>
        {s.rightTab === 'stack' ? <StackPanel /> : s.rightTab === 'adjust' ? <AdjustPanel /> : <ArtifactsPanel />}
      </GlassSidebar>
      <Filmstrip />
    </motion.div>
  );
}
