// Dev-only: renders the 3D hands with the REAL Three.js view for each look, checks that they are visible, distinct and cheap, and that GPU objects are released.
import { MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import { DEFAULT_HANDS, DEFAULT_SETTINGS, HAND_PRESETS, THEMES, VisualizerView, prepareScene, type CameraPreset, type Quality, type VizSettings } from '@musica-lab/visualizer';

const out = document.getElementById('out')!;
const settings: VizSettings = { ...DEFAULT_SETTINGS, visualSustain: 'off' };
const N = (id: string, pitch: number, startTick: number, durationTicks: number, velocity = 90): NoteEvent => ({ id, channel: 0, pitch, velocity, releaseVelocity: 0, startTick, durationTicks });
const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }]);
const notes: NoteEvent[] = [];
// left hand: chords; right hand: a melody with a chord and a black key, then a leap
[[48, 55, 64], [50, 57, 65], [52, 59, 67], [43, 50, 59]].forEach((c, i) => c.forEach((p, k) => notes.push(N(`l${i}${k}`, p, i * 960, 900, 55 + k * 15))));
[64, 66, 68, 69, 71, 73, 76, 72, 79, 84].forEach((p, i) => notes.push(N('r' + i, 60 + (p - 60), 240 + i * 360, 330, 50 + (i % 5) * 16)));
notes.push(N('rc0', 72, 2880, 800), N('rc1', 76, 2880, 800), N('rc2', 79, 2880, 800));
const scene = prepareScene(notes, tl, [], settings);
const hash = (a: Uint8Array) => { let h = 2166136261 >>> 0; for (let i = 0; i < a.length; i += 5) h = Math.imul(h ^ a[i]!, 16777619) >>> 0; return h.toString(16); };
function toDataUrl(px: Uint8Array, w: number, h: number): string {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d')!; const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = ((h - 1 - y) * w + x) * 4, d = (y * w + x) * 4; img.data[d] = px[s]!; img.data[d + 1] = px[s + 1]!; img.data[d + 2] = px[s + 2]!; img.data[d + 3] = 255; }
  g.putImageData(img, 0, 0); return c.toDataURL('image/png');
}
const diff = (a: Uint8Array, b: Uint8Array): number => { let n = 0; for (let i = 0; i < a.length; i += 4 * 3) if (Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!) > 24) n++; return n; };

const results: Record<string, unknown>[] = []; const shots: Record<string, string> = {};
try {
  const mk = (quality: Quality, cam: CameraPreset) => { const cv = document.createElement('canvas'); cv.width = 960; cv.height = 540; document.body.appendChild(cv); const v = new VisualizerView(cv, { quality, theme: THEMES.find(t => t.id === 'concert-hall') ?? THEMES[0]!, pixelRatio: 1, camera: cam, shadows: quality === 'reduced' ? 'off' : 'low' }); v.resize(960, 540); v.setSettings(settings); v.setScene(scene); const d = v.dispose.bind(v); v.dispose = () => { d(); cv.remove(); }; return v; };
  const before = { geometries: 0, textures: 0 };
  for (const quality of ['reduced', 'balanced'] as Quality[]) {
    for (const cam of ['classic', 'angled'] as CameraPreset[]) {
      const view = mk(quality, cam);
      if (quality === 'reduced' && cam === 'classic') Object.assign(before, view.gpuCounts);
      const T = [0.2, 0.62, 1.2, 2.3, 3.0, 3.3, 4.05];
      view.setHands({ ...DEFAULT_HANDS, enabled: false });
      const off: Record<number, Uint8Array> = {}; for (const t of T) { view.renderAt(t); off[t] = view.readPixelsRGBA(); }
      for (const p of HAND_PRESETS) {
        view.setHands({ ...DEFAULT_HANDS, enabled: true, preset: p.id });
        const hashes: string[] = [], changed: number[] = [];
        for (const t of T) {
          view.renderAt(t); const px = view.readPixelsRGBA(); hashes.push(hash(px)); changed.push(diff(px, off[t]!));
          if (cam === 'classic' || cam === 'angled') shots[`${quality}-${cam}-${p.id}-${t}`] = quality === 'balanced' ? toDataUrl(px, 960, 540) : '';
        }
        const t0 = performance.now(), K = 20; for (let f = 0; f < K; f++) { view.renderAt(1.0 + f * 0.04); view.readPixelsRGBA(); } const ms = (performance.now() - t0) / K;
        results.push({ quality, cam, preset: p.id, hashes, changedPixels: changed, msPerFrame: +ms.toFixed(1) });
      }
      // frame-order independence: the same time gives the same picture, whichever frames came before
      view.setHands({ ...DEFAULT_HANDS, enabled: true, preset: 'natural' });
      view.renderAt(1.2); const a = hash(view.readPixelsRGBA()); view.renderAt(3.3); view.renderAt(0.2); view.renderAt(1.2); const b = hash(view.readPixelsRGBA());
      results.push({ quality, cam, preset: 'order-independence', same: a === b });
      // switching hands off releases their GPU objects
      view.setHands({ ...DEFAULT_HANDS, enabled: true }); const withHands = view.gpuCounts.geometries; view.setHands({ ...DEFAULT_HANDS, enabled: false }); const without = view.gpuCounts.geometries;
      results.push({ quality, cam, preset: 'gpu-release', withHands, without });
      view.dispose();
    }
  }
  // many create/dispose cycles must not leak
  const counts: number[] = [];
  for (let i = 0; i < 6; i++) { const v = mk('balanced', 'classic'); v.setHands({ ...DEFAULT_HANDS, enabled: true }); v.renderAt(1.2); counts.push(v.gpuCounts.geometries); v.dispose(); }
  results.push({ preset: 'create-dispose-cycles', geometryCountsPerCycle: counts });
  (window as unknown as { __results: unknown }).__results = { results, shots, unmaskedRenderer: (() => { const gl = document.createElement('canvas').getContext('webgl2')!; const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? String(gl.getParameter(e.UNMASKED_RENDERER_WEBGL)) : 'unknown'; })() };
  out.textContent = 'done';
} catch (e) { (window as unknown as { __results: unknown }).__results = { error: String(e) + ' ' + ((e as Error).stack ?? '').slice(0, 400), results }; out.textContent = 'ERROR ' + String(e); }
