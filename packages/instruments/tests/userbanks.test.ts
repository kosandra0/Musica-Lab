import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BasicInstrument, BasicPreset, BasicSample, BasicSoundBank, GeneratorTypes, SampleTypes } from 'spessasynth_core';
import {
  SoundfontEngine, buildRenderSpec, checkSoundFontHeader, findInstrument, freeUserBankOffset, registerUserBank, selectablePresets, unregisterUserBank,
  userBankForOffset, userInstrumentId, userInstruments, type RenderSpec,
} from '../src';

const SF3 = fileURLToPath(new URL('../../../apps/web/public/soundfonts/MuseScore_General.sf3', import.meta.url));

/** A tiny synthetic SoundFont (looped harmonic waves), made with the engine's own writer: no third-party audio. */
function makeBank(name: string, programs: number[], harmonics: number[][], bankMsb = 0): ArrayBuffer {
  const bank = new BasicSoundBank(); bank.soundBankInfo.name = name;
  programs.forEach((prog, i) => {
    const sr = 44100, n = sr, data = new Float32Array(n);
    for (let k = 0; k < n; k++) { let v = 0; harmonics[i]!.forEach((a, j) => { v += a * Math.sin(2 * Math.PI * 261.6256 * (j + 1) * k / sr); }); data[k] = v * 0.4; }
    const smp = new BasicSample(`${name} wave ${i}`, sr, 60, 0, SampleTypes.monoSample, 2000, n - 2000); smp.setAudioData(data, sr); bank.addSamples(smp);
    const inst = new BasicInstrument(); inst.name = `${name} inst ${i}`; inst.createZone(smp).setGenerator(GeneratorTypes.sampleModes, 1); bank.addInstruments(inst);
    const pr = new BasicPreset(bank); pr.name = `${name} ${i}`; pr.program = prog; pr.bankMSB = bankMsb; pr.bankLSB = 0; pr.createZone(inst); bank.addPresets(pr);
  });
  return bank.writeSF2();
}
const copy = (b: ArrayBuffer): ArrayBuffer => b.slice(0);
const rms = (a: Float32Array): number => { let s = 0; for (const v of a) s += v * v; return Math.sqrt(s / a.length); };

describe('imported SoundFont banks', () => {
  const good = makeBank('Test', [0, 5], [[1], [1, 0, 0.5, 0, 0.3]]);

  it('header checks give clear messages', () => {
    const head = (s: string) => new Uint8Array([...Buffer.from(s, 'latin1')]);
    expect(checkSoundFontHeader(new Uint8Array(new Uint8Array(good, 0, 12)), good.byteLength)).toBeNull();
    expect(checkSoundFontHeader(head('RIFF\0\0\0\0sfbk'), 12)).toMatch(/too small/);
    expect(checkSoundFontHeader(head('RIFF\0\0\0\0DLS '), 5000)).toMatch(/DLS/);
    expect(checkSoundFontHeader(head('MThd\0\0\0\0\0\0\0\0'), 5000)).toMatch(/not a SoundFont/);
  });

  it('inspect lists presets of a valid bank and refuses broken ones with a reason, never throwing', async () => {
    const ok = await SoundfontEngine.inspect(copy(good));
    expect(ok.ok).toBe(true);
    if (ok.ok) { expect(ok.melodic).toBe(2); expect(ok.selectable).toBe(2); expect(ok.presets.map(p => p.program).sort()).toEqual([0, 5]); }
    const truncated = await SoundfontEngine.inspect(copy(good).slice(0, Math.floor(good.byteLength / 2)));
    expect(truncated.ok).toBe(false);
    const junk = new Uint8Array(5000).map((_, i) => (i * 31 + 7) & 255).buffer;
    const bad = await SoundfontEngine.inspect(junk);
    expect(bad.ok).toBe(false); if (!bad.ok) expect(bad.error).toMatch(/not a SoundFont/);
    const dls = new Uint8Array(copy(good)); dls.set(Buffer.from('DLS ', 'latin1'), 8);
    const d = await SoundfontEngine.inspect(dls.buffer); expect(d.ok).toBe(false); if (!d.ok) expect(d.error).toMatch(/DLS/);
    // damage that leaves the bank playable is accepted, and its play-test says so (checked instruments, none silent)
    const tail = new Uint8Array(copy(good)); tail.fill(0xff, tail.length - 3000, tail.length - 2000);
    const still = await SoundfontEngine.inspect(tail.buffer); expect(still.ok).toBe(true); if (still.ok) { expect(still.checked).toBe(2); expect(still.silent).toEqual([]); }
    // erased sample audio: every instrument is silent, so the bank is refused with a reason instead of being loaded silently
    const hole = new Uint8Array(copy(good)); hole.fill(0, 1000, 200000);
    const silent = await SoundfontEngine.inspect(hole.buffer); expect(silent.ok).toBe(false); if (!silent.ok) expect(silent.error).toMatch(/damaged|produced any sound/);
    const high = await SoundfontEngine.inspect(makeBank('High', [0], [[1]], 20));
    expect(high.ok).toBe(false); if (!high.ok) expect(high.error).toMatch(/bank number/);
  });

  it('registry: offsets, ids and the catalog see imported instruments; unregistering removes them', async () => {
    const insp = await SoundfontEngine.inspect(copy(good)); if (!insp.ok) throw new Error('inspect');
    const off = freeUserBankOffset()!; expect(off).toBe(64);
    registerUserBank({ id: 'abc', name: 'Test', offset: off, presets: insp.presets });
    try {
      expect(userBankForOffset(64)?.id).toBe('abc'); expect(userBankForOffset(71)?.id).toBe('abc'); expect(userBankForOffset(72)).toBeUndefined(); expect(userBankForOffset(0)).toBeUndefined();
      expect(freeUserBankOffset()).toBe(72);
      const list = userInstruments(); expect(list).toHaveLength(2);
      const id = userInstrumentId('abc', { bank: 0, lsb: 0, program: 5 });
      expect(findInstrument(id)?.bank).toBe(64); expect(findInstrument(id)?.program).toBe(5); expect(selectablePresets(insp.presets)).toHaveLength(2);
    } finally { unregisterUserBank('abc'); }
    expect(userInstruments()).toHaveLength(0); expect(findInstrument('user:abc:0:0:5')).toBeUndefined();
  });

  it('renders imported presets next to the built-in bank: audible, different from each other, built-in piano unchanged', async () => {
    const eng = await SoundfontEngine.fromBytes(new Uint8Array(readFileSync(SF3)).buffer.slice(0));
    const insp = await SoundfontEngine.inspect(copy(good)); if (!insp.ok) throw new Error('inspect');
    registerUserBank({ id: 'abc', name: 'Test', offset: 64, presets: insp.presets });
    try {
      const spec = (bank: number, program: number): RenderSpec => ({ sampleRate: 44100, channels: [{ channel: 0, bank, bankLsb: 0, program }], totalSamples: 44100 * 2, events: [{ sample: 0, kind: 'noteOn', channel: 0, pitch: 60, velocity: 100 }, { sample: 44100, kind: 'noteOff', channel: 0, pitch: 60 }] });
      const left = (sp: RenderSpec): Float32Array => { const r = eng.render(sp); if (!r) throw new Error('render cancelled'); return r.left; };
      const before = left(spec(0, 0));
      eng.addUserBank('abc', copy(good), 64);
      expect(eng.hasUserBank('abc')).toBe(true);
      const sine = left(spec(64, 0)), hollow = left(spec(64, 5)), after = left(spec(0, 0));
      expect(rms(sine)).toBeGreaterThan(0.01); expect(rms(hollow)).toBeGreaterThan(0.01);
      let diff = 0; for (let i = 0; i < 44100; i++) diff += Math.abs(sine[i]! - hollow[i]!); expect(diff).toBeGreaterThan(50);
      expect(Array.from(after.slice(0, 5000))).toEqual(Array.from(before.slice(0, 5000))); // built-in bank is bit-identical with and without an imported bank attached
      // an imported preset keeps the engine rules: renders are bit-identical when repeated
      expect(Array.from(left(spec(64, 5)).slice(0, 5000))).toEqual(Array.from(hollow.slice(0, 5000)));
      // live synthesizer sees the imported bank too
      const live = eng.createLive(44100, [{ channel: 0, bank: 64, bankLsb: 0, program: 5 }]);
      live.noteOn(0, 60, 100); const l = new Float32Array(128), r = new Float32Array(128); let peak = 0;
      for (let b = 0; b < 40; b++) { live.block(l, r, 128); for (const v of l) peak = Math.max(peak, Math.abs(v)); }
      live.dispose(); expect(peak).toBeGreaterThan(0.02);
      eng.removeUserBank('abc'); expect(eng.hasUserBank('abc')).toBe(false);
      expect(buildRenderSpec).toBeTypeOf('function');
    } finally { unregisterUserBank('abc'); }
  }, 120000);
});
