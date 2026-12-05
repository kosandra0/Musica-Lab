import { THEMES } from './themes';
import { EXTRA_FAMILIES } from './extraThemes';
import { THEMES_2D } from './two-d/themes2d';
import { HAND_PRESETS } from './hands/presets';

/**
 * A theme family picks matching looks for the 2D visualizer, the 3D piano and the (planned) hands in one step. It never owns them: each can be
 * changed afterwards, and none of this touches the interface theme, so a light interface can show a dark cinematic visualization.
 */
export interface ThemeFamily { id: string; name: string; note: string; theme2d: string; theme3d: string; hands: string }
export const THEME_FAMILIES: ThemeFamily[] = [
  { id: 'silent-moon', name: 'Silent Moon', note: 'Moonlit silver on near-black.', theme2d: 'silent-moon', theme3d: 'midnight-glass', hands: 'glass' },
  { id: 'rose-quartz', name: 'Rose Quartz', note: 'Dusty rose, lavender, translucent gradients.', theme2d: 'rose-quartz', theme3d: 'cinematic', hands: 'porcelain' },
  { id: 'frosted-glass', name: 'Frosted Glass', note: 'Cool translucent blues and soft white.', theme2d: 'frosted-glass', theme3d: 'glass', hands: 'glass' },
  { id: 'deep-space', name: 'Deep Space', note: 'Navy depth with purple and cyan.', theme2d: 'deep-space', theme3d: 'polar-lights', hands: 'glass' }, // wireframe is a diagnostic look now, not a family default
  { id: 'golden-hour', name: 'Golden Hour', note: 'Amber, champagne and sunset gold.', theme2d: 'golden-hour', theme3d: 'concert-hall', hands: 'cinematic' },
  { id: 'classical', name: 'Classical', note: 'Ivory, ebony and warm gold.', theme2d: 'classical', theme3d: 'classical', hands: 'natural' },
  { id: 'mahogany', name: 'Warm Mahogany', note: 'Polished wood and amber light.', theme2d: 'sunset', theme3d: 'mahogany', hands: 'natural' },
  { id: 'ivory', name: 'Ivory Light', note: 'A bright, airy scene.', theme2d: 'pastel', theme3d: 'ivory', hands: 'porcelain' },
  ...EXTRA_FAMILIES,
];
/** The family whose 2D and 3D themes both match, or null for a custom mix. */
export const familyOf = (theme2d: string, theme3d: string): ThemeFamily | null => THEME_FAMILIES.find(f => f.theme2d === theme2d && f.theme3d === theme3d) ?? null;
// consistency check used by tests: every family points at real themes and a real hand preset
export const familiesAreValid = (): boolean => THEME_FAMILIES.every(f => THEMES_2D.some(t => t.id === f.theme2d) && THEMES.some(t => t.id === f.theme3d) && HAND_PRESETS.some(h => h.id === f.hands));
