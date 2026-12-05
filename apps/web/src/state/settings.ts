import { useSyncExternalStore } from 'react';
import { GENERATED_THEMES, MORE_ACCENTS, installGeneratedThemes, swatchOf } from './themeLibrary';
import { DEFAULT_SETTINGS, DEFAULT_2D, DEFAULT_HANDS, DEFAULT_STYLE, normalizeStyle, type View3DStyle, type KeyboardPreset, type HandsConfig, type VizSettings, type CameraPreset, type Quality, type Viz2DSettings, type Theme2D, type CameraMotion } from '@musica-lab/visualizer';

export type Theme = 'dark' | 'light' | 'system';
export type Motion = 'standard' | 'reduced' | 'off';
/** The look of Dark mode. 'classic' is the original dark theme; the others are complete alternative dark interface styles (design/themes.css). */
export type DarkStyle = string;
export interface DarkStylePreset { id: DarkStyle; label: string; note: string; accent: string; radius: number; glass: number; blur: number; swatch: [string, string, string] }
/** Each style also suggests an accent, corner radius and glass level that suit it (chosen on selection; every one can still be changed afterwards). */
export const DARK_STYLES: DarkStylePreset[] = [
  { id: 'classic', label: 'Classic', note: 'The original dark theme: blue-grey glass.', accent: '#8fa8d8', radius: 12, glass: 0.62, blur: 14, swatch: ['#0d0e11', '#1e2028', '#8fa8d8'] },
  { id: 'obsidian', label: 'Obsidian', note: 'Deep charcoal, graphite surfaces, muted silver borders.', accent: '#b9bdc8', radius: 10, glass: 0.7, blur: 12, swatch: ['#08080a', '#18191d', '#b9bdc8'] },
  { id: 'sapphire', label: 'Midnight Sapphire', note: 'Deep navy with refined blue accents and cool highlights.', accent: '#6f9bff', radius: 14, glass: 0.6, blur: 16, swatch: ['#060a16', '#101a32', '#6f9bff'] },
  { id: 'forest', label: 'Deep Forest', note: 'Dark green-charcoal, restrained emerald, natural highlights.', accent: '#58b886', radius: 12, glass: 0.64, blur: 14, swatch: ['#080e0b', '#141f19', '#58b886'] },
  { id: 'burgundy', label: 'Burgundy Velvet', note: 'Deep burgundy and plum with muted rose and warm highlights.', accent: '#d98a9f', radius: 16, glass: 0.58, blur: 18, swatch: ['#10080c', '#28141e', '#d98a9f'] },
  { id: 'graphite', label: 'Graphite Pro', note: 'Monochrome charcoal, silver controls, flat and minimal.', accent: '#c9ccd2', radius: 6, glass: 0.82, blur: 6, swatch: ['#121315', '#222326', '#c9ccd2'] },
];
const generated = (mode: 'dark' | 'light'): DarkStylePreset[] => GENERATED_THEMES.filter(t => t.mode === mode).map(t => ({ id: t.id, label: t.label, note: t.note, accent: t.accent, radius: 12, glass: mode === 'dark' ? 0.64 : 0.7, blur: 14, swatch: swatchOf(t) }));
DARK_STYLES.push(...generated('dark'));
/** Light styles. 'linen' is the original light theme. */
export const LIGHT_STYLES: DarkStylePreset[] = [{ id: 'linen', label: 'Linen', note: 'The original warm light theme.', accent: '#4b6cb7', radius: 12, glass: 0.7, blur: 14, swatch: ['#e9e6de', '#fbf9f4', '#4b6cb7'] }, ...generated('light')];
export type Workspace = 'studio' | 'instruments' | 'sheet' | 'visualizer' | 'renderer' | 'projects' | 'files' | 'sound' | 'settings' | 'guide';

export interface Settings {
  theme: Theme;
  darkStyle: DarkStyle;
  lightStyle: string;
  windowRadius: number;  // desktop window corners, 0..24
  appIcon: string;       // desktop app icon id (public/app-icons)
  radius: number;        // 0..24
  font: 'system' | 'serif' | 'rounded' | 'mono';
  fontScale: number;     // 0.9..1.2
  accent: string;        // #rrggbb
  glass: number;         // 0.3..0.95 surface opacity
  blur: number;          // 0..28 px
  motion: Motion;        // applies in Dark mode; Light mode always disables decorative animation
  sidebarCollapsed: boolean;
  advanced: boolean;
  inspector: boolean;
  viz: VizSettings & { themeId: string; customAccent: string; camera: CameraPreset; fov: number; quality: Quality; showKeyboard: boolean; cameraMotion: CameraMotion; hands: HandsConfig; camHeight: number; camDistance: number; lightLevel: number; glossyKeys: boolean; scoreSplit: number; scoreOpacity: number; scoreHighlight: boolean; scoreOnly: boolean;
    /** 3D keyboard size and custom range; piano, note and lighting style; sideways camera angle (2026-12-05) */
    keyboard: KeyboardPreset; keyLow: number; keyHigh: number; style3d: View3DStyle; camAngle: number;
    /** 1 once the 'realistic hands on by default' switch has been applied to stored settings */
    handsDefaultV: number };
  favourites: string[];
  /** Last selected visualizer mode: 2D Classic (default) or 3D Perspective. */
  vizMode: '2d' | '3d';
  viz2d: Viz2DSettings;
  customThemes2d: Theme2D[];
  /** Instrument used by new projects (a catalog id, or 'basic-voice'). A project keeps its own choice. */
  defaultInstrument: string;
  /** Hand appearance preset (data only until the 3D hands exist). */
  handsPreset: string;
}

export const ACCENTS = ['#8fa8d8', '#a99bd6', '#7fb6a9', '#d4a76a', '#d98c8c', '#9fb0a0', ...MORE_ACCENTS];
export const FONTS: Record<Settings['font'], { label: string; stack: string }> = {
  system: { label: 'System UI (Segoe UI)', stack: "'Segoe UI Variable Text','Segoe UI',system-ui,-apple-system,sans-serif" },
  serif: { label: 'Serif (Georgia)', stack: "Georgia,'Palatino Linotype','Times New Roman',serif" },
  rounded: { label: 'Humanist (Trebuchet)', stack: "'Trebuchet MS','Segoe UI',sans-serif" },
  mono: { label: 'Monospace (Cascadia)', stack: "'Cascadia Code','Cascadia Mono',Consolas,monospace" },
};

export const DEFAULTS: Settings = {
  theme: 'dark', darkStyle: 'classic', lightStyle: 'linen', windowRadius: 12, appIcon: 'equalizer-5', radius: 12, font: 'system', fontScale: 1, accent: ACCENTS[0]!, glass: 0.62, blur: 14, motion: 'standard',
  sidebarCollapsed: false, advanced: false, inspector: true,
  viz: { ...DEFAULT_SETTINGS, themeId: 'classical', customAccent: '#8fa8d8', camera: 'classic', fov: 42, quality: 'balanced', showKeyboard: true, cameraMotion: 'none', hands: { ...DEFAULT_HANDS }, camHeight: 1, camDistance: 1, lightLevel: 1, glossyKeys: false, scoreSplit: 0.4, scoreOpacity: 1, scoreHighlight: true, scoreOnly: false, keyboard: '88', keyLow: 21, keyHigh: 108, style3d: { ...DEFAULT_STYLE }, camAngle: 0, handsDefaultV: 1 },
  favourites: [],
  vizMode: '2d', viz2d: { ...DEFAULT_2D }, customThemes2d: [], defaultInstrument: 'sf-0-0-0', handsPreset: 'natural',
};

const KEY = 'musica-lab.settings.v1';
let state: Settings = load();
const listeners = new Set<() => void>();

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) { const p = JSON.parse(raw) as Partial<Settings>; if (!DARK_STYLES.some(d => d.id === p.darkStyle)) p.darkStyle = 'classic'; if (!LIGHT_STYLES.some(d => d.id === p.lightStyle)) p.lightStyle = 'linen'; return { ...DEFAULTS, ...p, viz: migrateViz(p.viz), viz2d: { ...DEFAULT_2D, ...(p.viz2d ?? {}) }, customThemes2d: Array.isArray(p.customThemes2d) ? p.customThemes2d : [] }; }
  } catch { /* storage unavailable or corrupt: use defaults */ }
  return { ...DEFAULTS, viz: { ...DEFAULTS.viz }, viz2d: { ...DEFAULT_2D }, customThemes2d: [] };
}

/** Fills new 3D fields and, once, turns on the realistic hands (they were stored as off only because off was the old default). */
export function migrateViz(raw: Partial<Settings['viz']> | undefined): Settings['viz'] {
  const v: Settings['viz'] = { ...DEFAULTS.viz, ...(raw ?? {}) };
  v.style3d = normalizeStyle(raw?.style3d);
  if (!raw?.handsDefaultV) { v.hands = { ...DEFAULT_HANDS, ...(raw?.hands ?? {}), enabled: true }; v.handsDefaultV = 1; }
  return v;
}
export function getSettings(): Settings { return state; }
export const subscribeSettings = (f: () => void): (() => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export function updateSettings(patch: Partial<Settings> | ((s: Settings) => Partial<Settings>)): void {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* quota or private mode */ }
  applyAppearance(state);
  listeners.forEach(l => l());
}
export function updateViz(patch: Partial<Settings['viz']>): void { updateSettings(s => ({ viz: { ...s.viz, ...patch } })); }
export function updateViz2d(patch: Partial<Viz2DSettings>): void { updateSettings(s => ({ viz2d: { ...s.viz2d, ...patch } })); }
/** Resets only the 2D visual options (keeps saved custom themes). */
export function resetViz2d(): void { updateSettings({ viz2d: { ...DEFAULT_2D } }); }
export function saveCustomTheme(t: Theme2D): void { updateSettings(s => ({ customThemes2d: [...s.customThemes2d.filter(x => x.id !== t.id), t] })); }
export function deleteCustomTheme(id: string): void { updateSettings(s => ({ customThemes2d: s.customThemes2d.filter(x => x.id !== id), viz2d: s.viz2d.themeId === id ? { ...s.viz2d, themeId: DEFAULT_2D.themeId } : s.viz2d })); }
export function resetAppearance(): void {
  const { theme, darkStyle, lightStyle, windowRadius, radius, font, fontScale, accent, glass, blur, motion } = DEFAULTS;
  updateSettings({ theme, darkStyle, lightStyle, windowRadius, radius, font, fontScale, accent, glass, blur, motion });
}
/** Selects a dark style: turns Dark mode on and applies the style's suggested accent, radius and glass (all still adjustable). */
export function applyDarkStyle(id: DarkStyle): void {
  const p = DARK_STYLES.find(d => d.id === id) ?? DARK_STYLES[0]!;
  updateSettings({ theme: 'dark', darkStyle: p.id, accent: p.accent, radius: p.radius, glass: p.glass, blur: p.blur });
}

/** Selects a light style: turns Light mode on and applies its suggested accent. */
export function applyLightStyle(id: string): void {
  const p = LIGHT_STYLES.find(d => d.id === id) ?? LIGHT_STYLES[0]!;
  updateSettings({ theme: 'light', lightStyle: p.id, accent: p.accent, radius: p.radius, glass: p.glass, blur: p.blur });
}

/** Shared appearance file: the same JSON in the web and desktop editions (they both keep appearance in this format). */
export const APPEARANCE_FORMAT = 'musica-lab-appearance';
export function exportAppearance(s: Settings = state): string {
  return JSON.stringify({ format: APPEARANCE_FORMAT, version: 1, theme: s.theme, darkStyle: s.darkStyle, lightStyle: s.lightStyle, windowRadius: s.windowRadius, accent: s.accent, radius: s.radius, font: s.font, fontScale: s.fontScale, glass: s.glass, blur: s.blur, motion: s.motion }, null, 1);
}
/** Validates and applies an appearance file. Returns an error message, or null on success. Unknown or invalid values are rejected, never guessed. */
export function importAppearance(text: string): string | null {
  let o: Record<string, unknown>;
  try { o = JSON.parse(text) as Record<string, unknown>; } catch { return 'This is not a valid appearance file (not JSON).'; }
  if (!o || o.format !== APPEARANCE_FORMAT) return 'This is not a Musica-Lab appearance file.';
  if (typeof o.version !== 'number' || o.version > 1) return 'This appearance file comes from a newer version of Musica-Lab.';
  const num = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  const patch: Partial<Settings> = {};
  if (o.theme === 'dark' || o.theme === 'light' || o.theme === 'system') patch.theme = o.theme; else return 'The theme in the file is not valid.';
  if (DARK_STYLES.some(d => d.id === o.darkStyle)) patch.darkStyle = o.darkStyle as DarkStyle; else return 'The dark style in the file is not valid.';
  if (typeof o.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(o.accent)) patch.accent = o.accent; else return 'The accent colour in the file is not valid.';
  if (num(o.radius, 0, 24)) patch.radius = o.radius as number; else return 'The corner radius in the file is not valid.';
  if (typeof o.font === 'string' && o.font in FONTS) patch.font = o.font as Settings['font']; else return 'The font in the file is not valid.';
  if (num(o.fontScale, 0.9, 1.2)) patch.fontScale = o.fontScale as number; else return 'The text size in the file is not valid.';
  if (num(o.glass, 0.3, 0.95)) patch.glass = o.glass as number; else return 'The glass setting in the file is not valid.';
  if (num(o.blur, 0, 28)) patch.blur = o.blur as number; else return 'The blur setting in the file is not valid.';
  if (o.motion === 'standard' || o.motion === 'reduced' || o.motion === 'off') patch.motion = o.motion; else return 'The animation setting in the file is not valid.';
  if (LIGHT_STYLES.some(d => d.id === o.lightStyle)) patch.lightStyle = o.lightStyle as string;
  if (num(o.windowRadius, 0, 24)) patch.windowRadius = o.windowRadius as number;
  updateSettings(patch);
  return null;
}
export function useSettings(): Settings {
  return useSyncExternalStore(cb => { listeners.add(cb); return () => { listeners.delete(cb); }; }, getSettings);
}

export function resolvedTheme(s: Settings): 'dark' | 'light' {
  if (s.theme !== 'system') return s.theme;
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

/** Writes appearance settings to :root CSS variables / data attributes. */
export function applyAppearance(s: Settings): void {
  const r = document.documentElement;
  r.dataset.theme = resolvedTheme(s);
  r.dataset.motion = s.motion;
  installGeneratedThemes();
  r.dataset.style = r.dataset.theme === 'light' ? s.lightStyle : s.darkStyle;
  r.style.setProperty('--radius', `${s.radius}px`);
  r.style.setProperty('--font', FONTS[s.font].stack);
  r.style.setProperty('--font-scale', String(s.fontScale));
  r.style.setProperty('--accent', s.accent);
  r.style.setProperty('--glass-a', String(s.glass));
  r.style.setProperty('--blur', `${s.blur}px`);
  // text on accent buttons: dark ink for light accents, white for dark accents
  const n = parseInt(s.accent.slice(1), 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  r.style.setProperty('--accent-ink', lum > 0.55 ? '#14151a' : '#ffffff');
}
applyAppearance(state);
if (typeof window !== 'undefined') window.matchMedia?.('(prefers-color-scheme: light)').addEventListener?.('change', () => { if (state.theme === 'system') applyAppearance(state); });

export const isDesktop = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
