// The center workspace: tile viewer, before/after comparison, crop / mask / retouch tools, pixel inspector.
import { animate, AnimatePresence, motion } from 'motion/react';
import { ChevronsLeftRight } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPE } from 'react';
import { create } from 'zustand';
import { adjustParams } from '../shared/adjust';
import { defaultAdjustments, type Rect } from '../shared/types';
import { engine, mediaUrl, sf } from './api';
import { GlassCard, SPRING } from './glass';
import { GLViewer, type Source, type ViewState } from './glviewer';
import { useApp } from './store';

/** Small linear copy of what the viewer shows; feeds the histogram and the pixel inspector. */
export const useProxy = create<{ key: string; width: number; height: number; data: Float32Array | null }>(() => ({ key: '', width: 0, height: 0, data: null }));
export const viewerRef: { current: GLViewer | null } = { current: null };
/** Whether the picture in the viewer is dark or light on the whole, for the glass that floats over it (it cannot see its own backdrop). From the small copy of the picture; undefined while there is none. */
export function useOver(): 'dark' | 'light' | undefined {
  const d = useProxy((s) => s.data); return useMemo(() => { if (!d || d.length < 3) return undefined; let sum = 0, n = 0; for (let i = 0; i < d.length; i += 3 * 7) { sum += Math.sqrt(Math.max(0, Math.min(1, 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]))); n++; } return sum / n < 0.5 ? 'dark' : 'light'; }, [d]);
}

function surround(): [number, number, number] { const c = getComputedStyle(document.documentElement).getPropertyValue('--surround').trim(); const n = parseInt(c.slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; }

/** Draggable divider between the single frame (left) and the stacked result (right). */
export function ImageComparisonSlider({ value, onChange, left = 'Single frame', right = 'Stacked' }: { value: number; onChange: (v: number) => void; left?: string; right?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: RPE) => { const r = ref.current!.parentElement!.getBoundingClientRect(); onChange(Math.max(0.02, Math.min(0.98, (e.clientX - r.left) / r.width))); };
  return (
    <>
      <span className="pill compare-label" style={{ left: 12 }}>{left}</span><span className="pill compare-label" style={{ right: 12 }}>{right}</span>
      <div ref={ref} className="compare-handle" style={{ left: `${value * 100}%` }} role="slider" aria-label="Before and after divider" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} tabIndex={0}
        onPointerDown={(e) => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e); }}
        onKeyDown={(e) => { if (e.key === 'ArrowLeft') onChange(Math.max(0.02, value - 0.02)); if (e.key === 'ArrowRight') onChange(Math.min(0.98, value + 0.02)); }}>
        <div className="compare-knob glass raised"><ChevronsLeftRight /></div>
      </div>
    </>
  );
}

/** Loupe and pixel values under the pointer. Positioned beside the pointer, never over the pixel being inspected. */
export function FloatingImageInspector({ x, y, w, h, img, loupe }: { x: number; y: number; w: number; h: number; img: [number, number] | null; loupe: React.RefObject<HTMLCanvasElement | null> }) {
  const px = useProxy(); const info = viewerRef.current?.image; let vals: number[] | null = null;
  if (img && px.data && info && img[0] >= 0 && img[1] >= 0 && img[0] < info.width && img[1] < info.height) { const qx = Math.min(px.width - 1, Math.floor((img[0] / info.width) * px.width)), qy = Math.min(px.height - 1, Math.floor((img[1] / info.height) * px.height)); const i = (qy * px.width + qx) * 3; vals = [px.data[i], px.data[i + 1], px.data[i + 2]]; }
  const left = x + 190 > w ? x - 186 : x + 22, top = Math.max(8, Math.min(h - 250, y - 110)); const pct = (v: number) => `${(v * 100).toFixed(v < 0.1 ? 2 : 1)}%`;
  return (
    <GlassCard raised className="inspector" style={{ left, top }} initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }} transition={SPRING.hover}>
      <canvas ref={loupe} width={148} height={148} />
      <div className="vals">{img && vals ? (<><span>Position</span><span>{Math.floor(img[0])}, {Math.floor(img[1])}</span><span>Red</span><span>{pct(vals[0])}</span><span>Green</span><span>{pct(vals[1])}</span><span>Blue</span><span>{pct(vals[2])}</span></>) : <><span>Position</span><span>outside image</span></>}</div>
    </GlassCard>
  );
}

type DragMode = null | { kind: 'pan'; x: number; y: number } | { kind: 'stroke'; pts: number[]; radius: number } | { kind: 'crop'; handle: string; start: Rect; ix: number; iy: number };

export function Viewer() {
  const s = useApp(); const p = s.project; const running = s.job?.state === 'running';
  const wrap = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), prevCanvas = useRef<HTMLCanvasElement>(null), loupe = useRef<HTMLCanvasElement>(null);
  const [vs, setVs] = useState<ViewState>({ scale: 1, x: 0, y: 0, fit: true }); const [size, setSize] = useState({ w: 1, h: 1 }); const [loading, setLoading] = useState(false); const [ready, setReady] = useState(false);
  const [split, setSplit] = useState(0.5); const [ptr, setPtr] = useState<{ x: number; y: number } | null>(null); const [dropping, setDropping] = useState(false); const [draft, setDraft] = useState<Rect | null>(null); const [stroke, setStroke] = useState<number[] | null>(null);
  const [cloneSrc, setCloneSrc] = useState<[number, number] | null>(null); const drag = useRef<DragMode>(null); const space = useRef(false); const ptrRef = useRef<{ x: number; y: number } | null>(null);
  const selected = p?.frames.find((f) => f.id === s.selectedId) ?? null; const showResult = !!p?.result && s.showResult;
  const srcKey = showResult ? 'result' : selected && selected.status === 'ready' ? `frame:${selected.id}` : '';
  const frameRef = showResult && s.compare ? (selected?.kind === 'light' && selected.status === 'ready' ? selected : p!.frames.find((f) => f.kind === 'light' && f.flag === 'accepted' && f.status === 'ready')) ?? null : null;
  // what the left side of the comparison shows: another stacking method, or a single source frame
  const useAlt = showResult && s.compareAlt && !!s.alt; const refFrame = useAlt ? { id: 'alt', path: undefined as string | undefined, key: 'alt', label: s.alt!.label } : frameRef ? { id: frameRef.id, path: frameRef.path as string | undefined, key: `frame:${frameRef.id}`, label: 'Single frame' } : null;

  // viewer lifecycle
  useEffect(() => {
    let v: GLViewer; try { v = new GLViewer(canvas.current!, (src, l, tx, ty, path) => engine.tile(src, l, tx, ty, path)); } catch (e: any) { useApp.getState().toast('error', e.message); return; }
    viewerRef.current = v; useApp.setState({ displayGpu: v.gpuName }); v.onView = (st) => { setVs({ ...st }); useApp.setState({ zoomLabel: st.fit ? 'Fit' : `${Math.round(st.scale * 100)}%` }); };
    v.onDraw = () => { const l = loupe.current, q = ptrRef.current; if (!l || !q) return; const d = window.devicePixelRatio || 1; const c = l.getContext('2d')!; c.imageSmoothingEnabled = false; c.clearRect(0, 0, 148, 148); c.drawImage(canvas.current!, (q.x - 12) * d, (q.y - 12) * d, 24 * d, 24 * d, 0, 0, 148, 148); c.strokeStyle = 'rgba(255,255,255,.9)'; c.strokeRect(70.5, 70.5, 7, 7); };
    v.onError = (m) => useApp.getState().toast('error', `Image tile could not be loaded: ${m}`);
    const ro = new ResizeObserver(() => { setSize({ w: wrap.current!.clientWidth, h: wrap.current!.clientHeight }); v.resize(); }); ro.observe(wrap.current!); v.setSurround(surround());
    const mo = new MutationObserver(() => v.setSurround(surround())); mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { ro.disconnect(); mo.disconnect(); v.destroy(); viewerRef.current = null; };
  }, []);

  // sources
  useEffect(() => {
    const v = viewerRef.current; if (!v) return; let dead = false; setReady(false);
    if (!srcKey) { v.setSources(null, null); setLoading(false); useProxy.setState({ key: '', data: null }); return; }
    const path = showResult ? undefined : selected!.path; const beforeKey = refFrame ? refFrame.key : '';
    const t = window.setTimeout(async () => {
      setLoading(true);
      try {
        const info = await engine.openView(srcKey, path); if (dead) return; const after: Source = { key: srcKey, path, info: { ...info, version: showResult ? s.resultVersion : 0 } };
        let before: Source | null = null; if (beforeKey) { const bi = await engine.openView(beforeKey, refFrame!.path); if (dead) return; if (bi.width === info.width && bi.height === info.height) before = { key: beforeKey, path: refFrame!.path, info: { ...bi, version: beforeKey === 'alt' ? s.resultVersion : 0 } }; else useApp.getState().toast('warn', 'The reference frame has a different size, so it cannot be compared.'); }
        v.setSources(after, before, v.image?.width === info.width && v.image?.height === info.height); setReady(true);
        const px = await engine.proxy(srcKey, 512, path); if (!dead) useProxy.setState({ key: `${srcKey}|${s.resultVersion}`, width: px.width, height: px.height, data: new Float32Array(px.data) });
      } catch (e: any) { if (!dead) { useApp.getState().toast('error', e.message); v.setSources(null, null); } } finally { if (!dead) setLoading(false); }
    }, showResult ? 0 : 160);
    return () => { dead = true; window.clearTimeout(t); };
  }, [srcKey, s.resultVersion, refFrame?.id]);

  const adj = useMemo(() => adjustParams(p?.adjustments ?? defaultAdjustments()), [p?.adjustments]);
  useEffect(() => { viewerRef.current?.setAdjust(adj); }, [adj]);
  useEffect(() => { viewerRef.current?.setSplit(refFrame && ready ? split : null); }, [split, refFrame?.id, ready]);
  useEffect(() => { if (s.compare || s.compareAlt) { setSplit(0.96); const c = animate(0.96, 0.5, { ...SPRING.space, onUpdate: setSplit }); return () => c.stop(); } }, [s.compare, s.compareAlt]);
  useEffect(() => { setDraft(null); }, [s.tool, srcKey]);
  useEffect(() => { const pv = s.preview, c = prevCanvas.current; if (!pv || !c) return; c.width = pv.width; c.height = pv.height; c.getContext('2d')!.putImageData(new ImageData(pv.data as Uint8ClampedArray<ArrayBuffer>, pv.width, pv.height), 0, 0); }, [s.preview]);
  useEffect(() => { const d = (e: KeyboardEvent) => { if (e.code === 'Space' && !(e.target as HTMLElement).closest('input')) space.current = e.type === 'keydown'; }; window.addEventListener('keydown', d); window.addEventListener('keyup', d); return () => { window.removeEventListener('keydown', d); window.removeEventListener('keyup', d); }; }, []);

  const info = ready ? viewerRef.current?.image ?? null : null; const tool = s.tool; const painting = tool === 'mask' || tool === 'heal' || tool === 'clone';
  const canPaint = info && ((tool === 'mask' && !showResult && selected?.kind === 'light') || ((tool === 'heal' || tool === 'clone') && showResult));
  const cropRect: Rect | null = info ? draft ?? p?.crop ?? { x: 0, y: 0, w: info.width, h: info.height } : null;
  const local = (e: { clientX: number; clientY: number }) => { const r = wrap.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  const onDown = (e: RPE<HTMLDivElement>) => {
    const v = viewerRef.current; if (!v || !info || running) return; const q = local(e); const [ix, iy] = v.toImage(q.x, q.y); e.currentTarget.setPointerCapture(e.pointerId);
    if (e.button === 1 || space.current || tool === 'pan' || (painting && !canPaint)) { drag.current = { kind: 'pan', x: e.clientX, y: e.clientY }; return; }
    if (tool === 'clone' && e.altKey) { setCloneSrc([ix, iy]); return; }
    if (painting) { if (tool === 'clone' && !cloneSrc) { useApp.getState().toast('info', 'Alt-click the area to copy from first.'); return; } const radius = Math.max(1, s.brush / 2 / v.view.scale); drag.current = { kind: 'stroke', pts: [ix, iy], radius }; setStroke([ix, iy]); return; }
    if (tool === 'crop' && cropRect) {
      const [x0, y0] = v.toScreen(cropRect.x, cropRect.y), [x1, y1] = v.toScreen(cropRect.x + cropRect.w, cropRect.y + cropRect.h); const near = (a: number, b: number) => Math.abs(a - b) < 12;
      const hx = near(q.x, x0) ? 'w' : near(q.x, x1) ? 'e' : '', hy = near(q.y, y0) ? 'n' : near(q.y, y1) ? 's' : ''; const inside = q.x > x0 && q.x < x1 && q.y > y0 && q.y < y1;
      const whole = !draft && !p?.crop; // nothing cropped yet: dragging inside the picture draws a new crop instead of moving the full frame
      const handle = whole && inside && !(hy + hx) ? 'new' : hy + hx || (inside ? 'move' : 'new'); drag.current = { kind: 'crop', handle, start: handle === 'new' ? { x: ix, y: iy, w: 0, h: 0 } : cropRect, ix, iy };
    }
  };
  const onMove = (e: RPE<HTMLDivElement>) => {
    const v = viewerRef.current; const q = local(e); ptrRef.current = q; if (painting || s.inspector) { setPtr(q); if (s.inspector) v?.invalidate(); }
    const d = drag.current; if (!d || !v || !info) return; const [ix, iy] = v.toImage(q.x, q.y);
    if (d.kind === 'pan') { v.panBy(e.clientX - d.x, e.clientY - d.y); d.x = e.clientX; d.y = e.clientY; }
    else if (d.kind === 'stroke') { const n = d.pts.length; if (Math.hypot(ix - d.pts[n - 2], iy - d.pts[n - 1]) * v.view.scale > 2) { d.pts.push(ix, iy); setStroke([...d.pts]); } }
    else if (d.kind === 'crop') {
      const dx = ix - d.ix, dy = iy - d.iy; let { x, y, w, h } = d.start; const hnd = d.handle;
      if (hnd === 'move') { x = Math.max(0, Math.min(info.width - w, x + dx)); y = Math.max(0, Math.min(info.height - h, y + dy)); }
      else if (hnd === 'new') { x = Math.min(d.ix, ix); y = Math.min(d.iy, iy); w = Math.abs(dx); h = Math.abs(dy); }
      else { if (hnd.includes('w')) { x += dx; w -= dx; } if (hnd.includes('e')) w += dx; if (hnd.includes('n')) { y += dy; h -= dy; } if (hnd.includes('s')) h += dy; }
      if (w < 0) { x += w; w = -w; } if (h < 0) { y += h; h = -h; } x = Math.max(0, x); y = Math.max(0, y); w = Math.min(info.width - x, w); h = Math.min(info.height - y, h); setDraft({ x, y, w, h });
    }
  };
  const onUp = () => {
    const d = drag.current; drag.current = null; const st = useApp.getState();
    if (d?.kind === 'stroke') { setStroke(null); if (tool === 'mask' && selected) st.addMask(selected.id, { points: d.pts, radius: d.radius }); else if (tool === 'heal') void st.addRetouch({ tool: 'heal', points: d.pts, radius: d.radius, dx: 0, dy: 0 }); else if (tool === 'clone' && cloneSrc) void st.addRetouch({ tool: 'clone', points: d.pts, radius: d.radius, dx: cloneSrc[0] - d.pts[0], dy: cloneSrc[1] - d.pts[1] }); }
    if (d?.kind === 'crop' && draft && info) { if (draft.w >= 16 && draft.h >= 16) { const full = draft.x < 1 && draft.y < 1 && draft.w > info.width - 2 && draft.h > info.height - 2; st.setCrop(full ? null : { x: Math.round(draft.x), y: Math.round(draft.y), w: Math.round(draft.w), h: Math.round(draft.h) }); } setDraft(null); }
  };
  const onWheel = useCallback((e: WheelEvent) => { e.preventDefault(); const v = viewerRef.current; if (!v?.image) return; const r = wrap.current!.getBoundingClientRect(); v.zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), e.clientX - r.left, e.clientY - r.top); }, []);
  useEffect(() => { const el = wrap.current!; el.addEventListener('wheel', onWheel, { passive: false }); return () => el.removeEventListener('wheel', onWheel); }, [onWheel]);
  const onDrop = async (e: React.DragEvent) => { e.preventDefault(); setDropping(false); const paths = [...e.dataTransfer.files].map((f) => sf.pathOf(f)).filter(Boolean); if (paths.length) await useApp.getState().addFiles(await sf.expandPaths(paths)); };

  const S = (x: number, y: number) => [x * vs.scale + vs.x, y * vs.scale + vs.y]; const lights = p?.frames.filter((f) => f.kind === 'light') ?? [];
  const cursor = running ? 'progress' : tool === 'pan' ? (drag.current ? 'grabbing' : 'grab') : painting && canPaint ? 'none' : tool === 'crop' ? 'crosshair' : 'default';
  const dets = !showResult && selected?.detections ? selected.detections : []; const masks = !showResult && selected?.masks ? selected.masks : [];
  const path = (pts: number[]) => pts.reduce((a, _, i) => (i % 2 ? a : a + `${i ? 'L' : 'M'}${S(pts[i], pts[i + 1]).join(' ')}`), '') + (pts.length === 2 ? `l0.01 0` : '');

  /* the panels that float over the photograph take dark or light ink from the photograph (see liquid.css, data-photo) */
  const over = useOver(); useEffect(() => { const root = document.documentElement; if (over) root.dataset.photo = over; else delete root.dataset.photo; return () => { delete root.dataset.photo; }; }, [over]);
  return (
    <div ref={wrap} className={`viewer${dropping ? ' dropping' : ''}`} style={{ cursor }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={() => { setPtr(null); ptrRef.current = null; }}
      onDoubleClick={(e) => { const v = viewerRef.current; if (!v?.image || tool !== 'pan') return; const q = local(e); if (v.view.fit) v.zoomTo(1, q.x, q.y); else v.fit(); }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true); } }} onDragLeave={() => setDropping(false)} onDrop={onDrop} data-testid="viewer">
      <canvas ref={canvas} style={{ visibility: srcKey && !running ? 'visible' : 'hidden' }} />
      <AnimatePresence>{!running && !showResult && selected?.thumb && !ready && (<motion.img key={selected.id} src={mediaUrl(selected.thumb)} alt="" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }} style={{ position: 'absolute', left: 20, top: 20, width: 'calc(100% - 40px)', height: 'calc(100% - 88px)', objectFit: 'contain', filter: 'blur(1px)' }} />)}</AnimatePresence>
      {running && <canvas ref={prevCanvas} style={{ objectFit: 'contain', padding: 20, visibility: s.preview ? 'visible' : 'hidden' }} data-testid="live-preview" />}
      {!running && info && (
        <svg className="overlay" width={size.w} height={size.h}>
          {p?.crop && tool !== 'crop' && showResult && (() => { const [x0, y0] = S(p.crop.x, p.crop.y), [x1, y1] = S(p.crop.x + p.crop.w, p.crop.y + p.crop.h); return <path fillRule="evenodd" fill="rgba(10,12,16,.58)" d={`M0 0H${size.w}V${size.h}H0Z M${x0} ${y0}V${y1}H${x1}V${y0}Z`} />; })()}
          {tool === 'crop' && cropRect && (() => { const [x0, y0] = S(cropRect.x, cropRect.y), [x1, y1] = S(cropRect.x + cropRect.w, cropRect.y + cropRect.h); const hs = [[x0, y0], [x1, y0], [x0, y1], [x1, y1], [(x0 + x1) / 2, y0], [(x0 + x1) / 2, y1], [x0, (y0 + y1) / 2], [x1, (y0 + y1) / 2]];
            return <g><path fillRule="evenodd" fill="rgba(10,12,16,.5)" d={`M0 0H${size.w}V${size.h}H0Z M${x0} ${y0}V${y1}H${x1}V${y0}Z`} /><rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill="none" stroke="#fff" strokeWidth="1.5" />
              {[1, 2].map((i) => <g key={i} stroke="rgba(255,255,255,.45)" strokeWidth="1"><line x1={x0 + ((x1 - x0) * i) / 3} y1={y0} x2={x0 + ((x1 - x0) * i) / 3} y2={y1} /><line x1={x0} y1={y0 + ((y1 - y0) * i) / 3} x2={x1} y2={y0 + ((y1 - y0) * i) / 3} /></g>)}
              {hs.map(([hx, hy], i) => <rect key={i} x={hx - 5} y={hy - 5} width="10" height="10" rx="3" fill="#fff" stroke="rgba(0,0,0,.4)" />)}
              <text x={x0 + 8} y={y0 - 8} fill="#fff" fontSize="12" style={{ paintOrder: 'stroke', stroke: 'rgba(0,0,0,.6)', strokeWidth: 3 }}>{Math.round(cropRect.w)} × {Math.round(cropRect.h)}</text></g>; })()}
          {masks.map((m, i) => <path key={i} d={path(m.points)} fill="none" stroke="rgba(214,84,72,.5)" strokeWidth={Math.max(2, m.radius * 2 * vs.scale)} strokeLinecap="round" strokeLinejoin="round" />)}
          {dets.map((d) => { const [x0, y0] = S(d.x0, d.y0), [x1, y1] = S(d.x1, d.y1); return <g key={d.id} style={{ pointerEvents: 'stroke', cursor: 'pointer' }} onPointerDown={(e) => e.stopPropagation()} onClick={() => useApp.getState().toggleDetection(selected!.id, d.id)}>
            <line x1={x0} y1={y0} x2={x1} y2={y1} stroke="transparent" strokeWidth="18" /><line x1={x0} y1={y0} x2={x1} y2={y1} stroke={d.enabled ? '#F2B84B' : 'rgba(255,255,255,.75)'} strokeWidth="1.5" strokeDasharray={d.enabled ? undefined : '6 5'} />
            <text x={(x0 + x1) / 2 + 8} y={(y0 + y1) / 2 - 8} fill="#fff" fontSize="12" style={{ paintOrder: 'stroke', stroke: 'rgba(0,0,0,.65)', strokeWidth: 3 }}>{d.kind === 'airplane' ? 'Airplane' : 'Satellite'} {d.enabled ? 'removed' : 'kept'}</text></g>; })}
          {stroke && <path d={path(stroke)} fill="none" stroke={tool === 'mask' ? 'rgba(214,84,72,.5)' : 'rgba(255,255,255,.4)'} strokeWidth={Math.max(2, s.brush)} strokeLinecap="round" strokeLinejoin="round" />}
          {tool === 'clone' && cloneSrc && showResult && (() => { const [cxp, cyp] = S(cloneSrc[0], cloneSrc[1]); return <g stroke="#fff" strokeWidth="1.5" style={{ filter: 'drop-shadow(0 0 2px rgba(0,0,0,.8))' }}><line x1={cxp - 8} y1={cyp} x2={cxp + 8} y2={cyp} /><line x1={cxp} y1={cyp - 8} x2={cxp} y2={cyp + 8} /></g>; })()}
          {painting && canPaint && ptr && <circle cx={ptr.x} cy={ptr.y} r={s.brush / 2} fill="none" stroke="#fff" strokeWidth="1.5" style={{ filter: 'drop-shadow(0 0 1.5px rgba(0,0,0,.9))' }} />}
        </svg>
      )}
      {!running && refFrame && ready && <ImageComparisonSlider value={split} onChange={setSplit} left={refFrame.label} right={useAlt ? 'Current result' : 'Stacked'} />}
      {!running && srcKey && !(refFrame && ready) && (
        <div className="view-tag">
          <span className="pill">{showResult ? 'Stacked result' : selected?.name}</span>
          {info && <span className="pill num">{info.width} × {info.height}</span>}
          {loading && <span className="pill"><span className="spin" style={{ width: 10, height: 10 }} /> Loading full resolution</span>}
          {painting && !canPaint && <span className="pill warn">{tool === 'mask' ? 'Masks are painted on a source frame — select one in the filmstrip' : 'Retouching works on the stacked result'}</span>}
        </div>
      )}
      <AnimatePresence>{s.inspector && ptr && info && !running && <FloatingImageInspector x={ptr.x} y={ptr.y} w={size.w} h={size.h} img={viewerRef.current ? viewerRef.current.toImage(ptr.x, ptr.y) : null} loupe={loupe} />}</AnimatePresence>
      {!srcKey && !running && <EmptyState lights={lights.length} pending={lights.filter((f) => f.status === 'pending').length} />}
    </div>
  );
}

function EmptyState({ lights, pending }: { lights: number; pending: number }) {
  const s = useApp(); const p = s.project!; const hasFrames = lights > 0;
  return (
    <div className="view-empty">
      <h2>{hasFrames ? (pending ? `Reading ${pending} of ${lights} files` : 'Select a frame to inspect it') : 'Import your photographs'}</h2>
      <p>{hasFrames ? 'Thumbnails and quality scores appear as each file is read.' : 'Drop files or a folder here. RAW, FITS, TIFF, PNG and JPEG are supported.'}</p>
      {p.experience === 'beginner' && <ol className="steps"><li className="done">Stacking mode chosen</li><li className={hasFrames ? 'done' : ''}>Import photographs</li><li>Press Auto Stack</li><li>Review and export</li></ol>}
    </div>
  );
}
