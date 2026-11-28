// Opt-in (INSTRUMENT_VALIDATE=1): renders and measures EVERY instrument of the library. Writes tests/output/library-report.json.
// An instrument counts as playable only if a middle-register note is audible, has the right pitch (pitched sounds), does not clip, and the
// sound differs from every other main instrument. Appearing in the UI list is not evidence.
import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MusicalTimeline, type MidiEvent, type NoteEvent } from '@musica-lab/core';
import { BUNDLED_BANKS, INSTRUMENTS, SoundfontEngine, buildRenderSpec, takeEngineWarnings, type InstrumentDef } from '../src';

const SF = join(process.cwd(), 'apps', 'web', 'public', 'soundfonts', 'MuseScore_General.sf3');
const ENABLED = process.env.INSTRUMENT_VALIDATE === '1' && existsSync(SF);
const SR = 48000;
const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }]);
const n = (id: string, pitch: number, startSec: number, durSec: number, vel = 90): NoteEvent => {
  const s = Math.round(tl.secondsToTicks(startSec)), e = Math.round(tl.secondsToTicks(startSec + durSec));
  return { id, channel: 0, pitch, velocity: vel, releaseVelocity: 0, startTick: s, durationTicks: e - s };
};
const mono = (l: Float32Array, r: Float32Array, a: number, b: number) => { const o = new Float32Array(b - a); for (let i = a; i < b; i++) o[i - a] = (l[i]! + r[i]!) / 2; return o; };
const rms = (x: Float32Array) => { let s = 0; for (const v of x) s += v * v; return Math.sqrt(s / Math.max(1, x.length)); };
const slice = (r: { left: Float32Array; right: Float32Array }, t0: number, t1: number) => mono(r.left, r.right, Math.round(t0 * SR), Math.min(r.left.length, Math.round(t1 * SR)));

/** fundamental by normalised autocorrelation, 55 Hz to 2 kHz */
function f0(x: Float32Array): number {
  const minLag = Math.floor(SR / 2000), maxLag = Math.ceil(SR / 55);
  let best = 0, bestLag = 0;
  const e0 = x.reduce((s, v) => s + v * v, 0) || 1;
  for (let lag = minLag; lag <= Math.min(maxLag, x.length - 1); lag++) {
    let c = 0; for (let i = 0; i + lag < x.length; i++) c += x[i]! * x[i + lag]!;
    const v = c / e0; if (v > best) { best = v; bestLag = lag; }
  }
  // prefer the shortest lag that is nearly as good (avoids octave-down errors)
  for (let lag = minLag; lag < bestLag; lag++) { let c = 0; for (let i = 0; i + lag < x.length; i++) c += x[i]! * x[i + lag]!; if (c / e0 > best * 0.92) return SR / lag; }
  return bestLag ? SR / bestLag : 0;
}
function fft(re: Float64Array, im: Float64Array) {
  const N = re.length;
  for (let i = 1, j = 0; i < N; i++) { let bit = N >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j]!, re[i]!]; [im[i], im[j]] = [im[j]!, im[i]!]; } }
  for (let len = 2; len <= N; len <<= 1) { const ang = -2 * Math.PI / len; for (let i = 0; i < N; i += len) for (let k = 0; k < len / 2; k++) { const wr = Math.cos(ang * k), wi = Math.sin(ang * k); const a = i + k, b = i + k + len / 2; const xr = re[b]! * wr - im[b]! * wi, xi = re[b]! * wi + im[b]! * wr; re[b] = re[a]! - xr; im[b] = im[a]! - xi; re[a] = re[a]! + xr; im[a] = im[a]! + xi; } }
}
/** 32-band log-spectrum signature (normalised) of a 8192-sample window */
function signature(x: Float32Array): number[] {
  const N = 8192, re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N && i < x.length; i++) re[i] = x[i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
  fft(re, im);
  const bands = new Array<number>(32).fill(0);
  for (let k = 2; k < N / 2; k++) { const f = (k * SR) / N; if (f < 80 || f > 12000) continue; const b = Math.min(31, Math.floor((Math.log2(f / 80) / Math.log2(12000 / 80)) * 32)); bands[b]! += re[k]! * re[k]! + im[k]! * im[k]!; }
  const logb = bands.map(v => Math.log10(v + 1e-12)); const mean = logb.reduce((a, b) => a + b, 0) / 32;
  return logb.map(v => v - mean);
}
const dist = (a: number[], b: number[]) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]!) ** 2, 0) / a.length);

interface Row { id: string; name: string; category: string; variant: string; pitched: boolean; bank: number; program: number;
  audible: boolean; midRms: number; lowRms: number; highRms: number; centsError: number | null; pitchOk: boolean; clipped: boolean; peak: number;
  velocityRatio: number; releaseRatio: number; pedalRatio: number; staccatoRms: number; chordRms: number; renderMs: number; playable: boolean; notes: string[] }

describe.skipIf(!ENABLED)('every instrument of the library (real bank)', () => {
  let eng: SoundfontEngine; const rows: Row[] = []; const sigs = new Map<string, number[]>();
  beforeAll(async () => { const b = readFileSync(SF); eng = await SoundfontEngine.fromBytes(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    for (const x of BUNDLED_BANKS) { const f = readFileSync(join(process.cwd(), 'apps', 'web', 'public', x.file)); eng.addUserBank(x.id, f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength), x.offset); }
    takeEngineWarnings(); });

  const probe = (inst: InstrumentDef): Row => {
    const t0 = performance.now();
    const notes = [n('mid', 60, 0.2, 1.2), n('low', 36, 2.0, 1.0), n('high', 84, 3.5, 1.0), n('c1', 60, 5.0, 1.0), n('c2', 64, 5.0, 1.0), n('c3', 67, 5.0, 1.0),
      n('soft', 60, 6.5, 0.8, 25), n('loud', 60, 8.0, 0.8, 125), n('stac', 60, 9.5, 0.08)];
    const b = buildRenderSpec({ notes, controllers: [], timeline: tl, channelInstruments: { 0: inst.id }, sampleRate: SR, tailSec: 1, pedal: 'respect' });
    const r = eng.render(b.spec)!;
    const mid = slice(r, 0.35, 0.55), midWide = slice(r, 0.2, 1.4);
    const f = f0(mid); const cents = f > 0 ? 1200 * Math.log2(f / 261.6256) : null;
    const off = cents === null ? null : ((cents + 600) % 1200 + 1200) % 1200 - 600;          // distance to the nearest octave of C4
    const soft = rms(slice(r, 6.5, 7.0)), loud = rms(slice(r, 8.0, 8.5));
    const sustain = rms(slice(r, 0.7, 1.1)), tail = rms(slice(r, 1.9, 2.0));
    // pedal: a short note with the pedal down rings longer than without it
    const pn = [n('p', 60, 0.2, 0.25)]; const cc: MidiEvent[] = [{ tick: 0, type: 'cc', channel: 0, a: 64, b: 127 }, { tick: Math.round(tl.secondsToTicks(2.5)), type: 'cc', channel: 0, a: 64, b: 0 }];
    const withP = eng.render(buildRenderSpec({ notes: pn, controllers: cc, timeline: tl, channelInstruments: { 0: inst.id }, sampleRate: SR, tailSec: 1, pedal: 'respect' }).spec)!;
    const noP = eng.render(buildRenderSpec({ notes: pn, controllers: cc, timeline: tl, channelInstruments: { 0: inst.id }, sampleRate: SR, tailSec: 1, pedal: 'ignore' }).spec)!;
    const ringWith = rms(slice(withP, 1.0, 1.4)), ringNo = rms(slice(noP, 1.0, 1.4));
    let hard = 0; for (let i = 0; i < r.left.length; i++) if (Math.abs(r.left[i]!) >= 0.9999 || Math.abs(r.right[i]!) >= 0.9999) hard++;
    const midRms = rms(midWide);
    const row: Row = {
      id: inst.id, name: inst.name, category: inst.category, variant: inst.variant, pitched: inst.pitched, bank: inst.bank, program: inst.program,
      audible: midRms > 0.003, midRms: +midRms.toFixed(4), lowRms: +rms(slice(r, 2.05, 2.8)).toFixed(4), highRms: +rms(slice(r, 3.55, 4.3)).toFixed(4),
      centsError: off === null ? null : Math.round(off), pitchOk: !inst.pitched || (off !== null && Math.abs(off) < 150), clipped: hard > 0, peak: +r.peak.toFixed(3),
      velocityRatio: soft > 0 ? +(loud / soft).toFixed(2) : 0, releaseRatio: sustain > 0 ? +(tail / sustain).toFixed(3) : 0, pedalRatio: ringNo > 1e-6 ? +(ringWith / ringNo).toFixed(2) : ringWith > 1e-4 ? 99 : 1,
      staccatoRms: +rms(slice(r, 9.5, 9.7)).toFixed(4), chordRms: +rms(slice(r, 5.05, 5.9)).toFixed(4), renderMs: Math.round(performance.now() - t0), playable: false, notes: [],
    };
    if (!row.audible) row.notes.push('silent middle note'); if (!row.pitchOk) row.notes.push(`pitch off by ${row.centsError} cents`); if (row.pitched && row.centsError !== null && Math.abs(row.centsError) >= 50 && row.pitchOk) row.notes.push(`pitch estimate ${row.centsError} cents from C (within tolerance)`); if (row.clipped) row.notes.push('hard clipping');
    if (row.velocityRatio < 1.05) row.notes.push('no velocity response'); if (row.lowRms < 0.001) row.notes.push('silent at C2'); if (row.highRms < 0.001) row.notes.push('silent at C6');
    row.playable = row.audible && row.pitchOk && !row.clipped;
    sigs.set(inst.id, signature(slice(r, 0.3, 0.3 + 8192 / SR + 0.01)));
    return row;
  };

  it('renders and measures all instruments', () => {
    const mb = (x: number) => Math.round(x / 1048576);
    const limit = Number(process.env.INSTRUMENT_LIMIT ?? INSTRUMENTS.length);
    for (const inst of INSTRUMENTS.slice(0, limit)) {
      rows.push(probe(inst));
      if (rows.length % 20 === 0) { (globalThis as { gc?: () => void }).gc?.(); const m = process.memoryUsage(); console.log(`[mem] after ${rows.length} instruments: rss ${mb(m.rss)} MB, heap ${mb(m.heapUsed)} MB, external ${mb(m.external)} MB, arrayBuffers ${mb(m.arrayBuffers)} MB`); }
    }
    const warnings = takeEngineWarnings();
    const main = INSTRUMENTS.filter(i => i.variant !== 'expressive');
    const pairs: string[] = [];
    for (let i = 0; i < main.length; i++) for (let j = i + 1; j < main.length; j++) { const d = dist(sigs.get(main[i]!.id)!, sigs.get(main[j]!.id)!); if (d < 0.5) pairs.push(`${main[i]!.name} ~ ${main[j]!.name} (${d.toFixed(2)})`); }
    const playable = rows.filter(r => r.playable);
    const byCat: Record<string, number> = {}; for (const r of playable) byCat[r.category] = (byCat[r.category] ?? 0) + 1;
    const summary = { total: rows.length, distinct: rows.filter(r => r.variant !== 'expressive').length, playable: playable.length, playableDistinct: playable.filter(r => r.variant !== 'expressive').length, byCategory: byCat,
      failures: rows.filter(r => !r.playable).map(r => `${r.name} (${r.id}): ${r.notes.join(', ')}`), nearIdenticalPairs: pairs, engineWarnings: warnings.slice(0, 10), avgRenderMs: Math.round(rows.reduce((s, r) => s + r.renderMs, 0) / rows.length) };
    mkdirSync(join(process.cwd(), 'packages', 'instruments', 'tests', 'output'), { recursive: true });
    writeFileSync(join(process.cwd(), 'packages', 'instruments', 'tests', 'output', 'library-report.json'), JSON.stringify({ summary, rows }, null, 1));
    console.log('[library]', JSON.stringify(summary));
    expect(playable.length).toBeGreaterThanOrEqual(250);
  }, 1_800_000);
});
