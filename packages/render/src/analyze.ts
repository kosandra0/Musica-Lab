import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { keyLayout, type NoteEvent, MusicalTimeline } from '@musica-lab/core';

export interface ProbeInfo {
  videoFrames: number; videoStart: number; videoDuration: number; videoFps: number;
  audioStart: number; audioDuration: number; audioSampleRate: number; formatDuration: number;
}

/** Inspect a rendered file with ffprobe (frame count from actual decoded packets). */
export function probe(path: string, ffprobe = 'ffprobe'): ProbeInfo {
  const out = execFileSync(ffprobe, ['-v', 'error', '-count_frames', '-show_entries',
    'stream=codec_type,start_time,duration,nb_read_frames,r_frame_rate,sample_rate:format=duration', '-of', 'json', path], { maxBuffer: 1 << 26 });
  const j = JSON.parse(String(out)) as { streams: Record<string, string>[]; format: { duration: string } };
  const v = j.streams.find(s => s.codec_type === 'video')!;
  const a = j.streams.find(s => s.codec_type === 'audio')!;
  const [n, d] = v.r_frame_rate!.split('/').map(Number);
  return {
    videoFrames: Number(v.nb_read_frames), videoStart: Number(v.start_time), videoDuration: Number(v.duration), videoFps: n! / d!,
    audioStart: Number(a.start_time), audioDuration: Number(a.duration), audioSampleRate: Number(a.sample_rate),
    formatDuration: Number(j.format.duration),
  };
}

/** Decode the audio stream to mono float32 at the given rate. */
export function decodeAudio(path: string, sampleRate: number, ffmpeg = 'ffmpeg'): Float32Array {
  const r = spawnSync(ffmpeg, ['-v', 'error', '-i', path, '-vn', '-ac', '1', '-ar', String(sampleRate), '-f', 'f32le', 'pipe:1'], { maxBuffer: 1_000_000_000 });
  if (r.status !== 0) throw new Error('audio decode failed: ' + String(r.stderr));
  const b = r.stdout as Buffer;
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}

/**
 * Streams decoded video frames and records, per pitch, every frame at which its key goes from
 * released to pressed (pressed keys are yellow/orange: R >> B at a pixel inside the key).
 * Streaming keeps memory flat for 10-minute renders.
 */
export async function keyRiseFrames(path: string, w: number, h: number, pitches: number[], ffmpeg = 'ffmpeg'): Promise<Map<number, number[]>> {
  const { rects } = keyLayout(w, h);
  const uniq = [...new Set(pitches)];
  const probes = uniq.map(p => { const k = rects.get(p)!; return { p, off: (Math.floor(k.y + k.h * 0.4) * w + Math.floor(k.x + k.w / 2)) * 3 }; });
  const rises = new Map<number, number[]>(uniq.map(p => [p, []]));
  const prev = new Map<number, boolean>(uniq.map(p => [p, false]));
  const frameBytes = w * h * 3;
  const child = spawn(ffmpeg, ['-v', 'error', '-i', path, '-an', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let err = '';
  child.stderr.on('data', (d: Buffer) => { err += String(d); });
  let pending: Buffer[] = []; let have = 0; let frame = 0;
  const handle = (fb: Buffer) => {
    for (const pr of probes) {
      const on = fb[pr.off]! - fb[pr.off + 2]! > 100;
      if (on && !prev.get(pr.p)) rises.get(pr.p)!.push(frame);
      prev.set(pr.p, on);
    }
    frame++;
  };
  child.stdout.on('data', (d: Buffer) => {
    pending.push(d); have += d.length;
    if (have < frameBytes) return;
    let all = Buffer.concat(pending);
    let o = 0;
    while (all.length - o >= frameBytes) { handle(all.subarray(o, o + frameBytes)); o += frameBytes; }
    all = all.subarray(o); pending = all.length ? [all] : []; have = all.length;
  });
  const code = await new Promise<number>((res, rej) => { child.on('error', rej); child.on('close', c => res(c ?? -1)); });
  if (code !== 0) throw new Error('video decode failed: ' + err);
  return rises;
}

/** For each note, the first key-rise frame inside [expected-6, expected+12); -1 if none. */
export async function videoOnsets(path: string, w: number, h: number, notes: NoteEvent[], expectedFrames: number[], ffmpeg = 'ffmpeg'): Promise<number[]> {
  const rises = await keyRiseFrames(path, w, h, notes.map(n => n.pitch), ffmpeg);
  return notes.map((n, i) => rises.get(n.pitch)!.find(f => f >= expectedFrames[i]! - 6 && f < expectedFrames[i]! + 12) ?? -1);
}

/**
 * First sample above threshold inside [expected-50ms, expected+150ms]; -1 if none. When an earlier sound is still ringing just before the
 * window (sampled instruments have release tails), the threshold rises to 2.5 times that tail's peak, so the tail is not taken for the
 * onset; after silence the threshold is exactly `threshold`.
 */
export function audioOnsets(pcm: Float32Array, sampleRate: number, expectedSec: number[], threshold = 0.004): number[] {
  return expectedSec.map(t => {
    const a = Math.max(0, Math.floor((t - 0.05) * sampleRate));
    const b = Math.min(pcm.length, Math.floor((t + 0.15) * sampleRate));
    let tail = 0; for (let i = Math.max(0, a - Math.round(0.07 * sampleRate)); i < a; i++) tail = Math.max(tail, Math.abs(pcm[i]!));
    const thr = Math.max(threshold, tail * 2.5);
    for (let i = a; i < b; i++) if (Math.abs(pcm[i]!) > thr) return i;
    return -1;
  });
}

export interface SyncReport { count: number; medianMs: number; maxMs: number; perNoteMs: number[] }
export function syncReport(audioSamples: number[], videoFrames: number[], fps: number, sampleRate: number): SyncReport {
  const diffs = audioSamples.map((s, i) => (videoFrames[i]! < 0 || s < 0 ? Number.NaN : Math.abs((videoFrames[i]! / fps - s / sampleRate) * 1000)));
  const valid = diffs.filter(x => !Number.isNaN(x)).sort((a, b) => a - b);
  return { count: valid.length, medianMs: valid[Math.floor(valid.length / 2)] ?? Number.NaN, maxMs: valid[valid.length - 1] ?? Number.NaN, perNoteMs: diffs };
}
export { MusicalTimeline };

/**
 * Streams decoded video frames and records the RGB value of fixed pixels in every frame.
 * Used to measure when a key (or any probe point) starts to change relative to the audio.
 */
export async function pixelSeries(path: string, w: number, h: number, points: { x: number; y: number }[], ffmpeg = 'ffmpeg'): Promise<number[][][]> {
  const series: number[][][] = points.map(() => []);
  const frameBytes = w * h * 3;
  const child = spawn(ffmpeg, ['-v', 'error', '-i', path, '-an', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let err = '';
  child.stderr.on('data', (d: Buffer) => { err += String(d); });
  let pending: Buffer[] = []; let have = 0;
  child.stdout.on('data', (d: Buffer) => {
    pending.push(d); have += d.length;
    if (have < frameBytes) return;
    let all = Buffer.concat(pending); let o = 0;
    while (all.length - o >= frameBytes) {
      const fb = all.subarray(o, o + frameBytes);
      points.forEach((p, i) => { const k = (p.y * w + p.x) * 3; series[i]!.push([fb[k]!, fb[k + 1]!, fb[k + 2]!]); });
      o += frameBytes;
    }
    all = all.subarray(o); pending = all.length ? [all] : []; have = all.length;
  });
  const code = await new Promise<number>((res, rej) => { child.on('error', rej); child.on('close', c => res(c ?? -1)); });
  if (code !== 0) throw new Error('video decode failed: ' + err);
  return series;
}

/**
 * For each expected onset frame, finds the first frame where the probe pixel has visibly started to change
 * (>= `fraction` of the rest -> pressed colour distance). Returns the frame index, or -1.
 * Lossy encoders smear a coming change into 1-3 earlier frames (B-frame pre-echo, a few % of the full change),
 * so tests on encoded files use fraction 0.3.
 */
export function onsetsFromSeries(series: number[][], expectedFrames: number[], fps: number, fraction = 0.1): number[] {
  const dist = (a: number[], b: number[]) => Math.abs(a[0]! - b[0]!) + Math.abs(a[1]! - b[1]!) + Math.abs(a[2]! - b[2]!);
  return expectedFrames.map(ef => {
    const rest = series[Math.max(0, ef - 8)], down = series[Math.min(series.length - 1, ef + Math.max(4, Math.round(0.1 * fps)))];
    if (!rest || !down) return -1;
    const full = dist(rest, down);
    if (full < 30) return -1;
    for (let f = Math.max(0, ef - 6); f <= Math.min(series.length - 1, ef + 12); f++) if (dist(series[f]!, rest) >= Math.max(6, fraction * full)) return f;
    return -1;
  });
}
