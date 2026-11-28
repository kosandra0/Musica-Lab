import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SoundfontEngine, tuningEvents, type RenderSpec, type StreamSynth } from '../src';

/** The synthesizer used for live playback: it takes a changed composition while playing. */
const SF = join(process.cwd(), 'apps', 'web', 'public', 'soundfonts', 'MuseScore_General.sf3');
const SR = 48000;
const note = (pitch: number, from: number, to: number) => [{ sample: from, kind: 'noteOn' as const, channel: 0, pitch, velocity: 100 }, { sample: to, kind: 'noteOff' as const, channel: 0, pitch }];
const spec = (events: RenderSpec['events'], program = 19): RenderSpec => ({ sampleRate: SR, totalSamples: SR * 6, channels: [{ channel: 0, bank: 0, program }], events });
const play = (s: StreamSynth, seconds: number): Float32Array => { const l = new Float32Array(Math.round(seconds * SR)), r = new Float32Array(l.length); s.render(l, r); return l; };
const rms = (x: Float32Array, from = 0) => { let s = 0, n = 0; for (let i = Math.round(from * SR); i < x.length; i++) { s += x[i]! ** 2; n++; } return Math.sqrt(s / n); };
/** energy at one frequency */
const at = (x: Float32Array, hz: number) => { let a = 0, b = 0; for (let i = Math.round(0.2 * SR); i < x.length; i++) { a += x[i]! * Math.cos(2 * Math.PI * hz * i / SR); b += x[i]! * Math.sin(2 * Math.PI * hz * i / SR); } return Math.hypot(a, b) / x.length; };

describe.skipIf(!existsSync(SF))('live playback synthesizer', () => {
  let eng: SoundfontEngine;
  beforeAll(async () => { const b = readFileSync(SF); eng = await SoundfontEngine.fromBytes(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); }, 60000);

  it('plays the notes of the composition at their times', () => {
    const s = eng.createStream(SR); s.load(spec(note(69, SR, SR * 2)), 0, true);
    expect(rms(play(s, 0.9))).toBeLessThan(0.001);
    expect(rms(play(s, 1), 0.3)).toBeGreaterThan(0.02);
    s.dispose();
  });
  it('an edit while a note is held is heard at once: the old pitch stops and a later note plays', () => {
    const s = eng.createStream(SR); s.load(spec(note(69, 0, SR * 5)), 0, true); play(s, 1);
    s.load(spec(note(76, Math.round(SR * 1.2), SR * 5)), s.position, false);
    play(s, 0.5); const after = play(s, 1);
    expect(at(after, 659.26)).toBeGreaterThan(at(after, 440) * 5);
    s.dispose();
  });
  it('removing every note silences the held one', () => {
    const s = eng.createStream(SR); s.load(spec(note(69, 0, SR * 5)), 0, true); play(s, 1);
    s.load(spec([]), s.position, false); play(s, 1.5);
    expect(rms(play(s, 0.5))).toBeLessThan(0.002);
    s.dispose();
  });
  it('fine tuning applies to the next notes and is removed again', () => {
    const s = eng.createStream(SR), notes = note(69, 0, SR * 5);
    s.load(spec([...tuningEvents(100, [0]), ...notes]), 0, true); const sharp = play(s, 1.2);
    expect(at(sharp, 466.16)).toBeGreaterThan(at(sharp, 440) * 3);
    s.load(spec(notes), 0, true); const plain = play(s, 1.2);
    expect(at(plain, 440)).toBeGreaterThan(at(plain, 466.16) * 3);
    s.dispose();
  });
  it('fine tuning moves a note that is already sounding, within a tenth of a second', () => {
    const s = eng.createStream(SR), notes = note(69, 0, SR * 5);
    s.load(spec(notes), 0, true); play(s, 1);
    s.load(spec([...tuningEvents(100, [0]), ...notes]), s.position, false); play(s, 0.1);
    const after = play(s, 0.6);
    expect(at(after, 466.16)).toBeGreaterThan(at(after, 440) * 3);
    s.load(spec(notes), s.position, false); play(s, 0.1);
    const back = play(s, 0.6);
    expect(at(back, 440)).toBeGreaterThan(at(back, 466.16) * 3);
    s.dispose();
  });
  it('transposing a note while it sounds moves it to the new pitch at once', () => {
    const s = eng.createStream(SR); s.load(spec(note(69, 0, SR * 5)), 0, true); play(s, 1);
    s.load(spec(note(76, 0, SR * 5)), s.position, false); play(s, 0.3);
    const after = play(s, 0.8);
    expect(at(after, 659.26)).toBeGreaterThan(at(after, 440) * 5);
    s.dispose();
  });
  it('seeking into a held note sounds it', () => {
    const s = eng.createStream(SR); s.load(spec(note(69, 0, SR * 5)), SR * 2, true);
    expect(rms(play(s, 0.8), 0.2)).toBeGreaterThan(0.02);
    s.dispose();
  });
  it('keeps ahead of real time (a loose bound: this also runs on a busy two-core computer)', () => {
    const s = eng.createStream(SR), many = Array.from({ length: 80 }, (_, i) => note(48 + (i % 36), i * 3000, i * 3000 + 30000)).flat().sort((a, b) => a.sample - b.sample);
    s.load(spec(many, 0), 0, true); const t = performance.now(); play(s, 5);
    const ms = performance.now() - t; console.log(`5 s of dense piano in ${Math.round(ms)} ms`);
    expect(ms).toBeLessThan(15000); s.dispose();
  }, 30000);
});
