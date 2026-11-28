// Dev-only: renders every 3D theme with the REAL Three.js view and reports pixel statistics, distinctness and frame time. Not part of the build.
import { MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import { DEFAULT_SETTINGS, THEMES, VisualizerView, prepareScene, type Quality, type VizSettings } from '@musica-lab/visualizer';

const out = document.getElementById('out')!;
const settings: VizSettings = { ...DEFAULT_SETTINGS, visualSustain: 'cc64' };
const N = (id: string, pitch: number, startTick: number, durationTicks: number, velocity = 90): NoteEvent => ({ id, channel: 0, pitch, velocity, releaseVelocity: 0, startTick, durationTicks });
const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }]);
const notes: NoteEvent[] = [];
const chord = [[48, 55, 64], [50, 57, 65], [52, 59, 67], [53, 60, 69]];
chord.forEach((c, i) => c.forEach((p, k) => notes.push(N(`c${i}${k}`, p, i * 960, 880, 60 + k * 20))));
for (let i = 0; i < 28; i++) notes.push(N('m' + i, 60 + ((i * 5) % 24), 240 + i * 240, 200, 50 + (i % 6) * 14));
const cc = [{ tick: 0, value: 127 }, { tick: 1900, value: 0 }];
const scene = prepareScene(notes, tl, cc, settings);
const hash = (a: Uint8Array) => { let h = 2166136261 >>> 0; for (let i = 0; i < a.length; i += 5) h = Math.imul(h ^ a[i]!, 16777619) >>> 0; return h.toString(16); };

const results: Record<string, unknown>[] = [];
const shots: Record<string, string> = {};
function toDataUrl(px: Uint8Array, w: number, h: number): string {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d')!; const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = ((h - 1 - y) * w + x) * 4, d = (y * w + x) * 4; img.data[d] = px[s]!; img.data[d + 1] = px[s + 1]!; img.data[d + 2] = px[s + 2]!; img.data[d + 3] = 255; }
  g.putImageData(img, 0, 0); return c.toDataURL('image/png');
}
let renderer = '';
try {
  for (const quality of ['reduced', 'balanced'] as Quality[]) {
    for (const t of THEMES) {
      const cv = document.createElement('canvas'); cv.width = 960; cv.height = 540; document.body.appendChild(cv);
      const view = new VisualizerView(cv, { quality, theme: t, pixelRatio: 1 });
      view.resize(960, 540); view.setSettings(settings); view.setScene(scene);
      if (!renderer) { const gl = view.gpuLimits; renderer = JSON.stringify(gl); }
      view.renderAt(1.45);
      const px = view.readPixelsRGBA();
      let r = 0, g = 0, b = 0, n = 0, lo = 255, hi = 0;
      for (let i = 0; i < px.length; i += 4 * 9) { r += px[i]!; g += px[i + 1]!; b += px[i + 2]!; n++; const l = (px[i]! + px[i + 1]! + px[i + 2]!) / 3; if (l < lo) lo = l; if (l > hi) hi = l; }
      const t0 = performance.now(); const K = 24;
      for (let f = 0; f < K; f++) { view.renderAt(1.0 + f * 0.04); view.readPixelsRGBA(); }
      const ms = (performance.now() - t0) / K;
      results.push({ theme: t.id, quality, hash: hash(px), meanRGB: [Math.round(r / n), Math.round(g / n), Math.round(b / n)], minL: Math.round(lo), maxL: Math.round(hi), msPerFrame: +ms.toFixed(1) });
      if (quality === 'balanced') shots[t.id] = toDataUrl(px, 960, 540);
      view.dispose(); cv.remove();
    }
  }
  (window as unknown as { __results: unknown }).__results = { results, shots, gpuLimits: renderer, unmaskedRenderer: (() => { const gl = document.createElement('canvas').getContext('webgl2')!; const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'n/a'; })() };
  out.textContent = 'done';
} catch (e) { (window as unknown as { __results: unknown }).__results = { error: String(e), results }; out.textContent = 'ERROR ' + String(e); }
