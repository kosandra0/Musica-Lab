import { spawn } from 'node:child_process';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  FrameRenderer, MusicalTimeline, encodeWav, planRender, renderAudio, soundingEndTick, sustainSpans,
  type NoteEvent, type RenderPlan, type VisualSustain,
} from '@musica-lab/core';

export interface RenderJob {
  notes: NoteEvent[];
  timeline: MusicalTimeline;
  cc64: { tick: number; value: number }[];
  width: number; height: number; fps: number;
  sampleRate?: number;
  tailSec?: number;
  audioPedal?: 'respect' | 'ignore';
  visualSustain?: VisualSustain;
  lookaheadSec?: number;
  crf?: number;
  outPath: string;
  ffmpegPath?: string;
  /** Called with progress 0..1; also checked for cancellation. */
  onProgress?: (p: number) => void;
  signal?: AbortSignal;
}

export interface RenderResult { plan: RenderPlan; outPath: string; wavPath: string; lastFrameActiveKeys: number }

/**
 * Deterministic offline render: audio and every frame come from the same timeline.
 * Frame n is evaluated at t = n/fps. Output is written to a temp path then atomically renamed.
 * ffmpeg is spawned with an argument array (never a shell string).
 */
export async function renderVideo(job: RenderJob): Promise<RenderResult> {
  const sampleRate = job.sampleRate ?? 48000;
  const lastTick = job.notes.reduce((m, n) => Math.max(m, n.startTick + n.durationTicks), 0);
  const audioPedal = job.audioPedal ?? 'respect';
  const spans = audioPedal === 'respect' ? sustainSpans(job.cc64, lastTick) : [];
  const endTick = job.notes.reduce((m, n) => Math.max(m, soundingEndTick(n, spans)), lastTick);
  const tail = job.tailSec ?? 1;
  const plan = planRender(job.timeline, endTick, job.fps, sampleRate, tail);

  const audio = renderAudio(job.notes, job.timeline, { sampleRate, tailSec: tail, pedal: audioPedal, cc64: job.cc64, endTick });
  // Force the PCM length to the plan so audio and video durations are defined by one plan.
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
  ff.stdin.on('error', () => { /* surfaced via exit code */ });

  const fr = new FrameRenderer(job.timeline, job.notes, {
    width: job.width, height: job.height, fps: job.fps,
    lookaheadSec: job.lookaheadSec ?? 2, visualSustain: job.visualSustain ?? 'cc64', cc64: job.cc64,
  });
  let aborted = false;
  try {
    for (let f = 0; f < plan.frameCount; f++) {
      if (job.signal?.aborted) { aborted = true; break; }
      const buf = Buffer.from(fr.render(f)); // copy: the renderer reuses its buffer
      if (!ff.stdin.write(buf)) await new Promise<void>(r => ff.stdin.once('drain', () => r()));
      if (f % 30 === 0) job.onProgress?.(f / plan.frameCount);
    }
  } finally {
    ff.stdin.end();
  }
  const code = await closed;
  if (aborted) { rmSync(tmp, { force: true }); throw new Error('Render cancelled'); }
  if (code !== 0) { rmSync(tmp, { force: true }); throw new Error(`ffmpeg failed (exit ${code}): ${stderr.slice(-800)}`); }
  renameSync(tmp, job.outPath); // atomic publish after successful encode
  job.onProgress?.(1);
  return { plan, outPath: job.outPath, wavPath, lastFrameActiveKeys: fr.activeKeys(plan.frameCount - 1).size };
}

export { join };
