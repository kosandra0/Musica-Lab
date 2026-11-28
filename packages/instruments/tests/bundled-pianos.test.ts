import { beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import { BUNDLED_BANKS, INSTRUMENTS, SoundfontEngine, buildRenderSpec, findInstrument, userBankForOffset, USER_BANK_OFFSET_START } from '../src';

const PUB = join(process.cwd(), 'apps', 'web', 'public');
const SF = join(PUB, 'soundfonts', 'MuseScore_General.sf3');
const SR = 44100;
const ab = (p: string) => { const b = readFileSync(p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
const IDS = ['sf-0-0-0', 'sf-8-0-0', 'sf-56-0-0', 'sf-57-0-0'];
const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }]);
const N = (pitch: number, startTick: number, dur: number, velocity = 96): NoteEvent => ({ id: `${pitch}-${startTick}`, channel: 0, pitch, velocity, releaseVelocity: 0, startTick, durationTicks: dur });

describe('bundled piano banks: files and catalogue', () => {
  it('the files are the checked downloads (size and SHA-256) with their CC0 licence', () => {
    for (const b of BUNDLED_BANKS) {
      const p = join(PUB, b.file);
      expect(statSync(p).size).toBe(b.bytes);
      expect(createHash('sha256').update(readFileSync(p)).digest('hex')).toBe(b.sha256);
    }
    expect(readFileSync(join(PUB, 'soundfonts', 'pianos', 'CC0-1.0.txt'), 'utf8')).toContain('CC0');
  });
  it('new pianos are listed with descriptions and tags, in bank numbers nothing else uses', () => {
    for (const id of ['sf-56-0-0', 'sf-57-0-0']) { const i = findInstrument(id)!; expect(i.category).toBe('Piano'); expect(i.description!.length).toBeGreaterThan(30); expect(i.tags!.length).toBeGreaterThan(0); }
    expect(INSTRUMENTS.filter(i => i.bank === 56 || i.bank === 57).length).toBe(2);
    for (const b of BUNDLED_BANKS) { expect(b.offset).toBeLessThan(USER_BANK_OFFSET_START); expect(userBankForOffset(b.offset)).toBeUndefined(); }
    expect(findInstrument('sf-8-0-0')!.tags).toContain('Mellow');
  });
});

describe.skipIf(!existsSync(SF))('bundled pianos in the real renderer', () => {
  let eng: SoundfontEngine;
  beforeAll(async () => { eng = await SoundfontEngine.fromBytes(ab(SF)); for (const b of BUNDLED_BANKS) eng.addUserBank(b.id, ab(join(PUB, b.file)), b.offset); }, 60000);
  const render = (id: string, notes: NoteEvent[], cc: { tick: number; a: number; b: number }[] = [], tail = 1) => eng.render(buildRenderSpec({ notes, controllers: cc.map(c => ({ ...c, type: 'cc' as const, channel: 0 })), timeline: tl, channelInstruments: { 0: id }, sampleRate: SR, tailSec: tail, pedal: 'respect' }).spec)!;
  const rms = (x: Float32Array, a: number, b: number) => { let s = 0; const i0 = Math.round(a * SR), i1 = Math.min(x.length, Math.round(b * SR)); for (let i = i0; i < i1; i++) s += x[i]! * x[i]!; return Math.sqrt(s / Math.max(1, i1 - i0)); };
  /** share of the energy in the first difference: a simple brightness measure, independent of level */
  const bright = (x: Float32Array) => { let d = 0, e = 0; for (let i = 1; i < x.length; i++) { d += (x[i]! - x[i - 1]!) ** 2; e += x[i]! * x[i]!; } return d / e; };
  /** fundamental by autocorrelation near `hz` */
  const pitch = (x: Float32Array, hz: number) => {
    const a = Math.round(0.15 * SR), len = Math.round(0.4 * SR), lo = Math.floor(SR / (hz * 1.08)), hi = Math.ceil(SR / (hz * 0.92));
    const v: number[] = []; let best = lo, bv = -Infinity;
    for (let l = lo; l <= hi; l++) { let s = 0; for (let i = a; i < a + len; i++) s += x[i]! * x[i + l]!; v[l] = s; if (s > bv) { bv = s; best = l; } }
    const y0 = v[best - 1] ?? bv, y2 = v[best + 1] ?? bv;
    return SR / (best + (y0 - y2) / (2 * (y0 - 2 * bv + y2) || 1));
  };

  for (const id of IDS) {
    it(`${id}: covers the keyboard, plays in tune, answers velocity and holds with the pedal`, () => {
      const levels: number[] = [];
      for (const p of [24, 36, 48, 60, 72, 84, 96, 105]) { const a = render(id, [N(p, 0, 960)], [], 0.5); levels.push(rms(a.left, 0, 0.8)); expect(a.peak).toBeLessThanOrEqual(1); }
      const cents: number[] = [];
      for (const p of [45, 57, 69]) { const hz = 440 * 2 ** ((p - 69) / 12); cents.push(1200 * Math.log2(pitch(render(id, [N(p, 0, 960)]).left, hz) / hz)); }
      const soft = render(id, [N(60, 0, 960, 30)]), loud = render(id, [N(60, 0, 960, 120)]);
      const dry = render(id, [N(60, 0, 240)], [], 2), ped = render(id, [N(60, 0, 240)], [{ tick: 0, a: 64, b: 127 }, { tick: 1920, a: 64, b: 0 }]);
      const again = render(id, [N(60, 0, 960, 120)]);
      console.log(`[piano ${id}] level24..105 ${levels.map(l => l.toFixed(3)).join(' ')} | cents A2 A3 A4 ${cents.map(c => c.toFixed(0)).join(' ')} | vel30/120 rms ${rms(soft.left, 0, 0.8).toFixed(4)}/${rms(loud.left, 0, 0.8).toFixed(4)} brightness ${bright(soft.left).toFixed(5)}/${bright(loud.left).toFixed(5)}`);
      expect(Math.min(...levels)).toBeGreaterThan(0.001);
      for (const c of cents) expect(Math.abs(c)).toBeLessThan(35); // a real instrument is not tuned to the cent
      expect(rms(loud.left, 0, 0.8)).toBeGreaterThan(rms(soft.left, 0, 0.8) * 1.8);
      expect(rms(ped.left, 1.0, 1.5)).toBeGreaterThan(rms(dry.left, 1.0, 1.5) * 3);
      expect(again.left).toEqual(loud.left); // repeatable
    }, 120000);
  }
  it('the pianos are different sounds; the mellow grand is darker than the grand on a normal phrase', () => {
    const phrase = [N(48, 0, 480), N(60, 480, 480), N(64, 960, 480), N(67, 1440, 480), N(72, 1920, 960)];
    const x = Object.fromEntries(IDS.map(id => [id, render(id, phrase).left]));
    const corr = (a: Float32Array, b: Float32Array) => { let ab_ = 0, aa = 0, bb = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) { ab_ += a[i]! * b[i]!; aa += a[i]! ** 2; bb += b[i]! ** 2; } return ab_ / Math.sqrt(aa * bb); };
    const table: string[] = [];
    for (let i = 0; i < IDS.length; i++) for (let j = i + 1; j < IDS.length; j++) table.push(`${IDS[i]}~${IDS[j]}=${corr(x[IDS[i]!]!, x[IDS[j]!]!).toFixed(3)}`);
    const b = Object.fromEntries(IDS.map(id => [id, bright(x[id]!)]));
    console.log(`[piano brightness] ${Object.entries(b).map(([k, v]) => `${k}=${v.toFixed(5)}`).join(' ')}\n[piano correlation] ${table.join(' ')}`);
    for (let i = 0; i < IDS.length; i++) for (let j = i + 1; j < IDS.length; j++) expect(Math.abs(corr(x[IDS[i]!]!, x[IDS[j]!]!))).toBeLessThan(0.95); // no two are near-duplicates
    expect(b['sf-8-0-0']!).toBeLessThan(b['sf-0-0-0']!);
  }, 60000);
});
