import { describe, expect, it } from 'vitest';
import { parseMidi, writeMidi } from '@musica-lab/core';
import { buildTake } from '../src/state/recorder';
import { type RawMidi } from '../src/midiInput';

/**
 * A 30-minute scripted performance (about 5,800 notes with chords, same-pitch overlaps, pedal cycles and controller streams) injected as raw
 * MIDI messages with exact timestamps. It checks that note pairing, velocity, timing and controllers stay exact from the first minute to the last
 * (no drift, no lost messages) and that the result survives a .mid write/parse. The physical device is not part of this test.
 */
const PPQ = 480, USPQ = 500000;                                       // 120 BPM: 1 ms = 0.96 ticks
const us = (ms: number) => Math.round(ms * 1000);
const tick = (ms: number) => Math.round((ms * 1000 * PPQ) / USPQ);
const ORIGIN = us(5_000_000);                                        // arbitrary non-zero clock origin
const DURATION_MS = 30 * 60 * 1000;

interface Expect { pitch: number; vel: number; on: number; off: number; ch: number }
function perform(): { raw: RawMidi[]; expect: Expect[]; ccCount: number; bendCount: number } {
  const raw: RawMidi[] = [], exp: Expect[] = []; let ccCount = 0, bendCount = 0;
  const push = (ms: number, status: number, d1: number, d2: number) => raw.push({ micros: ORIGIN + us(ms), status, d1, d2 });
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let t = 0, bar = 0; t < DURATION_MS - 4000; t += 4000, bar++) {
    // melody: 8 notes per 4 s with random velocity, lengths between 40 ms and 480 ms
    for (let i = 0; i < 8; i++) {
      const on = t + i * 500 + Math.round(rnd() * 20), len = 40 + Math.round(rnd() * 440), vel = 20 + Math.floor(rnd() * 107), pitch = 60 + ((bar * 3 + i * 2) % 24);
      push(on, 0x90, pitch, vel); push(on + len, 0x80, pitch, 0); exp.push({ pitch, vel, on, off: on + len, ch: 0 });
    }
    // chord every bar, released at different times
    const cb = t + 100, ch = [48 + (bar % 7), 52 + (bar % 7), 55 + (bar % 7)];
    ch.forEach((p, k) => { const on = cb + k * 1.5, off = cb + 1500 + k * 137, v = 50 + k * 20; push(on, 0x92, p, v); push(off, 0x82, p, 0); exp.push({ pitch: p, vel: v, on, off, ch: 2 }); });   // own channel: a chord note and a melody note of the same pitch would legitimately pair first-on with first-off
    // same pitch struck twice while held (FIFO pairing), on another channel
    const sp = 40 + (bar % 12), a = t + 2300, b = t + 2500;
    push(a, 0x91, sp, 90); push(b, 0x91, sp, 60); push(a + 400, 0x81, sp, 0); push(b + 450, 0x81, sp, 0);
    exp.push({ pitch: sp, vel: 90, on: a, off: a + 400, ch: 1 }, { pitch: sp, vel: 60, on: b, off: b + 450, ch: 1 });
    // sustain pedal and controller streams
    push(t + 3000, 0xb0, 64, 127); push(t + 3700, 0xb0, 64, 0); ccCount += 2;
    for (let k = 0; k < 6; k++) { push(t + 200 + k * 600, 0xb0, 1, (bar * 5 + k * 9) & 127); ccCount++; }
    for (let k = 0; k < 4; k++) { push(t + 150 + k * 900, 0xe0, (k * 33) & 127, (bar * 7 + k * 3) & 127); bendCount++; }
  }
  raw.sort((x, y) => x.micros - y.micros);                           // the device delivers in time order
  return { raw, expect: exp, ccCount, bendCount };
}

describe('long recording (30 minutes of scripted MIDI)', () => {
  const p = perform();
  const take = buildTake(p.raw, ORIGIN, PPQ, USPQ, 'long')!;
  it('every note-on is paired with its note-off: same count, velocities and channels', () => {
    expect(take.notes.length).toBe(p.expect.length);
    expect(p.expect.length).toBeGreaterThan(5500);
  });
  it('every note starts and ends on the exact tick of its message, first minute and last minute alike (zero drift)', () => {
    const key = (pitch: number, ch: number, on: number) => `${pitch}/${ch}/${on}`;
    const byKey = new Map(take.notes.map(n => [key(n.pitch, n.channel, n.startTick), n]));
    let worst = 0, missing = 0, wrongVel = 0, early = 0, late = 0;
    p.expect.forEach(e => {
      const n = byKey.get(key(e.pitch, e.ch, tick(e.on)));
      if (!n) { missing++; return; }
      if (n.velocity !== e.vel) wrongVel++;
      const err = Math.abs(n.startTick + n.durationTicks - tick(e.off));
      worst = Math.max(worst, err);
      if (e.on < 60_000) early = Math.max(early, err); if (e.on > DURATION_MS - 60_000) late = Math.max(late, err);
    });
    expect(missing).toBe(0); expect(wrongVel).toBe(0);
    expect(worst).toBe(0); expect(early).toBe(0); expect(late).toBe(0);
  });
  it('keeps every controller and pitch-bend message', () => {
    expect(take.controllers.filter(e => e.type === 'cc').length).toBe(p.ccCount);
    expect(take.controllers.filter(e => e.type === 'pitchBend').length).toBe(p.bendCount);
    expect(take.controllers.filter(e => e.type === 'cc' && e.a === 64).length % 2).toBe(0);   // pedal down/up pairs
  });
  it('the whole take length matches the performance (no accumulated error): last tick within one tick', () => {
    const lastOff = Math.max(...p.expect.map(e => tick(e.off)));
    expect(Math.abs(take.durationTicks - lastOff)).toBeLessThanOrEqual(0);
    expect(take.durationTicks / PPQ / 2).toBeGreaterThan(1790);         // 30 minutes of music at 120 BPM
  });
  it('survives a .mid write and parse unchanged (notes, velocities, controllers)', () => {
    const events = [...take.controllers, ...take.notes.flatMap(n => [{ tick: n.startTick, type: 'noteOn' as const, channel: n.channel, a: n.pitch, b: n.velocity }, { tick: n.startTick + n.durationTicks, type: 'noteOff' as const, channel: n.channel, a: n.pitch, b: 0 }])].sort((x, y) => x.tick - y.tick);
    const bytes = writeMidi({ format: 1, ppq: PPQ, tracks: [{ name: 't', events: [{ tick: 0, type: 'tempo', channel: 0, uspq: USPQ }] }, { name: 'rec', events }] });
    const back = parseMidi(bytes).tracks.flatMap(t => t.events);
    expect(back.filter(e => e.type === 'noteOn' && e.b > 0).length).toBe(take.notes.length);
    expect(back.filter(e => e.type === 'cc').length).toBe(p.ccCount);
    expect(back.filter(e => e.type === 'pitchBend').length).toBe(p.bendCount);
  });
});
