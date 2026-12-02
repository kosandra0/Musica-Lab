import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SoundfontEngine } from '../src';

const RATE = 48000;
const bytes = () => { const f = readFileSync(join(process.cwd(), 'apps', 'web', 'public', 'soundfonts', 'MuseScore_General.sf3')); return f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength); };
const PIANO = [{ channel: 0, bank: 0, program: 0 }];

/**
 * Fast chords with the pedal down for `seconds`. Counts voices the synthesizer had to cut off (no free voice when a key started), the
 * slowest key press, and how many audio blocks (128 frames, budget 2.67 ms) took longer than their budget.
 */
function fastPedalChords(live: ReturnType<SoundfontEngine['createLive']>, seconds: number): { cutOff: number; worstNoteOnMs: number; overBudget: number; blocks: number } {
  const s = live as unknown as { synth: { assignVoice: () => unknown; voices: { isActive: boolean }[]; systemParameters: { voiceCap: number } } };
  const core = s.synth, orig = core.assignVoice.bind(core); let cutOff = 0;
  core.assignVoice = () => { let free = false; for (let i = 0; i < core.systemParameters.voiceCap; i++) if (!core.voices[i]!.isActive) { free = true; break; } if (!free) cutOff++; return orig(); };
  const l = new Float32Array(128), r = new Float32Array(128); let seed = 1, worst = 0, overBudget = 0; const held: number[] = [];
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  live.cc(0, 64, 127);
  const blocks = Math.floor((RATE * seconds) / 128);
  for (let b = 0; b < blocks; b++) {
    if (b % 45 === 0) { // six keys every 120 ms
      for (const k of held.splice(0)) live.noteOff(0, k);
      for (let j = 0; j < 6; j++) { const k = 36 + Math.floor(rand() * 60), t = performance.now(); live.noteOn(0, k, 60 + Math.floor(rand() * 60)); worst = Math.max(worst, performance.now() - t); held.push(k); }
    }
    const t = performance.now(); live.block(l, r, 128); if (performance.now() - t > (128 / RATE) * 1000) overBudget++;
  }
  return { cutOff, worstNoteOnMs: worst, overBudget, blocks };
}

describe('live playing with many keys', () => {
  it('never cuts a sounding voice off (old sounds fade out early instead)', async () => {
    const eng = await SoundfontEngine.fromBytes(bytes());
    const live = eng.createLive(RATE, PIANO); live.limitVoices(128);
    expect(fastPedalChords(live, 6).cutOff).toBe(0);
    live.dispose();
  }, 300000);
  it('plays samples unpacked by another engine (a background worker) without unpacking on the audio thread', async () => {
    const worker = await SoundfontEngine.fromBytes(bytes()), audio = await SoundfontEngine.fromBytes(bytes());
    const list = worker.liveSamples(PIANO);
    expect(list.length).toBeGreaterThan(20);
    const decoded = list.map(s => worker.decodeSample(s.bank, s.index)!);
    audio.installSamples(decoded);
    const live = audio.createLive(RATE, PIANO); live.limitVoices(128);
    // cold, an unpacked key took up to about 110 ms here; installed, a key starts in a few milliseconds. Single blocks can still
    // be slowed by the operating system on this PC, so the check is on the share of blocks over budget (a real dropout needs many).
    const r = fastPedalChords(live, 4);
    expect(r.worstNoteOnMs).toBeLessThan(15);
    expect(r.overBudget / r.blocks).toBeLessThan(0.02);
    live.dispose();
  }, 300000);
  it('unpacks the samples of a bundled piano from its own bank', async () => {
    const eng = await SoundfontEngine.fromBytes(bytes());
    const f = readFileSync(join(process.cwd(), 'apps', 'web', 'public', 'soundfonts', 'pianos', 'UprightPianoKW-20220221.sf2'));
    eng.addUserBank('bundled-upright-kw', f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength), 56);
    const list = eng.liveSamples([{ channel: 0, bank: 56, program: 0 }]);
    expect(list.length).toBeGreaterThan(10);
    expect(new Set(list.map(s => s.bank))).toEqual(new Set(['bundled-upright-kw']));
    expect(eng.decodeSample(list[0]!.bank, list[0]!.index)!.data.length).toBeGreaterThan(1000);
  }, 300000);
});
