// Opt-in validation of LONG exports (2, 5, 10 minutes) made by the REAL desktop Video Renderer. Skipped unless LONG_CASES is set.
// LONG_CASES = JSON array of { name, engine: '2d' | '3d', minutes: 2 | 5 | 10 | 20 }; the video is VIDEOS\Musica-Lab\<name>.mp4 at 426x240, 30 FPS.
// 3D needs SCRATCH\probe-drift-426x240.json (key pixel positions; the long fixtures use the same 8 pitches).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MusicalTimeline, pairNotes, parseMidi } from '@musica-lab/core';
import { DEFAULT_2D, DEFAULT_SETTINGS, FallingNotes2D, planExport2D, prepareScene, type Viz2DSettings } from '@musica-lab/visualizer';
import { createCanvas } from '@napi-rs/canvas';
import { analyzeExport, keyIntervals } from '../src';

interface Case { name: string; engine: '2d' | '3d'; minutes: 2 | 5 | 10 }
const ENABLED = !!process.env.LONG_CASES;
const CASES = ENABLED ? (JSON.parse(readFileSync(process.env.LONG_CASES!, 'utf8')) as Case[]) : [];
const VID = join(process.env.VIDEOS ?? '', 'Musica-Lab'), S = process.env.SCRATCH ?? '';
const W = 426, H = 240, FPS = 30;
const avg = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
const shared = { ...DEFAULT_SETTINGS, lookaheadSec: 2.5, visualSustain: 'cc64' as const };

describe.skipIf(!ENABLED)('long export validation (real desktop files, 426x240 @ 30 FPS)', () => {
  for (const c of CASES) {
    it(`${c.name}: ${c.engine.toUpperCase()} ${c.minutes}-minute composition`, async () => {
      const doc = parseMidi(new Uint8Array(readFileSync(join(process.cwd(), 'tests', 'fixtures', `export-long-${c.minutes}.mid`))));
      const all = doc.tracks.flatMap(t => t.events);
      const tempos = all.filter(e => e.type === 'tempo').map(e => ({ tick: e.tick, uspq: e.uspq! }));
      const tl = new MusicalTimeline(doc.ppq, tempos);
      const notes = doc.tracks.flatMap(t => pairNotes(t.events)).map((n, i) => ({ ...n, id: 'i' + i }));
      const cc64 = all.filter(e => e.type === 'cc' && e.a === 64).map(e => ({ tick: e.tick, value: e.b ?? 0 }));
      const intervals = keyIntervals(prepareScene(notes, tl, cc64, shared));
      const { plan } = planExport2D({ notes, timeline: tl, cc64, fps: FPS, sampleRate: 48000, tailSec: 1, audioPedal: 'respect', shared });

      let probes: Record<number, { x: number; y: number }>;
      if (c.engine === '3d') probes = JSON.parse(readFileSync(join(S, 'probe-drift-426x240.json'), 'utf8')).probes;
      else {
        const used = JSON.parse(readFileSync(join(process.env.TEMP!, 'export-used-settings.json'), 'utf8')) as { viz2d: Viz2DSettings };
        const cv = createCanvas(W, H); const r = new FallingNotes2D(cv.getContext('2d') as unknown as CanvasRenderingContext2D);
        r.setSettings({ ...DEFAULT_2D, ...used.viz2d }, { lookaheadSec: 2.5 }); r.resize(W, H, 1);
        probes = Object.fromEntries([...new Set(notes.map(n => n.pitch))].map(p => [p, r.keyProbe(p)!]));
      }
      // Audio onsets are only checked for notes with silence around them (chords, overlaps and ringing tails confuse an onset detector).
      const isolated = intervals.filter(iv => intervals.every(o => o === iv || (o.endSec + 0.5 < iv.startSec) || (o.startSec > iv.startSec + 1.0 && o.startSec > iv.endSec)));
      // Key state is asserted only for notes lasting at least 0.15 s (4+ frames at 30 FPS): a 50 ms staccato falls between sampled frames.
      const longIv = intervals.filter(iv => iv.endSec - iv.startSec >= 0.15);
      const a = await analyzeExport({ file: join(VID, c.name + '.mp4'), w: W, h: H, fps: FPS, intervals: longIv, probes, audioOnsetsSec: isolated.map(i => i.startSec) });
      const press = a.pressDelaysMs.filter(d => !Number.isNaN(d)), aud = a.audioOnsetMs;
      const summary = {
        frames: a.frames, plan: plan.frameCount, expectedDurSec: +(plan.frameCount / FPS).toFixed(3), vDur: a.info.videoDuration, aDur: a.info.audioDuration, planAudioSec: +plan.durationSec.toFixed(3),
        vStart: a.info.videoStart, aStart: a.info.audioStart, tempoChanges: tempos.length, keyIntervals: intervals.length, keyStateChecked: longIv.length, shortNotesNotAsserted: intervals.length - longIv.length, isolatedChecked: isolated.length, pedalEvents: cc64.length,
        pressFirst20: +avg(press.slice(0, 20)).toFixed(2), pressLast20: +avg(press.slice(-20)).toFixed(2), pressMin: +Math.min(...press).toFixed(1), pressMax: +Math.max(...press).toFixed(1), pressNaN: a.pressDelaysMs.length - press.length,
        audioFirst10: +avg(aud.slice(0, 10)).toFixed(2), audioLast10: +avg(aud.slice(-10)).toFixed(2), audioMaxAbs: +Math.max(...aud.map(Math.abs)).toFixed(2), audioOutliersOver25ms: aud.filter(d => Math.abs(d) >= 25).length,
        heldBeforeEndFalse: a.heldBeforeEnd.filter(x => !x).length, restAfterEndFalse: a.restAfterEnd.filter(x => !x).length,
      };
      console.log(`[long ${c.name}]`, JSON.stringify(summary));
      const describeIv = (k: number) => { const iv = longIv[k]!; return `pitch ${iv.pitch} start ${iv.startSec.toFixed(3)} len ${(iv.endSec - iv.startSec).toFixed(3)} s (${tl.bpmAt(tl.secondsToTicks(iv.startSec)).toFixed(0)} BPM)`; };
      const idx = (xs: boolean[], want: boolean) => xs.map((v, k) => (v === want ? k : -1)).filter(k => k >= 0);
      if (process.env.LONG_DEBUG) {
        console.log(`[long ${c.name}] press NaN:`, a.pressDelaysMs.map((d, k) => (Number.isNaN(d) ? describeIv(k) : '')).filter(Boolean).slice(0, 6));
        console.log(`[long ${c.name}] held false:`, idx(a.heldBeforeEnd, false).slice(0, 6).map(describeIv));
        console.log(`[long ${c.name}] rest false:`, idx(a.restAfterEnd, false).slice(0, 8).map(describeIv));
      }

      expect(a.frames).toBe(plan.frameCount);                                                       // frame count
      expect(a.info.videoFps).toBeCloseTo(FPS, 6);
      expect(Math.abs(a.info.videoDuration - plan.frameCount / FPS)).toBeLessThan(1e-3);            // video duration
      expect(Math.abs(a.info.audioDuration - plan.durationSec)).toBeLessThan(1 / FPS + 0.03);       // audio duration
      expect(Math.abs(a.info.videoDuration - a.info.audioDuration)).toBeLessThan(1 / FPS + 0.03);
      expect(Math.abs(a.info.videoStart)).toBeLessThan(0.002); expect(Math.abs(a.info.audioStart)).toBeLessThan(0.002); // start alignment
      expect(press.length).toBe(a.pressDelaysMs.length);                                            // every key press found
      expect(Math.min(...press)).toBeGreaterThanOrEqual(-1);                                        // onset accuracy
      expect(Math.max(...press)).toBeLessThan(1000 / FPS + 25);
      expect(Math.abs(avg(press.slice(-20)) - avg(press.slice(0, 20)))).toBeLessThan(8);           // no cumulative video drift
      // Audio onsets are read back from AAC-encoded audio: a hard onset after a quiet gap can show up to one AAC window (about 45 ms) early (pre-echo),
      // which is a codec effect, not a timing error (measured: the same audio before encoding is within 2 ms, and its whole-file alignment with the engine's render is 0 ms, see desktop-export.instrument.validate.test.ts). So: at most 8% of onsets may be off by 25 ms or more, none by 60 ms, and the MEDIAN error of the first and last onsets must agree.
      const bad = aud.filter(d => Number.isNaN(d) || Math.abs(d) >= 25);
      expect(bad.length).toBeLessThanOrEqual(Math.ceil(aud.length * 0.08));
      expect(aud.every(d => !Number.isNaN(d) && Math.abs(d) < 60)).toBe(true);
      const med = (x: number[]) => [...x].sort((a, b) => a - b)[Math.floor(x.length / 2)]!;
      expect(Math.abs(med(aud.slice(-20)) - med(aud.slice(0, 20)))).toBeLessThan(2);                // no cumulative audio drift
      expect(a.heldBeforeEnd.every(Boolean)).toBe(true);                                            // key held until release (incl. pedal-extended)
      expect(a.restAfterEnd.every(Boolean)).toBe(true);                                             // key released afterwards
    }, 1_800_000);
  }
});
