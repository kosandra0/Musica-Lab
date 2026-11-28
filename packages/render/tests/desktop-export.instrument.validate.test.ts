// Opt-in (CASES_FILE): exported MP4 files made with a SAMPLED instrument in the real desktop app are compared with a reference render of the
// same composition by the same engine in Node. The audio of the file must (1) be aligned with the reference to within 1 ms (cross-correlation of
// the loudness envelopes over the whole file, immune to local AAC pre-echo), (2) have the same loudness, and (3) not be the basic voice.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MusicalTimeline, pairNotes, parseMidi, renderAudio } from '@musica-lab/core';
import { SoundfontEngine, buildRenderSpec, registerUserBank, unregisterUserBank, userInstrumentId } from '@musica-lab/instruments';
import { decodeAudio, probe } from '../src';

const ENABLED = !!process.env.CASES_FILE;
const FIXTURE = process.env.FIXTURE ?? 'export-full.mid';
const USER_BANK = process.env.USER_BANK;                // optional: an imported SoundFont file (desktop import); USER_PROGRAM picks its preset (default 0)
const INSTRUMENT = USER_BANK ? userInstrumentId('ref', { bank: 0, lsb: 0, program: Number(process.env.USER_PROGRAM ?? 0) }) : (process.env.INSTRUMENT ?? 'sf-0-0-0');
const CASES = ENABLED ? (JSON.parse(readFileSync(process.env.CASES_FILE!, 'utf8')) as { name: string }[]) : [];
const VID = join(process.env.VIDEOS ?? '', 'Musica-Lab');
const SR = 48000;

/** loudness envelope at 1 kHz */
function envelope(x: Float32Array): Float32Array {
  const hop = SR / 1000, n = Math.floor(x.length / hop), out = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < hop; k++) s += Math.abs(x[Math.floor(i * hop) + k]!); out[i] = s / hop; }
  return out;
}
/** lag (ms) at which b best matches a, searching +-maxMs; positive = b is later than a */
function bestLag(a: Float32Array, b: Float32Array, maxMs: number): { lag: number; score: number } {
  let best = -Infinity, lag = 0; const n = Math.min(a.length, b.length) - maxMs - 1;
  for (let l = -maxMs; l <= maxMs; l++) { let c = 0; for (let i = maxMs; i < n; i++) c += a[i]! * b[i + l]!; if (c > best) { best = c; lag = l; } }
  let na = 0, nb = 0; for (let i = maxMs; i < n; i++) { na += a[i]! * a[i]!; nb += b[i + lag]! * b[i + lag]!; }
  return { lag, score: best / Math.sqrt(na * nb + 1e-12) };
}
const rms = (x: Float32Array) => { let s = 0; for (const v of x) s += v * v; return Math.sqrt(s / x.length); };

describe.skipIf(!ENABLED)('exported audio uses the chosen instrument and is aligned with the reference render', () => {
  for (const c of CASES) {
    it(`${c.name}`, async () => {
      const doc = parseMidi(new Uint8Array(readFileSync(join(process.cwd(), 'tests', 'fixtures', FIXTURE))));
      const all = doc.tracks.flatMap(t => t.events);
      const tl = new MusicalTimeline(doc.ppq, all.filter(e => e.type === 'tempo').map(e => ({ tick: e.tick, uspq: e.uspq! })));
      const notes = doc.tracks.flatMap(t => pairNotes(t.events)).map((n, i) => ({ ...n, id: 'i' + i }));
      const controllers = all.filter(e => e.type !== 'noteOn' && e.type !== 'noteOff' && e.type !== 'tempo' && e.type !== 'timeSig' && e.type !== 'meta');
      const sf = readFileSync(join(process.cwd(), 'apps', 'web', 'public', 'soundfonts', 'MuseScore_General.sf3'));
      const eng = await SoundfontEngine.fromBytes(sf.buffer.slice(sf.byteOffset, sf.byteOffset + sf.byteLength));
      if (USER_BANK) {
        const bytes = readFileSync(USER_BANK), ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        const insp = await SoundfontEngine.inspect(ab.slice(0)); if (!insp.ok) throw new Error(insp.error);
        registerUserBank({ id: 'ref', name: 'ref', offset: 64, presets: insp.presets }); eng.addUserBank('ref', ab, 64);
      }
      const r = eng.render(buildRenderSpec({ notes, controllers, timeline: tl, channelInstruments: { 0: INSTRUMENT }, sampleRate: SR, tailSec: 1, pedal: 'respect' }).spec)!;
      const ref = new Float32Array(r.left.length); for (let i = 0; i < ref.length; i++) ref[i] = (r.left[i]! + r.right[i]!) * Math.SQRT1_2; // same downmix as FFmpeg (-ac 1)
      const basic = renderAudio(notes, tl, { sampleRate: SR, tailSec: 1, pedal: 'respect', cc64: controllers.filter(e => e.type === 'cc' && e.a === 64).map(e => ({ tick: e.tick, value: e.b ?? 0 })) }).samples;

      const file = join(VID, c.name + '.mp4');
      expect(existsSync(file)).toBe(true);
      const got = decodeAudio(file, SR);
      const info = probe(file);
      const eRef = envelope(ref), eGot = envelope(got), eBasic = envelope(basic);
      const vsRef = bestLag(eRef, eGot, 120), vsBasic = bestLag(eBasic, eGot, 120);
      const gain = rms(got.subarray(0, Math.min(got.length, ref.length))) / rms(ref.subarray(0, Math.min(got.length, ref.length)));
      console.log(`[instrument ${c.name}]`, JSON.stringify({ instrument: INSTRUMENT, audioSec: info.audioDuration, videoSec: info.videoDuration, lagVsSampledReferenceMs: vsRef.lag, correlationVsReference: +vsRef.score.toFixed(4), correlationVsBasicVoice: +vsBasic.score.toFixed(4), loudnessRatio: +gain.toFixed(3) }));
      expect(Math.abs(vsRef.lag)).toBeLessThanOrEqual(1);               // no latency offset between the engine's audio and the file's audio
      expect(vsRef.score).toBeGreaterThan(0.97);                         // it IS the sampled instrument's audio
      expect(vsRef.score).toBeGreaterThan(vsBasic.score + 0.02);         // and not the basic voice
      expect(gain).toBeGreaterThan(0.8); expect(gain).toBeLessThan(1.25); // same loudness (AAC aside)
      expect(Math.abs(info.audioDuration - info.videoDuration)).toBeLessThan(1 / 30 + 0.03);
    }, 120000);
  }
  if (USER_BANK) it('cleanup', () => { unregisterUserBank('ref'); });
});
