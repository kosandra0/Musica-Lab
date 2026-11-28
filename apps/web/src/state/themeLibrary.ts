/**
 * 25 more interface themes (13 dark, 12 light) and the extra accent colours. Each theme is a hue and a saturation; every surface, border,
 * text and piano-roll token is derived from them, so all parts of the app follow. Injected as one style sheet at start-up (no network).
 */
export interface GeneratedTheme { id: string; mode: 'dark' | 'light'; label: string; note: string; hue: number; sat: number; accent: string }
const T = (mode: 'dark' | 'light', id: string, label: string, hue: number, sat: number, accent: string, note: string): GeneratedTheme => ({ id, mode, label, note, hue, sat, accent });
export const GENERATED_THEMES: GeneratedTheme[] = [
  T('dark', 'teal-night', 'Teal Night', 178, 38, '#35c9bd', 'Deep teal with bright aqua.'),
  T('dark', 'indigo-ink', 'Indigo Ink', 238, 36, '#8c93ff', 'Inky indigo, soft violet blue.'),
  T('dark', 'plum-dusk', 'Plum Dusk', 292, 28, '#c98ae8', 'Plum shadows and lilac.'),
  T('dark', 'crimson-stage', 'Crimson Stage', 352, 34, '#ff7a84', 'Stage red on near black.'),
  T('dark', 'amber-studio', 'Amber Studio', 34, 30, '#f2ad4a', 'Warm tube-amp amber.'),
  T('dark', 'espresso', 'Espresso', 20, 22, '#d9a27a', 'Roasted brown and caramel.'),
  T('dark', 'olive-grove', 'Olive Grove', 78, 20, '#b9cc6a', 'Muted olive.'),
  T('dark', 'ocean-deep', 'Ocean Deep', 204, 48, '#45b6f2', 'Deep water blue.'),
  T('dark', 'aurora-sky', 'Aurora Sky', 162, 32, '#69e3a8', 'Northern-light green.'),
  T('dark', 'neon-violet', 'Neon Violet', 262, 50, '#b06bff', 'Vivid synth violet.'),
  T('dark', 'rose-noir', 'Rose Noir', 328, 22, '#ee8fc0', 'Black with dusty rose.'),
  T('dark', 'steel-blue', 'Steel Blue', 214, 16, '#9bb8d8', 'Cool brushed steel.'),
  T('dark', 'pure-black', 'Pure Black', 220, 0, '#cfd3dc', 'Neutral near-black.'),
  T('light', 'paper-white', 'Paper White', 220, 8, '#3d63c9', 'Clean white paper.'),
  T('light', 'sky-light', 'Sky', 206, 55, '#1479c9', 'Open blue sky.'),
  T('light', 'mint-light', 'Mint', 156, 42, '#11805a', 'Fresh mint.'),
  T('light', 'lavender-light', 'Lavender', 262, 45, '#6a45c8', 'Soft lavender.'),
  T('light', 'blossom', 'Blossom', 338, 55, '#b92f6b', 'Pale pink blossom.'),
  T('light', 'peach', 'Peach', 22, 65, '#bd4f17', 'Warm peach.'),
  T('light', 'sand', 'Sand', 42, 38, '#8a6414', 'Dry sand and bronze.'),
  T('light', 'sage', 'Sage', 106, 20, '#4c7132', 'Quiet sage.'),
  T('light', 'aqua-light', 'Aqua', 184, 48, '#0d7580', 'Clear aqua.'),
  T('light', 'lemon', 'Lemon Cream', 52, 60, '#7d6500', 'Cream with gold.'),
  T('light', 'cool-grey', 'Cool Grey', 215, 12, '#46566e', 'Calm neutral grey.'),
  T('light', 'coral', 'Coral', 8, 55, '#b73b2f', 'Soft coral.'),
];
const hsl = (h: number, s: number, l: number, a = 1) => `hsl(${h} ${Math.max(0, Math.min(100, s))}% ${l}% / ${a})`;
export function themeCss(t: GeneratedTheme): string {
  const h = t.hue, s = t.sat;
  const v: Record<string, string> = t.mode === 'dark' ? {
    'bg-0': hsl(h, s, 4.5), 'bg-1': hsl(h, s, 6.5), 'bg-2': hsl(h, s * 0.9, 9),
    surface: `hsl(${h} ${s * 0.9}% 13% / var(--glass-a))`, 'surface-solid': hsl(h, s * 0.85, 11), 'surface-raised': `hsl(${h} ${s * 0.85}% 19% / calc(var(--glass-a) + 0.1))`,
    'surface-hover': hsl(h, 60, 85, 0.07), 'surface-press': hsl(h, 60, 85, 0.12), border: hsl(h, 55, 80, 0.13), 'border-strong': hsl(h, 55, 80, 0.27), highlight: hsl(h, 60, 88, 0.07),
    text: hsl(h, 25, 94), 'text-2': hsl(h, 18, 71), 'text-3': hsl(h, 14, 51),
    'pr-bg': hsl(h, s, 7), 'pr-row': hsl(h, s, 8.5), 'pr-row-black': hsl(h, s, 5.5), 'pr-grid-beat': hsl(h, s * 0.8, 15), 'pr-grid-bar': hsl(h, s * 0.7, 26), 'pr-grid-sub': hsl(h, s * 0.8, 10.5),
    'pr-ruler': hsl(h, s * 0.9, 10), 'pr-key-w': hsl(h, 14, 85), 'pr-key-b': hsl(h, s, 8),
    'page-glow': `radial-gradient(900px 520px at 12% -12%, ${hsl(h, 80, 55, 0.14)}, transparent 60%), radial-gradient(800px 500px at 100% 112%, ${hsl(h + 40, 70, 50, 0.09)}, transparent 60%)`,
  } : {
    'bg-0': hsl(h, s * 0.7, 89), 'bg-1': hsl(h, s * 0.65, 93), 'bg-2': hsl(h, s * 0.6, 95),
    surface: `hsl(${h} ${s * 0.7}% 98% / var(--glass-a))`, 'surface-solid': hsl(h, s * 0.65, 97), 'surface-raised': 'rgba(255, 255, 255, calc(var(--glass-a) + 0.2))',
    'surface-hover': hsl(h, 40, 18, 0.05), 'surface-press': hsl(h, 40, 18, 0.1), border: hsl(h, 30, 25, 0.15), 'border-strong': hsl(h, 30, 25, 0.29), highlight: 'rgba(255, 255, 255, 0.8)',
    text: hsl(h, 22, 15), 'text-2': hsl(h, 14, 33), 'text-3': hsl(h, 10, 50),
    'pr-bg': hsl(h, s * 0.6, 96), 'pr-row': hsl(h, s * 0.6, 97), 'pr-row-black': hsl(h, s * 0.5, 91), 'pr-grid-beat': hsl(h, s * 0.4, 84), 'pr-grid-bar': hsl(h, s * 0.3, 66), 'pr-grid-sub': hsl(h, s * 0.5, 91),
    'pr-ruler': hsl(h, s * 0.5, 92), 'pr-key-w': hsl(h, 30, 99), 'pr-key-b': hsl(h, 15, 17),
    'page-glow': `radial-gradient(900px 500px at 10% -10%, ${hsl(h, 90, 99, 0.75)}, transparent 60%)`,
  };
  return `:root[data-theme='${t.mode}'][data-style='${t.id}'] { ${Object.entries(v).map(([k, x]) => `--${k}: ${x};`).join(' ')} }`;
}
export function installGeneratedThemes(): void {
  if (typeof document === 'undefined' || document.getElementById('generated-themes')) return;
  const el = document.createElement('style'); el.id = 'generated-themes'; el.textContent = GENERATED_THEMES.map(themeCss).join('\n'); document.head.appendChild(el);
}
export const swatchOf = (t: GeneratedTheme): [string, string, string] => (t.mode === 'dark' ? [hsl(t.hue, t.sat, 5), hsl(t.hue, t.sat, 15), t.accent] : [hsl(t.hue, t.sat * 0.65, 90), hsl(t.hue, t.sat * 0.6, 98), t.accent]);
/** Twenty more accent colours (added to the original six). */
export const MORE_ACCENTS = ['#35c9bd', '#45b6f2', '#4f8cff', '#8c93ff', '#b06bff', '#d36be0', '#ee8fc0', '#ff6f91', '#ff7a6b', '#f2884a', '#f2ad4a', '#e6c84f', '#b9cc6a', '#6fcf7a', '#2fb67c', '#1d9bb0', '#c0392b', '#7a5cd6', '#b08968', '#cfd3dc'];
