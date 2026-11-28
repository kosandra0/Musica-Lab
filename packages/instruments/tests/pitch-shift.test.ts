import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_EFFECTS, EffectChain, PitchShifter, normalizeEffects, pitchRatio, SoundfontEngine, type EffectSettings, type RenderSpec } from '../src';

const SR = 48000;
/** Fundamental by autocorrelation between lo and hi Hz over [a, a+len) samples, with a parabolic peak. */
function pitchHz(x: Float32Array, a: number, len: number, loHz: number, hiHz: number): number {
  const lo = Math.floor(SR / hiHz), hi = Math.ceil(SR / loHz);
  const ac = (lag: number) => { let s = 0; for (let i = a; i < a + len; i++) s += x[i]! * x[i + lag]!; return s; };
  let best = lo, bv = -Infinity; const v: number[] = [];
  for (let l = lo; l <= hi; l++) { v[l] = ac(l); if (v[l]! > bv) { bv = v[l]!; best = l; } }
  const y0 = v[best - 1] ?? bv, y2 = v[best + 1] ?? bv, shift = (y0 - y2) / (2 * (y0 - 2 * bv + y2) || 1);
  return SR / (best + shift);
}
/** Frequency of the strongest spectral peak near `want` (Hann-windowed DFT scanned in 1-cent steps over +-80 cents): robust to the grain amplitude modulation. */
function peakHz(x: Float32Array, a: number, len: number, want: number): number {
  let best = want, bv = -1;
  for (let c = -80; c <= 80; c++) {
    const f = want * Math.pow(2, c / 1200), w = (2 * Math.PI * f) / SR; let re = 0, im = 0;
    for (let i = 0; i < len; i++) { const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (len - 1)), v = x[a + i]! * h; re += v * Math.cos(w * i); im -= v * Math.sin(w * i); }
    const m = re * re + im * im; if (m > bv) { bv = m; best = f; }
  }
  return best;
}
const rms = (x: Float32Array, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; i++) s += x[i]! * x[i]!; return Math.sqrt(s / Math.max(1, b - a)); };
const sine = (hz: number, sec: number, amp = 0.3) => Float32Array.from({ length: Math.round(sec * SR) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / SR));
const fx = (pitch: Partial<EffectSettings['pitch']>): EffectSettings => normalizeEffects({ ...structuredClone(DEFAULT_EFFECTS), enabled: true, pitch: { ...DEFAULT_EFFECTS.pitch, enabled: true, ...pitch } });
const cents = (a: number, b: number) => 1200 * Math.log2(a / b);

describe('pitch shift of the finished sound (unit)', () => {
  for (const [semi, quality] of [[12, 'standard'], [7, 'smooth'], [-5, 'standard'], [-12, 'smooth']] as const) {
    it(`a 440 Hz tone shifted ${semi > 0 ? '+' : ''}${semi} semitones (${quality}) has the expected pitch, length and level`, () => {
      const l = sine(440, 1.2), r = sine(440, 1.2), n = l.length;
      const ps = new PitchShifter(Math.pow(2, semi / 12), SR, quality);
      for (let i = 0; i < n; i += 128) ps.process(l.subarray(i), r.subarray(i), Math.min(128, n - i));
      const want = 440 * Math.pow(2, semi / 12);
      const got = peakHz(l, Math.round(0.25 * SR), Math.round(0.8 * SR), want);
      expect(Math.abs(cents(got, want))).toBeLessThan(8);
      expect(l.length).toBe(n); // duration unchanged
      const lvl = 20 * Math.log10(rms(l, Math.round(0.3 * SR), Math.round(1.1 * SR)) / (0.3 / Math.SQRT2));
      expect(Math.abs(lvl)).toBeLessThan(2.5); // level kept (windows sum to a constant)
    });
  }
  it('keeps the stereo image: a left-only signal stays on the left', () => {
    const l = sine(330, 0.6), r = new Float32Array(l.length);
    new PitchShifter(1.5, SR, 'standard').process(l, r, l.length);
    expect(rms(r)).toBe(0); expect(rms(l)).toBeGreaterThan(0.1);
  });
  it('reports its latency, and the chain is untouched when the shift is off or zero', () => {
    const lat = (semi: number, q: 'standard' | 'smooth') => new EffectChain(fx({ semitones: semi, quality: q }), SR).latency / SR * 1000;
    for (const q of ['standard', 'smooth'] as const) for (const semi of [-12, -1, 1, 12]) { expect(lat(semi, q)).toBeGreaterThan(5); expect(lat(semi, q)).toBeLessThan(q === 'smooth' ? 50 : 30); }
    expect(new EffectChain(fx({ semitones: 0, cents: 0 }), SR).active).toBe(false);
    expect(new EffectChain(fx({ semitones: 4, enabled: false }), SR).active).toBe(false);
    expect(pitchRatio({ ...DEFAULT_EFFECTS.pitch, semitones: 12 })).toBeCloseTo(2, 10);
    expect(normalizeEffects({ pitch: { enabled: true, semitones: 40, cents: -900, mix: 3, quality: 'weird' } }).pitch).toEqual({ enabled: true, semitones: 12, cents: -100, mix: 1, quality: 'standard' });
  });
  it('wet/dry mix keeps both parts aligned (no comb from a misaligned dry path)', () => {
    const l = sine(440, 1), r = sine(440, 1);
    new PitchShifter(1, SR, 'standard', 0.5).process(l, r, l.length); // ratio 1: wet = delayed dry, so the mix must equal a pure delay
    const lat = new PitchShifter(1, SR, 'standard', 0.5).latency, ref = sine(440, 1);
    let err = 0; for (let i = lat + 4000; i < l.length; i++) err = Math.max(err, Math.abs(l[i]! - ref[i - lat]!));
    expect(err).toBeLessThan(0.01);
  });
});

const SF = join(process.cwd(), 'apps', 'web', 'public', 'soundfonts', 'MuseScore_General.sf3');
describe.skipIf(!existsSync(SF))('pitch shift in the real renderer (playback and export audio)', () => {
  let eng: SoundfontEngine;
  beforeAll(async () => { const b = readFileSync(SF); eng = await SoundfontEngine.fromBytes(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); }, 60000);
  const spec = (program: number, pitches: number[], extra: Partial<RenderSpec> = {}): RenderSpec => ({
    sampleRate: SR, totalSamples: Math.round(SR * 1.6), channels: [{ channel: 0, bank: 0, program }],
    events: [...pitches.map(p => ({ sample: Math.round(0.2 * SR), kind: 'noteOn' as const, channel: 0, pitch: p, velocity: 100 })), ...pitches.map(p => ({ sample: Math.round(1.2 * SR), kind: 'noteOff' as const, channel: 0, pitch: p }))], ...extra,
  });
  /** first sample whose short-term energy exceeds 10% of the peak energy */
  const onset = (x: Float32Array) => { const w = 96, e: number[] = []; for (let i = 0; i + w < x.length; i += w) { let s = 0; for (let j = i; j < i + w; j++) s += x[j]! * x[j]!; e.push(s); } const pk = Math.max(...e); return e.findIndex(v => v > pk * 0.1) * w; };
  for (const [name, program] of [['piano', 0], ['violin', 40], ['cello', 42], ['organ', 19]] as const) {
    it(`${name}: +5 semitones sounds a fourth higher, starts on time, same length, no clipping`, () => {
      const dry = eng.render(spec(program, [57]))!, up = eng.render(spec(program, [57], { effects: fx({ semitones: 5 }) }))!;
      const f0 = pitchHz(dry.left, Math.round(0.5 * SR), Math.round(0.4 * SR), 180, 260), f1 = peakHz(up.left, Math.round(0.4 * SR), Math.round(0.6 * SR), f0 * Math.pow(2, 5 / 12));
      console.log(`[pitch] ${name}: dry ${f0.toFixed(1)} Hz, shifted ${f1.toFixed(1)} Hz, onset dry ${onset(dry.left)} shifted ${onset(up.left)} samples, peak ${up.peak.toFixed(3)}`);
      expect(Math.abs(cents(f1, f0) - 500)).toBeLessThan(15);
      expect(up.left.length).toBe(dry.left.length);
      expect(Math.abs(onset(up.left) - onset(dry.left))).toBeLessThanOrEqual(0.016 * SR); // latency compensated on average; attacks spread by at most (ratio-1)*grain/2 + 6 ms = 12.7 ms here
      expect(up.peak).toBeLessThanOrEqual(1);
    }, 30000);
  }
  it('chords and short notes: deterministic, aligned, not clipped', () => {
    const chord = (e?: EffectSettings) => eng.render(spec(0, [48, 55, 60, 64, 67], e ? { effects: e } : {}))!;
    const a = chord(fx({ semitones: -3, quality: 'smooth' })), b = chord(fx({ semitones: -3, quality: 'smooth' })), dry = chord();
    expect(a.left).toEqual(b.left);
    expect(Math.abs(onset(a.left) - onset(dry.left))).toBeLessThanOrEqual(0.016 * SR);
    expect(a.peak).toBeLessThanOrEqual(1);
    const shortNotes: RenderSpec = { sampleRate: SR, totalSamples: SR, channels: [{ channel: 0, bank: 0, program: 0 }], events: Array.from({ length: 8 }, (_, i) => [{ sample: Math.round((0.1 + i * 0.1) * SR), kind: 'noteOn' as const, channel: 0, pitch: 72, velocity: 90 }, { sample: Math.round((0.15 + i * 0.1) * SR), kind: 'noteOff' as const, channel: 0, pitch: 72 }]).flat() };
    const s0 = eng.render(shortNotes)!, s1 = eng.render({ ...shortNotes, effects: fx({ semitones: 2 }) })!;
    expect(Math.abs(onset(s1.left) - onset(s0.left))).toBeLessThanOrEqual(0.016 * SR);
  }, 30000);
});
