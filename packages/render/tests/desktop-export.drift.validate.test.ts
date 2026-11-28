// Opt-in validation of long exports from the REAL desktop app (drift) and of the shadow option. Skipped unless CASES_FILE is set.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MusicalTimeline, pairNotes, parseMidi } from '@musica-lab/core';
import { DEFAULT_2D, DEFAULT_SETTINGS, FallingNotes2D, planExport2D, prepareScene, type Viz2DSettings } from '@musica-lab/visualizer';
import { createCanvas } from '@napi-rs/canvas';
import { analyzeExport, keyIntervals, pixelSeries } from '../src';

const ENABLED = !!process.env.CASES_FILE;
const VID = join(process.env.VIDEOS ?? '', 'Musica-Lab'), S = process.env.SCRATCH ?? '';
const doc = parseMidi(new Uint8Array(readFileSync(join(process.cwd(), 'tests', 'fixtures', 'export-drift.mid'))));
const tl = new MusicalTimeline(doc.ppq, doc.tracks.flatMap(t => t.events).filter(e => e.type === 'tempo').map(e => ({ tick: e.tick, uspq: e.uspq! })));
const notes = doc.tracks.flatMap(t => pairNotes(t.events)).map((n, i) => ({ ...n, id: 'i' + i }));
const shared = { ...DEFAULT_SETTINGS, lookaheadSec: 2.5, visualSustain: 'cc64' as const };
const intervals = keyIntervals(prepareScene(notes, tl, [], shared));
const used = (ENABLED ? JSON.parse(readFileSync(join(process.env.TEMP!, 'export-used-settings.json'), 'utf8')) : { viz2d: {} }) as { viz2d: Viz2DSettings };
const avg = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;

describe.skipIf(!ENABLED)('long export drift (real desktop files, 426x240 @ 30 FPS, ~2 minutes)', () => {
  for (const engine of ['2d', '3d'] as const) {
    it(`${engine.toUpperCase()}: frames, durations, and first-10 vs last-10 note timing`, async () => {
      const file = join(VID, `fxdrift${engine}-240-30.mp4`);
      const { plan } = planExport2D({ notes, timeline: tl, cc64: [], fps: 30, sampleRate: 48000, tailSec: 1, audioPedal: 'respect', shared });
      let probes: Record<number, { x: number; y: number }>;
      if (engine === '3d') probes = JSON.parse(readFileSync(join(S, 'probe-drift-426x240.json'), 'utf8')).probes;
      else { const cv = createCanvas(426, 240); const r = new FallingNotes2D(cv.getContext('2d') as unknown as CanvasRenderingContext2D); r.setSettings({ ...DEFAULT_2D, ...used.viz2d }, { lookaheadSec: 2.5 }); r.resize(426, 240, 1); probes = Object.fromEntries([...new Set(notes.map(n => n.pitch))].map(p => [p, r.keyProbe(p)!])); }
      const a = await analyzeExport({ file, w: 426, h: 240, fps: 30, intervals, probes, audioOnsetsSec: intervals.map(i => i.startSec) });
      const press = a.pressDelaysMs, aud = a.audioOnsetMs;
      console.log(`[drift ${engine}]`, JSON.stringify({ frames: a.frames, plan: plan.frameCount, vDur: a.info.videoDuration, aDur: a.info.audioDuration, vStart: a.info.videoStart, aStart: a.info.audioStart, notes: intervals.length, pressFirst10: +avg(press.slice(0, 10)).toFixed(2), pressLast10: +avg(press.slice(-10)).toFixed(2), audioFirst10: +avg(aud.slice(0, 10)).toFixed(2), audioLast10: +avg(aud.slice(-10)).toFixed(2), pressMin: +Math.min(...press).toFixed(1), pressMax: +Math.max(...press).toFixed(1), audioMaxAbs: +Math.max(...aud.map(Math.abs)).toFixed(2) }));
      expect(a.frames).toBe(plan.frameCount);
      expect(Math.abs(a.info.videoDuration - a.info.audioDuration)).toBeLessThan(1 / 30 + 0.03);
      expect(Math.abs(a.info.videoStart)).toBeLessThan(0.002); expect(Math.abs(a.info.audioStart)).toBeLessThan(0.002);
      expect(press.every(d => !Number.isNaN(d))).toBe(true);
      expect(Math.abs(avg(press.slice(-10)) - avg(press.slice(0, 10)))).toBeLessThan(8);   // no cumulative drift
      expect(Math.abs(avg(aud.slice(-10)) - avg(aud.slice(0, 10)))).toBeLessThan(2);
      expect(Math.min(...press)).toBeGreaterThanOrEqual(-1);
      expect(Math.max(...press)).toBeLessThan(1000 / 30 + 25);
    }, 600000);
  }
});

describe.skipIf(!ENABLED)('shadows', () => {
  it('the shadowed 3D export has the same frames but a different picture', async () => {
    const grid = Array.from({ length: 300 }, (_, i) => ({ x: 6 + (i % 30) * 21, y: 6 + Math.floor(i / 30) * 34 }));
    const [a, b] = [await pixelSeries(join(VID, 'fx3d-360-30.mp4'), 640, 360, grid), await pixelSeries(join(VID, 'fx3d-360-30-shadow.mp4'), 640, 360, grid)];
    expect(a[0]!.length).toBe(b[0]!.length);
    let sum = 0, n = 0; for (let p = 0; p < grid.length; p++) for (let f = 0; f < a[p]!.length; f++) { sum += (Math.abs(a[p]![f]![0]! - b[p]![f]![0]!) + Math.abs(a[p]![f]![1]! - b[p]![f]![1]!) + Math.abs(a[p]![f]![2]! - b[p]![f]![2]!)) / 3; n++; }
    console.log('[shadow vs no shadow] frames', a[0]!.length, 'mean abs pixel diff', (sum / n).toFixed(3));
    expect(sum / n).toBeGreaterThan(0.05);
  }, 300000);
});
