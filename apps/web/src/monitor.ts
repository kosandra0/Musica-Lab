/**
 * App Master Volume: how loud Musica-Lab sounds on THIS computer. It is the very last stage before the speakers and is used only for
 * listening (live keys, Studio playback, instrument previews, the metronome and the in-app video player).
 *
 * It is NOT part of a project and never reaches recordings, MIDI files, `.mlab` files or rendered audio/video: the exporters render
 * offline from the project and do not read this module. The project's own volume (the speaker slider in the playback bar, which is
 * also written into exported videos) is a separate, earlier stage and is left as it was.
 */
export const APP_VOLUME_MAX = 2;          // 200 % (+6 dB), protected by the soft limiter below
export const APP_VOLUME_DEFAULT = 1;      // 100 % (0 dB)
const KEY = 'musica-lab.appVolume';

export interface AppVolume { level: number; muted: boolean }

export function clampLevel(v: number): number { return Number.isFinite(v) ? Math.min(APP_VOLUME_MAX, Math.max(0, v)) : APP_VOLUME_DEFAULT; }
/** The gain actually applied at the output. */
export function monitorGain(v: AppVolume): number { return v.muted ? 0 : clampLevel(v.level); }
export function toDb(level: number): string { return level <= 0 ? '−∞ dB' : `${level >= 1 ? '+' : ''}${(20 * Math.log10(level)).toFixed(1)} dB`.replace('+0.0', '0.0').replace('-', '−'); }

/**
 * Soft limiter curve for a WaveShaperNode. The node is fed the signal divided by APP_VOLUME_MAX (so that up to +6 dB fits in the shaper's
 * -1..1 input range) and gives back the full-scale signal: unchanged below KNEE, then bent smoothly towards 1.0 instead of hard clipping.
 */
export const KNEE = 0.95;
export function softLimit(x: number): number {
  const a = Math.abs(x);
  if (a <= KNEE) return x;
  return Math.sign(x) * (KNEE + (1 - KNEE) * Math.tanh((a - KNEE) / (1 - KNEE)));
}
export function limiterCurve(points = 8193): Float32Array<ArrayBuffer> {
  const c = new Float32Array(points);
  for (let i = 0; i < points; i++) c[i] = softLimit(APP_VOLUME_MAX * (i / (points - 1) * 2 - 1));
  return c;
}

export function loadAppVolume(): AppVolume {
  try {
    const raw = localStorage.getItem(KEY); if (!raw) return { level: APP_VOLUME_DEFAULT, muted: false };
    const v = JSON.parse(raw) as Partial<AppVolume>;
    return { level: clampLevel(Number(v.level)), muted: v.muted === true };
  } catch { return { level: APP_VOLUME_DEFAULT, muted: false }; }
}
export function saveAppVolume(v: AppVolume): void { try { localStorage.setItem(KEY, JSON.stringify({ level: clampLevel(v.level), muted: v.muted })); } catch { /* not remembered */ } }

/** Volume for a <video>/<audio> element, which cannot go above 100 %. */
export function mediaElementVolume(v: AppVolume): { volume: number; muted: boolean } { return { volume: Math.min(1, monitorGain(v)), muted: v.muted }; }
