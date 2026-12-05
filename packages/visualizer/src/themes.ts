import { EXTRA_THEMES_3D } from './extraThemes';
export interface VizTheme {
  id: string;
  name: string;
  bgTop: string;
  bgBottom: string;
  whiteKey: string;
  blackKey: string;
  keyPressed: string;
  /** Falling-note colour at velocity 1 and velocity 127 (interpolated). */
  noteSoft: string;
  noteLoud: string;
  sustain: string;
  lane: string;
  floor: string;
  /** Optional scene atmosphere (lights, fog, material shine, shadow and glow strength). Missing = the plain original look. */
  look?: Partial<SceneLook>;
}

/** Everything about a theme's lighting and materials beyond plain colours. All values are cheap to render (no extra passes). */
export interface SceneLook {
  ambientColor: string; ambientIntensity: number;
  keyColor: string; keyIntensity: number;
  /** a second, coloured light from the opposite side; 0 = off. Skipped at Reduced quality. */
  fillColor: string; fillIntensity: number;
  /** depth fog: colour and the distances where it starts and where everything is fully fogged; fogFar 0 = no fog */
  fogColor: string; fogNear: number; fogFar: number;
  /** material shine of keys, base and falling notes (specular colour and sharpness); black specular = matte. Skipped at Reduced quality. */
  specular: string; shininess: number;
  shadowOpacity: number;
  /** opacity of the sustain/glow trail behind notes */
  tailOpacity: number;
  /** optional back light that outlines the hands, keys and notes (cinematic themes); used from Balanced quality up */
  rimColor?: string; rimIntensity?: number;
  /** environment reflection strength of the theme (multiplied by the user's Reflections setting) */
  reflection?: number;
  /** note glow of the theme (multiplied by the user's Note glow setting) */
  noteGlow?: number;
  /** the piano case the theme suggests when the case style is 'Theme' */
  caseStyle?: 'ebony' | 'satin' | 'walnut' | 'white';
}
export const DEFAULT_LOOK: SceneLook = { ambientColor: '#ffffff', ambientIntensity: 1.15, keyColor: '#ffffff', keyIntensity: 1.0, fillColor: '#ffffff', fillIntensity: 0, fogColor: '#000000', fogNear: 0, fogFar: 0, specular: '#000000', shininess: 30, shadowOpacity: 0.28, tailOpacity: 0.42 };

/** Restrained palettes: no neon, no strong glow. */
export const THEMES: VizTheme[] = [
  { id: 'classical', name: 'Classical piano', bgTop: '#1a1b21', bgBottom: '#0f1014', whiteKey: '#ece7da', blackKey: '#17181d', keyPressed: '#d6b676', noteSoft: '#7f93bd', noteLoud: '#b7c6e6', sustain: '#9a8fc0', lane: '#22242c', floor: '#15161b' },
  { id: 'minimal', name: 'Minimal dark', bgTop: '#101114', bgBottom: '#08090b', whiteKey: '#d9d9d9', blackKey: '#202226', keyPressed: '#78a6c8', noteSoft: '#4f7f9e', noteLoud: '#9cc3dd', sustain: '#5e6f80', lane: '#17191d', floor: '#0c0d10' },
  { id: 'glass', name: 'Soft glass', bgTop: '#2a3140', bgBottom: '#161a23', whiteKey: '#e3e8f0', blackKey: '#2a2f3a', keyPressed: '#8fb8d8', noteSoft: '#7aa0c4', noteLoud: '#c4dcf0', sustain: '#8e9fd0', lane: '#2f3644', floor: '#1b202a' },
  { id: 'cinematic', name: 'Cinematic', bgTop: '#17101a', bgBottom: '#07050a', whiteKey: '#e8dfd2', blackKey: '#120e14', keyPressed: '#c98a6a', noteSoft: '#9a5a64', noteLoud: '#e0a27c', sustain: '#7d6a98', lane: '#1d1520', floor: '#0e0910' },
  { id: 'wood', name: 'Warm wooden piano', bgTop: '#2b1f17', bgBottom: '#120c08', whiteKey: '#f0e6d2', blackKey: '#1c1410', keyPressed: '#d9a05b', noteSoft: '#a8743f', noteLoud: '#e9bf84', sustain: '#8a6a4a', lane: '#33261c', floor: '#1b130e' },
  { id: 'mono', name: 'Monochrome', bgTop: '#18181a', bgBottom: '#0b0b0c', whiteKey: '#e6e6e6', blackKey: '#1a1a1a', keyPressed: '#bdbdbd', noteSoft: '#777777', noteLoud: '#eeeeee', sustain: '#8c8c8c', lane: '#222224', floor: '#101011' },
  // ---- five atmosphere themes: colours AND lighting, fog, material shine, shadow and glow ----
  { id: 'concert-hall', name: 'Grand Concert Hall', bgTop: '#2e1a10', bgBottom: '#0b0605', whiteKey: '#f3ead6', blackKey: '#0f0c0b', keyPressed: '#e2b25c', noteSoft: '#b9803a', noteLoud: '#f6d28f', sustain: '#a77c4a', lane: '#2d1e15', floor: '#160f0a',
    look: { ambientColor: '#ffd9a8', ambientIntensity: 1.1, keyColor: '#fff0d0', keyIntensity: 1.3, fillColor: '#ff9a5a', fillIntensity: 0.28, fogColor: '#1a0f0a', fogNear: 32, fogFar: 130, specular: '#6a5a3a', shininess: 70, shadowOpacity: 0.4, tailOpacity: 0.5 } },
  { id: 'midnight-glass', name: 'Midnight Glass Piano', bgTop: '#0b1428', bgBottom: '#03060f', whiteKey: '#dfe9f7', blackKey: '#0a1020', keyPressed: '#7fb2ff', noteSoft: '#4f86d8', noteLoud: '#bfe0ff', sustain: '#7a8ef0', lane: '#111a30', floor: '#070c19',
    look: { ambientColor: '#9db8ff', ambientIntensity: 1.05, keyColor: '#dbe8ff', keyIntensity: 1.15, fillColor: '#4f7bff', fillIntensity: 0.4, fogColor: '#050a16', fogNear: 30, fogFar: 125, specular: '#a8c0ff', shininess: 130, shadowOpacity: 0.32, tailOpacity: 0.56 } },
  { id: 'mahogany', name: 'Warm Mahogany', bgTop: '#331610', bgBottom: '#100604', whiteKey: '#efe3cd', blackKey: '#190c08', keyPressed: '#c9733f', noteSoft: '#b5562c', noteLoud: '#f0b27f', sustain: '#8a5a3c', lane: '#3d1e13', floor: '#1d0e09',
    look: { ambientColor: '#ffcfa0', ambientIntensity: 1.1, keyColor: '#ffe2c0', keyIntensity: 1.2, fillColor: '#d0603a', fillIntensity: 0.22, fogColor: '#180905', fogNear: 34, fogFar: 135, specular: '#5a3a28', shininess: 48, shadowOpacity: 0.42, tailOpacity: 0.46 } },
  { id: 'polar-lights', name: 'Polar Lights', bgTop: '#07202a', bgBottom: '#020609', whiteKey: '#e3f2f0', blackKey: '#0a1517', keyPressed: '#4fe0b0', noteSoft: '#2fbf9a', noteLoud: '#b6ffe6', sustain: '#8a7af0', lane: '#0f2430', floor: '#06101a',
    look: { ambientColor: '#d2fff4', ambientIntensity: 1.1, keyColor: '#e6fff8', keyIntensity: 1.05, fillColor: '#8a5cff', fillIntensity: 0.4, fogColor: '#03101a', fogNear: 32, fogFar: 130, specular: '#7fffe0', shininess: 90, shadowOpacity: 0.26, tailOpacity: 0.62 } },
  { id: 'ivory', name: 'Ivory Classical', bgTop: '#d8d2c4', bgBottom: '#a39d8c', whiteKey: '#fbf8f0', blackKey: '#2a2723', keyPressed: '#b8860b', noteSoft: '#3c4f78', noteLoud: '#6f86b8', sustain: '#7a6fa0', lane: '#c4bdac', floor: '#b3ad9c',
    look: { ambientColor: '#fff8ea', ambientIntensity: 1.3, keyColor: '#ffffff', keyIntensity: 0.9, fillColor: '#e8dcc0', fillIntensity: 0.2, fogColor: '#a39d8c', fogNear: 30, fogFar: 120, specular: '#ffffff', shininess: 28, shadowOpacity: 0.2, tailOpacity: 0.38 } },
  ...EXTRA_THEMES_3D,
  // ---- performance-studio themes for the realistic piano and hands (2026-12-05) ----
  { id: 'velvet-gold', name: 'Velvet Gold', bgTop: '#1d1719', bgBottom: '#0a0809', whiteKey: '#f2ead9', blackKey: '#0d0b0c', keyPressed: '#f2c25a', noteSoft: '#c98f2c', noteLoud: '#ffd98a', sustain: '#c25aa8', lane: '#231c1f', floor: '#100c0e',
    look: { ambientColor: '#ffe2c8', ambientIntensity: 0.75, keyColor: '#ffe7c4', keyIntensity: 1.5, fillColor: '#ff4fb4', fillIntensity: 0.45, fogColor: '#0b0809', fogNear: 36, fogFar: 140, specular: '#7a6040', shininess: 90, shadowOpacity: 0.45, tailOpacity: 0.5, rimColor: '#ff6fc8', rimIntensity: 0.9, reflection: 1.0, noteGlow: 1.2, caseStyle: 'ebony' } },
  { id: 'arctic-purple', name: 'Arctic Purple', bgTop: '#0b0a14', bgBottom: '#020205', whiteKey: '#e6ecf5', blackKey: '#090a12', keyPressed: '#5ff0ff', noteSoft: '#25b8d8', noteLoud: '#9ff6ff', sustain: '#b35cff', lane: '#141226', floor: '#06050c',
    look: { ambientColor: '#bcc8ff', ambientIntensity: 0.7, keyColor: '#dfe8ff', keyIntensity: 1.25, fillColor: '#b64dff', fillIntensity: 0.55, fogColor: '#05040b', fogNear: 30, fogFar: 125, specular: '#b0c8ff', shininess: 130, shadowOpacity: 0.4, tailOpacity: 0.6, rimColor: '#ff4fe0', rimIntensity: 1.0, reflection: 1.2, noteGlow: 1.4, caseStyle: 'ebony' } },
  { id: 'midnight-studio', name: 'Midnight Studio', bgTop: '#101012', bgBottom: '#040405', whiteKey: '#f3ecdc', blackKey: '#0e0e10', keyPressed: '#e8d3a2', noteSoft: '#bfb6a2', noteLoud: '#fff6e0', sustain: '#a89466', lane: '#18181b', floor: '#09090a',
    look: { ambientColor: '#fff4e4', ambientIntensity: 0.85, keyColor: '#ffffff', keyIntensity: 1.35, fillColor: '#ffe9c8', fillIntensity: 0.15, fogColor: '#060607', fogNear: 36, fogFar: 140, specular: '#3a3a3a', shininess: 40, shadowOpacity: 0.5, tailOpacity: 0.42, rimColor: '#fff0d8', rimIntensity: 0.35, reflection: 0.45, noteGlow: 0.6, caseStyle: 'satin' } },
  { id: 'aurora-studio', name: 'Aurora', bgTop: '#0a1430', bgBottom: '#030816', whiteKey: '#e7eef6', blackKey: '#0a0f1e', keyPressed: '#45e6c6', noteSoft: '#2bb7b0', noteLoud: '#a98bff', sustain: '#7a5cff', lane: '#121c38', floor: '#060c1c',
    look: { ambientColor: '#c6dcff', ambientIntensity: 0.8, keyColor: '#e4f2ff', keyIntensity: 1.2, fillColor: '#8a5cff', fillIntensity: 0.45, fogColor: '#040a1a', fogNear: 32, fogFar: 130, specular: '#9fd8ff', shininess: 100, shadowOpacity: 0.36, tailOpacity: 0.58, rimColor: '#3fe0c8', rimIntensity: 0.8, reflection: 0.9, noteGlow: 1.1, caseStyle: 'ebony' } },
  { id: 'warm-classical', name: 'Warm Classical', bgTop: '#2a1c13', bgBottom: '#0d0805', whiteKey: '#f6eedb', blackKey: '#140d09', keyPressed: '#e0b26a', noteSoft: '#c08a45', noteLoud: '#f3d39a', sustain: '#9a7550', lane: '#2c1f16', floor: '#150e09',
    look: { ambientColor: '#ffdcb0', ambientIntensity: 0.95, keyColor: '#ffe6c0', keyIntensity: 1.35, fillColor: '#ff9e5e', fillIntensity: 0.25, fogColor: '#120a06', fogNear: 34, fogFar: 135, specular: '#6a5034', shininess: 60, shadowOpacity: 0.45, tailOpacity: 0.46, rimColor: '#ffc98a', rimIntensity: 0.5, reflection: 0.7, noteGlow: 0.7, caseStyle: 'walnut' } },
];

export function customTheme(base: VizTheme, accent: string): VizTheme {
  return { ...base, id: 'custom', name: 'Custom colours', keyPressed: accent, noteSoft: shade(accent, -0.25), noteLoud: shade(accent, 0.25), sustain: shade(accent, -0.4) };
}

export function themeById(id: string): VizTheme { return THEMES.find(t => t.id === id) ?? THEMES[0]!; }

/** Lighten (>0) or darken (<0) a #rrggbb colour. Pure; used by the custom theme. */
export function shade(hex: string, amount: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#888888';
  const n = parseInt(m[1]!, 16);
  const ch = (v: number) => Math.round(amount >= 0 ? v + (255 - v) * amount : v * (1 + amount));
  const r = ch((n >> 16) & 255), g = ch((n >> 8) & 255), b = ch(n & 255);
  return '#' + [r, g, b].map(x => Math.max(0, Math.min(255, x)).toString(16).padStart(2, '0')).join('');
}

export function mixHex(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const l = (x: number, y: number) => Math.round(x + (y - x) * t);
  const r = l((pa >> 16) & 255, (pb >> 16) & 255), g = l((pa >> 8) & 255, (pb >> 8) & 255), bl = l(pa & 255, pb & 255);
  return '#' + [r, g, bl].map(x => x.toString(16).padStart(2, '0')).join('');
}
