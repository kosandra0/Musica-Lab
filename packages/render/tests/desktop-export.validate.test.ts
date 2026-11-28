// Opt-in validation of videos exported by the REAL desktop app (Video Renderer). Skipped unless CASES_FILE is set.
// Procedure: tools/export-validation/README in the header of tauri-run.mjs. Needs VIDEOS, SCRATCH, TEMP and CASES_FILE.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MusicalTimeline, pairNotes, parseMidi } from '@musica-lab/core';
import { DEFAULT_2D, DEFAULT_SETTINGS, FallingNotes2D, planExport2D, prepareScene, type Viz2DSettings } from '@musica-lab/visualizer';
import { createCanvas } from '@napi-rs/canvas';
import { analyzeExport, keyIntervals, pixelSeries } from '../src';

interface Case { name: string; engine: '2d' | '3d'; w: number; h: number; fps: number; probeFile?: string; compareFrames?: boolean }
const ENABLED = !!process.env.CASES_FILE;
const CASES = ENABLED ? (JSON.parse(readFileSync(process.env.CASES_FILE!, 'utf8')) as Case[]) : [];
const VID = join(process.env.VIDEOS ?? '', 'Musica-Lab');

const doc = parseMidi(new Uint8Array(readFileSync(join(process.cwd(), 'tests', 'fixtures', 'export-full.mid'))));
const all = doc.tracks.flatMap(t => t.events);
const tl = new MusicalTimeline(doc.ppq, all.filter(e => e.type === 'tempo').map(e => ({ tick: e.tick, uspq: e.uspq! })));
const notes = doc.tracks.flatMap(t => pairNotes(t.events)).map((n, i) => ({ ...n, id: 'i' + i }));
const cc64 = all.filter(e => e.type === 'cc' && e.a === 64).map(e => ({ tick: e.tick, value: e.b ?? 0 }));
const shared = { ...DEFAULT_SETTINGS, lookaheadSec: 2.5, visualSustain: 'cc64' as const };
const scene = prepareScene(notes, tl, cc64, shared);
const intervals = keyIntervals(scene);
const used = (ENABLED ? JSON.parse(readFileSync(join(process.env.TEMP!, 'export-used-settings.json'), 'utf8')) : { viz2d: {} }) as { viz2d: Viz2DSettings };

describe.skipIf(!ENABLED)('export validation (real desktop files)', () => {
  for (const c of CASES) {
    it(`${c.name}: ${c.engine.toUpperCase()} ${c.w}x${c.h} @ ${c.fps} FPS`, async () => {
      const file = join(VID, c.name + '.mp4');
      const { plan } = planExport2D({ notes, timeline: tl, cc64, fps: c.fps, sampleRate: 48000, tailSec: 1, audioPedal: 'respect', shared });
      let probes: Record<number, { x: number; y: number }>;
      if (c.engine === '3d') probes = JSON.parse(readFileSync(c.probeFile!, 'utf8')).probes;
      else {
        const cv = createCanvas(c.w, c.h); const r = new FallingNotes2D(cv.getContext('2d') as unknown as CanvasRenderingContext2D);
        r.setSettings({ ...DEFAULT_2D, ...used.viz2d }, { lookaheadSec: 2.5 }); r.resize(c.w, c.h, 1);
        probes = Object.fromEntries([...new Set(notes.map(n => n.pitch))].map(p => [p, r.keyProbe(p)!]));
      }
      const a = await analyzeExport({
        file, w: c.w, h: c.h, fps: c.fps, intervals, probes,
        stateChecks: [{ label: 'pedal-held key pressed 1.0 s after its note ended', pitch: 55, sec: 10.25 }, { label: 'overlap: key held between first and second note ends', pitch: 69, sec: 6.75 },
          { label: 'chord C4 pressed', pitch: 60, sec: 4.3 }, { label: 'chord E4 pressed', pitch: 64, sec: 4.3 }, { label: 'chord G4 pressed', pitch: 67, sec: 4.3 }],
        audioOnsetsSec: [0.5, 2.0, 4.0, 5.5, 8.0, 9.0, 12.2],
        rmsWindows: { pedalRing: [10.0, 10.5], afterPedalUp: [11.6, 12.0], controlAfterEnd: [12.8, 13.3] },
      });
      const ms = (x: number[]) => x.map(v => +v.toFixed(1)).join(', ');
      console.log(`[${c.name}]`, JSON.stringify({ frames: a.frames, plan: plan.frameCount, vDur: a.info.videoDuration, aDur: a.info.audioDuration, vStart: a.info.videoStart, aStart: a.info.audioStart, fps: a.info.videoFps }));
      console.log(`[${c.name}] press delays ms (key vs audio clock):`, ms(a.pressDelaysMs));
      console.log(`[${c.name}] audio onset error ms:`, ms(a.audioOnsetMs), '| rms', JSON.stringify(Object.fromEntries(Object.entries(a.rms).map(([k, v]) => [k, +v.toFixed(5)]))));
      console.log(`[${c.name}] held-before-end`, a.heldBeforeEnd.join(','), '| rest-after-end', a.restAfterEnd.join(','), '| states', a.stateAt.map(s => `${s.pressed}`).join(','));

      expect(a.frames).toBe(plan.frameCount);
      expect(a.info.videoFps).toBeCloseTo(c.fps, 6);
      expect(Math.abs(a.info.videoDuration - plan.frameCount / c.fps)).toBeLessThan(1e-3);
      expect(Math.abs(a.info.videoStart)).toBeLessThan(0.002); expect(Math.abs(a.info.audioStart)).toBeLessThan(0.002);
      expect(Math.abs(a.info.audioDuration - plan.durationSec)).toBeLessThan(1 / c.fps + 0.03);
      expect(Math.abs(a.info.videoDuration - a.info.audioDuration)).toBeLessThan(1 / c.fps + 0.03);
      expect(a.pressDelaysMs.every(d => !Number.isNaN(d))).toBe(true);
      expect(Math.min(...a.pressDelaysMs)).toBeGreaterThanOrEqual(-1);
      expect(Math.max(...a.pressDelaysMs)).toBeLessThan(1000 / c.fps + 25);
      expect(a.heldBeforeEnd.every(Boolean)).toBe(true);
      expect(a.restAfterEnd.every(Boolean)).toBe(true);
      expect(a.stateAt.every(s => s.pressed)).toBe(true);
      expect(a.audioOnsetMs.every(d => !Number.isNaN(d) && Math.abs(d) < 25)).toBe(true);
      expect(a.rms.pedalRing!).toBeGreaterThan(0.002);
      expect(a.rms.pedalRing!).toBeGreaterThan(20 * (a.rms.controlAfterEnd! + 1e-6));   // audio rings through the pedal, not without it
      expect(a.rms.afterPedalUp!).toBeLessThan(a.rms.pedalRing! / 4);                    // and stops after the pedal lifts

      if (c.engine === '3d' && c.compareFrames) { // exported frames vs what the preview code draws at the same timestamps
        const pr = JSON.parse(readFileSync(c.probeFile!, 'utf8')) as { samples: { index: number; rgb: number[][] }[] };
        const grid = Array.from({ length: 300 }, (_, i) => ({ x: 6 + (i % 30) * Math.floor((c.w - 12) / 30), y: 6 + Math.floor(i / 30) * Math.floor((c.h - 12) / 10) }));
        const ser = await pixelSeries(file, c.w, c.h, grid);
        let sum = 0, n = 0, worst = 0;
        for (const smp of pr.samples) for (let p = 0; p < grid.length; p++) { const v = ser[p]![smp.index]!, r = smp.rgb[p]!; const d = (Math.abs(v[0]! - r[0]!) + Math.abs(v[1]! - r[1]!) + Math.abs(v[2]! - r[2]!)) / 3; sum += d; n++; worst = Math.max(worst, d); }
        console.log(`[${c.name}] exported vs preview-code pixels:`, JSON.stringify({ frames: pr.samples.map(s => s.index), meanAbsDiff: +(sum / n).toFixed(3), worst: +worst.toFixed(1) }));
        expect(sum / n).toBeLessThan(6);
      }
    }, 600000);
  }
});
