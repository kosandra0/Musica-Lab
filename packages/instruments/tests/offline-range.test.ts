import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_RANGE_OCTAVES, SoundfontEngine, type PerfEvent, type RenderSpec } from '../src';

// Keys outside an instrument's sampled range must sound at their true pitch in Studio playback (StreamSynth) and in the offline render used
// by audio and 2D/3D video export, exactly as they do when played live (v1.1.2). Every key 0-127 is checked on several presets.
const RATE = 48000, STEP = Math.round(RATE * 0.35), HOLD = Math.round(RATE * 0.25);
const bytes = (...p: string[]) => { const f = readFileSync(join(process.cwd(), 'apps', 'web', 'public', 'soundfonts', ...p)); return f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength); };

/** strongest frequency (1/48-octave steps, 15 Hz - 16 kHz) over 20-200 ms of a note */
function dominant(x: Float32Array, at: number): number {
  const a = at + Math.floor(RATE * 0.02), n = Math.floor(RATE * 0.18);
  let hz = 0, best = -1;
  for (let f = 15; f < 16000; f *= 2 ** (1 / 48)) {
    const w = (2 * Math.PI * f) / RATE; let re = 0, im = 0;
    for (let i = 0; i < n; i += 1) { const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n), v = x[a + i]! * h; re += v * Math.cos(w * i); im -= v * Math.sin(w * i); }
    const m = re * re + im * im; if (m > best) { best = m; hz = f; }
  }
  return hz;
}
/** normalised autocorrelation of x at a (fractional) lag T, over L samples from a */
function ac(x: Float32Array, a: number, L: number, T: number): number {
  const i0 = Math.floor(T), fr = T - i0; let xy = 0, xx = 0, yy = 0;
  for (let i = a; i < a + L; i++) { const y = x[i + i0]! * (1 - fr) + x[i + i0 + 1]! * fr; xy += x[i]! * y; xx += x[i]! ** 2; yy += y * y; }
  return xy / Math.sqrt(xx * yy + 1e-20);
}
/** period of key k in samples at `rate`, with `cents` of tuning */
const period = (k: number, rate: number, cents = 0) => rate / (440 * 2 ** ((k - 69) / 12 + cents / 1200));
const peakOf = (x: Float32Array, at: number) => { let p = 0; for (let i = at; i < at + HOLD; i++) p = Math.max(p, Math.abs(x[i]!)); return p; };
/** all 128 keys one after another (each held 0.25 s), on channel 0 */
function scale(bank: number, program: number, keys: number[]): RenderSpec {
  const events: PerfEvent[] = [];
  keys.forEach((k, i) => { events.push({ sample: i * STEP, kind: 'noteOn', channel: 0, pitch: k, velocity: 100 }, { sample: i * STEP + HOLD, kind: 'noteOff', channel: 0, pitch: k }); });
  return { sampleRate: RATE, channels: [{ channel: 0, bank, bankLsb: 0, program }], events, totalSamples: keys.length * STEP + RATE };
}
const ALL = Array.from({ length: 128 }, (_, k) => k);

async function engine(): Promise<SoundfontEngine> {
  const eng = await SoundfontEngine.fromBytes(bytes('MuseScore_General.sf3'));
  eng.addUserBank('bundled-upright-kw', bytes('pianos', 'UprightPianoKW-20220221.sf2'), 56);
  return eng;
}

describe('notes outside a bank\'s sampled range in playback and export', () => {
  const presets = [
    { name: 'Grand Piano', bank: 0, program: 0 },
    { name: 'Mellow Grand', bank: 8, program: 0 },
    { name: 'Warm Upright (Kawai)', bank: 56, program: 0 },
    { name: 'Flute', bank: 0, program: 73 },
  ];
  for (const p of presets) {
    it(`${p.name}: every key 0-127 with a sample within ${MAX_RANGE_OCTAVES} octaves sounds, in the right octave`, async () => {
      const eng = await engine(), HI = 96000; // a high rate keeps the shortest periods (key 127: 7.7 samples) measurable
      const has = eng.sampledKeys(p.bank, 0, p.program);
      expect(has.indexOf(true)).toBeGreaterThanOrEqual(0);
      const silent: number[] = [], wrong: string[] = [], unplayable: number[] = [];
      const measure = (k: number) => {
        // each key rendered on its own (no release tails of other notes): a fresh render, as an export does
        const T = period(k, HI), a = Math.max(Math.floor(HI * 0.05), Math.floor(2 * T)), L = Math.max(Math.floor(3 * T), 4800); // whole periods, so a key and its source compare at the same point of the waveform
        const r = eng.render({ sampleRate: HI, channels: [{ channel: 0, bank: p.bank, bankLsb: 0, program: p.program }], events: [{ sample: 0, kind: 'noteOn', channel: 0, pitch: k, velocity: 100 }], totalSamples: a + L + Math.ceil(T) + 2 })!;
        // periodic at the key's own period and not at half of it (an octave too high); an octave too low fails the first part
        const atT = ac(r.left, a, L, T), half = ac(r.left, a, L, T / 2);
        return { peak: r.peak, atT, half, ok: atT > 0.35 && atT - half > 0.25 };
      };
      for (const k of ALL) {
        let ref = has[k] ? k : -1;
        for (let n = 1; ref < 0 && n <= MAX_RANGE_OCTAVES; n++) { const c = k + (k >= 64 ? -12 : 12) * n; if (c >= 0 && c <= 127 && has[c]) ref = c; }
        if (ref < 0) { unplayable.push(k); continue; } // no sample within reach: reported by sampledKeys, nothing to play
        if (ref === k) continue; // the bank's own keys are not changed by the fallback
        const m = measure(k);
        if (m.peak < 0.01) { silent.push(k); continue; }
        // the fallback plays the source key's sample n octaves away: it must measure cleanly in the right octave, or measure like its
        // source key (some recorded keys are too inharmonic for this measure, and the fallback copies exactly that sample)
        const src = measure(ref);
        const likeSource = Math.abs(m.atT - src.atT) <= 0.15 && Math.abs(m.half - src.half) <= 0.15;
        if (!(m.ok || likeSource))
          wrong.push(`${k} (from ${ref}): r(T) ${m.atT.toFixed(2)} / ${src.atT.toFixed(2)}, r(T/2) ${m.half.toFixed(2)} / ${src.half.toFixed(2)}`);
      }
      expect(silent).toEqual([]);
      expect(wrong).toEqual([]);
      console.log(`${p.name}: sampled ${has.filter(Boolean).length} keys (${has.indexOf(true)}-${has.lastIndexOf(true)}); fallback-playable ${128 - has.filter(Boolean).length - unplayable.length}; unplayable ${unplayable.length ? unplayable.join(',') : 'none'}`);
    }, 600000);
  }

  it('Studio playback (StreamSynth) gives the same pitches as the export render, and the MIDI notes stay unchanged', async () => {
    const eng = await engine();
    const keys = [0, 5, 11, 12, 60, 108, 109, 115, 120, 127];
    const spec = scale(0, 0, keys), before = JSON.stringify(spec);
    const off = eng.render(spec)!;
    const st = eng.createStream(RATE); st.load(spec, 0, true);
    const l = new Float32Array(spec.totalSamples), r = new Float32Array(spec.totalSamples);
    for (let at = 0; at < spec.totalSamples; at += 1024) { const n = Math.min(1024, spec.totalSamples - at), a = new Float32Array(n), b = new Float32Array(n); st.render(a, b); l.set(a, at); r.set(b, at); }
    st.dispose();
    keys.forEach((k, i) => {
      expect(peakOf(l, i * STEP), `stream key ${k}`).toBeGreaterThan(0.003);
      const a = dominant(off.left, i * STEP), b = dominant(l, i * STEP);
      expect(Math.abs(Math.log2(a / b)), `key ${k}: export ${a.toFixed(1)} Hz, playback ${b.toFixed(1)} Hz`).toBeLessThan(0.03);
      // onset: both paths start the note on the same sample (within 1 ms)
      const onset = (x: Float32Array) => { const s = i * STEP; for (let j = s; j < s + HOLD; j++) if (Math.abs(x[j]!) > 0.002) return j - s; return -1; };
      expect(Math.abs(onset(off.left) - onset(l))).toBeLessThanOrEqual(48);
    });
    expect(JSON.stringify(spec)).toBe(before);
  }, 300000);

  it('overlaps, note-off, pedal, pitch bend, fine tuning, two tracks and instrument changes follow out-of-range notes; renders repeat bit-identically', async () => {
    const eng = await engine();
    const S = (t: number) => Math.round(t * RATE);
    const rpn1 = (v: number): PerfEvent[] => [[101, 0], [100, 1], [6, v], [38, 0], [101, 127], [100, 127]].map(([controller, value]) => ({ sample: 0, kind: 'cc' as const, channel: 0, controller: controller!, value: value! }));
    const events = (withOffs: boolean, low = 2): PerfEvent[] => [
      ...rpn1(96), // fine tuning +50 cents (RPN 1), as the Sound panel sends it
      { sample: S(0.0), kind: 'noteOn', channel: 0, pitch: low, velocity: 90 },     // out of range (low keys ring long)
      { sample: S(0.25), kind: 'noteOn', channel: 0, pitch: low, velocity: 90 },    // struck again while it sounds (overlap)
      ...(withOffs ? [{ sample: S(0.45), kind: 'noteOff', channel: 0, pitch: low }, { sample: S(0.6), kind: 'noteOff', channel: 0, pitch: low }] as PerfEvent[] : [{ sample: S(1.3), kind: 'noteOff', channel: 0, pitch: low }] as PerfEvent[]),
      { sample: S(1.5), kind: 'noteOn', channel: 0, pitch: 5, velocity: 100 },    // out of range, low
      { sample: S(2.1), kind: 'noteOff', channel: 0, pitch: 5 },
      // pedal held on the second track (upright, sampled from key 21): key 3 is played two octaves up on a hidden channel created while
      // the pedal is down; it keeps ringing after its note-off, then stops when the pedal is released
      { sample: S(2.5), kind: 'cc', channel: 1, controller: 64, value: 127 },
      { sample: S(2.5), kind: 'noteOn', channel: 1, pitch: 3, velocity: 100 },
      { sample: S(2.7), kind: 'noteOff', channel: 1, pitch: 3 },
      { sample: S(3.5), kind: 'cc', channel: 1, controller: 64, value: 0 },
      // pitch bend to +2 semitones while an out-of-range key sounds
      { sample: S(4.5), kind: 'noteOn', channel: 0, pitch: 5, velocity: 100 },
      { sample: S(4.8), kind: 'bend', channel: 0, value: 16383 },
      { sample: S(5.4), kind: 'noteOff', channel: 0, pitch: 5 },
      { sample: S(5.5), kind: 'bend', channel: 0, value: 8192 },
      // a second track (channel 1, another instrument) plays the same out-of-range pitch at the same time
      { sample: S(6.0), kind: 'noteOn', channel: 1, pitch: 115, velocity: 100 },
      { sample: S(6.0), kind: 'noteOn', channel: 0, pitch: 115, velocity: 100 },
      { sample: S(6.4), kind: 'noteOff', channel: 0, pitch: 115 },
      { sample: S(6.4), kind: 'noteOff', channel: 1, pitch: 115 },
      // instrument change on channel 0, then an out-of-range key: the hidden channel follows the new instrument
      { sample: S(7.0), kind: 'program', channel: 0, bank: 0, bankLsb: 0, program: 73 },
      { sample: S(7.1), kind: 'noteOn', channel: 0, pitch: 110, velocity: 100 },
      { sample: S(7.5), kind: 'noteOff', channel: 0, pitch: 110 },
    ];
    const spec = (withOffs: boolean, low = 2): RenderSpec => ({ sampleRate: RATE, channels: [{ channel: 0, bank: 0, program: 0 }, { channel: 1, bank: 56, program: 0 }], events: events(withOffs, low), totalSamples: S(9.0) });
    const a = eng.render(spec(true))!, b = eng.render(spec(true))!, held = eng.render(spec(false))!;
    expect(Array.from(a.left.subarray(0, S(8.8)))).toEqual(Array.from(b.left.subarray(0, S(8.8)))); // no state carried over between renders
    const rms = (x: Float32Array, t0: number, t1: number) => { let s = 0; for (let i = S(t0); i < S(t1); i++) s += x[i]! ** 2; return Math.sqrt(s / (S(t1) - S(t0))); };
    // the remapped key sounds, and its note-offs end it like those of the sampled key it is played on (14, one octave up)
    expect(rms(a.left, 0.05, 0.2)).toBeGreaterThan(0.002);
    const sampledOff = eng.render(spec(true, 14))!, sampledHeld = eng.render(spec(false, 14))!;
    const fallbackDrop = rms(a.left, 0.85, 0.95) / rms(held.left, 0.85, 0.95), sampledDrop = rms(sampledOff.left, 0.85, 0.95) / rms(sampledHeld.left, 0.85, 0.95);
    expect(fallbackDrop).toBeLessThan(0.6);
    expect(Math.abs(Math.log(fallbackDrop / sampledDrop))).toBeLessThan(Math.log(1.6));
    // fine tuning reaches the hidden channel: key 5 is periodic at its +50-cent period, clearly more than at the untuned one
    const L = 3 * Math.ceil(period(5, RATE));
    const tuned = ac(a.left, S(1.55), L, period(5, RATE, 50)), untuned = ac(a.left, S(1.55), L, period(5, RATE));
    expect(tuned).toBeGreaterThan(untuned + 0.1);
    // pedal: still sounding after the note-off, quiet after the pedal is released
    const noPedal = eng.render({ ...spec(true), events: spec(true).events.filter(e => !(e.kind === 'cc' && e.controller === 64)) })!;
    expect(rms(a.left, 3.0, 3.4)).toBeGreaterThan(rms(noPedal.left, 3.0, 3.4) * 3);
    expect(rms(a.left, 4.2, 4.45)).toBeLessThan(rms(a.left, 3.0, 3.4) / 10);
    // pitch bend reaches the hidden channel: +2 semitones (+50 cents of tuning) after the bend
    const bent = ac(a.left, S(4.95), L, period(5, RATE, 250)), unbent = ac(a.left, S(4.95), L, period(5, RATE, 50));
    expect(bent).toBeGreaterThan(unbent + 0.1);
    // two tracks on the same out-of-range pitch both sound; the new instrument's out-of-range note sounds
    const one = eng.render({ ...spec(true), events: spec(true).events.filter(e => e.channel === 0 || e.sample < S(5.9)) })!;
    expect(rms(a.left, 6.05, 6.35)).toBeGreaterThan(rms(one.left, 6.05, 6.35) * 1.1);
    expect(rms(a.left, 7.15, 7.45)).toBeGreaterThan(0.002);
  }, 300000);
});
