import type { PreparedScene } from '@musica-lab/visualizer';
import { audioOnsets, decodeAudio, onsetsFromSeries, pixelSeries, probe, type ProbeInfo } from './analyze';

/** One merged "key down" interval per pitch: overlapping notes of the same pitch hold the key until the last one ends. */
export interface KeyInterval { pitch: number; startSec: number; endSec: number }

export function keyIntervals(scene: PreparedScene): KeyInterval[] {
  const byPitch = new Map<number, { s: number; e: number }[]>();
  for (const p of scene.notes) { const a = byPitch.get(p.note.pitch) ?? []; a.push({ s: p.startSec, e: p.visualEndSec }); byPitch.set(p.note.pitch, a); }
  const out: KeyInterval[] = [];
  for (const [pitch, list] of byPitch) {
    list.sort((a, b) => a.s - b.s);
    let cur = { ...list[0]! };
    for (const x of list.slice(1)) { if (x.s <= cur.e) cur.e = Math.max(cur.e, x.e); else { out.push({ pitch, startSec: cur.s, endSec: cur.e }); cur = { ...x }; } }
    out.push({ pitch, startSec: cur.s, endSec: cur.e });
  }
  return out.sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch);
}

const dist = (a: number[], b: number[]) => Math.abs(a[0]! - b[0]!) + Math.abs(a[1]! - b[1]!) + Math.abs(a[2]! - b[2]!);

export interface ExportAnalysis {
  info: ProbeInfo;
  frames: number;
  /** Per key interval: delay from the audio-clock start of the note to the first visible key movement (ms). */
  pressDelaysMs: number[];
  /** Per key interval: is the key still pressed shortly before its visual end, and back at rest well after it? */
  heldBeforeEnd: boolean[];
  restAfterEnd: boolean[];
  /** Key still pressed between a note's written end and the pedal lift (pitch/time chosen by the caller). */
  stateAt: { label: string; pressed: boolean }[];
  audioOnsetMs: number[];
  rms: Record<string, number>;
}

/** Decodes an exported video and measures key timing, sustain behaviour and audio against the project timeline. */
export async function analyzeExport(o: {
  file: string; w: number; h: number; fps: number; sampleRate?: number;
  intervals: KeyInterval[]; probes: Record<number, { x: number; y: number }>;
  /** Extra checks: is the key of `pitch` pressed at time `sec`? */
  stateChecks?: { label: string; pitch: number; sec: number }[];
  audioOnsetsSec?: number[];
  rmsWindows?: Record<string, [number, number]>;
}): Promise<ExportAnalysis> {
  const sr = o.sampleRate ?? 48000;
  const info = probe(o.file);
  const pitches = [...new Set(o.intervals.map(i => i.pitch).concat((o.stateChecks ?? []).map(c => c.pitch)))];
  const pts = pitches.map(p => o.probes[p]!);
  const series = await pixelSeries(o.file, o.w, o.h, pts);
  const ser = (p: number) => series[pitches.indexOf(p)]!;
  const pressDelays: number[] = [], held: boolean[] = [], rest: boolean[] = [];
  for (const iv of o.intervals) {
    const s = ser(iv.pitch);
    const ef = Math.round(iv.startSec * o.fps);
    const f = onsetsFromSeries(s, [ef], o.fps, 0.3)[0]!;
    pressDelays.push(f < 0 ? Number.NaN : (f / o.fps - iv.startSec) * 1000);
    const restPx = s[Math.max(0, ef - 8)]!, downPx = s[Math.min(s.length - 1, ef + Math.max(4, Math.round(0.1 * o.fps)))]!;
    const full = dist(restPx, downPx);
    const at = (sec: number) => s[Math.min(s.length - 1, Math.max(0, Math.round(sec * o.fps)))]!;
    held.push(dist(at(iv.endSec - 0.12), restPx) > 0.5 * full);
    // 0.4, not 0.25: after release x264 can leave a small uncoded tint in a flat area (seen as a constant offset for seconds);
    // pressed is > 0.5 of the full change, so 0.4 still separates the two states.
    rest.push(dist(at(iv.endSec + 0.9), restPx) < 0.4 * full);
  }
  const stateAt = (o.stateChecks ?? []).map(c => {
    const iv = o.intervals.find(i => i.pitch === c.pitch)!;
    const s = ser(c.pitch), ef = Math.round(iv.startSec * o.fps);
    const restPx = s[Math.max(0, ef - 8)]!, downPx = s[Math.min(s.length - 1, ef + Math.max(4, Math.round(0.1 * o.fps)))]!;
    const full = dist(restPx, downPx);
    return { label: c.label, pressed: dist(s[Math.min(s.length - 1, Math.round(c.sec * o.fps))]!, restPx) > 0.5 * full };
  });
  const pcm = decodeAudio(o.file, sr);
  const audioOnsetMs = o.audioOnsetsSec ? audioOnsets(pcm, sr, o.audioOnsetsSec).map((smp, i) => (smp < 0 ? Number.NaN : (smp / sr - o.audioOnsetsSec![i]!) * 1000)) : [];
  const rms: Record<string, number> = {};
  for (const [k, [a, b]] of Object.entries(o.rmsWindows ?? {})) {
    let sum = 0, n = 0; for (let i = Math.floor(a * sr); i < Math.min(pcm.length, Math.floor(b * sr)); i++) { sum += pcm[i]! * pcm[i]!; n++; }
    rms[k] = n ? Math.sqrt(sum / n) : 0;
  }
  return { info, frames: info.videoFrames, pressDelaysMs: pressDelays, heldBeforeEnd: held, restAfterEnd: rest, stateAt, audioOnsetMs, rms };
}
