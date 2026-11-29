/**
 * Optional performer branding on exported videos: a name and/or a logo, each placed in one of nine positions. Off by default.
 * Sizes are fractions of the frame height, so the preview (any size) and the export (exact resolution) look the same.
 * One drawing function is used by the preview and by both exporters. Nothing is ever loaded from the network: the logo is a local image.
 */
export type BrandPos = 'tl' | 'tc' | 'tr' | 'ml' | 'mc' | 'mr' | 'bl' | 'bc' | 'br';
export const BRAND_POSITIONS: BrandPos[] = ['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br'];
export const BRAND_POS_LABEL: Record<BrandPos, string> = { tl: 'Top left', tc: 'Top centre', tr: 'Top right', ml: 'Middle left', mc: 'Centre', mr: 'Middle right', bl: 'Bottom left', bc: 'Bottom centre', br: 'Bottom right' };
/** Fonts that come with Windows (nothing is downloaded); each falls back to a similar one elsewhere. */
export const BRAND_FONTS: Record<string, { label: string; stack: string }> = {
  segoe: { label: 'Segoe UI (modern)', stack: "'Segoe UI', system-ui, sans-serif" },
  arial: { label: 'Arial', stack: 'Arial, Helvetica, sans-serif' },
  trebuchet: { label: 'Trebuchet', stack: "'Trebuchet MS', sans-serif" },
  georgia: { label: 'Georgia (serif)', stack: 'Georgia, serif' },
  times: { label: 'Times New Roman', stack: "'Times New Roman', Times, serif" },
  palatino: { label: 'Palatino (elegant)', stack: "'Palatino Linotype', 'Book Antiqua', serif" },
  impact: { label: 'Impact (bold poster)', stack: "Impact, 'Arial Black', sans-serif" },
  script: { label: 'Segoe Script (handwriting)', stack: "'Segoe Script', 'Brush Script MT', cursive" },
  gabriola: { label: 'Gabriola (flowing)', stack: "Gabriola, 'Segoe Script', serif" },
  courier: { label: 'Courier (typewriter)', stack: "'Courier New', Courier, monospace" },
};
export interface BrandingSettings {
  /** key of BRAND_FONTS */
  nameFont: string;
  enabled: boolean;
  name: string;
  /** name height as a fraction of the frame height (0.02 .. 0.12) */
  nameSize: number;
  nameOpacity: number;
  textColor: string;
  namePos: BrandPos;
  /** text alignment inside its corner: 'auto' follows the position (left cells left-aligned ...) */
  nameAlign: 'auto' | 'left' | 'center' | 'right';
  /** bold text with a soft shadow for readability on bright pictures */
  nameShadow: boolean;
  showLogo: boolean;
  /** logo height as a fraction of the frame height (0.04 .. 0.4) */
  logoSize: number;
  logoOpacity: number;
  logoPos: BrandPos;
  /** distance from the frame edge, fraction of the height */
  margin: number;
  /** the name of the song being played */
  songTitle: string;
  songFont: string;
  /** fraction of the frame height (0.02 .. 0.12) */
  songSize: number;
  songOpacity: number;
  songColor: string;
  songPos: BrandPos;
}
export const DEFAULT_BRANDING: BrandingSettings = {
  nameFont: 'segoe', enabled: false, name: '', nameSize: 0.045, nameOpacity: 0.9, textColor: '#ffffff', namePos: 'tr', nameAlign: 'auto', nameShadow: true,
  showLogo: false, logoSize: 0.12, logoOpacity: 0.9, logoPos: 'tl', margin: 0.035,
  songTitle: '', songFont: 'segoe', songSize: 0.05, songOpacity: 0.95, songColor: '#ffffff', songPos: 'tc',
};
const clamp = (x: unknown, lo: number, hi: number, d: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);
export function normalizeBranding(raw: unknown): BrandingSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, d = DEFAULT_BRANDING;
  const pos = (v: unknown, def: BrandPos) => (BRAND_POSITIONS.includes(v as BrandPos) ? (v as BrandPos) : def);
  return {
    nameFont: typeof r.nameFont === 'string' && r.nameFont in BRAND_FONTS ? r.nameFont : d.nameFont,
    enabled: r.enabled === true, name: typeof r.name === 'string' ? r.name.slice(0, 80) : '', nameSize: clamp(r.nameSize, 0.02, 0.12, d.nameSize), nameOpacity: clamp(r.nameOpacity, 0.1, 1, d.nameOpacity),
    textColor: typeof r.textColor === 'string' && /^#[0-9a-f]{6}$/i.test(r.textColor) ? r.textColor : d.textColor, namePos: pos(r.namePos, d.namePos),
    nameAlign: ['auto', 'left', 'center', 'right'].includes(r.nameAlign as string) ? (r.nameAlign as BrandingSettings['nameAlign']) : 'auto', nameShadow: r.nameShadow !== false,
    showLogo: r.showLogo === true, logoSize: clamp(r.logoSize, 0.04, 0.4, d.logoSize), logoOpacity: clamp(r.logoOpacity, 0.1, 1, d.logoOpacity), logoPos: pos(r.logoPos, d.logoPos), margin: clamp(r.margin, 0, 0.15, d.margin),
    songTitle: typeof r.songTitle === 'string' ? r.songTitle.slice(0, 120) : '', songFont: typeof r.songFont === 'string' && r.songFont in BRAND_FONTS ? r.songFont : d.songFont,
    songSize: clamp(r.songSize, 0.02, 0.12, d.songSize), songOpacity: clamp(r.songOpacity, 0.1, 1, d.songOpacity),
    songColor: typeof r.songColor === 'string' && /^#[0-9a-f]{6}$/i.test(r.songColor) ? r.songColor : d.songColor, songPos: pos(r.songPos, d.songPos),
  };
}
export interface Rect { x: number; y: number; w: number; h: number }
/** Top-left corner for a box of size (w, h) in a cell of the 3x3 grid. */
export function placeBox(pos: BrandPos, w: number, h: number, W: number, H: number, margin: number): { x: number; y: number } {
  const col = pos[1] === 'l' ? 0 : pos[1] === 'c' ? 1 : 2, row = pos[0] === 't' ? 0 : pos[0] === 'm' ? 1 : 2;
  const x = col === 0 ? margin : col === 1 ? (W - w) / 2 : W - margin - w;
  const y = row === 0 ? margin : row === 1 ? (H - h) / 2 : H - margin - h;
  return { x: Math.round(x), y: Math.round(y) };
}
export type BrandText = Rect & { align: 'left' | 'center' | 'right'; fontPx: number };
export interface BrandLayout { name: BrandText | null; logo: Rect | null; song: BrandText | null; bounds: Rect | null }
const NOTHING: BrandLayout = { name: null, logo: null, song: null, bounds: null };
/**
 * Where the logo, the song name and the performer name go. Those that share a position form one column, in that order from the top.
 * `textWidth(px, which)` measures a text at a font size, so layout is exact for the canvas that draws it.
 */
export function layoutBranding(b: BrandingSettings, W: number, H: number, logo: { w: number; h: number } | null, textWidth: (fontPx: number, which: 'name' | 'song') => number): BrandLayout {
  if (!b.enabled) return NOTHING;
  const m = Math.round(b.margin * H), gap = Math.round(H * 0.012);
  interface Item { key: 'logo' | 'song' | 'name'; pos: BrandPos; w: number; h: number; fontPx: number }
  const items: Item[] = [];
  if (b.showLogo && logo && logo.w > 0 && logo.h > 0) {
    let h = Math.max(4, Math.round(b.logoSize * H)), w = Math.round((h * logo.w) / logo.h);
    if (w > W * 0.6) { w = Math.round(W * 0.6); h = Math.round((w * logo.h) / logo.w); }
    items.push({ key: 'logo', pos: b.logoPos, w, h, fontPx: 0 });
  }
  for (const key of ['song', 'name'] as const) {
    if (!(key === 'song' ? b.songTitle : b.name).trim()) continue;
    const fontPx = Math.max(8, Math.round((key === 'song' ? b.songSize : b.nameSize) * H));
    items.push({ key, pos: key === 'song' ? b.songPos : b.namePos, w: Math.min(W - 2 * m, Math.ceil(textWidth(fontPx, key))), h: Math.ceil(fontPx * 1.25), fontPx });
  }
  if (!items.length) return NOTHING;
  const alignFor = (pos: BrandPos) => (b.nameAlign !== 'auto' ? b.nameAlign : pos[1] === 'l' ? 'left' : pos[1] === 'c' ? 'center' : 'right');
  const out: BrandLayout = { name: null, logo: null, song: null, bounds: null };
  const rs: Rect[] = [];
  for (const pos of new Set(items.map(i => i.pos))) {
    const column = items.filter(i => i.pos === pos), al = alignFor(pos);
    const cw = Math.max(...column.map(i => i.w)), ch = column.reduce((n, i) => n + i.h, 0) + gap * (column.length - 1), at = placeBox(pos, cw, ch, W, H, m);
    let y = at.y;
    for (const i of column) {
      if (i.key === 'logo') {
        const x = column.length === 1 ? at.x : al === 'left' ? at.x : al === 'center' ? at.x + (cw - i.w) / 2 : at.x + cw - i.w;
        out.logo = { x: Math.round(x), y, w: i.w, h: i.h }; rs.push(out.logo);
      } else { const box: BrandText = { x: at.x, y, w: cw, h: i.h, align: al, fontPx: i.fontPx }; out[i.key] = box; rs.push(box); }
      y += i.h + gap;
    }
  }
  const pad = Math.ceil(H * 0.01) + 2; // room for the text shadow
  const x0 = Math.max(0, Math.min(...rs.map(r => r.x)) - pad), y0 = Math.max(0, Math.min(...rs.map(r => r.y)) - pad);
  const x1 = Math.min(W, Math.max(...rs.map(r => r.x + r.w)) + pad), y1 = Math.min(H, Math.max(...rs.map(r => r.y + r.h)) + pad);
  return { ...out, bounds: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
}
const FONT = (px: number, font: string) => `700 ${px}px ${(BRAND_FONTS[font] ?? BRAND_FONTS.segoe!).stack}`;
/** Draws the branding onto a 2D context covering a W x H frame. Returns the layout (for compositing). */
export function drawBranding(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, W: number, H: number, b: BrandingSettings, logo: (CanvasImageSource & { width: number; height: number }) | null, opts: { skipLogo?: boolean } = {}): BrandLayout {
  const lay = layoutBranding(b, W, H, logo ? { w: logo.width, h: logo.height } : null, (px, which) => { ctx.font = FONT(px, which === 'song' ? b.songFont : b.nameFont); return ctx.measureText((which === 'song' ? b.songTitle : b.name).trim()).width; });
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (lay.logo && logo && !opts.skipLogo) { ctx.globalAlpha = b.logoOpacity; ctx.drawImage(logo, lay.logo.x, lay.logo.y, lay.logo.w, lay.logo.h); }
  const text = (n: BrandText, words: string, font: string, color: string, opacity: number) => {
    ctx.globalAlpha = opacity; ctx.font = FONT(n.fontPx, font); ctx.textBaseline = 'middle'; ctx.textAlign = n.align;
    const x = n.align === 'left' ? n.x : n.align === 'center' ? n.x + n.w / 2 : n.x + n.w, y = n.y + n.h / 2;
    if (b.nameShadow) { ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = Math.max(2, n.fontPx * 0.18); ctx.shadowOffsetY = Math.max(1, n.fontPx * 0.04); }
    ctx.fillStyle = color; ctx.fillText(words.trim(), x, y, n.w);
  };
  if (lay.song) text(lay.song, b.songTitle, b.songFont, b.songColor, b.songOpacity);
  if (lay.name) text(lay.name, b.name, b.nameFont, b.textColor, b.nameOpacity);
  ctx.restore();
  return lay;
}
/**
 * Composites a pre-rendered overlay region (top-down, straight-alpha RGBA of `r`) onto a frame buffer. `bottomUp` frames (WebGL
 * readPixels) are flipped on the fly. Only the overlay's rectangle is touched, so the cost is small.
 */
export function compositeOverlay(frame: Uint8Array, W: number, H: number, ov: Uint8ClampedArray | Uint8Array, r: Rect, bottomUp: boolean): void {
  for (let yy = 0; yy < r.h; yy++) {
    const fy = bottomUp ? H - 1 - (r.y + yy) : r.y + yy;
    if (fy < 0 || fy >= H) continue;
    let o = yy * r.w * 4, f = (fy * W + r.x) * 4;
    for (let xx = 0; xx < r.w; xx++, o += 4, f += 4) {
      const a = ov[o + 3]!; if (a === 0) continue;
      if (a === 255) { frame[f] = ov[o]!; frame[f + 1] = ov[o + 1]!; frame[f + 2] = ov[o + 2]!; continue; }
      const k = a / 255, j = 1 - k;
      frame[f] = Math.round(ov[o]! * k + frame[f]! * j); frame[f + 1] = Math.round(ov[o + 1]! * k + frame[f + 1]! * j); frame[f + 2] = Math.round(ov[o + 2]! * k + frame[f + 2]! * j);
    }
  }
}
