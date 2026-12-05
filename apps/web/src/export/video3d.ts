import { buildOverlay, type Overlay } from '../state/branding';
import type { MidiEvent, MusicalTimeline, NoteEvent } from '@musica-lab/core';
import { sendExportAudio } from './audioSend';
import {
  DEFAULT_SETTINGS, VisualizerView, customTheme, planExport2D, themeById, type CameraMotion, type CameraPreset, type Quality, type ShadowQuality, type VizSettings, type HandsConfig, type ScoreStrip, compositeOverlay } from '@musica-lab/visualizer';
import { jobShared, type EncoderSpeed } from './video2d';
import { FrameSender, type BeginResult } from './frameSender';
import type { ExportFps } from './formats';
import { view3dParams, type View3DParamsInput } from '../state/view3d';
import { pitchName, rangeKeyCount } from '@musica-lab/visualizer';

/**
 * Desktop video export of the 3D Perspective visualizer (actual Three.js scene).
 * The webview draws each frame with the SAME VisualizerView class as the live preview, at t = frame / fps from the integer
 * frame index only (no wall-clock time), reads the pixels back into one reusable buffer and streams them to ffmpeg.
 * Audio comes from the same timeline. The 2D exporter (video2d.ts) is not used or changed by this path.
 */
export interface Export3DSnapshot {
  notes: readonly NoteEvent[];
  timeline: MusicalTimeline;
  cc64: { tick: number; value: number }[];
  /** mixer and fine tuning, frozen with the notes (the same as live playback) */
  effects?: import('@musica-lab/instruments').EffectSettings; fineTuneCents?: number; volume?: number;
  /** optional performer name / logo (off by default); drawn by the same function as the preview */
  branding?: import('@musica-lab/visualizer').BrandingSettings; logo?: string | null;
  /** every non-note performance event and the instrument choices, frozen with the notes */
  controllers: MidiEvent[]; channelInstruments: Record<number, string>; defaultInstrument: string;
  /** Frozen copy of the shared visualizer settings (fall speed, sustain mode, velocity display, note width). */
  shared: Pick<VizSettings, 'lookaheadSec' | 'visualSustain' | 'simulatedPedalSec' | 'velocityMode' | 'noteWidth' | 'handSplit' | 'handColors' | 'leftColor' | 'rightColor'>;
  themeId: string; customAccent: string;
  camera: CameraPreset; fov: number; cameraMotion: CameraMotion; showKeyboard: boolean; camHeight?: number; camDistance?: number; lightLevel?: number; glossyKeys?: boolean;
  /** Score + keyboard: the scrolling score (built from the frozen notes) and its layout */
  score?: { strip: ScoreStrip | null; split: number; opacity: number; staffHighlight: boolean; scoreOnly: boolean };
  /** 3D hands (frozen copy of the settings); the hands move from the same notes as the picture */
  hands: HandsConfig;
  /** keyboard size, piano/note/lighting style and sideways camera angle (frozen copies; see state/view3d.ts) */
  keyboard?: View3DParamsInput['keyboard']; keyLow?: number; keyHigh?: number; style3d?: View3DParamsInput['style3d']; camAngle?: number;
}
export interface Export3DRequest {
  preset?: EncoderSpeed;
  name: string; width: number; height: number; fps: ExportFps; crf: number; sampleRate: 44100 | 48000; tailSec: number;
  /** 3D rendering cost controls. Export always uses one device pixel per pixel. */
  quality: Quality; shadows: ShadowQuality;
  snapshot: Export3DSnapshot;
}

const gpuHint = 'Try Reduced quality, shadows Off, or a smaller resolution, and close other programs that use the graphics card.';

/** The 3D scene exactly as it is exported (the preview uses it too). */
export function createExportView(canvas: HTMLCanvasElement, snap: Export3DSnapshot, scene: ReturnType<typeof planExport2D>['scene'], o: { width: number; height: number; quality: Quality; shadows: ShadowQuality }): VisualizerView {
  const theme = snap.themeId === 'custom' ? customTheme(themeById('classical'), snap.customAccent) : themeById(snap.themeId);
  // the same settings-to-view mapping as the live Visualizer page (state/view3d.ts); never interactive: frames depend only on time
  const p = view3dParams(snap);
  const view = new VisualizerView(canvas, { quality: o.quality, theme, camera: snap.camera, fov: snap.fov, cameraAdjust: p.cameraAdjust, look: { light: snap.lightLevel ?? 1, glossy: !!snap.glossyKeys }, pixelRatio: 1, shadows: o.shadows, cameraMotion: snap.cameraMotion, hands: p.hands, range: p.range, style: p.style, interactive: false, ...(snap.score ? { score: { strip: snap.score.strip, layout: { split: snap.score.split, opacity: snap.score.opacity, staffHighlight: snap.score.staffHighlight, scoreOnly: snap.score.scoreOnly } } } : {}) });
  view.resize(o.width, o.height);
  view.setSettings({ ...DEFAULTS_FOR_3D, ...snap.shared });
  view.setKeyboardVisible(snap.showKeyboard);
  view.setScene(scene);
  return view;
}

export async function startExport3D(req: Export3DRequest): Promise<void> {
  const invoke = jobShared.invoke();
  if (!invoke) { jobShared.begin({ stage: 'error', message: 'Video export is available in Musica-Lab Desktop.' }); return; }
  const snap = req.snapshot;
  const p3 = view3dParams(snap);
  const { plan, scene, audioEndTick } = planExport2D({ notes: snap.notes, timeline: snap.timeline, cc64: snap.cc64, fps: req.fps, sampleRate: req.sampleRate, tailSec: req.tailSec, audioPedal: 'respect', shared: snap.shared, range: p3.range });
  const theme = snap.themeId === 'custom' ? customTheme(themeById('classical'), snap.customAccent) : themeById(snap.themeId);
  const looks = `3D · ${theme.name} · ${rangeKeyCount(p3.range)} keys (${pitchName(p3.range.low)}–${pitchName(p3.range.high)}) · hands ${p3.hands.enabled ? p3.hands.preset : 'off'} · ${req.width}×${req.height} · ${req.fps} FPS · ${req.quality}${req.shadows !== 'off' ? ` + ${req.shadows} shadows` : ''}`;
  jobShared.begin({ stage: 'preparing', total: plan.frameCount, label: req.name, looks, durationSec: plan.durationSec, samples: plan.sampleCount });

  let view: VisualizerView | null = null;
  let begun = false;
  let sender: FrameSender | null = null;
  let ov: Overlay | null = null;
  try {
    // 1. check the GPU before anything is written, so failures are clear and cost nothing
    const canvas = document.createElement('canvas');
    try {
      view = createExportView(canvas, snap, scene, { width: req.width, height: req.height, quality: req.quality, shadows: req.shadows });
    } catch (e) {
      throw new Error(`The 3D scene could not start (${e instanceof Error ? e.message : String(e)}). ${gpuHint}`);
    }
    // the Blender piano, note bars and hands must be in place: a video never silently uses the simple stand-in shapes
    await view.ready;
    await view.handsReady;
    if (view.assetError) throw new Error(`${view.assetError} The video was not started, so nothing was saved. Check that the app's model files are present (models/piano) and try again.`);
    if (view.usingStandIns) throw new Error('The 3D piano and hand models are not loaded, so the video was not started (it would show simple stand-in shapes). Try again in a moment.');
    const lim = view.gpuLimits;
    if (lim.bufferWidth !== req.width || lim.bufferHeight !== req.height) throw new Error(`This graphics card cannot create a ${req.width}×${req.height} frame (it gave ${lim.bufferWidth}×${lim.bufferHeight}, limit ${lim.maxRenderbuffer}). ${gpuHint}`);
    const frameBytes = req.width * req.height * 4;
    let bufs: Uint8Array[];
    try { bufs = [new Uint8Array(frameBytes), new Uint8Array(frameBytes)]; } // two reusable read-back buffers: one is drawn into while the other is still being sent
    catch { throw new Error(`Not enough memory for a ${(frameBytes / 1048576).toFixed(1)} MB frame buffer (two are needed). ${gpuHint}`); }
    let lost = false;
    view.onContextLost = () => { lost = true; };
    ov = await buildOverlay(snap.branding, snap.logo, req.width, req.height); // only its rectangles are blended into each frame

    // 2. native job + audio
    const begun0 = (await invoke('render_begin', { args: { width: req.width, height: req.height, fps: req.fps, crf: req.crf, sampleRate: req.sampleRate, name: req.name, flip: true, preset: req.preset } })) as BeginResult;
    begun = true;
    sender = new FrameSender(invoke, begun0);
    await jobShared.tick();
    jobShared.set({ stage: 'audio' });
    // Audio: the same composer as live playback (sampled instruments, program changes, sustain, pitch bend ...). Basic-voice-only projects keep the original path.
    await sendExportAudio(invoke, { notes: snap.notes, controllers: snap.controllers, timeline: snap.timeline, channelInstruments: snap.channelInstruments, defaultInstrument: snap.defaultInstrument, sampleRate: req.sampleRate, tailSec: req.tailSec, pedal: 'respect', endTick: audioEndTick, effects: snap.effects, fineTuneCents: snap.fineTuneCents, volume: snap.volume }, plan.sampleCount, () => jobShared.isCancelled()); // streamed in chunks; the audio length is defined by the plan, exactly like the frame count
    if (jobShared.isCancelled()) { await invoke('render_cancel'); begun = false; jobShared.set({ stage: 'cancelled', message: 'Render cancelled. Nothing was saved.' }); return; }

    // 3. frames: t = f / fps exactly
    jobShared.set({ stage: 'frames' });
    let tDraw = 0, tRead = 0, tSend = 0;
    for (let f = 0; f < plan.frameCount; f++) {
      if (jobShared.isCancelled()) { await sender.settle(); await invoke('render_cancel'); begun = false; jobShared.set({ stage: 'cancelled', message: 'Render cancelled. Nothing was saved.' }); return; }
      if (lost || view.contextLost) throw new Error(`The graphics context was lost at frame ${f} (the GPU ran out of memory or the driver reset). ${gpuHint}`);
      const t0 = performance.now();
      view.renderFrame(f, req.fps);
      const t1 = performance.now();
      const buf = bufs[f % 2]!;
      view.readPixelsInto(buf); // bottom-up RGBA; ffmpeg flips it
      if (ov) { await ov.at(f / req.fps, true); for (const l of ov.layers) compositeOverlay(buf, req.width, req.height, l.pixels, l.rect, true); }
      const t2 = performance.now();
      await sender.send(buf); // waits for the previous frame, then sends this one while the next is drawn
      tDraw += t1 - t0; tRead += t2 - t1; tSend += performance.now() - t2;
      if (f % 3 === 0) { jobShared.set({ frame: f + 1, timing: { drawMs: tDraw / (f + 1), readMs: tRead / (f + 1), sendMs: tSend / (f + 1), frames: f + 1, transport: sender.transport } }); await jobShared.tick(); }
    }
    const tFlush = performance.now(); await sender.flush(); tSend += performance.now() - tFlush;
    jobShared.set({ stage: 'finishing', frame: plan.frameCount });
    const done = (await invoke('render_finish', { mode: '3d' })) as { path: string; frames: number; write_ms?: number };
    begun = false;
    if (done.frames !== plan.frameCount) throw new Error(`Frame count mismatch: wrote ${done.frames}, planned ${plan.frameCount}.`);
    jobShared.set({ stage: 'done', path: done.path, frame: plan.frameCount, timing: { drawMs: tDraw / plan.frameCount, readMs: tRead / plan.frameCount, sendMs: tSend / plan.frameCount, nativeWriteMs: done.write_ms !== undefined ? done.write_ms / plan.frameCount : undefined, frames: plan.frameCount, transport: sender.transport } });
  } catch (e) {
    await sender?.settle();
    if (begun) { try { await invoke('render_cancel'); } catch { /* nothing to clean up */ } }
    if (jobShared.isCancelled() || (e instanceof Error && e.message === 'Cancelled')) jobShared.set({ stage: 'cancelled', message: 'Render cancelled. Nothing was saved.' });
    else jobShared.set({ stage: 'error', message: e instanceof Error ? e.message : String(e) });
  } finally {
    ov?.dispose();
    view?.dispose(); // frees geometries, materials, textures, shadow maps and the WebGL context
  }
}

const DEFAULTS_FOR_3D: VizSettings = DEFAULT_SETTINGS;
