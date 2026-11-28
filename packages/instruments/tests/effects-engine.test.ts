import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_EFFECTS, SoundfontEngine, tuningEvents, type RenderSpec } from '../src';

/** The mixer and the fine tuning through the REAL renderer (the one live playback and video export use). */
const SF = join(process.cwd(), 'apps', 'web', 'public', 'soundfonts', 'MuseScore_General.sf3');
const SR = 48000;
const spec = (extra: Partial<RenderSpec> = {}): RenderSpec => ({
  sampleRate: SR, totalSamples: SR * 2, channels: [{ channel: 0, bank: 0, program: 19 }], // church organ: steady pitch
  events: [{ sample: 0, kind: 'noteOn', channel: 0, pitch: 69, velocity: 100 }, { sample: SR, kind: 'noteOff', channel: 0, pitch: 69 }], ...extra,
});
/** Fundamental by autocorrelation (lags for 300..600 Hz, parabolic peak) over 0.3 s to 0.8 s. */
function pitchHz(x: Float32Array): number {
  const a = Math.round(0.3 * SR), len = Math.round(0.5 * SR), lo = Math.floor(SR / 600), hi = Math.ceil(SR / 300);
  const ac = (lag: number) => { let s = 0; for (let i = a; i < a + len; i++) s += x[i]! * x[i + lag]!; return s; };
  let best = lo, bv = -Infinity; const v: number[] = [];
  for (let l = lo; l <= hi; l++) { v[l] = ac(l); if (v[l]! > bv) { bv = v[l]!; best = l; } }
  const y0 = v[best - 1] ?? bv, y2 = v[best + 1] ?? bv, shift = (y0 - y2) / (2 * (y0 - 2 * bv + y2) || 1);
  return SR / (best + shift);
}

describe.skipIf(!existsSync(SF))('mixer and tuning in the real renderer', () => {
  let eng: SoundfontEngine;
  beforeAll(async () => { const b = readFileSync(SF); eng = await SoundfontEngine.fromBytes(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); }, 60000);

  it('effects off (or absent) leave the output bit-identical', () => {
    const dry = eng.render(spec())!;
    const off = eng.render(spec({ effects: { ...structuredClone(DEFAULT_EFFECTS), reverb: { ...DEFAULT_EFFECTS.reverb, enabled: true } } }))!; // master switch still off
    expect(off.left).toEqual(dry.left); expect(off.right).toEqual(dry.right);
  });
  it('reverb on is deterministic and keeps sounding after the note ends', () => {
    const fx = { ...structuredClone(DEFAULT_EFFECTS), enabled: true, reverb: { ...DEFAULT_EFFECTS.reverb, enabled: true, mix: 0.4, decay: 2.5 } };
    const a = eng.render(spec({ effects: fx }))!, b = eng.render(spec({ effects: fx }))!, dry = eng.render(spec())!;
    expect(a.left).toEqual(b.left);
    const tail = (x: Float32Array) => { let s = 0; for (let i = Math.round(1.5 * SR); i < 2 * SR; i++) s += x[i]! * x[i]!; return s; };
    expect(tail(a.left)).toBeGreaterThan(tail(dry.left) * 4);
    expect(Math.max(...a.left.map(Math.abs))).toBeLessThanOrEqual(1);
  });
  it('fine tuning moves the pitch by the requested cents without touching the notes', () => {
    const base = eng.render(spec())!;
    const sharp = eng.render(spec({ events: [...tuningEvents(50, [0]), ...spec().events] }))!;
    const ratio = pitchHz(sharp.left) / pitchHz(base.left);
    expect(1200 * Math.log2(ratio)).toBeGreaterThan(40);
    expect(1200 * Math.log2(ratio)).toBeLessThan(60);
    expect(tuningEvents(0, [0, 1])).toEqual([]);
  });
});
