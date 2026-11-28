// Dev-only browser test harness (served by `vite` dev; not part of the production build input).
// Exercises the REAL Three.js view in a real browser: determinism, key/note sync, long-timestamp drift, disposal.
import { MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import { DEFAULT_SETTINGS, VisualizerView, prepareScene, themeById, type VizSettings } from '@musica-lab/visualizer';

const out = document.getElementById('out')!;
const canvas = document.getElementById('c') as HTMLCanvasElement;
const results: Record<string, unknown> = {};
const N = (id: string, pitch: number, startTick: number, durationTicks: number, velocity = 90): NoteEvent => ({ id, channel: 0, pitch, velocity, releaseVelocity: 0, startTick, durationTicks });
const settings: VizSettings = { ...DEFAULT_SETTINGS, visualSustain: 'off' };

function hash(a: Uint8Array): string { let h = 2166136261 >>> 0; for (let i = 0; i < a.length; i += 7) h = Math.imul(h ^ a[i]!, 16777619) >>> 0; return h.toString(16); }

try {
  // ---- 1. determinism ----
  const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }]);
  const notes = [N('a', 60, 960, 480), N('b', 64, 960, 480), N('c', 72, 1920, 240)];
  const view = new VisualizerView(canvas, { quality: 'reduced', theme: themeById('classical') });
  view.resize(640, 360);
  view.setSettings(settings); view.setScene(prepareScene(notes, tl, [], settings));
  view.renderAt(1.2); const h1 = hash(view.readPixelsRGBA());
  view.renderAt(0.3); view.renderAt(5);                // visit other times first (no hidden state)
  view.renderAt(1.2); const h2 = hash(view.readPixelsRGBA());
  view.renderFrame(36, 30); const h3 = hash(view.readPixelsRGBA()); // frame 36 @30fps = 1.2 s
  results.determinism = { sameTimeSamePixels: h1 === h2, renderFrameEqualsRenderAt: h1 === h3, hashes: [h1, h2, h3] };

  // ---- 2. key press vs note onset, per fps, at the START and END of a 10-minute scene ----
  const tl10 = new MusicalTimeline(480, [{ tick: 0, uspq: 451128 }, { tick: 200000, uspq: 523810 }]);
  const long: NoteEvent[] = [];
  for (let i = 0; i < 295; i++) long.push(N('n' + i, 40 + ((i * 7) % 45), Math.round(tl10.secondsToTicks(1.3 + i * 2 + ((i * 37) % 11) * 0.0031)), 300));
  const scene10 = prepareScene(long, tl10, [], settings);
  view.setScene(scene10);
  const px = (data: Uint8Array, x: number, y: number) => { const o = ((canvas.height - 1 - y) * canvas.width + x) * 4; return [data[o]!, data[o + 1]!, data[o + 2]!]; };
  const dist = (p: number[], q: number[]) => Math.abs(p[0]! - q[0]!) + Math.abs(p[1]! - q[1]!) + Math.abs(p[2]! - q[2]!);
  const perFps: Record<string, unknown> = {};
  for (const fps of [30, 60, 90]) {
    const delays: number[] = [];
    const sample = [...long.slice(0, 6), ...long.slice(-6)];
    for (const n of sample) {
      const onset = scene10.notes.find(p => p.note.id === n.id)!.startSec;
      const onsetFrame = Math.round(onset * fps);
      view.renderAt(0);
      const pt = view.keyScreenPoint(n.pitch);
      view.renderFrame(onsetFrame - 8, fps); const rest = px(view.readPixelsRGBA(), pt.x, pt.y);
      view.renderFrame(onsetFrame + Math.max(4, Math.round(0.1 * fps)), fps); const down = px(view.readPixelsRGBA(), pt.x, pt.y);
      const full = dist(rest, down);
      let found = -1;
      // first frame whose key pixel has visibly started to change (>= 10% of the rest -> pressed colour distance)
      for (let f = onsetFrame - 6; f <= onsetFrame + 12; f++) {
        view.renderFrame(f, fps);
        if (dist(px(view.readPixelsRGBA(), pt.x, pt.y), rest) >= Math.max(6, 0.1 * full)) { found = f; break; }
      }
      delays.push(found < 0 || full < 30 ? NaN : (found / fps - onset) * 1000);
    }
    const ok = delays.filter(d => !Number.isNaN(d));
    const avg = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
    perFps[fps] = { found: ok.length, of: sample.length, minMs: Math.min(...ok).toFixed(1), maxMs: Math.max(...ok).toFixed(1), firstSixAvgMs: avg(delays.slice(0, 6)).toFixed(1), lastSixAvgMs: avg(delays.slice(-6)).toFixed(1), frameMs: (1000 / fps).toFixed(1) };
  }
  results.keyOnsetVsNote = perFps;

  // ---- 3. huge timestamp determinism ----
  const T = scene10.durationSec - 0.2;
  view.renderAt(T); const a = hash(view.readPixelsRGBA()); view.renderAt(1); view.renderAt(T); const b = hash(view.readPixelsRGBA());
  results.lateTimestampDeterministic = a === b;

  // ---- 4. visibility of notes in the window (stats) ----
  const st = view.renderAt(long[100] ? scene10.notes[100]!.startSec : 1);
  results.stats = st;
  results.capacity = view.capacity;
  const counts = view.gpuCounts;
  view.dispose();

  // ---- 4b. camera motion and shadows are pure functions of time too ----
  {
    const c2 = document.createElement('canvas'); c2.width = 320; c2.height = 180; document.body.appendChild(c2);
    const v2 = new VisualizerView(c2, { quality: 'reduced', theme: themeById('classical'), pixelRatio: 1, cameraMotion: 'gentle', shadows: 'low' });
    v2.resize(320, 180); v2.setSettings(settings); v2.setScene(prepareScene(notes, tl, [], settings));
    const px = new Uint8Array(320 * 180 * 4);
    const snap = (t: number) => { v2.renderAt(t); v2.readPixelsInto(px); return hash(px); };
    const a1 = snap(5.5), b1 = snap(0.4), a2 = snap(5.5), c1 = snap(11);
    v2.setCameraMotion('none'); const still = snap(5.5); v2.setCameraMotion('gentle'); const a3 = snap(5.5);
    v2.setShadows('off'); const noShadow = snap(1.2); v2.setShadows('low'); const withShadow = snap(1.2);
    results.motionAndShadows = { sameTimeSamePixels: a1 === a2 && a2 === a3, timeChangesCamera: a1 !== c1 && a1 !== b1, stillDiffersFromDrift: still !== a1, shadowsChangePicture: noShadow !== withShadow, limits: v2.gpuLimits };
    v2.dispose(); c2.remove();
  }

  // ---- 5. disposal: create/dispose many views; browsers warn above ~16 live WebGL contexts ----
  const warnings: string[] = [];
  const origWarn = console.warn; console.warn = (...a: unknown[]) => { warnings.push(String(a[0])); origWarn(...a); };
  for (let i = 0; i < 30; i++) {
    const c = document.createElement('canvas'); c.width = 160; c.height = 90; document.body.appendChild(c);
    const v = new VisualizerView(c, { quality: 'reduced' }); v.resize(160, 90); v.setScene(prepareScene(notes, tl, [], settings)); v.renderAt(1.2); v.dispose(); c.remove();
  }
  console.warn = origWarn;
  results.disposal = { cycles: 30, contextWarnings: warnings.filter(w => /context/i.test(w)).length, gpuCountsWhileLive: counts };
  results.ok = true;
} catch (e) {
  results.ok = false; results.error = String(e instanceof Error ? e.stack : e);
}
(window as unknown as { __results: unknown }).__results = results;
out.textContent = JSON.stringify(results, null, 2);
