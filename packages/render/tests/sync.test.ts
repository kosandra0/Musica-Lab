import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FrameRenderer, MusicalTimeline, renderAudio, type NoteEvent } from '@musica-lab/core';
import { renderVideo, probe, decodeAudio, videoOnsets, audioOnsets, syncReport } from '../src';

const OUT = join(process.cwd(), 'tests', 'output');
mkdirSync(OUT, { recursive: true });
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');

/** Isolated notes `gap` seconds apart (at tick resolution of the given timeline). */
function isolated(tl: MusicalTimeline, count: number, gapSec: number, durSec: number): NoteEvent[] {
  const pitches = [36, 48, 60, 61, 72, 84, 96, 103];
  return Array.from({ length: count }, (_, i) => {
    // irregular sub-frame offsets so onsets do NOT sit on frame boundaries (exercises quantisation error)
    const t0 = 0.5123 + i * gapSec + ((i * 37) % 11) * 0.0031;
    const s = Math.round(tl.secondsToTicks(t0));
    const e = Math.round(tl.secondsToTicks(t0 + durSec));
    return { id: 'n' + i, channel: 0, pitch: pitches[i % pitches.length]!, velocity: 70 + (i % 5) * 10, releaseVelocity: 0, startTick: s, durationTicks: e - s };
  });
}

async function renderAndMeasure(name: string, tl: MusicalTimeline, notes: NoteEvent[], w: number, h: number, fps: number, cc64: { tick: number; value: number }[] = []) {
  const outPath = join(OUT, name + '.mp4');
  const r = await renderVideo({ notes, timeline: tl, cc64, width: w, height: h, fps, outPath, crf: 20 });
  const info = probe(outPath);
  const sr = 48000;
  const pcm = decodeAudio(outPath, sr);
  const expectedSec = notes.map(n => tl.ticksToSeconds(n.startTick));
  const a = audioOnsets(pcm, sr, expectedSec);
  const v = await videoOnsets(outPath, w, h, notes, expectedSec.map(t => Math.round(t * fps)));
  return { r, info, rep: syncReport(a, v, fps, sr), a, v, expectedSec, sr, fps };
}

describe('deterministic render + FFprobe validation', () => {
  for (const fps of [30, 60, 90]) {
    it(`${fps} FPS: duration, frame count, start alignment and onset sync (with tempo change)`, async () => {
      const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }, { tick: 3840, uspq: 400000 }]);
      const notes = isolated(tl, 8, 1.0, 0.4);
      const m = await renderAndMeasure(`sync-${fps}`, tl, notes, 640, 360, fps);
      const { info, r, rep } = m;
      expect(info.videoFrames).toBe(r.plan.frameCount);
      expect(Math.abs(info.videoDuration - r.plan.frameCount / fps)).toBeLessThan(1e-3);
      expect(Math.abs(info.audioStart)).toBeLessThan(0.002);
      expect(Math.abs(info.videoStart)).toBeLessThan(0.002);
      expect(Math.abs(info.audioDuration - r.plan.durationSec)).toBeLessThan(1 / fps + 0.03); // within one frame + AAC padding
      expect(info.audioSampleRate).toBe(48000);
      expect(rep.count).toBe(notes.length); // every note found in both audio and video
      expect(rep.medianMs).toBeLessThan(10 + 500 / fps / 2); // one-frame quantisation bound
      expect(rep.maxMs).toBeLessThan(1000 / fps / 2 + 3);
      // end alignment: stream ends agree within one frame + tail padding
      expect(Math.abs(info.videoDuration - info.audioDuration)).toBeLessThan(1 / fps + 0.03);
      console.log(`[sync ${fps}fps]`, JSON.stringify({ frames: info.videoFrames, plan: r.plan.frameCount, vDur: info.videoDuration, aDur: info.audioDuration, vStart: info.videoStart, aStart: info.audioStart, medianMs: +rep.medianMs.toFixed(2), maxMs: +rep.maxMs.toFixed(2) }));
    }, 120000);
  }

  it('is repeatable: identical plan, WAV bytes and frame count on repeat', async () => {
    const tl = new MusicalTimeline(480);
    const notes = isolated(tl, 4, 1, 0.5);
    const a = await renderVideo({ notes, timeline: tl, cc64: [], width: 426, height: 240, fps: 30, outPath: join(OUT, 'rep-a.mp4') });
    const b = await renderVideo({ notes, timeline: tl, cc64: [], width: 426, height: 240, fps: 30, outPath: join(OUT, 'rep-b.mp4') });
    expect(a.plan).toEqual(b.plan);
    expect(sha(a.wavPath)).toBe(sha(b.wavPath));
    expect(probe(a.outPath).videoFrames).toBe(probe(b.outPath).videoFrames);
    console.log('[repeat] wav sha256', sha(a.wavPath));
  }, 120000);

  it('no cumulative drift over a 10 minute render (30 FPS, 240p, non-trivial tempo)', async () => {
    const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 451128 }, { tick: 200000, uspq: 523810 }]);
    const notes = isolated(tl, 295, 2.0, 0.3); // ~590 s of music
    const m = await renderAndMeasure('drift-600', tl, notes, 426, 240, 30);
    expect(m.info.videoDuration).toBeGreaterThan(585);
    expect(m.info.videoFrames).toBe(m.r.plan.frameCount);
    const first = m.rep.perNoteMs.slice(0, 20).filter(x => !Number.isNaN(x));
    const last = m.rep.perNoteMs.slice(-20).filter(x => !Number.isNaN(x));
    expect(m.rep.count).toBe(notes.length);
    const avg = (x: number[]) => x.reduce((s, y) => s + y, 0) / x.length;
    expect(Math.abs(avg(last) - avg(first))).toBeLessThan(8); // quantisation noise only; drift would be tens of ms
    expect(m.rep.maxMs).toBeLessThan(20);
    console.log('[drift]', JSON.stringify({ frames: m.info.videoFrames, vDur: m.info.videoDuration, aDur: m.info.audioDuration, avgFirstMs: +avg(first).toFixed(2), avgLastMs: +avg(last).toFixed(2), maxMs: +m.rep.maxMs.toFixed(2) }));
  }, 590000);
});

describe('sustain: CC64 respected by audio, visual mode independent', () => {
  const tl = new MusicalTimeline(480);
  const note: NoteEvent = { id: 's', channel: 0, pitch: 60, velocity: 100, releaseVelocity: 0, startTick: 480, durationTicks: 240 };
  const cc = [{ tick: 400, value: 127 }, { tick: 2400, value: 0 }];
  it('audio rings through the pedal when respecting CC64, and stops when ignored', () => {
    const rs = (pedal: 'respect' | 'ignore') => renderAudio([note], tl, { sampleRate: 48000, tailSec: 0.5, pedal, cc64: cc });
    const a = rs('respect'); const b = rs('ignore');
    const at = Math.round(tl.ticksToSeconds(1500) * 48000); // well after note-off, inside pedal
    let ea = 0, eb = 0;
    for (let i = at; i < at + 4800; i++) { ea += Math.abs(a.samples[i] ?? 0); eb += Math.abs(b.samples[i] ?? 0); }
    expect(ea).toBeGreaterThan(eb * 10 + 1e-6);
  });
  it('visual sustain mode changes only visuals: key up at note-off when visual pedal is off', () => {
    const mk = (visualSustain: 'cc64' | 'off') => new FrameRenderer(tl, [note], { width: 640, height: 360, fps: 30, lookaheadSec: 2, visualSustain, cc64: cc });
    const f = Math.round(tl.ticksToSeconds(1500) * 30);
    expect(mk('off').activeKeys(f).size).toBe(0);
    expect(mk('cc64').activeKeys(f).size).toBe(1);
    expect(mk('off').pedalDown(f)).toBe(false);
    expect(mk('cc64').pedalDown(f)).toBe(true);
  });
});
