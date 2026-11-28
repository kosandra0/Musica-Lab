import { describe, expect, it } from 'vitest';
import {
  MusicalTimeline, parseMidi, writeMidi, pairNotes, notesToEvents, quantizeNotes, transposeNotes,
  EditHistory, sustainSpans, soundingEndTick, planRender, frameTimeSec, frameToSample, strikeFrame, MidiParseError,
} from '../src';

describe('MusicalTimeline', () => {
  it('converts ticks<->seconds at constant 120 BPM', () => {
    const tl = new MusicalTimeline(480);
    expect(tl.ticksToSeconds(480)).toBeCloseTo(0.5, 9);
    expect(tl.secondsToTicks(2)).toBeCloseTo(1920, 6);
  });
  it('handles tempo changes without accumulated error', () => {
    const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }, { tick: 960, uspq: 250000 }]);
    expect(tl.ticksToSeconds(960)).toBeCloseTo(1.0, 9);
    expect(tl.ticksToSeconds(1440)).toBeCloseTo(1.25, 9);
    expect(tl.microsToTicks(tl.ticksToMicros(1234))).toBeCloseTo(1234, 6);
  });
  it('round-trips ticks->samples within half a sample over 10 minutes', () => {
    const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }, { tick: 100000, uspq: 431507 }]);
    const tick = 600000;
    const s = tl.ticksToSample(tick, 48000);
    expect(Math.abs(s - (tl.ticksToMicros(tick) * 48000) / 1e6)).toBeLessThanOrEqual(0.5);
  });
  it('rejects bad ppq', () => { expect(() => new MusicalTimeline(0)).toThrow(); });
});

describe('MIDI parse/write', () => {
  const notes = [
    { id: 'a', channel: 0, pitch: 60, velocity: 90, releaseVelocity: 0, startTick: 0, durationTicks: 480 },
    { id: 'b', channel: 0, pitch: 60, velocity: 70, releaseVelocity: 0, startTick: 240, durationTicks: 480 }, // overlapping same pitch
    { id: 'c', channel: 1, pitch: 72, velocity: 127, releaseVelocity: 0, startTick: 480, durationTicks: 120 },
  ];
  const doc = {
    format: 1 as const, ppq: 480,
    tracks: [
      { name: 'conductor', events: [{ tick: 0, type: 'tempo' as const, channel: 0, uspq: 600000 }, { tick: 0, type: 'timeSig' as const, channel: 0, num: 3, den: 4 }] },
      { name: 'Piano', events: [...notesToEvents(notes), { tick: 100, type: 'cc' as const, channel: 0, a: 64, b: 127 }, { tick: 700, type: 'cc' as const, channel: 0, a: 64, b: 0 }, { tick: 10, type: 'pitchBend' as const, channel: 0, a: 9000 }] },
    ],
  };
  it('round-trips through bytes', () => {
    const back = parseMidi(writeMidi(doc));
    expect(back.ppq).toBe(480);
    expect(back.tracks).toHaveLength(2);
    expect(back.tracks[0]!.events.find(e => e.type === 'tempo')!.uspq).toBe(600000);
    expect(back.tracks[0]!.events.find(e => e.type === 'timeSig')).toMatchObject({ num: 3, den: 4 });
    const ev = back.tracks[1]!.events;
    expect(ev.find(e => e.type === 'pitchBend')!.a).toBe(9000);
    expect(ev.filter(e => e.type === 'cc').map(e => e.b)).toEqual([127, 0]);
    expect(pairNotes(ev)).toHaveLength(3);
  });
  it('keeps overlapping same-pitch notes separate (FIFO)', () => {
    const paired = pairNotes(parseMidi(writeMidi(doc)).tracks[1]!.events);
    const c60 = paired.filter(n => n.pitch === 60);
    expect(c60.map(n => [n.startTick, n.durationTicks])).toEqual([[0, 480], [240, 480]]);
  });
  it('treats velocity-zero NoteOn as NoteOff', () => {
    const bytes = Uint8Array.from([0x4d,0x54,0x68,0x64,0,0,0,6,0,0,0,1,1,0xe0, 0x4d,0x54,0x72,0x6b,0,0,0,12, 0,0x90,60,100, 100,0x90,60,0, 0,0xff,0x2f,0]);
    const n = pairNotes(parseMidi(bytes).tracks[0]!.events);
    expect(n).toEqual([expect.objectContaining({ startTick: 0, durationTicks: 100 })]);
  });
  it('supports running status', () => {
    const bytes = Uint8Array.from([0x4d,0x54,0x68,0x64,0,0,0,6,0,0,0,1,0,96, 0x4d,0x54,0x72,0x6b,0,0,0,13, 0,0x90,60,100, 10,62,100, 10,60,0, 0,0xff,0x2f,0]);
    expect(parseMidi(bytes).tracks[0]!.events.filter(e => e.type === 'noteOn')).toHaveLength(2);
  });
  it('rejects garbage and truncated input', () => {
    expect(() => parseMidi(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]))).toThrow(MidiParseError);
    expect(() => parseMidi(writeMidi(doc).slice(0, 30))).toThrow(MidiParseError);
  });
});

describe('editing', () => {
  const base = [{ id: 'x', channel: 0, pitch: 60, velocity: 80, releaseVelocity: 0, startTick: 100, durationTicks: 300 }];
  it('quantizes to grid with strength', () => {
    expect(quantizeNotes(base, { gridTicks: 120 })[0]!.startTick).toBe(120);
    expect(quantizeNotes(base, { gridTicks: 120, strength: 0.5 })[0]!.startTick).toBe(110);
  });
  it('undo/redo', () => {
    const h = new EditHistory(base);
    h.run({ label: 'transpose', apply: n => transposeNotes(n, 12) });
    expect(h.notes[0]!.pitch).toBe(72);
    expect(h.undo()).toBe(true); expect(h.notes[0]!.pitch).toBe(60);
    expect(h.redo()).toBe(true); expect(h.notes[0]!.pitch).toBe(72);
    expect(h.undo() && h.undo()).toBe(false);
  });
  it('clamps transposition to MIDI range', () => { expect(transposeNotes(base, 100)[0]!.pitch).toBe(127); });
});

describe('sustain + render determinism', () => {
  it('extends sounding end through pedal', () => {
    const spans = sustainSpans([{ tick: 0, value: 127 }, { tick: 1000, value: 0 }], 2000);
    const note = { id: 'n', channel: 0, pitch: 60, velocity: 80, releaseVelocity: 0, startTick: 100, durationTicks: 200 };
    expect(soundingEndTick(note, spans)).toBe(1000);
    expect(soundingEndTick({ ...note, startTick: 1200 }, spans)).toBe(1400);
  });
  it('frame times come from integer index with no drift at 10 minutes', () => {
    for (const fps of [30, 60, 90]) {
      const f = 600 * fps;
      expect(frameTimeSec(f, fps)).toBe(600);
      expect(Math.abs(frameToSample(f, fps, 48000) - 600 * 48000)).toBeLessThanOrEqual(0);
    }
  });
  it('plans identical frame/sample counts on repeat', () => {
    const tl = new MusicalTimeline(480);
    const a = planRender(tl, 4800, 60, 48000, 1); const b = planRender(tl, 4800, 60, 48000, 1);
    expect(a).toEqual(b);
    expect(a.frameCount).toBe(Math.ceil((5 + 1) * 60));
    expect(a.sampleCount).toBe(6 * 48000);
  });
  it('visual strike is within half a frame of audio attack', () => {
    const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 523810 }]);
    for (let t = 0; t < 50000; t += 997) {
      const sec = tl.ticksToSeconds(t);
      expect(Math.abs(strikeFrame(tl, t, 60) / 60 - sec)).toBeLessThanOrEqual(0.5 / 60 + 1e-9);
    }
  });
});
