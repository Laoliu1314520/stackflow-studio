// Types shared by the engine, the main process and the UI.
import type { Preset } from './presets';

export type Mode = 'trails' | 'deepsky' | 'macro';
export type FrameKind = 'light' | 'dark' | 'flat' | 'bias';
export type Experience = 'beginner' | 'pro';

export interface FrameMeta {
  width: number;
  height: number;
  format: string; // "NEF", "JPEG", "FITS" ...
  bitDepth?: number;
  camera?: string;
  iso?: number;
  exposure?: number; // seconds
  aperture?: number;
  focal?: number;
  time?: number; // epoch ms
  bytes?: number; // file size
  /** Fingerprint of the file's contents; two files with the same fingerprint are the same photograph saved twice. */
  digest?: string;
}

export interface FrameQuality {
  /** 0..100, relative to the other frames of the project (filled in by the UI). */
  score?: number;
  stars?: number;
  fwhm?: number; // px, full-resolution
  sharpness?: number; // mean gradient energy
  background?: number; // median linear luminance 0..1
  noise?: number;
  /** Fraction of pixels with a clipped channel (0..1). */
  clipped?: number;
  /** Median star elongation, 0 = round, towards 1 = line. */
  eccentricity?: number;
  /** 0..1: how consistently the stars are elongated in the same direction. */
  elongCoherence?: number;
}

export interface FrameIssue { code: 'duplicate' | 'overexposed' | 'underexposed' | 'noisy' | 'blurred' | 'tracking' | 'clouds' | 'fog' | 'straylight' | 'shake' | 'trail'; text: string; severity: 'warn' | 'reject' }
export interface FrameAssessment { score: number; issues: FrameIssue[] }

export interface Detection {
  id: string;
  kind: 'airplane' | 'satellite';
  /** Segment in full-resolution pixels. */
  x0: number; y0: number; x1: number; y1: number;
  width: number;
  /** Peak difference over the background, in sigma. */
  strength: number;
  /** When false the detection is kept in the image (not masked). */
  enabled: boolean;
}

export interface MaskStroke {
  points: number[]; // x0,y0,x1,y1,... full-resolution px
  radius: number;
}

export interface Frame {
  id: string;
  path: string;
  name: string;
  kind: FrameKind;
  status: 'pending' | 'ready' | 'error';
  error?: string;
  meta?: FrameMeta;
  thumb?: string; // file path of the cached thumbnail
  quality?: FrameQuality;
  flag: 'accepted' | 'rejected';
  /** Set when the app (not the user) rejected the frame, with the reason. */
  autoReason?: string;
  /** Identifies the trail scan this frame's detections come from (frame order and sensitivity). Absent: not scanned. */
  scanKey?: string;
  /** The user restored this frame after an automatic rejection; automatic selection leaves it alone from then on. */
  userKeep?: boolean;
  detections?: Detection[];
  masks?: MaskStroke[];
}

export interface TrailsSettings {
  blend: 'lighten' | 'gapfill' | 'comet' | 'comet-reverse';
  cometDecay: number; // 0.90..0.999 per frame
  /** Average the parts of the scene that do not change (sky background, foreground) instead of taking their noisy maximum. */
  cleanBackground: boolean;
  /** Offset every exposure to the sky brightness of the first, so one brighter exposure cannot wash out the sky. */
  equalize: boolean;
  removeStreaks: boolean;
  /** What happens to an exposure that has an aircraft or satellite trail: it is left out of the stack, or only the trail is erased from it. */
  trailFrames: 'reject' | 'erase';
  streakSigma: number; // detection threshold
  streakMinLength: number; // fraction of the long edge, e.g. 0.03
}

export interface DeepSkySettings {
  method: 'average' | 'trimmed' | 'sigma';
  kappa: number;
  transform: 'similarity' | 'affine';
  interpolation: 'bilinear' | 'bicubic' | 'lanczos';
  normalize: boolean;
  /** Weight frames by their noise and star sharpness (average and kappa-sigma methods). */
  weighting: boolean;
  referenceId?: string; // undefined = best frame
  maxStars: number;
  detectSigma: number;
}

export interface MacroSettings {
  method: 'pyramid' | 'weighted';
  align: boolean;
  levels: number; // pyramid levels, 0 = auto
  radius: number; // focus-measure smoothing radius (weighted method)
  sharpPower: number; // contrast of the weights (weighted method)
  matchExposure: boolean;
  /** Keep the fused result inside the range of the source slices (suppresses halos). */
  haloClamp: boolean;
}

export interface CommonSettings {
  demosaic: 'fast' | 'quality';
  /** Reject frames automatically before stacking. */
  autoReject: boolean;
}

export interface StackSettings {
  common: CommonSettings;
  trails: TrailsSettings;
  deepsky: DeepSkySettings;
  macro: MacroSettings;
}

export interface Adjustments {
  exposure: number; // EV
  contrast: number; // -1..1
  blacks: number; // 0..0.5 linear black point
  whites: number; // 0.05..1 linear white point
  stretch: number; // 0..1 midtone stretch strength (0 = none)
  saturation: number; // 0..2
  temperature: number; // -1..1
  tint: number; // -1..1
  /** -1..1: darkens (negative, recovers bright areas) or brightens the bright tones; black and white stay where they are. Absent in projects saved before 1.1. */
  highlights?: number;
  /** -1..1: deepens or lifts the dark tones; black and white stay where they are. */
  shadows?: number;
  /** -1..1: saturation change that acts most on muted colours and least on colours that are already strong. */
  vibrance?: number;
  /** -1..1: darkens or brightens the middle tones; black and white stay where they are. Absent (as are the five below) in projects saved before 1.4. */
  midtones?: number;
  /** 0..1: lifts black toward grey, the matte look of a faded print. */
  fade?: number;
  /** -180..180 degrees: turns every colour around the colour wheel. */
  hue?: number;
  /** Colour grading: a colour (0..360 degrees on the wheel) mixed into the dark tones, and how much (0..1). */
  gradeShadowHue?: number; gradeShadowAmount?: number;
  /** The same for the bright tones. */
  gradeHighlightHue?: number; gradeHighlightAmount?: number;
}

export interface Rect { x: number; y: number; w: number; h: number }

export interface RetouchStroke {
  tool: 'heal' | 'clone';
  points: number[]; // x0,y0,... full-resolution px
  radius: number;
  /** Clone source offset (dx, dy) in px; for heal it is chosen automatically. */
  dx: number;
  dy: number;
}

export interface ResultInfo {
  width: number;
  height: number;
  channels: number;
  frames: number;
  mode: Mode;
  createdAt: number;
  /** Per-channel median / MAD of the linear result (used for auto stretch). */
  median: number[];
  mad: number[];
  summary: string;
  /** Seconds the engine needed. */
  seconds?: number;
  /** Sum of the exposure times of the frames used, when the files carry them. */
  integration?: number;
  /** Measured background noise of a typical single frame divided by that of the result. */
  noiseGain?: number;
  /** Frames left out by the engine, with the reason. */
  dropped?: { name: string; reason: string }[];
}

/** Removal of a smooth background gradient (light pollution) from the stacked image, non-destructively. */
export interface BackgroundSettings { enabled: boolean; degree: 1 | 2 | 3 }

export interface Project {
  version: 1;
  id: string;
  name: string;
  mode: Mode;
  experience: Experience;
  frames: Frame[];
  settings: StackSettings;
  adjustments: Adjustments;
  crop: Rect | null;
  retouch: RetouchStroke[];
  background?: BackgroundSettings;
  result: ResultInfo | null;
  createdAt: number;
  updatedAt: number;
}

export interface JobProgress {
  jobId: string;
  state: 'running' | 'done' | 'cancelled' | 'error';
  stage: string;
  stageIndex: number;
  stageCount: number;
  /** Frames finished in the current stage. */
  done: number;
  total: number;
  /** Overall measured fraction 0..1 (work units finished / total work units). */
  fraction: number;
  accepted: number;
  rejected: number;
  airplanes: number;
  satellites: number;
  /** Seconds, from measured throughput; undefined until enough samples exist. */
  eta?: number;
  elapsed: number;
  warnings: string[];
  error?: string;
  result?: ResultInfo;
}

export interface SysStats {
  cpu: number; // 0..1 across all cores
  ramUsed: number; // bytes, system
  ramTotal: number;
  /** Bytes the system reports as free. */
  ramFree?: number;
  engineRss: number; // bytes, engine process
  gpu?: { name: string; util: number; vramUsed: number; vramTotal: number };
}

export interface SysInfo {
  cpuModel: string;
  threads: number;
  ramTotal: number;
  platform: string;
  gpus: { name: string; vramTotal?: number }[];
  /** How stacking math is executed in this build. */
  compute: { device: 'cpu'; threads: number; gpuCompute: false; gpuNote: string };
}

export interface ExportOptions {
  path: string;
  format: 'tiff16' | 'tiff32' | 'png16' | 'jpeg' | 'fits';
  quality: number; // JPEG 1..100
  applyAdjustments: boolean;
  applyCrop: boolean;
}

export interface ViewInfo { src: string; width: number; height: number; levels: number; tile: number; version: number }

export type Usage = 'light' | 'balanced' | 'full';
/** Automatic limits for a computer with `cores` logical processors and `ramGb` of memory. */
export function usageLimits(usage: Usage | undefined, cores: number, ramGb: number): { threads: number; memoryGb: number } {
  const u = usage ?? 'balanced'; const threads = u === 'light' ? Math.round(cores / 4) : u === 'full' ? cores - 1 : Math.round(cores / 2);
  return { threads: Math.max(1, Math.min(16, threads)), memoryGb: Math.max(1.5, ramGb * (u === 'light' ? 0.2 : u === 'full' ? 0.45 : 0.3)) };
}

export interface Settings {
  theme: 'system' | 'light' | 'dark';
  reducedMotion: 'system' | 'on' | 'off';
  reducedTransparency: boolean;
  /** Turn the blur behind the glass off by itself when the window is drawn slowly (absent = yes). */
  autoLite?: boolean;
  /** The glass: its material, and how fully it is rendered ('auto' = decided from how fast the window is drawn). */
  glass?: { material: import('./liquid').Material; quality: import('./liquid').Quality | 'auto' };
  experience: Experience;
  threads: number; // 0 = auto
  memoryGb: number; // 0 = auto
  /** How much of the computer the automatic thread and memory limits take. Absent = 'balanced'. */
  usage?: Usage;
  exportFormat: ExportOptions['format'];
  /** Tell the user when a stack finishes while the window is in the background. Absent = on. */
  notifyDone?: boolean;
  /** Presets the user saved. */
  presets?: Preset[];
  lastDir?: string;
  recent: { path: string; name: string; mode: Mode; thumb?: string; updatedAt: number }[];
}

export const RAW_EXT = ['nef', 'nrw', 'cr2', 'cr3', 'crw', 'arw', 'srf', 'sr2', 'raf', 'rw2', 'orf', 'dng', 'pef', 'srw', 'x3f', 'erf', 'kdc', 'dcr', 'mos', 'iiq', '3fr', 'rwl', 'mrw'];
export const FITS_EXT = ['fits', 'fit', 'fts'];
export const BITMAP_EXT = ['jpg', 'jpeg', 'png', 'tif', 'tiff', 'webp'];
export const IMAGE_EXT = [...BITMAP_EXT, ...FITS_EXT, ...RAW_EXT];

/** Fills in settings that a project saved by an older version does not have with their current defaults; everything the file does contain is kept. */
export function withCurrentDefaults(s: Partial<StackSettings> | undefined): StackSettings {
  const d = defaultSettings();
  return { common: { ...d.common, ...s?.common }, trails: { ...d.trails, ...s?.trails }, deepsky: { ...d.deepsky, ...s?.deepsky }, macro: { ...d.macro, ...s?.macro } };
}

export const defaultAdjustments = (): Adjustments => ({
  exposure: 0, contrast: 0, blacks: 0, whites: 1, stretch: 0, saturation: 1, temperature: 0, tint: 0, highlights: 0, shadows: 0, vibrance: 0,
});

export const defaultSettings = (): StackSettings => ({
  common: { demosaic: 'quality', autoReject: true },
  trails: { blend: 'lighten', cometDecay: 0.97, cleanBackground: true, equalize: true, removeStreaks: true, trailFrames: 'reject', streakSigma: 6, streakMinLength: 0.03 },
  deepsky: { method: 'trimmed', kappa: 2.5, transform: 'similarity', interpolation: 'bicubic', normalize: true, weighting: true, maxStars: 200, detectSigma: 5 },
  macro: { method: 'pyramid', align: true, levels: 0, radius: 4, sharpPower: 4, matchExposure: true, haloClamp: true },
});

/**
 * Whether this computer draws the window too slowly for blurred glass, judged from the times between drawn pictures (milliseconds).
 * Slow means the middle one of the usable times is above 30 ms: fewer than about 33 pictures a second. Times above 250 ms are pauses
 * (a file being loaded, a window that was hidden), not drawing speed, and do not count. With fewer than 40 usable times there is no
 * answer (null).
 */
export function drawsSlowly(gaps: number[]): boolean | null {
  const g = gaps.filter((v) => v > 0 && v <= 250).sort((a, b) => a - b); if (g.length < 40) return null; return g[g.length >> 1] > 30;
}
/**
 * Collects the times between drawn pictures while something is moving on screen (a list being scrolled, a wheel turned). That is when
 * the glass has work to do, because it bends whatever moves behind it, and so that is when slow drawing shows; a window at rest draws
 * quickly on any computer. `touch` is called for every sign of movement and `frame` for every drawn picture; `frame` answers whether
 * it wants the next one. Movement in separate bursts is added up, and `take` hands the times over once there are enough to judge.
 */
export class MotionPacing {
  private until = -1; private last = 0; private gaps: number[] = [];
  constructor(private need = 60, private linger = 160) {}
  touch(now: number): void { this.until = now + this.linger; }
  frame(now: number): boolean { if (now > this.until) { this.last = 0; return false; } if (this.last) this.gaps.push(now - this.last); this.last = now; return true; }
  take(): number[] | null { if (this.gaps.length < this.need) return null; const g = this.gaps; this.gaps = []; return g; }
}
