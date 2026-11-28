import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import { DEFAULT_2D, FallingNotes2D, THEMES_2D, prepareScene, DEFAULT_SETTINGS, type Viz2DSettings } from '@musica-lab/visualizer';
import { createCanvas } from '@napi-rs/canvas';
import { renderVideo2D, probe, decodeAudio, audioOnsets, pixelSeries, onsetsFromSeries } from '../src';

const OUT = join(process.cwd(), 'tests', 'output');
mkdirSync(OUT, { recursive: true });
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');
const theme = THEMES_2D.find(t => t.id === 'sunset')!;

/** Visible but restrained effects: glow, trails, particles, ripple, impact glow, key glow, bloom. */
const FX: Viz2DSettings = { ...DEFAULT_2D, themeId: 'sunset', glow: 0.5, trails: 0.4, particles: 0.5, ripple: true, bloom: 0.3, impactGlow: true, keyGlow: true, motionBlur: 0.3, ambient: true, labels: 'octaves' };

function isolated(tl: MusicalTimeline, count: number, gapSec: number, durSec: number): NoteEvent[] {
  const pitches = [36, 48, 60, 61, 72, 84, 96, 103];
  return Array.from({ length: count }, (_, i) => {
    const t0 = 0.5123 + i * gapSec + ((i * 37) % 11) * 0.0031; // irregular sub-frame offsets
    const s = Math.round(tl.secondsToTicks(t0)), e = Math.round(tl.secondsToTicks(t0 + durSec));
    return { id: 'n' + i, channel: 0, pitch: pitches[i % pitches.length]!, velocity: 70 + (i % 5) * 10, releaseVelocity: 0, startTick: s, durationTicks: e - s };
  });
}

/** Where the 2D renderer puts each key's probe pixel for this canvas size (same class as the export). */
function probesFor(notes: NoteEvent[], w: number, h: number, s: Viz2DSettings) {
  const c = createCanvas(w, h); const r = new FallingNotes2D(c.getContext('2d') as unknown as CanvasRenderingContext2D);
  r.setSettings(s, { lookaheadSec: DEFAULT_SETTINGS.lookaheadSec }); r.resize(w, h, 1);
  return notes.map(n => r.keyProbe(n.pitch)!);
}

async function renderAndMeasure(name: string, tl: MusicalTimeline, notes: NoteEvent[], w: number, h: number, fps: number, settings: Viz2DSettings, extra: { cc64?: { tick: number; value: number }[]; shared?: Parameters<typeof renderVideo2D>[0]['shared']; audioPedal?: 'respect' | 'ignore' } = {}) {
  const outPath = join(OUT, name + '.mp4');
  const r = await renderVideo2D({ notes, timeline: tl, cc64: extra.cc64 ?? [], width: w, height: h, fps, theme, settings, shared: extra.shared, audioPedal: extra.audioPedal, outPath, crf: 20 });
  const info = probe(outPath);
  const sr = 48000;
  const expectedSec = notes.map(n => tl.ticksToSeconds(n.startTick));
  const a = audioOnsets(decodeAudio(outPath, sr), sr, expectedSec);
  const pts = probesFor(notes, w, h, settings);
  const all = await pixelSeries(outPath, w, h, pts);
  const v = notes.map((_, i) => onsetsFromSeries(all[i]!, [Math.round(expectedSec[i]! * fps)], fps, 0.3)[0]!);
  const delaysMs = a.map((s, i) => (v[i]! < 0 || s < 0 ? Number.NaN : (v[i]! / fps - s / sr) * 1000));
  return { r, info, delaysMs, outPath, fps };
}

describe('2D Classic video export: deterministic, validated with FFprobe', () => {
  for (const fps of [30, 60, 90]) {
    it(`${fps} FPS with effects: duration, frame count, stream starts and key-to-audio sync (tempo change)`, async () => {
      const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }, { tick: 3840, uspq: 400000 }]);
      const notes = isolated(tl, 8, 1.0, 0.4);
      const m = await renderAndMeasure(`sync2d-${fps}`, tl, notes, 640, 360, fps, FX);
      const { info, r } = m;
      expect(info.videoFrames).toBe(r.plan.frameCount);
      expect(Math.abs(info.videoDuration - r.plan.frameCount / fps)).toBeLessThan(1e-3);
      expect(Math.abs(info.videoStart)).toBeLessThan(0.002); expect(Math.abs(info.audioStart)).toBeLessThan(0.002);
      expect(Math.abs(info.audioDuration - r.plan.durationSec)).toBeLessThan(1 / fps + 0.03);
      expect(Math.abs(info.videoDuration - info.audioDuration)).toBeLessThan(1 / fps + 0.03);
      expect(info.audioSampleRate).toBe(48000);
      console.log(`[sync2d ${fps}fps per-note ms]`, m.delaysMs.map(d => +d.toFixed(1)).join(', '), '| pitches', notes.map(n => n.pitch).join(','));
      const ok = m.delaysMs.filter(d => !Number.isNaN(d));
      expect(ok.length).toBe(notes.length);               // every strike found in both video and audio
      const frameMs = 1000 / fps;
      expect(Math.min(...ok)).toBeGreaterThanOrEqual(-1);                     // a key never moves before its audio attack
      expect(Math.max(...ok)).toBeLessThan(frameMs + 20);                      // within one frame + the time to reach 30% of the 40 ms press ramp (about 14 ms)
      const sorted = [...ok].sort((x, y) => x - y); const median = sorted[Math.floor(sorted.length / 2)]!;
      expect(median).toBeLessThan(frameMs / 2 + 22);
      console.log(`[sync2d ${fps}fps]`, JSON.stringify({ frames: info.videoFrames, plan: r.plan.frameCount, vDur: info.videoDuration, aDur: info.audioDuration, vStart: info.videoStart, aStart: info.audioStart, minMs: +Math.min(...ok).toFixed(1), medianMs: +median.toFixed(1), maxMs: +Math.max(...ok).toFixed(1), frameMs: +frameMs.toFixed(1) }));
    }, 180000);
  }

  it('is repeatable: identical plan, WAV bytes, frame count and (here) MP4 bytes for the same project and look', async () => {
    const tl = new MusicalTimeline(480);
    const notes = isolated(tl, 4, 1, 0.5);
    const run = (n: string) => renderVideo2D({ notes, timeline: tl, cc64: [], width: 426, height: 240, fps: 30, theme, settings: FX, outPath: join(OUT, n + '.mp4') });
    const a = await run('rep2d-a'), b = await run('rep2d-b');
    expect(a.plan).toEqual(b.plan);
    expect(sha(a.wavPath)).toBe(sha(b.wavPath));
    expect(probe(a.outPath).videoFrames).toBe(probe(b.outPath).videoFrames);
    console.log('[repeat2d] wav', sha(a.wavPath).slice(0, 16), 'mp4-identical:', sha(a.outPath) === sha(b.outPath));
  }, 180000);

  it('exports the chosen theme and effects: different looks give different videos, same timing', async () => {
    const tl = new MusicalTimeline(480); const notes = isolated(tl, 3, 1, 0.5);
    const mk = (n: string, th: typeof theme, s: Viz2DSettings) => renderVideo2D({ notes, timeline: tl, cc64: [], width: 320, height: 180, fps: 30, theme: th, settings: s, outPath: join(OUT, n + '.mp4') });
    const a = await mk('look-sunset', theme, FX), b = await mk('look-ocean', THEMES_2D.find(t => t.id === 'ocean')!, { ...FX, themeId: 'ocean' }), c = await mk('look-plain', theme, { ...FX, glow: 0, trails: 0, particles: 0, ripple: false, bloom: 0, motionBlur: 0, impactGlow: false, keyGlow: false });
    expect(a.plan.frameCount).toBe(b.plan.frameCount); expect(a.plan.frameCount).toBe(c.plan.frameCount);
    const frameHash = async (p: string) => { const pts = Array.from({ length: 40 }, (_, i) => ({ x: 8 + i * 7, y: 20 + (i % 5) * 25 })); const s = await pixelSeries(p, 320, 180, pts); return createHash('md5').update(JSON.stringify(s)).digest('hex'); };
    const [ha, hb, hc] = [await frameHash(a.outPath), await frameHash(b.outPath), await frameHash(c.outPath)];
    expect(new Set([ha, hb, hc]).size).toBe(3);
  }, 180000);

  it('visual sustain is independent of audio sustain in the exported file', async () => {
    const tl = new MusicalTimeline(480);
    const notes: NoteEvent[] = [{ id: 's', channel: 0, pitch: 60, velocity: 100, releaseVelocity: 0, startTick: 960, durationTicks: 240 }]; // 1.0 s .. 1.25 s
    const cc = [{ tick: 0, value: 127 }, { tick: 3840, value: 0 }];                                                                         // pedal held until 4.0 s
    const mk = (n: string, visual: 'off' | 'cc64', audioPedal: 'respect' | 'ignore') => renderVideo2D({ notes, timeline: tl, cc64: cc, width: 320, height: 180, fps: 30, theme, settings: { ...FX, particles: 0, ripple: false }, shared: { visualSustain: visual }, audioPedal, outPath: join(OUT, n + '.mp4') });
    const vOffAudioOn = await mk('sus-voff-aon', 'off', 'respect'), vOnAudioOn = await mk('sus-von-aon', 'cc64', 'respect'), vOnAudioOff = await mk('sus-von-aoff', 'cc64', 'ignore');
    // audio: same performance sustain regardless of the visual mode
    expect(sha(vOffAudioOn.wavPath)).toBe(sha(vOnAudioOn.wavPath));
    expect(sha(vOnAudioOff.wavPath)).not.toBe(sha(vOnAudioOn.wavPath));
    // video: the visual mode changes the picture (the key is still down at 2.0 s only with the visual pedal)
    const c = createCanvas(320, 180); const rr = new FallingNotes2D(c.getContext('2d') as unknown as CanvasRenderingContext2D);
    rr.setSettings(FX, { lookaheadSec: 2.5 }); rr.resize(320, 180, 1);
    const pt = rr.keyProbe(60)!;
    const [s1, s2] = [await pixelSeries(vOffAudioOn.outPath, 320, 180, [pt]), await pixelSeries(vOnAudioOn.outPath, 320, 180, [pt])];
    const at = Math.round(2.0 * 30);
    const dist = (a: number[], b: number[]) => Math.abs(a[0]! - b[0]!) + Math.abs(a[1]! - b[1]!) + Math.abs(a[2]! - b[2]!);
    const pressed = Math.round(1.12 * 30);                                    // inside the written note: the key is down in both files
    const full = dist(s1[0]![pressed]!, s1[0]![0]!);
    expect(full).toBeGreaterThan(40);
    expect(dist(s1[0]![at]!, s1[0]![0]!)).toBeLessThan(0.4 * full);          // visual sustain off: key already back at rest (a small codec tint may remain)
    expect(dist(s2[0]![at]!, s2[0]![0]!)).toBeGreaterThan(0.5 * full);       // visual sustain on: key still pressed
    expect(vOnAudioOn.plan.frameCount).toBeGreaterThanOrEqual(vOffAudioOn.plan.frameCount);
  }, 240000);

  it('no cumulative drift over a 10 minute render (30 FPS, 240p, effects on, tempo changes)', async () => {
    const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 451128 }, { tick: 200000, uspq: 523810 }]);
    const notes = isolated(tl, 295, 2.0, 0.3);
    const m = await renderAndMeasure('drift2d-600', tl, notes, 426, 240, 30, FX);
    expect(m.info.videoDuration).toBeGreaterThan(585);
    expect(m.info.videoFrames).toBe(m.r.plan.frameCount);
    const good = m.delaysMs.filter(d => !Number.isNaN(d));
    expect(good.length).toBe(notes.length);
    const avg = (x: number[]) => x.reduce((s, y) => s + y, 0) / x.length;
    const first = m.delaysMs.slice(0, 20), last = m.delaysMs.slice(-20);
    expect(Math.abs(avg(last) - avg(first))).toBeLessThan(8);
    expect(Math.max(...good)).toBeLessThan(1000 / 30 + 20);
    // With ambient/particle effects on, a drifting particle can tint a key's probe pixel one frame before the key moves (seen: 1 note of 295;
    // the identical render without effects has no early note and the same press frame). Allow that, but only one frame early and very rarely.
    const early = good.filter(d => d < -1);
    expect(early.length).toBeLessThanOrEqual(Math.ceil(good.length * 0.01));
    expect(Math.min(...good)).toBeGreaterThanOrEqual(-1000 / 30 - 1);
    console.log('[drift2d]', JSON.stringify({ frames: m.info.videoFrames, vDur: m.info.videoDuration, aDur: m.info.audioDuration, avgFirst20Ms: +avg(first).toFixed(2), avgLast20Ms: +avg(last).toFixed(2), maxMs: +Math.max(...good).toFixed(2), earlyOutliers: early.length, minMs: +Math.min(...good).toFixed(2) }));
  }, 2_400_000); // slow by design: ~10 min of drawing + ~5 min of analysis
});

// keep an unused import honest for tooling
void prepareScene;
