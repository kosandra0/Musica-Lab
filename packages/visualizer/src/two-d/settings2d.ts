export type Viz2DBackground = 'theme' | 'charcoal' | 'black' | 'gradient' | 'blue' | 'purple' | 'aurora' | 'grid' | 'custom';
export type NoteColorMode = 'pitch' | 'velocity' | 'channel' | 'single';
export type NoteStyle = 'gradient' | 'solid' | 'glass';
export type RangeMode = 'full' | 'fit' | '76' | '61' | '49';
export type PerfPreset = 'low' | 'balanced' | 'high' | 'ultra';
export type SustainStyle = 'tail' | 'dim' | 'outline' | 'solid' | 'glow' | 'ribbon' | 'rails' | 'stripes' | 'dots' | 'beads' | 'wave' | 'comet';
export type LabelMode = 'octaves' | 'all' | 'allkeys' | 'off';

/**
 * Every field is a visual option only. None of them is ever applied to notes, CC events or audio.
 * Sustain mode and fall speed are shared with the 3D view (they live in the common visualizer settings).
 */
export interface Viz2DSettings {
  // appearance
  themeId: string;
  background: Viz2DBackground;
  bgCustom: string;
  colorMode: NoteColorMode;
  noteStyle: NoteStyle;
  noteOpacity: number;        // 0.3 .. 1
  noteWidth: number;          // 0.5 .. 1 of the key width
  cornerRadius: number;       // 0 .. 14 px
  gridVisible: boolean;
  gridOpacity: number;        // 0 .. 1
  velocityIntensity: boolean; // brightness follows velocity
  velocityWidth: boolean;     // width follows velocity
  fallSpan: number;           // 0.5 .. 1: share of the area above the keys where notes are drawn
  // piano
  showKeyboard: boolean;
  keyboardHeight: number;     // 0.08 .. 0.32 of the view height
  range: RangeMode;
  labels: LabelMode;
  keyDepth: number;           // 0 .. 1 key press travel
  noteNames: boolean;         // pitch names written on the falling notes
  noteNameSize: number;       // 0.7 .. 2, relative label size
  // effects (0 = off)
  glow: number; bloom: number; particles: number; trails: number; motionBlur: number;
  /** soft light rising from sounding keys, 0 = off */
  lightBeams: number;
  ripple: boolean; impactGlow: boolean; keyGlow: boolean; ambient: boolean; gradientAnim: boolean;
  sustainStyle: SustainStyle;
  sustainWidth?: number;      // 0.2 .. 1.4 of the note width
  sustainLength?: number;     // 0.05 .. 1 of the held time (picture only)
  sustainSize?: number;       // 0.5 .. 2.5 pattern / line size
  sustainOpacity?: number;    // 0.2 .. 1.5 strength
  // performance
  performance: PerfPreset;
  reducedEffects: boolean;
  fpsPreference: 'auto' | '30' | '60';
}

/** Restrained defaults: only a soft glow, a light trail, impact and key glow are on. */
export const DEFAULT_2D: Viz2DSettings = {
  themeId: 'aurora', background: 'theme', bgCustom: '#101216', colorMode: 'pitch', noteStyle: 'gradient', noteOpacity: 0.95, noteWidth: 0.86, cornerRadius: 4,
  gridVisible: true, gridOpacity: 0.5, velocityIntensity: true, velocityWidth: false, fallSpan: 1,
  showKeyboard: true, keyboardHeight: 0.18, range: 'full', labels: 'octaves', keyDepth: 0.6, noteNames: false, noteNameSize: 1,
  glow: 0.35, bloom: 0, particles: 0, trails: 0.25, motionBlur: 0, lightBeams: 0, ripple: false, impactGlow: true, keyGlow: true, ambient: false, gradientAnim: false,
  sustainStyle: 'tail', sustainWidth: 1, sustainLength: 1, sustainSize: 1, sustainOpacity: 1, performance: 'balanced', reducedEffects: false, fpsPreference: 'auto',
};

export interface PerfProfile { dprCap: number; glowLayers: number; particleCap: number; auroraStep: number; blurSamples: number }
export const PERF: Record<PerfPreset, PerfProfile> = {
  low: { dprCap: 1, glowLayers: 1, particleCap: 60, auroraStep: 28, blurSamples: 1 },
  balanced: { dprCap: 1.5, glowLayers: 2, particleCap: 220, auroraStep: 16, blurSamples: 2 },
  high: { dprCap: 2, glowLayers: 3, particleCap: 500, auroraStep: 10, blurSamples: 3 },
  ultra: { dprCap: 2.5, glowLayers: 4, particleCap: 1000, auroraStep: 6, blurSamples: 4 },
};

/** Settings after applying "reduced effects" (it only lowers visual cost, never changes timing). */
export function effective(s: Viz2DSettings): Viz2DSettings {
  if (!s.reducedEffects) return s;
  return { ...s, glow: Math.min(s.glow, 0.25), bloom: 0, particles: 0, trails: 0, motionBlur: 0, lightBeams: 0, ripple: false, ambient: false, gradientAnim: false, noteStyle: s.noteStyle === 'glass' ? 'solid' : s.noteStyle };
}
