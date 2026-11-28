// Dev-only browser probe (served by `vite` dev; not in the production build).
// Builds the REAL VisualizerView with the same options as the 3D exporter and reports (a) the screen pixel of each key and
// (b) RGB samples of chosen frames, so an exported video can be checked against what the preview code draws.
import { MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import { DEFAULT_SETTINGS, VisualizerView, customTheme, prepareScene, themeById, type CameraMotion, type CameraPreset, type Quality, type ShadowQuality, type VizSettings } from '@musica-lab/visualizer';

interface Input {
  w: number; h: number; quality: Quality; shadows: ShadowQuality; themeId: string; customAccent: string; camera: CameraPreset; fov: number; cameraMotion: CameraMotion; showKeyboard: boolean;
  shared: Partial<VizSettings>; ppq: number; tempos: { tick: number; uspq: number }[]; notes: NoteEvent[]; cc64: { tick: number; value: number }[];
  pitches: number[]; frames: { index: number; fps: number }[]; grid: { x: number; y: number }[];
}

const out = document.getElementById('out')!;
const results: Record<string, unknown> = {};
try {
  const inp = JSON.parse(decodeURIComponent(atob(location.hash.slice(1)))) as Input;
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const theme = inp.themeId === 'custom' ? customTheme(themeById('classical'), inp.customAccent) : themeById(inp.themeId);
  const view = new VisualizerView(canvas, { quality: inp.quality, theme, camera: inp.camera, fov: inp.fov, pixelRatio: 1, shadows: inp.shadows, cameraMotion: inp.cameraMotion });
  view.resize(inp.w, inp.h);
  const shared: VizSettings = { ...DEFAULT_SETTINGS, ...inp.shared };
  const tl = new MusicalTimeline(inp.ppq, inp.tempos);
  view.setSettings(shared); view.setKeyboardVisible(inp.showKeyboard); view.setScene(prepareScene(inp.notes, tl, inp.cc64, shared));
  view.renderAt(0);
  results.limits = view.gpuLimits;
  results.probes = Object.fromEntries(inp.pitches.map(p => [p, view.keyScreenPoint(p)]));
  const buf = new Uint8Array(inp.w * inp.h * 4);
  results.samples = inp.frames.map(fr => {
    view.renderFrame(fr.index, fr.fps); view.readPixelsInto(buf);
    return { index: fr.index, rgb: inp.grid.map(g => { const o = ((inp.h - 1 - g.y) * inp.w + g.x) * 4; return [buf[o]!, buf[o + 1]!, buf[o + 2]!]; }) };
  });
  view.dispose();
  results.ok = true;
} catch (e) { results.ok = false; results.error = String(e instanceof Error ? e.stack : e); }
(window as unknown as { __results: unknown }).__results = results;
out.textContent = results.ok ? 'done' : String(results.error);
