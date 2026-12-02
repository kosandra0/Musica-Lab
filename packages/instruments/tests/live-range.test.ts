import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SoundfontEngine } from '../src';

const RATE = 48000;
const bytes = (...p: string[]) => { const f = readFileSync(join(process.cwd(), 'apps', 'web', 'public', 'soundfonts', ...p)); return f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength); };

/** Plays one key for a second; returns its peak and its frequency from zero crossings after the attack. */
function play(live: ReturnType<SoundfontEngine['createLive']>, key: number): { peak: number; hz: number } {
  const l = new Float32Array(128), r = new Float32Array(128), out: number[] = [];
  live.noteOn(0, key, 100);
  for (let b = 0; b < RATE / 128; b++) { live.block(l, r, 128); for (let i = 0; i < 128; i++) out.push(l[i]!); }
  live.noteOff(0, key);
  for (let b = 0; b < RATE / 128; b++) live.block(l, r, 128);
  let peak = 0; for (const x of out) peak = Math.max(peak, Math.abs(x));
  // strongest frequency (25-cent steps, 15 Hz - 10 kHz) over 20-250 ms: an octave shift scales every partial, so it doubles or halves this
  const a = Math.floor(RATE * 0.02), n = Math.floor(RATE * 0.23);
  let hz = 0, best = -1;
  for (let f = 15; f < 10000; f *= 2 ** (1 / 48)) {
    const w = (2 * Math.PI * f) / RATE; let re = 0, im = 0;
    for (let i = 0; i < n; i++) { const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n), x = out[a + i]! * h; re += x * Math.cos(w * i); im -= x * Math.sin(w * i); }
    const m = re * re + im * im; if (m > best) { best = m; hz = f; }
  }
  return { peak, hz };
}

describe('live keys outside a bank\'s sampled range', () => {
  it('sound at their true pitch (main piano)', async () => {
    const eng = await SoundfontEngine.fromBytes(bytes('MuseScore_General.sf3'));
    const live = eng.createLive(RATE, [{ channel: 0, bank: 0, program: 0 }]);
    const ref = play(live, 98), up = play(live, 110);
    expect(up.peak).toBeGreaterThan(0.05);
    expect(up.hz / ref.hz).toBeGreaterThan(1.9); expect(up.hz / ref.hz).toBeLessThan(2.1);
    expect(play(live, 127).peak).toBeGreaterThan(0.02);
    const low = play(live, 5), lowRef = play(live, 17);
    expect(low.peak).toBeGreaterThan(0.05);
    expect(lowRef.hz / low.hz).toBeGreaterThan(1.8); expect(lowRef.hz / low.hz).toBeLessThan(2.2);
    expect(play(live, 60).peak).toBeGreaterThan(0.05); // normal keys unchanged
    live.dispose();
  }, 180000);
  it('sound on the bundled Warm Upright too', async () => {
    const eng = await SoundfontEngine.fromBytes(bytes('MuseScore_General.sf3'));
    eng.addUserBank('bundled-upright-kw', bytes('pianos', 'UprightPianoKW-20220221.sf2'), 56);
    const live = eng.createLive(RATE, [{ channel: 0, bank: 56, program: 0 }]);
    for (const key of [0, 10, 20, 60, 100, 115, 127]) expect(play(live, key).peak, `key ${key}`).toBeGreaterThan(0.01);
    live.dispose();
  }, 180000);
});
