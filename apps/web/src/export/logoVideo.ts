/**
 * Frames of a video logo, picked by video time: a moment of the finished video always gets the same picture of the logo, in the preview and
 * in the export. The clip loops silently at up to 30 pictures per second. Decoded pictures are kept (at the size they are drawn) up to a
 * memory limit, so a short loop is decoded only once even in a long render.
 */
export const LOGO_FPS = 30;
const CACHE_BYTES = 192 * 1024 * 1024, TIMEOUT_MS = 10_000;

/** Which logo picture belongs to time `t` (seconds) for a clip of `duration` seconds. */
export function logoFrameIndex(t: number, duration: number): number {
  const frames = Math.max(1, Math.floor(duration * LOGO_FPS + 1e-6));
  return ((Math.floor(t * LOGO_FPS + 1e-6) % frames) + frames) % frames;
}

/** Waits for a media event (after `start`), or fails on a decoding error or after ten seconds. */
function once(v: HTMLVideoElement, event: string, ready: () => boolean, start: () => void): Promise<void> {
  return new Promise((res, rej) => {
    const done = (error?: Error) => { clearTimeout(timer); v.removeEventListener(event, ok); v.removeEventListener('error', bad); if (error) rej(error); else res(); };
    const ok = () => { if (ready()) done(); }, bad = () => done(new Error('The logo video could not be decoded.'));
    const timer = setTimeout(() => done(new Error('The logo video took too long to decode.')), TIMEOUT_MS);
    v.addEventListener(event, ok); v.addEventListener('error', bad);
    start();
  });
}

export interface LogoClip { width: number; height: number; duration: number; frame(t: number, w: number, h: number): Promise<ImageBitmap>; dispose(): void }

/** Opens a video the browser can play. Throws if it cannot. */
export async function openLogoVideo(url: string): Promise<LogoClip> {
  const v = document.createElement('video');
  v.muted = true; v.preload = 'auto'; v.playsInline = true;
  const release = () => { v.removeAttribute('src'); v.load(); };
  try {
    await once(v, 'loadeddata', () => v.readyState >= 2, () => { v.src = url; v.load(); });
    if (!v.videoWidth || !v.videoHeight) throw new Error('The file has no picture.');
    // some recordings do not store their length: seeking far past the end makes the browser work it out
    if (!Number.isFinite(v.duration)) await once(v, 'durationchange', () => Number.isFinite(v.duration), () => { v.currentTime = 1e7; });
  } catch (e) { release(); throw e; }
  const duration = Math.max(1 / LOGO_FPS, v.duration || 0);
  const cache = new Map<number, ImageBitmap>();
  let spare: ImageBitmap | null = null, size = '';
  const clear = () => { cache.forEach(b => b.close()); cache.clear(); spare?.close(); spare = null; };
  return {
    width: v.videoWidth, height: v.videoHeight, duration,
    async frame(t, w, h) {
      if (size !== `${w}x${h}`) { clear(); size = `${w}x${h}`; }
      const i = logoFrameIndex(t, duration), hit = cache.get(i);
      if (hit) return hit;
      const at = Math.min((i + 0.5) / LOGO_FPS, Math.max(0, duration - 0.001));
      if (Math.abs(v.currentTime - at) > 1e-4) await once(v, 'seeked', () => !v.seeking, () => { v.currentTime = at; });
      const picture = await createImageBitmap(v, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
      if ((cache.size + 1) * w * h * 4 <= CACHE_BYTES) cache.set(i, picture); else { spare?.close(); spare = picture; }
      return picture;
    },
    dispose() { clear(); release(); },
  };
}
