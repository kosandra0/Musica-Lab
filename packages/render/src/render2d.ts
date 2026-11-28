import { spawn } from 'node:child_process';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { MusicalTimeline, encodeWav, renderAudio, type NoteEvent, type RenderPlan } from '@musica-lab/core';
import { DEFAULT_SETTINGS, FallingNotes2D, planExport2D, type Theme2D, type Viz2DSettings, type VizSettings } from '@musica-lab/visualizer';

export interface RenderJob2D {
  notes: NoteEvent[];
  timeline: MusicalTimeline;
  cc64: { tick: number; value: number }[];
  width: number; height: number; fps: number;
  /** The exact theme and options used by the live 2D preview. */
  theme: Theme2D;
  settings: Viz2DSettings;
  /** Settings shared with the 3D view: fall speed and visual sustain mode. */
  shared?: Partial<VizSettings>;
  sampleRate?: number;
  tailSec?: number;
  /** Audio sustain is independent of the visual sustain mode (spec 9.3). */
  audioPedal?: 'respect' | 'ignore';
  crf?: number;
  outPath: string;
  ffmpegPath?: string;
  onProgress?: (p: number) => void;
  signal?: AbortSignal;
}

export interface RenderResult2D { plan: RenderPlan; outPath: string; wavPath: string }

/**
 * Deterministic offline render of the 2D Classic visualizer. Frame n is drawn at t = n / fps by the same
 * FallingNotes2D class (same theme, key animation, effects, sustain display) that the live preview uses.
 * Audio comes from the same timeline. ffmpeg is spawned with an argument array (no shell).
 */
export async function renderVideo2D(job: RenderJob2D): Promise<RenderResult2D> {
  const sampleRate = job.sampleRate ?? 48000;
  const tail = job.tailSec ?? 1;
  const audioPedal = job.audioPedal ?? 'respect';
  const shared: VizSettings = { ...DEFAULT_SETTINGS, ...(job.shared ?? {}) };
  const { plan, scene, audioEndTick } = planExport2D({ notes: job.notes, timeline: job.timeline, cc64: job.cc64, fps: job.fps, sampleRate, tailSec: tail, audioPedal, shared });

  const audio = renderAudio(job.notes, job.timeline, { sampleRate, tailSec: tail, pedal: audioPedal, cc64: job.cc64, endTick: audioEndTick });
  const pcm = new Float32Array(plan.sampleCount);
  pcm.set(audio.samples.subarray(0, Math.min(audio.samples.length, pcm.length)));
  audio.samples = pcm;

  mkdirSync(dirname(job.outPath), { recursive: true });
  const wavPath = job.outPath.replace(/\.mp4$/i, '') + '.wav';
  writeFileSync(wavPath, encodeWav(audio));
  const tmp = job.outPath + '.part.mp4';

  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${job.width}x${job.height}`, '-framerate', String(job.fps), '-i', 'pipe:0',
    '-i', wavPath,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', String(job.crf ?? 18),
    '-r', String(job.fps), '-fps_mode', 'cfr',
    '-c:a', 'aac', '-b:a', '192k', '-ar', String(sampleRate),
    '-map', '0:v:0', '-map', '1:a:0',
    '-movflags', '+faststart', '-f', 'mp4', tmp,
  ];
  const ff = spawn(job.ffmpegPath ?? 'ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
  let stderr = '';
  ff.stderr.on('data', d => { stderr += String(d); });
  const closed = new Promise<number>((res, rej) => { ff.on('error', rej); ff.on('close', c => res(c ?? -1)); });
  ff.stdin.on('error', () => { /* surfaced through the exit code */ });

  const canvas = createCanvas(job.width, job.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const r = new FallingNotes2D(ctx);
  r.setSettings(job.settings, { lookaheadSec: shared.lookaheadSec });
  r.setTheme(job.theme);
  r.resize(job.width, job.height, 1); // export is always 1 device pixel per pixel: the file is exactly width x height
  r.setScene(scene);

  let aborted = false;
  try {
    for (let f = 0; f < plan.frameCount; f++) {
      if (job.signal?.aborted) { aborted = true; break; }
      r.renderFrame(f, job.fps); // t = f / fps, from the integer frame index only
      const px = (ctx as unknown as { getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray } }).getImageData(0, 0, job.width, job.height).data;
      const buf = Buffer.from(px.buffer, px.byteOffset, px.byteLength);
      if (!ff.stdin.write(buf)) await new Promise<void>(res => ff.stdin.once('drain', () => res()));
      if (f % 30 === 0) job.onProgress?.(f / plan.frameCount);
    }
  } finally { ff.stdin.end(); }
  const code = await closed;
  r.dispose();
  if (aborted) { rmSync(tmp, { force: true }); throw new Error('Render cancelled'); }
  if (code !== 0) { rmSync(tmp, { force: true }); throw new Error(`ffmpeg failed (exit ${code}): ${stderr.slice(-800)}`); }
  renameSync(tmp, job.outPath); // atomic publish after a successful encode
  job.onProgress?.(1);
  return { plan, outPath: job.outPath, wavPath };
}
