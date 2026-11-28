import { describe, expect, it } from 'vitest';
import { DEFAULT_EFFECTS, EffectChain, EQ_PRESETS, REVERB_PRESETS, effectsActive, effectsTailSec, eqPreset, normalizeEffects, type EffectSettings } from '../src/effects';

const SR = 48000;
const sine = (f: number, n: number, a = 0.5) => Float32Array.from({ length: n }, (_, i) => a * Math.sin((2 * Math.PI * f * i) / SR));
const rms = (x: Float32Array, from = 0) => { let s = 0; for (let i = from; i < x.length; i++) s += x[i]! * x[i]!; return Math.sqrt(s / (x.length - from)); };
const run = (s: EffectSettings, l: Float32Array, r = l.slice()) => { const c = new EffectChain(s, SR); for (let p = 0; p < l.length; p += 128) { const n = Math.min(128, l.length - p); const a = l.subarray(p, p + n), b = r.subarray(p, p + n); c.process(a, b, n); } return { l, r }; };
const withFx = (p: Partial<EffectSettings>): EffectSettings => ({ ...structuredClone(DEFAULT_EFFECTS), enabled: true, ...p });

describe('audio effects chain', () => {
  it('is off by default and leaves the signal bit-identical when off', () => {
    expect(effectsActive(DEFAULT_EFFECTS)).toBe(false);
    const x = sine(440, 4800); const y = x.slice();
    run({ ...DEFAULT_EFFECTS, reverb: { ...DEFAULT_EFFECTS.reverb, enabled: true } }, y); // master switch off
    expect(y).toEqual(x);
    expect(effectsTailSec(DEFAULT_EFFECTS)).toBe(0);
  });
  it('EQ boosts and cuts the right band', () => {
    const bands = eqPreset('Flat'); bands[0] = { ...bands[0], gainDb: 9 }; bands[4] = { ...bands[4], gainDb: -9 };
    const s = withFx({ eq: { enabled: true, preset: 'Custom', bands } });
    const low = run(s, sine(60, SR / 2)).l, high = run(s, sine(12000, SR / 2)).l;
    expect(rms(low, 4800) / rms(sine(60, SR / 2), 4800)).toBeGreaterThan(2.2);   // about +9 dB
    expect(rms(high, 4800) / rms(sine(12000, SR / 2), 4800)).toBeLessThan(0.45); // about -9 dB
  });
  it('every named preset exists, has five bands and stays within +-6 dB', () => {
    for (const name of ['Flat', 'Warm', 'Bright', 'Soft', 'Piano Clarity']) { expect(EQ_PRESETS[name]).toHaveLength(5); for (const g of EQ_PRESETS[name]!) expect(Math.abs(g)).toBeLessThanOrEqual(6); }
    expect(Object.values(REVERB_PRESETS).map(p => p.label)).toEqual(['Room', 'Studio', 'Concert Hall', 'Cathedral', 'Plate']);
  });
  it('reverb adds a tail that grows with decay, and is deterministic', () => {
    const imp = (decay: number) => { const x = new Float32Array(SR * 3); x[0] = 0.9; return run(withFx({ reverb: { ...DEFAULT_EFFECTS.reverb, enabled: true, decay, preDelayMs: 0 } }), x).l; };
    const short = imp(0.5), long = imp(3);
    expect(rms(long, SR)).toBeGreaterThan(rms(short, SR) * 3); // more energy after 1 s with the longer decay
    expect(imp(3)).toEqual(long);                               // fresh chain: identical output
  });
  it('pre-delay holds the reverb back', () => {
    const x = new Float32Array(SR); x[0] = 1;
    const y = run(withFx({ reverb: { ...DEFAULT_EFFECTS.reverb, enabled: true, mix: 1, preDelayMs: 100 } }), x).l;
    let first = -1; for (let i = 1; i < y.length; i++) if (Math.abs(y[i]!) > 1e-6) { first = i; break; }
    expect(first).toBeGreaterThanOrEqual(0.1 * SR);
  });
  it('limiter never lets a peak past the ceiling; compressor reduces loud parts', () => {
    const x = sine(200, SR / 2, 1.5);
    const lim = run(withFx({ masterGainDb: 6, limiter: { enabled: true, ceilingDb: -1 } }), x.slice()).l;
    expect(Math.max(...lim.map(Math.abs))).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 1e-6);
    const comp = run(withFx({ compressor: { enabled: true, thresholdDb: -20, ratio: 4, attackMs: 1, releaseMs: 50, makeupDb: 0 } }), sine(200, SR / 2, 0.8)).l;
    expect(rms(comp, 4800)).toBeLessThan(rms(sine(200, SR / 2, 0.8), 4800) * 0.4);
  });
  it('delay repeats the sound after the set time; filters remove rumble', () => {
    const x = new Float32Array(SR); x[0] = 1;
    const y = run(withFx({ delay: { enabled: true, timeMs: 250, feedback: 0, mix: 0.5 } }), x).l;
    expect(Math.abs(y[Math.round(0.25 * SR)]!)).toBeGreaterThan(0.4);
    const hp = run(withFx({ filters: { enabled: true, highpassHz: 200, lowpassHz: 18000 } }), sine(30, SR / 2)).l;
    expect(rms(hp, 4800)).toBeLessThan(rms(sine(30, SR / 2), 4800) * 0.05);
    expect(effectsTailSec(withFx({ delay: { enabled: true, timeMs: 500, feedback: 0.5, mix: 0.3 } }))).toBeGreaterThan(4);
  });
  it('chorus changes the sound without changing its level much', () => {
    const y = run(withFx({ chorus: { enabled: true, rateHz: 1, depthMs: 3, mix: 0.4 } }), sine(440, SR / 2)).l;
    expect(rms(y, 4800)).toBeGreaterThan(0.15); expect(rms(y, 4800)).toBeLessThan(0.6);
  });
  it('normalizes bad stored settings to safe values', () => {
    const n = normalizeEffects({ enabled: 'yes', reverb: { type: 'bathroom', decay: 99, mix: -2 }, eq: { bands: [{ gainDb: 500 }] }, masterGainDb: Infinity });
    expect(n.enabled).toBe(false); expect(n.reverb.type).toBe('hall'); expect(n.reverb.decay).toBe(10); expect(n.reverb.mix).toBe(0); expect(n.eq.bands[0].gainDb).toBe(18); expect(n.masterGainDb).toBe(0);
    expect(normalizeEffects(undefined)).toEqual(DEFAULT_EFFECTS);
  });
});
