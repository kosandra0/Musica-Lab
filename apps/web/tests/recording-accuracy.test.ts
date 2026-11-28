import { describe, expect, it } from 'vitest';
import { MusicalTimeline, parseMidi, writeMidi, type MidiEvent } from '@musica-lab/core';
import { buildTake } from '../src/state/recorder';
import { rawToEvents, type RawMidi } from '../src/midiInput';

/**
 * Scripted "performance" injected as raw MIDI messages with exact timestamps (the same shape the browser's Web MIDI input delivers),
 * then compared event by event with what the recorder produced. This checks the recording path end to end except the physical device.
 */
const PPQ = 480, USPQ = 500000;                                    // 120 BPM
const us = (ms: number) => Math.round(ms * 1000);
const tick = (ms: number) => Math.round((ms * 1000 * PPQ) / USPQ);   // expected tick of a time in ms
type Step = [ms: number, status: number, d1: number, d2: number];

const script: Step[] = [
  // melody with different lengths and velocities
  [0, 0x90, 60, 64], [250, 0x80, 60, 0], [500, 0x90, 62, 100], [1000, 0x80, 62, 0],
  // chord (three notes within 3 ms, released at different times) and a held bass note under it
  [1500, 0x90, 48, 40], [2000, 0x90, 64, 80], [2001.5, 0x90, 67, 85], [2003, 0x90, 72, 90], [2600, 0x80, 72, 0], [2800, 0x80, 64, 0], [3000, 0x80, 67, 0], [3500, 0x80, 48, 0],
  // overlapping notes on the same pitch (second on before first off) and a very short note and a very fast run
  [4000, 0x90, 65, 70], [4200, 0x90, 65, 90], [4400, 0x80, 65, 0], [4700, 0x80, 65, 0], [5000, 0x90, 70, 127], [5012, 0x80, 70, 0],
  ...Array.from({ length: 16 }, (_, i): Step[] => [[6000 + i * 62.5, 0x90, 60 + i, 50 + i * 3], [6000 + i * 62.5 + 55, 0x80, 60 + i, 0]]).flat(),
  // sustain pedal (CC64) down, notes released while it is down, pedal up
  [8000, 0xb0, 64, 127], [8100, 0x90, 55, 70], [8300, 0x80, 55, 0], [9000, 0xb0, 64, 64], [9500, 0xb0, 64, 0],
  // modulation (CC1), pitch bend (centre, up, down, back), program change, channel pressure, polyphonic pressure, expression
  [10000, 0xb0, 1, 0], [10100, 0xb0, 1, 64], [10200, 0xb0, 1, 127], [10300, 0xe0, 0, 64], [10400, 0xe0, 127, 127], [10500, 0xe0, 0, 0], [10600, 0xe0, 0, 64],
  [10700, 0xc0, 40, 0], [10800, 0xd0, 90, 0], [10900, 0xa0, 60, 33], [11000, 0xb0, 11, 100],
  // a second channel
  [11500, 0x91, 36, 100], [12500, 0x81, 36, 0],
];
const raw: RawMidi[] = script.map(([ms, status, d1, d2]) => ({ micros: us(1_000_000 + ms), status, d1, d2 }));  // arbitrary non-zero clock origin
const ORIGIN = us(1_000_000);

describe('recording accuracy (scripted performance vs captured events)', () => {
  const ev = rawToEvents(raw, ORIGIN, PPQ, USPQ);
  it('captures every message exactly once, in order, with no quantization (tick = exact time rounded to the nearest tick)', () => {
    expect(ev.length).toBe(script.length);
    ev.forEach((e, i) => expect(Math.abs(e.tick - tick(script[i]![0]))).toBeLessThanOrEqual(0));
    expect(ev.map(e => e.tick)).toEqual([...ev.map(e => e.tick)].sort((a, b) => a - b));
  });
  it('keeps note numbers, velocities and channels', () => {
    const ons = ev.filter(e => e.type === 'noteOn');
    expect(ons.map(e => [e.a, e.b, e.channel])).toEqual(script.filter(s => (s[1] & 0xf0) === 0x90).map(s => [s[2], s[3], s[1] & 15]));
  });
  it('a note-on with velocity 0 is a note-off', () => {
    const e = rawToEvents([{ micros: 0, status: 0x90, d1: 60, d2: 0 }], 0, PPQ, USPQ)[0]!;
    expect(e.type).toBe('noteOff');
  });
  it('keeps sustain, modulation, other controllers, pitch bend (14 bit), program, channel and polyphonic pressure', () => {
    const by = (t: MidiEvent['type']) => ev.filter(e => e.type === t);
    expect(by('cc').map(e => [e.a, e.b])).toEqual([[64, 127], [64, 64], [64, 0], [1, 0], [1, 64], [1, 127], [11, 100]]);
    expect(by('pitchBend').map(e => e.a)).toEqual([8192, 16383, 0, 8192]);
    expect(by('program').map(e => e.a)).toEqual([40]);
    expect(by('channelPressure').map(e => e.a)).toEqual([90]);
    expect(by('polyPressure').map(e => [e.a, e.b])).toEqual([[60, 33]]);
  });
  const take = buildTake(raw, ORIGIN, PPQ, USPQ, 'x')!;
  it('pairs notes correctly: overlapping same-pitch notes stay separate, chords keep their (nearly) simultaneous starts, durations are exact', () => {
    const n = (p: number) => take.notes.filter(x => x.pitch === p);
    expect(n(65).filter(x => x.startTick < tick(5000)).map(x => [x.startTick, x.durationTicks])).toEqual([[tick(4000), tick(4400) - tick(4000)], [tick(4200), tick(4700) - tick(4200)]]);
    expect(n(70)[0]!.durationTicks).toBe(tick(5012) - tick(5000));        // 12 ms staccato survives
    expect(n(72)[0]!.durationTicks).toBe(tick(2600) - tick(2003));
    expect(take.notes.filter(x => x.channel === 1).length).toBe(1);
    expect(take.notes.length).toBe(script.filter(s => (s[1] & 0xf0) === 0x90 && s[3] > 0).length);
  });
  it('the take is lossless through save and reload (.mid writer/parser): same notes, velocities, controllers', () => {
    const tl = new MusicalTimeline(PPQ, [{ tick: 0, uspq: USPQ }]);
    const bytes = writeMidi({ format: 1, ppq: tl.ppq, tracks: [{ name: 't', events: [{ tick: 0, type: 'tempo', channel: 0, uspq: USPQ }] }, { name: 'rec', events: [...take.controllers, ...rawToEvents(raw, ORIGIN, PPQ, USPQ).filter(e => e.type === 'noteOn' || e.type === 'noteOff')] }] });
    const back = parseMidi(bytes).tracks.flatMap(t => t.events);
    const key = (e: MidiEvent) => `${e.tick}|${e.type}|${e.channel}|${e.a ?? ''}|${e.b ?? ''}`;
    const want = rawToEvents(raw, ORIGIN, PPQ, USPQ).map(key).sort();
    const got = back.filter(e => e.type !== 'tempo' && e.type !== 'meta' && e.type !== 'timeSig').map(key).sort();
    expect(got).toEqual(want);
  });
  it('a take recorded much later in a long session keeps exact spacing (no clock-origin dependence)', () => {
    const shifted = raw.map(m => ({ ...m, micros: m.micros + 7_200_000_000 }));  // two hours later on the clock
    const a = rawToEvents(raw, ORIGIN, PPQ, USPQ), b = rawToEvents(shifted, ORIGIN + 7_200_000_000, PPQ, USPQ);
    expect(b).toEqual(a);
  });
});
