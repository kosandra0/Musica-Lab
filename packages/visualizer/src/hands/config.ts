import { HAND_PRESETS, handPresetById, type HandPreset } from './presets';

/** User-facing hand settings (stored with the other 3D settings and with the project). Material overrides replace single fields of the chosen preset. */
export type HandMaterialOverrides = Partial<Pick<HandPreset, 'color' | 'opacity' | 'roughness' | 'metalness' | 'wireframe' | 'emissive' | 'emissiveIntensity' | 'rimColor' | 'rimStrength'>>;
export interface HandsConfig {
  enabled: boolean;
  /** one of HAND_PRESETS ids */
  preset: string;
  /** hand size, 0.8 .. 1.3 (1 = an average adult hand relative to the keys) */
  scale: number;
  /** keys at or above this pitch are played by the right hand */
  splitPitch: number;
  overrides: HandMaterialOverrides;
  /** sleeve over the forearm (the Blender hands): none, dark, light or a custom colour */
  sleeve?: 'none' | 'dark' | 'light' | 'custom';
  sleeveColor?: string;
  /** movement intensity (finger lift between notes), 0.5 .. 1.5 */
  lift?: number;
  /** animation smoothness (approach and release times), 0.6 .. 1.6 */
  smooth?: number;
}
/** The hands are on by default (realistic Blender hands). Wireframe is kept only as an optional diagnostic look. */
export const DEFAULT_HANDS: HandsConfig = { enabled: true, preset: 'natural', scale: 1, splitPitch: 60, overrides: {}, sleeve: 'dark', sleeveColor: '#22252c', lift: 1, smooth: 1 };
/** Skin tones offered for the realistic hands (applied as the material colour). */
export const SKIN_TONES: { id: string; name: string; color: string }[] = [
  { id: 'light', name: 'Light', color: '#f1cbb0' }, { id: 'fair', name: 'Fair', color: '#e1b999' }, { id: 'medium', name: 'Medium', color: '#c99a72' },
  { id: 'tan', name: 'Tan', color: '#a97a52' }, { id: 'brown', name: 'Brown', color: '#7d5538' }, { id: 'deep', name: 'Deep', color: '#5b3b27' },
];

/** The material actually used: the preset with the user's overrides applied (invalid numbers are ignored, values are kept in range). */
export function resolveHandMaterial(cfg: Pick<HandsConfig, 'preset' | 'overrides'>): HandPreset {
  const base = handPresetById(cfg.preset), o = cfg.overrides ?? {};
  const num = (v: unknown, lo: number, hi: number, d: number): number => typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
  const hex = (v: unknown, d: string): string => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d;
  return {
    ...base,
    color: hex(o.color, base.color), emissive: hex(o.emissive, base.emissive), rimColor: hex(o.rimColor, base.rimColor),
    opacity: num(o.opacity, 0.1, 1, base.opacity), roughness: num(o.roughness, 0, 1, base.roughness), metalness: num(o.metalness, 0, 1, base.metalness),
    emissiveIntensity: num(o.emissiveIntensity, 0, 2, base.emissiveIntensity), rimStrength: num(o.rimStrength, 0, 2, base.rimStrength),
    wireframe: typeof o.wireframe === 'boolean' ? o.wireframe : base.wireframe,
  };
}
/** Clean a stored/imported config (missing or invalid fields fall back to defaults). */
export function normalizeHands(raw: Partial<HandsConfig> | undefined): HandsConfig {
  const r = raw ?? {};
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : DEFAULT_HANDS.enabled,
    preset: HAND_PRESETS.some(p => p.id === r.preset) ? (r.preset as string) : DEFAULT_HANDS.preset,
    scale: typeof r.scale === 'number' && Number.isFinite(r.scale) ? Math.min(1.3, Math.max(0.8, r.scale)) : 1,
    splitPitch: typeof r.splitPitch === 'number' && Number.isFinite(r.splitPitch) ? Math.min(96, Math.max(36, Math.round(r.splitPitch))) : 60,
    overrides: r.overrides && typeof r.overrides === 'object' ? { ...r.overrides } : {},
    sleeve: r.sleeve === 'none' || r.sleeve === 'light' || r.sleeve === 'custom' ? r.sleeve : 'dark',
    sleeveColor: typeof r.sleeveColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.sleeveColor) ? r.sleeveColor : '#22252c',
    lift: typeof r.lift === 'number' && Number.isFinite(r.lift) ? Math.min(1.5, Math.max(0.5, r.lift)) : 1,
    smooth: typeof r.smooth === 'number' && Number.isFinite(r.smooth) ? Math.min(1.6, Math.max(0.6, r.smooth)) : 1,
  };
}
