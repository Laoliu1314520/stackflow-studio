// Reusable Liquid Glass components. Every surface and control in the app is built from these,
// so material, typography, feedback and motion stay consistent.
import { AnimatePresence, motion, type HTMLMotionProps } from 'motion/react';
import { Check, ChevronDown, X } from 'lucide-react';
import { createContext, forwardRef, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { historyGen } from './historygen';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { useGlassMotion } from './liquid/engine';

// Shared motion vocabulary (spring physics; settle times match the interaction-duration targets).
export const SPRING = {
  press: { type: 'spring', stiffness: 700, damping: 34, mass: 0.6 }, // ~110 ms
  hover: { type: 'spring', stiffness: 420, damping: 30, mass: 0.7 }, // ~170 ms
  panel: { type: 'spring', stiffness: 360, damping: 34, mass: 0.9 }, // ~300 ms
  space: { type: 'spring', stiffness: 240, damping: 30, mass: 1 }, // ~400 ms
} as const;
const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

// ---- Tooltip ------------------------------------------------------------------------------------
interface TipState { text: string; kbd?: string; x: number; y: number; below: boolean }
const useTip = create<{ tip: TipState | null; set: (t: TipState | null) => void }>((set) => ({ tip: null, set: (tip) => set({ tip }) }));
let tipTimer = 0;
function tipHandlers(text?: string, kbd?: string) {
  if (!text) return {};
  const show = (el: HTMLElement) => { const r = el.getBoundingClientRect(); const below = r.top < 90; useTip.getState().set({ text, kbd, x: r.left + r.width / 2, y: below ? r.bottom + 8 : r.top - 8, below }); };
  return {
    onPointerEnter: (e: React.PointerEvent<HTMLElement>) => { const el = e.currentTarget; window.clearTimeout(tipTimer); tipTimer = window.setTimeout(() => show(el), 450); },
    onPointerLeave: () => { window.clearTimeout(tipTimer); useTip.getState().set(null); },
    onPointerDown: () => { window.clearTimeout(tipTimer); useTip.getState().set(null); },
  };
}
export function GlassTooltipLayer() {
  const tip = useTip((s) => s.tip);
  return createPortal(<AnimatePresence>{tip && (
    <motion.div key={tip.text} className="tooltip glass flat" role="tooltip" initial={{ opacity: 0, y: tip.below ? -4 : 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={SPRING.hover}
      style={{ left: tip.x, top: tip.y, translateX: '-50%', translateY: tip.below ? '0%' : '-100%' }}>{tip.text}{tip.kbd && <span className="kbd">{tip.kbd}</span>}</motion.div>)}</AnimatePresence>, document.body);
}
/** Gives any element a glass tooltip. */
export function GlassTooltip({ text, kbd, children }: { text: string; kbd?: string; children: ReactNode }) { return <span style={{ display: 'contents' }} {...tipHandlers(text, kbd)}>{children}</span>; }

// ---- Button -------------------------------------------------------------------------------------
type BtnProps = Omit<HTMLMotionProps<'button'>, 'children'> & { variant?: 'glass' | 'primary' | 'ghost'; size?: 'sm' | 'md' | 'lg'; icon?: boolean; active?: boolean; block?: boolean; danger?: boolean; tip?: string; kbd?: string; children?: ReactNode };
export const LiquidGlassButton = forwardRef<HTMLButtonElement, BtnProps>(function LiquidGlassButton({ variant = 'glass', size = 'md', icon, active, block, danger, tip, kbd, className, children, ...rest }, ref) {
  const gm = useGlassMotion();
  return (
    <motion.button ref={ref} type="button" whileTap={rest.disabled ? undefined : { scale: gm.press }} whileHover={rest.disabled || variant === 'ghost' ? undefined : { y: gm.lift }} transition={gm.spring} aria-label={icon ? tip : undefined} aria-pressed={active}
      className={cx('btn nodrag', variant !== 'glass' && variant, size !== 'md' && size, icon && 'icon', active && 'on', block && 'block', danger && 'danger', className)} {...tipHandlers(tip, kbd)} {...rest}>{children}</motion.button>
  );
});

// ---- Surfaces -----------------------------------------------------------------------------------
export const GlassCard = forwardRef<HTMLDivElement, HTMLMotionProps<'div'> & { raised?: boolean; flat?: boolean }>(function GlassCard({ raised, flat, className, ...rest }, ref) {
  return <motion.div ref={ref} className={cx('glass', raised && 'raised', flat && 'flat', className)} {...rest} />;
});
export function FloatingToolbar({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  return <motion.div className={cx('glass raised toolbar nodrag', className)} style={style} role="toolbar" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={SPRING.panel}>{children}</motion.div>;
}
export function GlassSidebar({ side, title, actions, children }: { side: 'left' | 'right'; title: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return <aside className={cx('glass side', side)}><div className="side-head"><h3>{title}</h3><div style={{ display: 'flex', gap: 4 }}>{actions}</div></div>{children}</aside>;
}

// ---- Slider -------------------------------------------------------------------------------------
export interface SliderProps { label: string; value: number; min: number; max: number; step?: number; defaultValue?: number; format?: (v: number) => string; onChange: (v: number) => void; onStart?: () => void; disabled?: boolean; bare?: boolean }
export function GlassSlider({ label, value, min, max, step = 0.01, defaultValue, format, onChange, onStart, disabled, bare }: SliderProps) {
  const ref = useRef<HTMLDivElement>(null); const [drag, setDrag] = useState(false); const id = useId();
  // A run of arrow-key presses is one adjustment (one undo step). The run ends with a pause, any other key, a click or leaving the control.
  // The pause is read from the key events' own times, so a slow redraw between two presses of a held key cannot split the run.
  const lastKey = useRef(-1e12); const runGen = useRef(-1);
  const snap = (v: number) => { const s = Math.round((v - min) / step) * step + min; return Math.min(max, Math.max(min, Number(s.toFixed(6)))); };
  const fromEvent = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return snap(min + ((e.clientX - r.left - 9) / (r.width - 18)) * (max - min)); };
  const t = (value - min) / (max - min); const zero = min < 0 && max > 0 ? -min / (max - min) : 0; const a = Math.min(t, zero), b = Math.max(t, zero);
  const track = (
    <div ref={ref} className={cx('slider', drag && 'dragging')} role="slider" tabIndex={disabled ? -1 : 0} aria-labelledby={id} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-disabled={disabled}
      onPointerDown={(e) => { if (disabled) return; lastKey.current = -1e12; e.currentTarget.setPointerCapture(e.pointerId); setDrag(true); onStart?.(); onChange(fromEvent(e)); }}
      onBlur={() => { lastKey.current = -1e12; }}
      onPointerMove={(e) => { if (drag) onChange(fromEvent(e)); }} onPointerUp={() => setDrag(false)} onPointerCancel={() => setDrag(false)}
      onDoubleClick={() => { if (!disabled && defaultValue !== undefined) { onStart?.(); onChange(defaultValue); } }}
      onKeyDown={(e) => { if (disabled) return; const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0; if (!d) { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) lastKey.current = -1e12; return; } e.preventDefault(); const cont = e.timeStamp - lastKey.current < 2500 && runGen.current === historyGen(); lastKey.current = e.timeStamp; if (!cont) { onStart?.(); runGen.current = historyGen(); } onChange(snap(value + d * step * (e.shiftKey ? 10 : 1))); }}>
      <div className="track" /><div className="fill" style={{ left: `calc(9px + (100% - 18px) * ${a})`, width: `calc((100% - 18px) * ${b - a})` }} /><div className="thumb" style={{ left: `calc(9px + (100% - 18px) * ${t})` }} />
    </div>
  );
  if (bare) return <><span id={id} hidden>{label}</span>{track}</>;
  return <div className="field"><div className="field-head"><span className="name" id={id}>{label}</span><span className="val">{format ? format(value) : value.toFixed(2)}</span></div>{track}</div>;
}

// ---- Toggle -------------------------------------------------------------------------------------
export function GlassToggle({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div className="row" style={disabled ? { opacity: 0.5 } : undefined}>
      <div><div className="name">{label}</div>{hint && <div className="hint">{hint}</div>}</div>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className="toggle nodrag" onClick={() => onChange(!checked)}>
        <motion.span className="knob" animate={{ x: checked ? 16 : 0 }} transition={SPRING.press} />
      </button>
    </div>
  );
}

// ---- Popover menu (shared by dropdowns and context menus) ----------------------------------------
export interface MenuItem { label: string; icon?: ReactNode; kbd?: string; onSelect?: () => void; disabled?: boolean; active?: boolean; danger?: boolean; separator?: boolean; hint?: string }
function MenuPanel({ items, x, y, width, onClose }: { items: MenuItem[]; x: number; y: number; width?: number; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null); const [pos, setPos] = useState({ x, y });
  useLayoutEffect(() => { const r = ref.current!.getBoundingClientRect(); setPos({ x: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), y: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) }); }, [x, y]);
  useEffect(() => { const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); }; const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('pointerdown', down, true); window.addEventListener('keydown', key, true); window.addEventListener('blur', onClose); return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); window.removeEventListener('blur', onClose); }; }, [onClose]);
  return createPortal(
    <motion.div ref={ref} className="menu glass raised nodrag" role="menu" style={{ left: pos.x, top: pos.y, minWidth: width }} initial={{ opacity: 0, scale: 0.94, y: -4 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97 }} transition={SPRING.hover}>
      {items.map((it, i) => it.separator ? <div key={i} className="menu-sep" /> : (
        <button key={i} role="menuitem" className="menu-item" disabled={it.disabled} data-active={it.active} style={it.danger ? { color: 'var(--err)' } : undefined} title={it.hint} onClick={() => { onClose(); it.onSelect?.(); }}>
          {it.icon}<span>{it.label}</span>{it.active && !it.kbd && <Check style={{ marginLeft: 'auto' }} />}{it.kbd && <span className="kbd">{it.kbd}</span>}
        </button>))}
    </motion.div>, document.body);
}

export function GlassDropdown<T extends string>({ label, value, options, onChange, disabled }: { label?: string; value: T; options: { value: T; label: string; hint?: string; disabled?: boolean }[]; onChange: (v: T) => void; disabled?: boolean }) {
  const [open, setOpen] = useState<DOMRect | null>(null); const cur = options.find((o) => o.value === value);
  const button = <button type="button" className="select nodrag" disabled={disabled} aria-haspopup="listbox" aria-expanded={!!open} onClick={(e) => setOpen(open ? null : e.currentTarget.getBoundingClientRect())}><span>{cur?.label ?? value}</span><ChevronDown /></button>;
  return (
    <div className={label ? 'field' : undefined} style={disabled ? { opacity: 0.5 } : undefined}>
      {label && <div className="field-head"><span className="name">{label}</span></div>}{button}
      <AnimatePresence>{open && <MenuPanel x={open.left} y={open.bottom + 6} width={open.width} onClose={() => setOpen(null)} items={options.map((o) => ({ label: o.label, hint: o.hint, active: o.value === value, disabled: o.disabled, onSelect: () => onChange(o.value) }))} />}</AnimatePresence>
    </div>
  );
}

/** Small glass panel anchored to an element, for details that do not deserve a dialog. */
export function GlassPopover({ anchor, onClose, children, width = 280 }: { anchor: DOMRect; onClose: () => void; children: ReactNode; width?: number }) {
  const ref = useRef<HTMLDivElement>(null); const [pos, setPos] = useState({ x: anchor.right + 8, y: anchor.top - 8 });
  useLayoutEffect(() => { const r = ref.current!.getBoundingClientRect(); setPos({ x: Math.max(8, Math.min(anchor.right + 8, window.innerWidth - r.width - 8)), y: Math.max(8, Math.min(anchor.top - 8, window.innerHeight - r.height - 8)) }); }, [anchor]);
  useEffect(() => { const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); }; const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }; window.addEventListener('pointerdown', down, true); window.addEventListener('keydown', key, true); return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); }; }, [onClose]);
  return createPortal(<motion.div ref={ref} className="menu popover glass raised nodrag" role="dialog" style={{ left: pos.x, top: pos.y, width }} initial={{ opacity: 0, scale: 0.95, x: -6 }} animate={{ opacity: 1, scale: 1, x: 0 }} exit={{ opacity: 0, scale: 0.97 }} transition={SPRING.hover}>{children}</motion.div>, document.body);
}

/** Button that opens a glass menu below itself. */
export function GlassMenuButton({ items, children, ...btn }: BtnProps & { items: MenuItem[] }) {
  const [open, setOpen] = useState<DOMRect | null>(null);
  return <><LiquidGlassButton {...btn} onClick={(e) => setOpen(open ? null : e.currentTarget.getBoundingClientRect())}>{children}</LiquidGlassButton><AnimatePresence>{open && <MenuPanel x={open.left} y={open.bottom + 8} items={items} onClose={() => setOpen(null)} />}</AnimatePresence></>;
}

const CtxMenu = createContext<(e: { clientX: number; clientY: number; preventDefault(): void }, items: MenuItem[]) => void>(() => {});
export const useContextMenu = () => useContext(CtxMenu);
export function GlassContextMenu({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const open = useCallback((e: { clientX: number; clientY: number; preventDefault(): void }, items: MenuItem[]) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, items }); }, []);
  return <CtxMenu.Provider value={open}>{children}<AnimatePresence>{menu && <MenuPanel key={`${menu.x}-${menu.y}`} x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}</AnimatePresence></CtxMenu.Provider>;
}

// ---- Segmented control ----------------------------------------------------------------------------
export function AnimatedSegmentedControl<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; tip?: string }[]; onChange: (v: T) => void; label: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]); const [box, setBox] = useState<{ left: number; width: number } | null>(null); const idx = options.findIndex((o) => o.value === value);
  useLayoutEffect(() => { const el = refs.current[idx]; if (el) setBox({ left: el.offsetLeft, width: el.offsetWidth }); }, [idx, options.length]);
  return (
    <div className="seg nodrag" role="group" aria-label={label}>
      {box && <motion.div className="seg-thumb" initial={false} animate={{ left: box.left, width: box.width }} transition={SPRING.hover} />}
      {options.map((o, i) => <button key={o.value} ref={(el) => { refs.current[i] = el; }} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)} {...tipHandlers(o.tip)}>{o.label}</button>)}
    </div>
  );
}

// ---- Progress -------------------------------------------------------------------------------------
/** `value` is a real, measured fraction 0..1; the bar only smooths between reported values. */
export function GlassProgressBar({ value, label }: { value: number; label: string }) {
  const v = Math.max(0, Math.min(1, value));
  return <div className="progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)}><motion.div className="bar" initial={false} animate={{ width: `${v * 100}%` }} transition={SPRING.panel} /></div>;
}

// ---- Modal ----------------------------------------------------------------------------------------
export function GlassModal({ open, title, onClose, children, footer, width }: { open: boolean; title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number }) {
  useEffect(() => { if (!open) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [open, onClose]);
  return createPortal(
    <AnimatePresence>{open && (
      <motion.div className="scrim nodrag" initial={{ '--scrim-a': 0 } as any} animate={{ '--scrim-a': 1 } as any} exit={{ '--scrim-a': 0 } as any} transition={{ duration: 0.18 }} onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <motion.div className="modal glass raised" role="dialog" aria-modal="true" aria-label={title} style={width ? { width } : undefined} initial={{ opacity: 0, scale: 0.94, y: 14 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97, y: 6 }} transition={SPRING.panel}>
          <div className="modal-head"><h2>{title}</h2><LiquidGlassButton variant="ghost" icon tip="Close" kbd="Esc" onClick={onClose}><X /></LiquidGlassButton></div>
          <div className="modal-body scroll">{children}</div>{footer && <div className="modal-foot">{footer}</div>}
        </motion.div>
      </motion.div>)}</AnimatePresence>, document.body);
}

/** Windowed rendering for long fixed-size lists (library rows, filmstrip). */
export function useVirtual(count: number, size: number, horizontal = false, overscan = 6) {
  const ref = useRef<HTMLDivElement>(null); const [range, setRange] = useState({ start: 0, end: 30 });
  const update = useCallback(() => { const el = ref.current; if (!el) return; const pos = horizontal ? el.scrollLeft : el.scrollTop, view = horizontal ? el.clientWidth : el.clientHeight;
    const start = Math.max(0, Math.floor(pos / size) - overscan), end = Math.min(count, Math.ceil((pos + view) / size) + overscan); setRange((r) => (r.start === start && r.end === end ? r : { start, end })); }, [count, size, horizontal, overscan]);
  useEffect(() => { update(); const el = ref.current; if (!el) return; const ro = new ResizeObserver(update); ro.observe(el); el.addEventListener('scroll', update, { passive: true }); return () => { ro.disconnect(); el.removeEventListener('scroll', update); }; }, [update]);
  return { ref, start: range.start, end: Math.min(range.end, count), total: count * size };
}
