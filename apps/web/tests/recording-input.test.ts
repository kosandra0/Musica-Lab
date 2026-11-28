import { describe, expect, it } from 'vitest';
import { parseMidi, writeMidi, pairNotes } from '@musica-lab/core';
import { WebMidiInput, rawToEvents, type RawMidi } from '../src/midiInput';
import { buildTake } from '../src/state/recorder';

/** A fake Web MIDI access with several ports (a keyboard and two bridge ports) to test input selection and listener handling. */
function fakeAccess(names: string[]) {
  const inputs = names.map((n, i) => ({ id: 'in' + i, name: n, onmidimessage: null as ((e: unknown) => void) | null }));
  const access = { inputs: { forEach: (f: (i: typeof inputs[number]) => void) => inputs.forEach(f) }, onstatechange: null as (() => void) | null };
  return { inputs, access };
}
const send = (inp: { onmidimessage: ((e: unknown) => void) | null }, t: number, d: number[]) => inp.onmidimessage?.({ data: new Uint8Array(d), timeStamp: t });

describe('MIDI input selection', () => {
  it('listens only to the chosen port, exactly once, and tags every message with its source and sequence number', async () => {
    const { inputs, access } = fakeAccess(['ST50', 'Piano Logger', 'Music Lab']);
    Object.defineProperty(globalThis, 'navigator', { value: { requestMIDIAccess: async () => access }, configurable: true });
    Object.defineProperty(globalThis, 'window', { value: { isSecureContext: true }, configurable: true });
    const m = new WebMidiInput(); const got: RawMidi[] = []; m.onMessage = r => got.push(r);
    await m.connect();
    expect(inputs.every(i => i.onmidimessage === null)).toBe(true);        // nothing is listened to before a choice
    m.select(['in0']); m.select(['in0']); access.onstatechange?.();         // repeated selection and state changes never add a second listener
    inputs.forEach((i, k) => send(i, 100 + k, [0x90, 60, 90]));
    expect(got).toHaveLength(1); expect(got[0]).toMatchObject({ src: 'in0', status: 0x90, d1: 60, d2: 90, seq: 0 });
    send(inputs[0]!, 200, [0x80, 60, 0]); expect(got.map(g => g.seq)).toEqual([0, 1]);
    m.select(['in1']);                                                       // switching removes the old listener
    expect(inputs[0]!.onmidimessage).toBeNull(); send(inputs[0]!, 300, [0x90, 61, 80]); send(inputs[1]!, 301, [0x90, 62, 80]);
    expect(got.map(g => g.d1)).toEqual([60, 60, 62]);
    m.disconnect(); expect(inputs.every(i => i.onmidimessage === null)).toBe(true);
  });
});

/** Fixtures: known performances (ms, status, d1, d2) -> raw events -> take -> .mid -> parse: nothing lost, reordered or quantized. */
const PPQ = 480, USPQ = 500000, ORIGIN = 7_000_000;
type Step = [number, number, number, number];
const A: Step[] = [[0, 0x90, 60, 80], [210, 0x80, 60, 0], [300, 0x90, 64, 85], [640, 0x80, 64, 0], [700, 0x90, 67, 90], [1190, 0x80, 67, 0], [1300, 0x90, 72, 95], [1900, 0x80, 72, 0]];
const B: Step[] = [[0, 0x90, 72, 95], [180, 0x80, 72, 0], [250, 0x90, 67, 90], [800, 0x80, 67, 0], [900, 0x90, 64, 85], [1100, 0x80, 64, 0], [1250, 0x90, 60, 80], [2000, 0x80, 60, 0]];
const C: Step[] = [[0, 0x90, 60, 70], [2, 0x90, 64, 72], [4, 0x90, 67, 74], [900, 0x80, 60, 0], [905, 0x80, 64, 0], [910, 0x80, 67, 0], [1000, 0x90, 65, 80], [1003, 0x90, 69, 82], [1006, 0x90, 72, 84], [1800, 0x80, 65, 0], [1801, 0x80, 69, 0], [1802, 0x80, 72, 0]];
const D: Step[] = [[0, 0x90, 48, 60], [100, 0x90, 72, 90], [400, 0x90, 55, 65], [500, 0x80, 72, 0], [600, 0x90, 76, 100], [900, 0x80, 48, 0], [1000, 0x80, 76, 0], [1100, 0x80, 55, 0]];
const E: Step[] = [[0, 0x90, 60, 80], [300, 0x90, 60, 100], [350, 0x80, 60, 0], [800, 0x80, 60, 0], [1000, 0x90, 60, 90], [1100, 0x90, 60, 0]];   // re-strike while held; the last off is a note on with velocity 0
const F: Step[] = [[0, 0xb0, 64, 127], [50, 0x90, 60, 80], [300, 0x80, 60, 0], [700, 0x90, 64, 80], [900, 0x80, 64, 0], [1500, 0xb0, 64, 0]];
const G: Step[] = [0, 1, 2, 3, 4].flatMap((i): Step[] => [[i * 400, 0x90, 60, [20, 50, 80, 110, 127][i]!], [i * 400 + 300, 0x80, 60, 0]]);
const I: Step[] = Array.from({ length: 400 }, (_, i): Step[] => [[i * 25, 0x90, 40 + (i % 48), 40 + (i % 80)], [i * 25 + 20, 0x80, 40 + (i % 48), 0]]).flat();
const fixtures: Record<string, Step[]> = { 'A ascending arpeggio': A, 'B descending arpeggio': B, 'C chord progression': C, 'D interleaved hands': D, 'E repeated same pitch': E, 'F sustain': F, 'G velocity': G, 'I dense arpeggio': I };

describe('recording fixtures through capture, take, .mid export and re-import', () => {
  for (const [name, steps] of Object.entries(fixtures)) {
    it(name, () => {
      const raw: RawMidi[] = steps.map(([ms, st, a, b], i) => ({ micros: ORIGIN + Math.round(ms * 1000), status: st, d1: a, d2: b, src: 'in0', seq: i }));
      const events = rawToEvents(raw, ORIGIN, PPQ, USPQ);
      // 1. every message is one event, in the same order, with the exact tick (no quantization, no shift)
      expect(events).toHaveLength(steps.length);
      events.forEach((e, i) => { expect(e.tick).toBe(Math.round(steps[i]![0] * 1000 * PPQ / USPQ)); });
      expect(events.map(e => e.a)).toEqual(steps.map(s => s[2]));
      // 2. .mid round trip keeps pitch, velocity and order of every event
      const take = buildTake(raw, ORIGIN, PPQ, USPQ, 'f')!;
      const all = [...take.controllers, ...events.filter(e => e.type === 'noteOn' || e.type === 'noteOff')].sort((x, y) => x.tick - y.tick);
      const back = parseMidi(writeMidi({ format: 1, ppq: PPQ, tracks: [{ name: 't', events: [{ tick: 0, type: 'tempo', channel: 0, uspq: USPQ }] }, { name: 'r', events: all }] })).tracks.flatMap(t => t.events).filter(e => e.type !== 'tempo');
      const key = (e: { tick: number; type: string; channel: number; a?: number; b?: number }) => `${e.tick}/${e.type === 'noteOn' && e.b === 0 ? 'noteOff' : e.type}/${e.channel}/${e.a}`;
      expect(back.map(key).sort()).toEqual(all.map(key).sort());
      expect(back.filter(e => e.type === 'noteOn').map(e => e.b).sort()).toEqual(all.filter(e => e.type === 'noteOn').map(e => e.b).sort());
      // 3. pairing: as many notes as note-ons; every duration positive
      const notes = pairNotes(events, Math.max(...events.map(e => e.tick)) + 1);
      expect(notes.length).toBe(steps.filter(s => (s[1] & 0xf0) === 0x90 && s[3] > 0).length);
      expect(notes.every(n => n.durationTicks > 0)).toBe(true);
    });
  }
  it('E: a pitch struck again while held keeps both notes (first note-on pairs with first note-off), and a velocity-0 note-on ends a note', () => {
    const raw: RawMidi[] = E.map(([ms, st, a, b]) => ({ micros: ORIGIN + ms * 1000, status: st, d1: a, d2: b }));
    const n = buildTake(raw, ORIGIN, PPQ, USPQ, 'e')!.notes.sort((x, y) => x.startTick - y.startTick);
    expect(n.map(x => x.velocity)).toEqual([80, 100, 90]);
    expect(n[0]!.durationTicks).toBe(Math.round(350 * 0.96) - 0);   // first on (0 ms) pairs with the first off (350 ms)
    expect(n[1]!.durationTicks).toBe(Math.round(800 * 0.96) - Math.round(300 * 0.96));
    expect(n[2]!.durationTicks).toBe(Math.round(1100 * 0.96) - Math.round(1000 * 0.96));
  });
});

describe('regression: notes that arrive before time zero (the "pile at tick 0 / extra held notes" defect)', () => {
  it('early notes keep their order and durations (no clamping to tick 0), and no note is left held', () => {
    // time zero is 1.5 s AFTER the first notes (the player started during the count-in, or the clock mapping was late)
    const origin = ORIGIN + 1_500_000;
    const steps: Step[] = [[-1400, 0x90, 45, 80], [-1100, 0x80, 45, 0], [-1000, 0x90, 48, 70], [-700, 0x80, 48, 0], [-600, 0x90, 45, 90], [-100, 0x80, 45, 0], [200, 0x90, 52, 60], [500, 0x80, 52, 0]];
    const raw: RawMidi[] = steps.map(([ms, st, a, b], i) => ({ micros: origin + ms * 1000, status: st, d1: a, d2: b, seq: i }));
    const take = buildTake(raw, origin, PPQ, USPQ, 'r')!;
    const n = take.notes.sort((x, y) => x.startTick - y.startTick);
    expect(n.map(x => x.pitch)).toEqual([45, 48, 45, 52]);
    expect(new Set(n.map(x => x.startTick)).size).toBe(4);                      // not piled at one tick
    expect(n.map(x => Math.round(x.durationTicks / 0.96))).toEqual([300, 300, 500, 300]);   // durations as played (ms)
    expect(n.every(x => x.durationTicks < 1000)).toBe(true);                    // nothing held for seconds
  });
  it('an off that arrives in the same tick as its on still ends THAT note, not a later one', () => {
    const raw: RawMidi[] = [[0, 0x90, 60, 70], [0.2, 0x80, 60, 0], [400, 0x90, 60, 80], [700, 0x80, 60, 0]].map(([ms, st, a, b]) => ({ micros: ORIGIN + (ms as number) * 1000, status: st as number, d1: a as number, d2: b as number }));
    const n = buildTake(raw, ORIGIN, PPQ, USPQ, 's')!.notes.sort((x, y) => x.startTick - y.startTick);
    expect(n).toHaveLength(2); expect(n[0]!.durationTicks).toBe(1); expect(n[1]!.durationTicks).toBe(288);
  });
});
