import { useSyncExternalStore } from 'react';
import { DEFAULT_BRANDING, drawBranding, normalizeBranding, type BrandingSettings, type Rect } from '@musica-lab/visualizer';

/** Performer branding for exported videos. Kept on this device only (local storage); the logo never leaves the computer. */
const KEY = 'musica-lab.branding', LOGO_KEY = 'musica-lab.brandingLogo';
export const LOGO_MAX_BYTES = 4 * 1024 * 1024;
const LOGO_REMEMBER_MAX = 1_500_000; // larger logos work for this session but are not stored
interface State { settings: BrandingSettings; logo: string | null; logoName: string; logoRemembered: boolean; error: string }
const load = (): State => {
  try { const logo = localStorage.getItem(LOGO_KEY); return { settings: normalizeBranding(JSON.parse(localStorage.getItem(KEY) ?? 'null')), logo, logoName: logo ? 'saved logo' : '', logoRemembered: !!logo, error: '' }; }
  catch { return { settings: { ...DEFAULT_BRANDING }, logo: null, logoName: '', logoRemembered: false, error: '' }; }
};
let state = load();
const subs = new Set<() => void>();
const set = (p: Partial<State>) => { state = { ...state, ...p }; subs.forEach(f => f()); };
export const useBranding = (): State => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => state);
export const getBranding = (): State => state;
export function updateBranding(patch: Partial<BrandingSettings>): void {
  const settings = normalizeBranding({ ...state.settings, ...patch });
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* not remembered */ }
  set({ settings });
}
/** Reads a local PNG/JPEG/WebP into memory. Nothing is uploaded. */
export async function chooseLogo(f: File): Promise<void> {
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { set({ error: 'Choose a PNG, JPEG or WebP image.' }); return; }
  if (f.size > LOGO_MAX_BYTES) { set({ error: `The image is larger than ${LOGO_MAX_BYTES / 1048576} MB.` }); return; }
  const url = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(f); });
  let img: HTMLImageElement;
  try { img = await decodeLogo(url); } catch { set({ error: 'This image could not be read.' }); return; }
  // A large picture is scaled down (still sharp at any video size) so that it can be remembered.
  let keep = url;
  for (let side = 640; keep.length > LOGO_REMEMBER_MAX && side >= 160; side -= 160) {
    const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height); keep = c.toDataURL('image/png');
  }
  let remembered = false;
  try { if (keep.length <= LOGO_REMEMBER_MAX) { localStorage.setItem(LOGO_KEY, keep); remembered = true; } else localStorage.removeItem(LOGO_KEY); } catch { /* not remembered */ }
  set({ logo: keep, logoName: f.name, logoRemembered: remembered, error: '' });
  updateBranding({ showLogo: true });
}
/** Notifies when the branding changes (for the unsaved-changes check). */
export const subscribeBranding = (f: () => void): (() => void) => { subs.add(f); return () => { subs.delete(f); }; };
/** Puts back the branding and logo of a recovery backup. */
export function restoreBranding(settings: unknown, logo: string | null): void {
  if (typeof logo === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(logo)) { let remembered = false; try { localStorage.setItem(LOGO_KEY, logo); remembered = true; } catch { /* not remembered */ } set({ logo, logoName: 'recovered logo', logoRemembered: remembered, error: '' }); }
  updateBranding(normalizeBranding(settings));
}
export function removeLogo(): void { try { localStorage.removeItem(LOGO_KEY); } catch { /* ignore */ } set({ logo: null, logoName: '', logoRemembered: false }); updateBranding({ showLogo: false }); }

/** Decodes a data-URL image (allowed by the app's content policy: img-src data:). */
export async function decodeLogo(url: string): Promise<HTMLImageElement> {
  const img = new Image(); img.src = url; await img.decode(); return img;
}

export interface Overlay { canvas: HTMLCanvasElement; rect: Rect; pixels: Uint8ClampedArray }
/** Renders the branding ONCE for a W x H export; the exporter then composites only its rectangle into every frame. */
export async function buildOverlay(b: BrandingSettings | undefined, logoUrl: string | null | undefined, W: number, H: number): Promise<Overlay | null> {
  if (!b?.enabled) return null;
  const logo = b.showLogo && logoUrl ? await decodeLogo(logoUrl) : null;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true }); if (!ctx) return null;
  const lay = drawBranding(ctx, W, H, b, logo);
  if (!lay.bounds || lay.bounds.w <= 0 || lay.bounds.h <= 0) return null;
  const r = lay.bounds;
  return { canvas, rect: r, pixels: ctx.getImageData(r.x, r.y, r.w, r.h).data };
}
