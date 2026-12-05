/**
 * Video export formats offered by the Video Renderer. They must match the native check (apps/desktop/src-tauri/src/lib.rs,
 * `check_video_format`: frame rates 24/30/48/60/90/120, even sizes from 160x90 up to 3840x2160).
 */
export type ExportFps = 24 | 30 | 48 | 60 | 90 | 120;
export const EXPORT_FPS: readonly ExportFps[] = [24, 30, 48, 60, 90, 120];
export const isExportFps = (n: number): n is ExportFps => (EXPORT_FPS as readonly number[]).includes(n);

export interface ResolutionPreset { value: string; label: string; w: number; h: number }
export const RESOLUTIONS: ResolutionPreset[] = [
  { value: '240', label: '240p · 426×240', w: 426, h: 240 }, { value: '360', label: '360p · 640×360', w: 640, h: 360 },
  { value: '480', label: '480p · 854×480', w: 854, h: 480 }, { value: '720', label: '720p HD · 1280×720', w: 1280, h: 720 },
  { value: '1080', label: '1080p Full HD · 1920×1080', w: 1920, h: 1080 }, { value: '1440', label: '1440p QHD · 2560×1440', w: 2560, h: 1440 },
  { value: '2160', label: '4K UHD · 3840×2160', w: 3840, h: 2160 },
];
export const EXPORT_MAX = { w: 3840, h: 2160, minW: 160, minH: 90 };

/** A custom size, made even (H.264 4:2:0 needs even sides) and kept within the exporter's limits. */
export function clampCustomSize(w: number, h: number): { w: number; h: number } {
  const even = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round((Number.isFinite(x) ? x : lo) / 2) * 2));
  return { w: even(w, EXPORT_MAX.minW, EXPORT_MAX.w), h: even(h, EXPORT_MAX.minH, EXPORT_MAX.h) };
}

/**
 * The largest frame this computer's graphics card can draw (WebGL renderbuffer and viewport limits), measured once. null when WebGL is
 * unavailable. 3D export also re-checks the real drawing buffer before anything is written.
 */
let gpuMax: { w: number; h: number } | null | undefined;
export function gpuMaxFrame(): { w: number; h: number } | null {
  if (gpuMax !== undefined) return gpuMax;
  try {
    const c = document.createElement('canvas'); c.width = c.height = 2;
    const gl = c.getContext('webgl2') ?? c.getContext('webgl');
    if (!gl) return (gpuMax = null);
    const rb = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number, vp = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
    gpuMax = { w: Math.min(rb, vp[0] ?? rb), h: Math.min(rb, vp[1] ?? rb) };
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { gpuMax = null; }
  return gpuMax;
}
/** Can this size be rendered here (exporter limits and, when known, the graphics card)? */
export function sizeSupported(w: number, h: number): boolean {
  if (w < EXPORT_MAX.minW || h < EXPORT_MAX.minH || w > EXPORT_MAX.w || h > EXPORT_MAX.h || w % 2 || h % 2) return false;
  const g = gpuMaxFrame();
  return !g || (w <= g.w && h <= g.h);
}
