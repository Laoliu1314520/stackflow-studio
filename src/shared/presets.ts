// Stacking presets: named bundles of real engine parameters. Applying one changes exactly the settings listed in its description;
// everything stays editable afterwards and the change can be undone.
import { defaultSettings, type Mode, type StackSettings } from './types';

export interface Preset { id: string; name: string; mode: Mode; /** What the preset sets, in plain words. */ description: string; builtin: boolean; settings: StackSettings }

const make = (id: string, name: string, mode: Mode, description: string, mut: (s: StackSettings) => void): Preset => { const settings = defaultSettings(); mut(settings); return { id, name, mode, description, builtin: true, settings }; };

export const BUILTIN_PRESETS: Preset[] = [
  make('trails-beginner', 'Beginner Star Trails', 'trails', 'Lighten blend, clean background, sky equalised, trails removed at the standard threshold. The same as Auto Stack.', () => {}),
  make('trails-max', 'Maximum Quality Star Trails', 'trails', 'Gap-filling blend that closes the breaks between exposures, high-quality RAW demosaicing, clean background, sky equalised, trails removed.', (s) => { s.trails.blend = 'gapfill'; s.common.demosaic = 'quality'; }),
  make('trails-airplane', 'Airplane-Free Star Trails', 'trails', 'Trail detection at its most sensitive useful setting (4.5 σ, trails from 2% of the frame). Finds fainter and shorter trails; review the Artifacts tab, because faint real features can be caught too.', (s) => { s.trails.removeStreaks = true; s.trails.streakSigma = 4.5; s.trails.streakMinLength = 0.02; }),
  make('deep-wide', 'Wide-field Astrophotography', 'deepsky', 'Affine alignment (tolerates wide-lens distortion), 300 stars per frame, kappa-sigma clipping at 2.5 σ for the many satellites of a wide field, quality weighting.', (s) => { s.deepsky.transform = 'affine'; s.deepsky.maxStars = 300; s.deepsky.method = 'sigma'; s.deepsky.kappa = 2.5; }),
  make('deep-nebula', 'Deep Sky Nebulae', 'deepsky', 'Kappa-sigma clipping at 2.8 σ (keeps more faint signal), bicubic resampling (no ringing in faint extended detail), background matching, quality weighting.', (s) => { s.deepsky.method = 'sigma'; s.deepsky.kappa = 2.8; s.deepsky.interpolation = 'bicubic'; }),
  make('deep-galaxy', 'Deep Sky Galaxies', 'deepsky', 'Kappa-sigma clipping at 2.5 σ, Lanczos resampling (the sharpest for small detail), background matching, quality weighting.', (s) => { s.deepsky.method = 'sigma'; s.deepsky.kappa = 2.5; s.deepsky.interpolation = 'lanczos'; }),
  make('deep-cluster', 'Star Clusters', 'deepsky', 'Lanczos resampling, 300 stars per frame for alignment in crowded fields, trimmed average, quality weighting (favours frames with tight stars).', (s) => { s.deepsky.method = 'trimmed'; s.deepsky.interpolation = 'lanczos'; s.deepsky.maxStars = 300; }),
  make('macro-insect', 'Insect Macro', 'macro', 'Pyramid fusion (handles overlapping hairs and bristles), slice alignment, exposure matching, halo suppression.', (s) => { s.macro.method = 'pyramid'; s.macro.levels = 0; }),
  make('macro-extreme', 'Extreme Macro', 'macro', 'Pyramid fusion with 8 levels (blends over the largest distances, for deep stacks with strong focus breathing), high-quality RAW demosaicing, alignment, exposure matching, halo suppression.', (s) => { s.macro.method = 'pyramid'; s.macro.levels = 8; s.common.demosaic = 'quality'; }),
  make('macro-detail', 'Fine Detail Preservation', 'macro', 'Sharpness-weighted fusion with a small smoothing radius (2 px) and strong weighting (7): each pixel comes almost entirely from its sharpest slice. Noisier than pyramid fusion on smooth areas.', (s) => { s.macro.method = 'weighted'; s.macro.radius = 2; s.macro.sharpPower = 7; s.common.demosaic = 'quality'; }),
];

/** Copies the preset's values for its mode (and the shared options) into the project's settings. Other modes' settings and the chosen reference frame are left alone. */
export function applyPreset(target: StackSettings, preset: Preset): void {
  const d = defaultSettings(); const src = preset.settings;
  target.common = { ...d.common, ...src.common, autoReject: target.common.autoReject };
  if (preset.mode === 'trails') target.trails = { ...d.trails, ...src.trails };
  else if (preset.mode === 'deepsky') target.deepsky = { ...d.deepsky, ...src.deepsky, referenceId: target.deepsky.referenceId };
  else target.macro = { ...d.macro, ...src.macro };
}

/** True when the settings that the preset controls currently equal the preset. */
export function presetMatches(cur: StackSettings, preset: Preset): boolean {
  const t = structuredClone(cur); applyPreset(t, preset); const pick = (s: StackSettings) => JSON.stringify([s.common, preset.mode === 'trails' ? s.trails : preset.mode === 'deepsky' ? s.deepsky : s.macro]);
  return pick(t) === pick(cur);
}
