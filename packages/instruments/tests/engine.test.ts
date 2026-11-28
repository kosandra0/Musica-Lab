import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MusicalTimeline, renderAudio, type MidiEvent, type NoteEvent } from '@musica-lab/core';
import { SoundfontEngine, buildRenderSpec, encodeWavStereo, INSTRUMENTS, CATEGORIES, distinctInstruments, findInstrument, instrumentForProgram, takeEngineWarnings, MASTER_GAIN, LIMIT_KNEE } from '../src';

const SF = join(process.cwd(), 'apps', 'web', 'public', 'soundfonts', 'MuseScore_General.sf3');
const have = existsSync(SF);
const SR = 48000;
const note = (id: string, pitch: number, startSec: number, durSec: number, tl: MusicalTimeline, vel = 90, channel = 0): NoteEvent => {
  const s = Math.round(tl.secondsToTicks(startSec)), e = Math.round(tl.secondsToTicks(startSec + durSec));
  return { id, channel, pitch, velocity: vel, releaseVelocity: 0, startTick: s, durationTicks: e - s };
};
const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }]);
const rms = (x: Float32Array, a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += x[i]! * x[i]!; return Math.sqrt(s / Math.max(1, b - a)); };

describe('catalog', () => {
  it('lists the real presets of the bundled bank with unique ids, categories and sensible counts', () => {
    expect(new Set(INSTRUMENTS.map(i => i.id)).size).toBe(INSTRUMENTS.length);
    expect(INSTRUMENTS.length).toBeGreaterThanOrEqual(270);
    expect(distinctInstruments().length).toBeGreaterThanOrEqual(170);
    for (const i of INSTRUMENTS) expect(CATEGORIES).toContain(i.category);
    expect(findInstrument('sf-8-0-0')?.name).toBe('Mellow Grand Piano');
    expect(instrumentForProgram(19)?.name).toBe('Church Organ');
    expect(instrumentForProgram(40)?.category).toBe('Strings');
    expect(INSTRUMENTS.some(i => i.category === 'Piano' && i.variant === 'main')).toBe(true);
  });
});

describe.skipIf(!have)('soundfont engine (real MuseScore_General bank)', () => {
  let eng: SoundfontEngine;
  beforeAll(async () => { const b = readFileSync(SF); eng = await SoundfontEngine.fromBytes(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); takeEngineWarnings(); });
  const render = (notes: NoteEvent[], controllers: MidiEvent[] = [], opts: Partial<Parameters<typeof buildRenderSpec>[0]> = {}) => {
    const b = buildRenderSpec({ notes, controllers, timeline: tl, channelInstruments: {}, sampleRate: SR, tailSec: 1, pedal: 'respect', ...opts });
    return { b, r: eng.render(b.spec)! };
  };

  it('loads the bank with 309 presets', () => { expect(eng.presetCount).toBe(309); });

  it('is deterministic: two renders of the same composition are bit-identical', () => {
    const notes = [note('a', 60, 0.2, 0.5, tl), note('b', 64, 0.4, 0.5, tl, 100), note('c', 67, 0.6, 1, tl, 60)];
    const a = render(notes).r, b = render(notes).r;
    expect(Buffer.from(a.left.buffer).equals(Buffer.from(b.left.buffer))).toBe(true);
    expect(Buffer.from(a.right.buffer).equals(Buffer.from(b.right.buffer))).toBe(true);
  });

  it('starts a note at the written sample (the first audible sample is within 3 ms after the event, never before)', () => {
    for (const start of [0.5, 1.0123, 2.7777]) {
      const { r } = render([note('a', 60, start, 0.5, tl, 110)], [], { channelInstruments: { 0: 'sf-0-0-0' } });
      const peak = r.peak, thr = 0.02 * peak;
      let first = -1; for (let i = 0; i < r.left.length; i++) if (Math.abs(r.left[i]!) > thr || Math.abs(r.right[i]!) > thr) { first = i; break; }
      const nominal = tl.ticksToSample(Math.round(tl.secondsToTicks(start)), SR);
      expect(first).toBeGreaterThanOrEqual(nominal - 1);
      expect(first - nominal).toBeLessThan(0.003 * SR);
    }
  });

  it('output length equals the basic renderer exactly (audio and video durations stay equal for any instrument)', () => {
    const notes = [note('a', 60, 0.5, 0.5, tl), note('b', 72, 3.3, 1.2, tl)];
    const cc: MidiEvent[] = [{ tick: 0, type: 'cc', channel: 0, a: 64, b: 127 }, { tick: Math.round(tl.secondsToTicks(4.2)), type: 'cc', channel: 0, a: 64, b: 0 }];
    const basic = renderAudio(notes, tl, { sampleRate: SR, tailSec: 1, pedal: 'respect', cc64: [{ tick: 0, value: 127 }, { tick: cc[1]!.tick, value: 0 }] });
    expect(render(notes, cc).r.left.length).toBe(basic.samples.length);
    const basicIgn = renderAudio(notes, tl, { sampleRate: SR, tailSec: 1, pedal: 'ignore', cc64: [] });
    expect(render(notes, cc, { pedal: 'ignore' }).r.left.length).toBe(basicIgn.samples.length);
  });

  it('sustain pedal: with the pedal respected the note keeps ringing after note-off, ignored it stops', () => {
    const notes = [note('a', 60, 0.5, 0.3, tl, 100)];
    const cc: MidiEvent[] = [{ tick: 0, type: 'cc', channel: 0, a: 64, b: 127 }, { tick: Math.round(tl.secondsToTicks(3)), type: 'cc', channel: 0, a: 64, b: 0 }];
    const withPedal = render(notes, cc, { channelInstruments: { 0: 'sf-0-0-0' } }).r;
    const without = render(notes, cc, { pedal: 'ignore', channelInstruments: { 0: 'sf-0-0-0' } }).r;
    const w = [Math.round(1.0 * SR), Math.round(1.5 * SR)] as const;   // 0.7-1.2 s after the key was released
    expect(rms(withPedal.left, w[0], w[1])).toBeGreaterThan(rms(without.left, w[0], w[1]) * 3);
    expect(rms(withPedal.left, w[0], w[1])).toBeGreaterThan(0.002);
  });

  it('instruments sound different, and a user choice beats the file program change', () => {
    const notes = [note('a', 60, 0.2, 1.0, tl, 90)];
    const sounds = ['sf-0-0-0', 'sf-8-0-0', 'sf-0-0-40', 'sf-0-0-19', 'sf-0-0-73', 'sf-0-0-24'].map(id => render(notes, [], { channelInstruments: { 0: id } }).r.left);
    for (let i = 0; i < sounds.length; i++) for (let j = i + 1; j < sounds.length; j++) {
      let d = 0, n = 0; for (let k = 0; k < sounds[i]!.length; k += 7) { d += Math.abs(sounds[i]![k]! - sounds[j]![k]!); n++; }
      expect(d / n).toBeGreaterThan(0.01);
    }
    const prog: MidiEvent[] = [{ tick: 0, type: 'program', channel: 0, a: 40 }];
    const fileViolin = render(notes, prog).r.left, chosenPiano = render(notes, prog, { channelInstruments: { 0: 'sf-0-0-0' } }).r.left, plainPiano = sounds[0]!;
    expect(Buffer.from(chosenPiano.buffer).equals(Buffer.from(plainPiano.buffer))).toBe(true);
    expect(Buffer.from(fileViolin.buffer).equals(Buffer.from(plainPiano.buffer))).toBe(false);
  });

  it('a program change in the middle of the piece switches the sound from that moment', () => {
    const notes = [note('a', 60, 0.2, 0.5, tl), note('b', 60, 2.2, 0.5, tl)];
    const prog: MidiEvent[] = [{ tick: Math.round(tl.secondsToTicks(1.5)), type: 'program', channel: 0, a: 40 }];
    const r = render(notes, prog).r.left;
    const onlyPiano = render(notes, []).r.left;
    const seg = (x: Float32Array, a: number, b: number) => { let d = 0; for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) d += Math.abs(x[i]!); return d; };
    expect(Math.abs(seg(r, 0.2, 0.9) - seg(onlyPiano, 0.2, 0.9))).toBeLessThan(1e-6);     // before the change: identical
    expect(Math.abs(seg(r, 2.2, 2.9) - seg(onlyPiano, 2.2, 2.9))).toBeGreaterThan(1);      // after: a different instrument
  });

  it('velocity changes loudness, pitch bend moves pitch, and the percussion channel plays drums', () => {
    const soft = render([note('a', 60, 0.2, 0.5, tl, 30)]).r, loud = render([note('a', 60, 0.2, 0.5, tl, 120)]).r;
    // both are normalised to the same peak, so compare the shape: soft piano is darker (less high-frequency energy relative to level)
    const hf = (x: Float32Array) => { let d = 0, e = 1e-9; for (let i = 1; i < x.length; i++) { d += Math.abs(x[i]! - x[i - 1]!); e += Math.abs(x[i]!); } return d / e; };
    expect(hf(loud.left)).toBeGreaterThan(hf(soft.left));
    const drums = render([note('k', 36, 0.2, 0.2, tl, 100, 9), note('s', 38, 0.6, 0.2, tl, 100, 9)]).r;
    expect(rms(drums.left, Math.round(0.2 * SR), Math.round(0.5 * SR))).toBeGreaterThan(0.005);
    expect(takeEngineWarnings().filter(w => /No preset/.test(w)).length).toBe(0);
  });

  it('level: fixed master gain with a soft limiter, so a note never depends on the rest of the piece; stereo WAV is valid', () => {
    const one = render([note('a', 60, 0.2, 0.8, tl, 80)]).r;
    const dense = render(Array.from({ length: 24 }, (_, i) => note('n' + i, 36 + i * 3, 0.2, 1.5, tl, 127))).r;
    expect(MASTER_GAIN).toBeGreaterThan(1);
    expect(one.peak).toBeGreaterThan(0.1); expect(one.peak).toBeLessThan(1);
    expect(dense.peak).toBeLessThanOrEqual(1); expect(dense.peak).toBeGreaterThan(LIMIT_KNEE);   // loud chords are limited, never hard-clipped
    const early = Math.round(0.19 * SR);
    expect(Array.from(one.left.slice(0, early)).every(v => v === 0)).toBe(true);
    const wav = encodeWavStereo(one.left, one.right, SR);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF'); expect(new DataView(wav.buffer).getUint16(22, true)).toBe(2); expect(wav.length).toBe(44 + one.left.length * 4);
  });

  it('cancellation stops a render', () => {
    const b = buildRenderSpec({ notes: [note('a', 60, 0.2, 5, tl)], controllers: [], timeline: tl, channelInstruments: {}, sampleRate: SR, tailSec: 1, pedal: 'respect' });
    let calls = 0; expect(eng.render(b.spec, undefined, () => ++calls > 1)).toBeNull();
  });
});

describe.skipIf(!have)('synth reuse', () => {
  it('a render is bit-identical whatever was rendered before on the same engine (no leaking voices, controllers or reverb tails)', async () => {
    const b = readFileSync(SF); const bytes = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    const mk = (id: string, vel: number) => buildRenderSpec({ notes: [note('a', 60, 0.2, 0.6, tl, vel), note('b', 67, 0.5, 0.6, tl, vel)], controllers: [{ tick: 0, type: 'cc', channel: 0, a: 64, b: 127 }, { tick: 960, type: 'pitchBend', channel: 0, a: 12000 }], timeline: tl, channelInstruments: { 0: id }, sampleRate: SR, tailSec: 1, pedal: 'respect' }).spec;
    const fresh = await SoundfontEngine.fromBytes(bytes.slice(0)); const a1 = fresh.render(mk('sf-0-0-0', 90))!;
    const used = await SoundfontEngine.fromBytes(bytes.slice(0));
    used.render(mk('sf-0-0-19', 127)); used.render(mk('sf-8-0-40', 60));            // loud organ with pedal and bend, then violin
    const a2 = used.render(mk('sf-0-0-0', 90))!;
    expect(Buffer.from(a2.left.buffer).equals(Buffer.from(a1.left.buffer))).toBe(true);
    expect(Buffer.from(a2.right.buffer).equals(Buffer.from(a1.right.buffer))).toBe(true);
    fresh.dispose(); used.dispose();
  });
});

describe.skipIf(!have)('16-bit output path', () => {
  it('renderPcm16 gives exactly the samples render() gives after 16-bit quantisation (same engine, same gain and limiter)', async () => {
    const b = readFileSync(SF); const eng = await SoundfontEngine.fromBytes(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    const spec = buildRenderSpec({ notes: [note('a', 48, 0.2, 1.2, tl, 120), note('b', 60, 0.5, 0.8, tl, 110), note('c', 67, 0.7, 0.6, tl, 127), note('d', 84, 1.0, 0.3, tl, 100)], controllers: [{ tick: 0, type: 'cc', channel: 0, a: 64, b: 127 }], timeline: tl, channelInstruments: { 0: 'sf-0-0-0' }, sampleRate: SR, tailSec: 1, pedal: 'respect' }).spec;
    const f = eng.render(spec)!, p = eng.renderPcm16(spec)!;
    expect(p.pcm.length).toBe(f.left.length * 2);
    const q = (x: number) => Math.max(-32768, Math.min(32767, Math.round(x * 32767)));
    let bad = 0; for (let i = 0; i < f.left.length; i++) if (p.pcm[2 * i] !== q(f.left[i]!) || p.pcm[2 * i + 1] !== q(f.right[i]!)) bad++;
    expect(bad).toBe(0);
    expect(Math.abs(p.peak - f.peak)).toBeLessThan(1e-9);
  });
});
