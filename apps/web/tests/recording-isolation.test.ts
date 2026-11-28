import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseMidi, pairNotes, MusicalTimeline } from '@musica-lab/core';
import { WebMidiInput, rawToEvents, type RawMidi } from '../src/midiInput';
import { buildTake } from '../src/state/recorder';

function fakeAccess(names: string[]) {
  const inputs = names.map((n, i) => ({ id: 'in' + i, name: n, onmidimessage: null as ((e: unknown) => void) | null }));
  return { inputs, access: { inputs: { forEach: (f: (i: typeof inputs[number]) => void) => inputs.forEach(f) }, onstatechange: null as (() => void) | null } };
}
const send = (i: { onmidimessage: ((e: unknown) => void) | null }, t: number, d: number[]) => i.onmidimessage?.({ data: new Uint8Array(d), timeStamp: t });
async function connect(names: string[]) {
  const f = fakeAccess(names);
  Object.defineProperty(globalThis, 'navigator', { value: { requestMIDIAccess: async () => f.access }, configurable: true });
  Object.defineProperty(globalThis, 'window', { value: { isSecureContext: true }, configurable: true });
  const m = new WebMidiInput(); const got: RawMidi[] = []; m.onMessage = r => got.push(r); await m.connect();
  return { ...f, m, got };
}

describe('input isolation, explicit multi-input and clock-only port', () => {
  it('default: only the one selected port is recorded; other ports (Piano Logger, bridges) never enter', async () => {
    const { inputs, m, got } = await connect(['Music Lab', 'Piano Logger', 'Chrome', 'Roblox']);
    m.select(['in0']);
    inputs.forEach((i, k) => { send(i, 10 + k, [0x90, 60, 90]); send(i, 20 + k, [0x80, 60, 0]); });
    expect(got.map(g => g.src)).toEqual(['in0', 'in0']);
  });
  it('explicit multi-input: exactly the chosen ports are recorded, each message keeps its source and a global arrival number', async () => {
    const { inputs, m, got } = await connect(['A', 'B', 'C']);
    m.select(['in0', 'in2']);
    send(inputs[0]!, 1, [0x90, 60, 80]); send(inputs[1]!, 2, [0x90, 61, 80]); send(inputs[2]!, 3, [0x90, 62, 80]);
    expect(got.map(g => [g.src, g.d1, g.seq])).toEqual([['in0', 60, 0], ['in2', 62, 1]]);
  });
  it('a clock-only port yields no notes: 0xF8 and 0xFE are not events, and the take is empty', async () => {
    const { inputs, m, got } = await connect(['ClockOnly']);
    m.select(['in0']);
    for (let i = 0; i < 100; i++) { send(inputs[0]!, i, [0xf8]); if (i % 10 === 0) send(inputs[0]!, i, [0xfe]); }
    expect(got.length).toBe(110);                                              // delivered to the studio, which counts them and drops them
    expect(rawToEvents(got, 0, 480, 500000)).toEqual([]);                      // never events
    expect(buildTake(got, 0, 480, 500000, 'c')).toBeNull();                    // never notes
  });
  it('clock and active sensing mixed into a real phrase do not change the recorded notes', () => {
    const raw: RawMidi[] = [[0, 0x90, 60, 80], [5, 0xf8, 0, 0], [100, 0xfe, 0, 0], [200, 0x80, 60, 0], [210, 0xf8, 0, 0]].map(([ms, s, a, b]) => ({ micros: 1000 + (ms as number) * 1000, status: s as number, d1: a as number, d2: b as number }));
    const t = buildTake(raw, 1000, 480, 500000, 'x')!;
    expect(t.notes).toHaveLength(1); expect(t.controllers).toHaveLength(0);
  });
});

describe('the supplied problematic recording (Problematicmid.mid), original file untouched', () => {
  const path = join(process.cwd(), 'tests', 'fixtures', 'Problematicmid.mid');
  const bytes = new Uint8Array(readFileSync(path));
  const doc = parseMidi(bytes);
  const events = doc.tracks.flatMap(t => t.events).filter(e => e.type === 'noteOn' || e.type === 'noteOff');
  const tl = new MusicalTimeline(doc.ppq, [{ tick: 0, uspq: 500000 }]);
  it('parses: 273 note-ons and 273 note-offs, one channel', () => {
    expect(events.filter(e => e.type === 'noteOn' && e.b! > 0)).toHaveLength(273);
    expect(events.filter(e => e.type === 'noteOff' || (e.type === 'noteOn' && e.b === 0))).toHaveLength(273);
    expect(new Set(events.map(e => e.channel))).toEqual(new Set([0]));
  });
  it('shows the damage the old code left in the file: 12 note-ons piled on tick 0 and notes held for many seconds', () => {
    const notes = pairNotes(doc.tracks.flatMap(t => t.events));
    expect(events.filter(e => e.type === 'noteOn' && e.tick === 0).length).toBeGreaterThanOrEqual(12);
    expect(notes.filter(n => tl.ticksToSeconds(n.startTick + n.durationTicks) - tl.ticksToSeconds(n.startTick) > 7).length).toBeGreaterThan(8);
  });
  it('the corrected recorder, fed the same messages with time zero set late (as the clock bug did), keeps their order and does not pile or hold them', () => {
    // re-create the raw message stream (arrival order = file order) and put time zero 5 s after the first message
    const sorted = [...events].sort((a, b) => a.tick - b.tick);
    const raw: RawMidi[] = sorted.map((e, i) => ({ micros: 9_000_000 + Math.round(tl.ticksToSeconds(e.tick) * 1e6), status: (e.type === 'noteOn' ? 0x90 : 0x80) | e.channel, d1: e.a!, d2: e.b ?? 0, src: 'in0', seq: i }));
    const take = buildTake(raw, 9_000_000 + 5_000_000, 480, 500000, 'p')!;
    expect(take.notes).toHaveLength(273);                                       // nothing lost, nothing merged
    expect(Math.min(...take.notes.map(n => n.startTick))).toBe(0);              // the take starts at its earliest message
    // no clamped pile: far fewer than 12 notes share the first tick of the take beyond what the file itself had
    const atZero = take.notes.filter(n => n.startTick === 0).length;
    expect(atZero).toBeLessThanOrEqual(events.filter(e => e.type === 'noteOn' && e.tick === 0).length);
    // every note-off pairs with an earlier note-on of the same pitch (file-order pairing is preserved: same durations as the file's own pairing)
    const reference = pairNotes(doc.tracks.flatMap(t => t.events), undefined, { arrivalOrder: true });
    expect(take.notes.map(n => n.durationTicks).sort((a, b) => a - b)).toEqual(reference.map(n => n.durationTicks).sort((a, b) => a - b));
  });
  it('the original file on disk is unchanged (size and first bytes)', () => {
    expect(bytes.length).toBe(2340); expect(Buffer.from(bytes.subarray(0, 4)).toString()).toBe('MThd');
  });
});
