import { useSyncExternalStore } from 'react';
import { DEFAULT_BRANDING, drawBranding, normalizeBranding, type BrandingSettings, type Rect } from '@musica-lab/visualizer';
import { logoFrameIndex, openLogoVideo, type LogoClip } from '../export/logoVideo';
import { deleteLogoVideo, readLogoVideo, writeLogoVideo } from './logoStore';

/** Performer branding for exported videos. Kept on this device only (local storage); the logo never leaves the computer. */
const KEY = 'musica-lab.branding', LOGO_KEY = 'musica-lab.brandingLogo';
export const LOGO_MAX_BYTES = 4 * 1024 * 1024;
const LOGO_REMEMBER_MAX = 1_500_000; // larger images work for this session but are not stored
/** A video logo must be smaller than this. */
export const LOGO_VIDEO_MAX_BYTES = 10 * 1024 * 1024;
const VIDEO_KEY = 'musica-lab.brandingLogoVideo'; // name and size of the stored video, readable at once at start-up
const VIDEO_FILE = /\.(mp4|m4v|webm|mov|mkv|avi|wmv|flv|ogv|mpg|mpeg|3gp|ts|gif)$/i;
export const isVideoLogoFile = (f: { name: string; type: string }): boolean => f.type.startsWith('video/') || f.type === 'image/gif' || VIDEO_FILE.test(f.name);
interface State {
  settings: BrandingSettings;
  /** a data: URL for a picture, a blob: URL for a video */
  logo: string | null;
  logoName: string;
  /** identifies the chosen logo across restarts (a blob: URL changes every time) */
  logoId: string;
  logoRemembered: boolean;
  error: string;
  /** what is being done with a newly chosen video, or '' */
  busy: string;
}
const imageId = (url: string | null) => (url ? `image:${url.length}` : '');
const load = (): State => {
  const empty = { logo: null, logoName: '', logoId: '', logoRemembered: false, error: '', busy: '' };
  try {
    const settings = normalizeBranding(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
    const video = JSON.parse(localStorage.getItem(VIDEO_KEY) ?? 'null') as { name: string; size: number } | null;
    if (video) return { ...empty, settings, logoName: video.name, logoId: `video:${video.name}:${video.size}` };
    const logo = localStorage.getItem(LOGO_KEY);
    return { ...empty, settings, logo, logoName: logo ? 'saved logo' : '', logoId: imageId(logo), logoRemembered: !!logo };
  }
  catch { return { ...empty, settings: { ...DEFAULT_BRANDING } }; }
};
let state = load();
const subs = new Set<() => void>();
const set = (p: Partial<State>) => { state = { ...state, ...p }; subs.forEach(f => f()); };
/** counts logo choices, so that a slow video never replaces a newer choice */
let choice = 0;
function forgetVideo(): void {
  try { localStorage.removeItem(VIDEO_KEY); } catch { /* ignore */ }
  if (typeof indexedDB !== 'undefined') void deleteLogoVideo().catch(() => undefined);
}
if (state.logoId.startsWith('video:') && typeof indexedDB !== 'undefined') {
  const mine = choice;
  void readLogoVideo().then(blob => {
    if (mine !== choice) return;
    if (blob) set({ logo: URL.createObjectURL(blob), logoRemembered: true });
    else { forgetVideo(); set({ logoName: '', logoId: '', error: 'The saved logo video is no longer available. Please choose it again.' }); }
  }, () => { if (mine === choice) set({ error: 'The saved logo video could not be read.' }); });
}
export const useBranding = (): State => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => state);
export const getBranding = (): State => state;
export function updateBranding(patch: Partial<BrandingSettings>): void {
  const settings = normalizeBranding({ ...state.settings, ...patch });
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* not remembered */ }
  set({ settings });
}
type Invoke = (cmd: string, args?: unknown) => Promise<unknown>;
const playable = async (b: Blob): Promise<boolean> => {
  const url = URL.createObjectURL(b);
  try { (await openLogoVideo(url)).dispose(); return true; } catch { return false; } finally { URL.revokeObjectURL(url); }
};
async function chooseVideoLogo(f: File, mine: number): Promise<void> {
  if (f.size >= LOGO_VIDEO_MAX_BYTES) { set({ busy: '', error: `The video must be smaller than ${LOGO_VIDEO_MAX_BYTES / 1048576} MB. This one is ${(f.size / 1048576).toFixed(1)} MB.` }); return; }
  set({ busy: 'Reading the video…', error: '' });
  let blob: Blob = f;
  if (f.type === 'image/gif' || /\.gif$/i.test(f.name) || !(await playable(blob))) {
    const invoke = (window as unknown as { __TAURI_INTERNALS__?: { invoke: Invoke } }).__TAURI_INTERNALS__?.invoke;
    if (!invoke) { if (mine === choice) set({ busy: '', error: 'This browser cannot play that file as a video. Use MP4 (H.264) or WebM; Musica-Lab Desktop converts other formats.' }); return; }
    if (mine !== choice) return;
    set({ busy: 'Converting the video with FFmpeg…' });
    try { blob = new Blob([(await invoke('logo_convert', new Uint8Array(await f.arrayBuffer()))) as ArrayBuffer], { type: 'video/webm' }); }
    catch (e) { if (mine === choice) set({ busy: '', error: `This video could not be converted: ${e instanceof Error ? e.message : String(e)}` }); return; }
    if (!(await playable(blob))) { if (mine === choice) set({ busy: '', error: 'This video could not be read.' }); return; }
  }
  if (mine !== choice) return;
  let remembered = false;
  try { await writeLogoVideo(blob); localStorage.setItem(VIDEO_KEY, JSON.stringify({ name: f.name, size: blob.size })); localStorage.removeItem(LOGO_KEY); remembered = true; } catch { forgetVideo(); }
  if (mine !== choice) return;
  // earlier blob: URLs are not revoked: a render that is already running may still be reading one
  set({ logo: URL.createObjectURL(blob), logoName: f.name, logoId: `video:${f.name}:${blob.size}`, logoRemembered: remembered, busy: '', error: '' });
  updateBranding({ showLogo: true });
}
/** Reads a local picture or video into memory. Nothing is uploaded. */
export async function chooseLogo(f: File): Promise<void> {
  const mine = ++choice;
  if (isVideoLogoFile(f)) { await chooseVideoLogo(f, mine); return; }
  set({ busy: '' });
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { set({ error: 'Choose a PNG, JPEG or WebP image, or a video.' }); return; }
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
  if (mine !== choice) return;
  forgetVideo();
  set({ logo: keep, logoName: f.name, logoId: imageId(keep), logoRemembered: remembered, error: '' });
  updateBranding({ showLogo: true });
}
/** Notifies when the branding changes (for the unsaved-changes check). */
export const subscribeBranding = (f: () => void): (() => void) => { subs.add(f); return () => { subs.delete(f); }; };
/** Puts back the branding and logo of a recovery backup. */
export function restoreBranding(settings: unknown, logo: string | null): void {
  if (typeof logo === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(logo)) { let remembered = false; try { localStorage.setItem(LOGO_KEY, logo); remembered = true; } catch { /* not remembered */ } choice++; forgetVideo(); set({ logo, logoName: 'recovered logo', logoId: imageId(logo), logoRemembered: remembered, busy: '', error: '' }); }
  updateBranding(normalizeBranding(settings));
}
export function removeLogo(): void { choice++; try { localStorage.removeItem(LOGO_KEY); } catch { /* ignore */ } forgetVideo(); set({ logo: null, logoName: '', logoId: '', logoRemembered: false, busy: '', error: '' }); updateBranding({ showLogo: false }); }

/** Decodes a data-URL image (allowed by the app's content policy: img-src data:). */
export async function decodeLogo(url: string): Promise<HTMLImageElement> {
  const img = new Image(); img.src = url; await img.decode(); return img;
}

/** One rectangle of the video picture to be blended on top: `canvas` holds it at (sx, sy); `pixels` is its straight-alpha RGBA. */
export interface OverlayLayer { canvas: HTMLCanvasElement; sx: number; sy: number; rect: Rect; pixels: Uint8ClampedArray }
export interface Overlay {
  layers: OverlayLayer[];
  /** true with a video logo: the picture changes with time */
  animated: boolean;
  /** brings the layers to time `t` (seconds of the video); `pixels` also reads them back, for blending into raw frames */
  at(t: number, pixels: boolean): Promise<void>;
  dispose(): void;
}
export function drawOverlay(ctx: CanvasRenderingContext2D, ov: Overlay): void {
  for (const { canvas, sx, sy, rect: r } of ov.layers) ctx.drawImage(canvas, sx, sy, r.w, r.h, r.x, r.y, r.w, r.h);
}
/**
 * Prepares the branding for a W x H export. Text and a picture logo are rendered once. A video logo gets its own small layer that is redrawn
 * for each of its pictures. The exporters composite only these rectangles into every frame.
 */
export async function buildOverlay(b: BrandingSettings | undefined, logoUrl: string | null | undefined, W: number, H: number): Promise<Overlay | null> {
  if (!b?.enabled) return null;
  const url = b.showLogo ? logoUrl : null, video = !!url?.startsWith('blob:');
  const still = url && !video ? await decodeLogo(url) : null;
  const clip: LogoClip | null = video ? await openLogoVideo(url!) : null;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) { clip?.dispose(); return null; }
  // a video logo takes part in the layout by its size, but is not drawn into the fixed layer
  const lay = drawBranding(ctx, W, H, b, clip ? ({ width: clip.width, height: clip.height } as HTMLCanvasElement) : still, { skipLogo: !!clip });
  const layers: OverlayLayer[] = [];
  const fixed = clip ? around([lay.song, lay.name], W, H) : lay.bounds;
  if (fixed && fixed.w > 0 && fixed.h > 0) layers.push({ canvas, sx: fixed.x, sy: fixed.y, rect: fixed, pixels: ctx.getImageData(fixed.x, fixed.y, fixed.w, fixed.h).data });
  let update: Overlay['at'] = async () => undefined;
  const r = lay.logo;
  if (clip && r && r.w > 0 && r.h > 0) {
    const c = document.createElement('canvas'); c.width = r.w; c.height = r.h;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (g) {
      const layer: OverlayLayer = { canvas: c, sx: 0, sy: 0, rect: r, pixels: new Uint8ClampedArray(r.w * r.h * 4) };
      layers.push(layer);
      let drawn = -1, read = -1;
      update = async (t, pixels) => {
        const i = logoFrameIndex(t, clip.duration);
        if (i !== drawn) { const picture = await clip.frame(t, r.w, r.h); g.clearRect(0, 0, r.w, r.h); g.globalAlpha = b.logoOpacity; g.drawImage(picture, 0, 0, r.w, r.h); drawn = i; }
        if (pixels && read !== i) { layer.pixels = g.getImageData(0, 0, r.w, r.h).data; read = i; }
      };
    }
  }
  if (!layers.length) { clip?.dispose(); return null; }
  return { layers, animated: !!clip, at: update, dispose: () => clip?.dispose() };
}
/** The rectangle holding the given text boxes, with room for their shadow. */
function around(boxes: (Rect | null)[], W: number, H: number): Rect | null {
  const rs = boxes.filter((r): r is NonNullable<typeof r> => !!r); if (!rs.length) return null;
  const pad = Math.ceil(H * 0.01) + 2;
  const x = Math.max(0, Math.min(...rs.map(r => r.x)) - pad), y = Math.max(0, Math.min(...rs.map(r => r.y)) - pad);
  return { x, y, w: Math.min(W, Math.max(...rs.map(r => r.x + r.w)) + pad) - x, h: Math.min(H, Math.max(...rs.map(r => r.y + r.h)) + pad) - y };
}
