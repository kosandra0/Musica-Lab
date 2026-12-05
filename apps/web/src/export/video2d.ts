import { buildOverlay, drawOverlay, type Overlay } from '../state/branding';
import { useSyncExternalStore } from 'react';
import type { MidiEvent, MusicalTimeline, NoteEvent } from '@musica-lab/core';
import { sendExportAudio } from './audioSend';
import { instrumentHost } from '../instruments/host';
import { FrameSender, type BeginResult } from './frameSender';
import { FallingNotes2D, planExport2D, type Theme2D, type Viz2DSettings, type VizSettings } from '@musica-lab/visualizer';

/**
 * Desktop video export of the 2D Classic visualizer.
 * Every frame is drawn here by the SAME FallingNotes2D class as the live preview (t = frame / fps, from the integer
 * frame index only), audio is rendered from the same timeline, and the native side only feeds ffmpeg and saves the file.
 * The job works on an immutable snapshot, so edits made while it runs cannot change the output.
 */
type Invoke = (cmd: string, args?: unknown) => Promise<unknown>;
const tauriInvoke = (): Invoke | undefined => (window as unknown as { __TAURI_INTERNALS__?: { invoke: Invoke } }).__TAURI_INTERNALS__?.invoke;

export interface ExportSnapshot {
  notes: readonly NoteEvent[];
  timeline: MusicalTimeline;
  cc64: { tick: number; value: number }[];
  /** mixer and fine tuning, frozen with the notes (the same as live playback) */
  effects?: import('@musica-lab/instruments').EffectSettings; fineTuneCents?: number;
  volume?: number;
  /** optional performer name / logo (off by default); drawn by the same function as the preview */
  branding?: import('@musica-lab/visualizer').BrandingSettings; logo?: string | null;
  /** every non-note performance event (sustain, modulation, pitch bend, program changes, pressure) and the instrument choices, frozen with the notes */
  controllers: MidiEvent[]; channelInstruments: Record<number, string>; defaultInstrument: string;
  settings: Viz2DSettings;
  theme: Theme2D;
  shared: Pick<VizSettings, 'lookaheadSec' | 'visualSustain' | 'simulatedPedalSec' | 'velocityMode' | 'noteWidth' | 'handSplit' | 'handColors' | 'leftColor' | 'rightColor'>;
}
export type EncoderSpeed = 'veryfast' | 'superfast' | 'ultrafast';
export interface ExportRequest { preset?: EncoderSpeed; name: string; width: number; height: number; fps: import('./formats').ExportFps; crf: number; sampleRate: 44100 | 48000; tailSec: number; snapshot: ExportSnapshot }

export type JobStage = 'idle' | 'preparing' | 'audio' | 'frames' | 'finishing' | 'done' | 'cancelled' | 'error';
export interface JobState {
  stage: JobStage;
  frame: number; total: number; startedAt: number; elapsedMs: number;
  label: string; looks: string;
  path?: string; message?: string; durationSec?: number; samples?: number;
  /** Where the time went, averaged per frame (ms): drawing, reading pixels back, sending to the native side, and the native write into ffmpeg. */
  timing?: { drawMs: number; readMs: number; sendMs: number; nativeWriteMs?: number; frames: number; transport?: 'http' | 'ipc' };
}
const IDLE: JobState = { stage: 'idle', frame: 0, total: 0, startedAt: 0, elapsedMs: 0, label: '', looks: '' };

let senderRef: FrameSender | null = null;
let state: JobState = IDLE;
let cancelRequested = false;
const listeners = new Set<() => void>();
const set = (p: Partial<JobState>) => { state = { ...state, ...p, elapsedMs: state.startedAt ? performance.now() - state.startedAt : 0 }; listeners.forEach(l => l()); };
export const getJob = (): JobState => state;
export function useExportJob(): JobState { return useSyncExternalStore(cb => { listeners.add(cb); return () => { listeners.delete(cb); }; }, getJob); }
export const jobRunning = (): boolean => ['preparing', 'audio', 'frames', 'finishing'].includes(state.stage);
export function dismissJob(): void { if (!jobRunning()) { state = IDLE; listeners.forEach(l => l()); } }
export function cancelExport(): void { if (jobRunning()) { cancelRequested = true; instrumentHost.cancel(); } }
export const exportAvailable = (): boolean => !!tauriInvoke();

/** Lets the screen update between frames. A message channel is used because timers are slowed to a crawl in a window that is not in front. */
const tick = () => new Promise<void>(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });

export async function startExport2D(req: ExportRequest): Promise<void> {
  const invoke = tauriInvoke();
  if (!invoke) { set({ stage: 'error', message: 'Video export is available in Musica-Lab Desktop.' }); return; }
  if (jobRunning()) return;
  cancelRequested = false;
  const snap = req.snapshot;
  const { plan, scene, audioEndTick } = planExport2D({ notes: snap.notes, timeline: snap.timeline, cc64: snap.cc64, fps: req.fps, sampleRate: req.sampleRate, tailSec: req.tailSec, audioPedal: 'respect', shared: snap.shared });
  state = { ...IDLE, stage: 'preparing', total: plan.frameCount, startedAt: performance.now(), label: req.name, looks: `${snap.theme.name} · ${req.width}×${req.height} · ${req.fps} FPS`, durationSec: plan.durationSec, samples: plan.sampleCount };
  listeners.forEach(l => l());
  let ov: Overlay | null = null;
  try {
    const begun = (await invoke('render_begin', { args: { width: req.width, height: req.height, fps: req.fps, crf: req.crf, sampleRate: req.sampleRate, name: req.name, preset: req.preset } })) as BeginResult;
    const sender = new FrameSender(invoke, begun);
    senderRef = sender;
    await tick();
    set({ stage: 'audio' });
    // Audio: the same composer as live playback (sampled instruments, program changes, sustain, pitch bend ...). Basic-voice-only projects keep the original path.
    await sendExportAudio(invoke, { notes: snap.notes, controllers: snap.controllers, timeline: snap.timeline, channelInstruments: snap.channelInstruments, defaultInstrument: snap.defaultInstrument, sampleRate: req.sampleRate, tailSec: req.tailSec, pedal: 'respect', endTick: audioEndTick, effects: snap.effects, fineTuneCents: snap.fineTuneCents, volume: snap.volume }, plan.sampleCount, () => cancelRequested); // streamed in chunks; the audio length is defined by the plan, exactly like the frame count
    if (cancelRequested) { await invoke('render_cancel'); set({ stage: 'cancelled', message: 'Render cancelled. Nothing was saved.' }); return; }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: false }); // keep drawing on the graphics card, like the preview
    if (!ctx) throw new Error('Canvas 2D is not available.');
    const r = new FallingNotes2D(ctx);
    r.setSettings(snap.settings, snap.shared);
    r.setTheme(snap.theme);
    r.resize(req.width, req.height, 1); // export is always one device pixel per pixel
    r.setScene(scene);
    ov = await buildOverlay(snap.branding, snap.logo, req.width, req.height); // text rendered once; a video logo advances with the frames
    r.setReserved(ov?.layers.map(l => l.rect) ?? []); // the SUSTAIN badge keeps clear of the branding, as in the preview
    set({ stage: 'frames' });
    let tDraw = 0, tRead = 0, tSend = 0;
    for (let f = 0; f < plan.frameCount; f++) {
      if (cancelRequested) { r.dispose(); await sender.settle(); await invoke('render_cancel'); set({ stage: 'cancelled', message: 'Render cancelled. Nothing was saved.' }); return; }
      const t0 = performance.now();
      r.renderFrame(f, req.fps); // t = f / fps
      if (ov) { await ov.at(f / req.fps, false); ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; drawOverlay(ctx, ov); ctx.restore(); }
      const t1 = performance.now();
      const img = ctx.getImageData(0, 0, req.width, req.height);
      const t2 = performance.now();
      await sender.send(new Uint8Array(img.data.buffer)); // waits for the previous frame, then sends this one while the next is drawn
      tDraw += t1 - t0; tRead += t2 - t1; tSend += performance.now() - t2;
      if (f % 3 === 0) { set({ frame: f + 1, timing: { drawMs: tDraw / (f + 1), readMs: tRead / (f + 1), sendMs: tSend / (f + 1), frames: f + 1, transport: sender.transport } }); await tick(); }
    }
    r.dispose();
    const tFlush = performance.now(); await sender.flush(); tSend += performance.now() - tFlush;
    set({ stage: 'finishing', frame: plan.frameCount });
    const done = (await invoke('render_finish', { mode: '2d' })) as { path: string; frames: number; write_ms?: number };
    if (done.frames !== plan.frameCount) throw new Error(`Frame count mismatch: wrote ${done.frames}, planned ${plan.frameCount}.`);
    set({ stage: 'done', path: done.path, frame: plan.frameCount, timing: { drawMs: tDraw / plan.frameCount, readMs: tRead / plan.frameCount, sendMs: tSend / plan.frameCount, nativeWriteMs: done.write_ms !== undefined ? done.write_ms / plan.frameCount : undefined, frames: plan.frameCount, transport: sender.transport } });
  } catch (e) {
    await senderRef?.settle(); senderRef = null;
    try { await invoke('render_cancel'); } catch { /* nothing to clean up */ }
    if (cancelRequested || (e instanceof Error && e.message === 'Cancelled')) set({ stage: 'cancelled', message: 'Render cancelled. Nothing was saved.' });
    else set({ stage: 'error', message: e instanceof Error ? e.message : String(e) });
  } finally {
    ov?.dispose();
  }
}

/** Shows a finished video in File Explorer with the file selected (desktop). Rejects with a readable message, e.g. when the file was moved. */
export async function revealExport(path: string): Promise<void> {
  const invoke = tauriInvoke();
  if (!invoke) throw new Error('Showing a file in its folder is only available in Musica-Lab Desktop. In the browser, open your Downloads folder.');
  try { await invoke('reveal_export', { path }); }
  catch (e) { throw new Error(typeof e === 'string' ? e : e instanceof Error ? e.message : String(e)); }
}

/** Job plumbing shared with the 3D exporter (video3d.ts). Additive: the 2D exporter above is unchanged. */
export const jobShared = {
  invoke: tauriInvoke,
  begin(init: Partial<JobState>): void { cancelRequested = false; state = { ...IDLE, startedAt: performance.now(), ...init }; listeners.forEach(l => l()); },
  set,
  isCancelled: (): boolean => cancelRequested,
  tick,
};
