import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// The few browser things the settings modules touch when they load, plus a recording fake of the Web Audio graph.
const audioLog = vi.hoisted(() => {
  const mem = new Map<string, string>(), el = { dataset: {} as Record<string, string>, style: { setProperty: () => {}, removeProperty: () => {} }, classList: { add: () => {}, toggle: () => {}, remove: () => {} } };
  const log = { nodes: [] as { kind: string; gain?: { value: number; targets: number[] }; to: unknown[] }[], destination: { kind: 'destination', to: [] as unknown[] } };
  class FakeParam { value = 1; targets: number[] = []; setTargetAtTime(v: number) { this.targets.push(v); this.value = v; } setValueAtTime(v: number) { this.value = v; } exponentialRampToValueAtTime(v: number) { this.value = v; } }
  class FakeNode { to: unknown[] = []; constructor(public kind: string) { log.nodes.push(this as never); } connect(n: unknown) { this.to.push(n); return n; } disconnect() {} }
  class FakeGain extends FakeNode { gain = new FakeParam(); constructor() { super('gain'); } }
  class FakeShaper extends FakeNode { curve: Float32Array | null = null; oversample = 'none'; constructor() { super('shaper'); } }
  class FakeOsc extends FakeNode { frequency = new FakeParam(); type = 'sine'; onended: (() => void) | null = null; constructor() { super('osc'); } start() {} stop() {} }
  class FakeContext { currentTime = 0; sampleRate = 48000; destination = log.destination; createGain() { return new FakeGain(); } createWaveShaper() { return new FakeShaper(); } createOscillator() { return new FakeOsc(); } resume() { return Promise.resolve(); } }
  Object.assign(globalThis, {
    AudioContext: FakeContext,
    localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); }, removeItem: (k: string) => { mem.delete(k); } },
    document: { documentElement: el, baseURI: 'http://localhost/', getElementById: () => null, createElement: () => ({ ...el }), head: { appendChild: () => {} }, addEventListener: () => {} }, window: { matchMedia: () => ({ matches: false, addEventListener: () => {} }), addEventListener: () => {} },
  });
  return log;
});

// The offline render behind video export runs in a worker in the app; here the same engine runs in-process on the real bank.
vi.mock('../src/instruments/host', async () => {
  const { SoundfontEngine } = await import('@musica-lab/instruments');
  const f = readFileSync(join(process.cwd(), 'apps', 'web', 'public', 'soundfonts', 'MuseScore_General.sf3'));
  let eng: InstanceType<typeof SoundfontEngine> | null = null;
  const get = async () => (eng ??= await SoundfontEngine.fromBytes(f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength)));
  return { instrumentHost: { busy: false, renderPcm16: async (spec: never) => (await get()).renderPcm16(spec), render: async (spec: never) => (await get()).render(spec) } };
});

import { Studio } from '../src/state/studio';
import { APP_VOLUME_MAX, KNEE, limiterCurve, loadAppVolume, mediaElementVolume, monitorGain, softLimit } from '../src/monitor';
import { snapshot2d, snapshot3d } from '../src/export/snapshot';
import { getSettings } from '../src/state/settings';
import { sendExportAudio } from '../src/export/audioSend';
import type { CompositionAudio } from '../src/instruments/composition';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const loaded = () => { const s = new Studio(); s.loadDemo(); return s; };
/** the project as saved, without its save time (which differs between any two saves) */
const proj = (s: Studio) => JSON.stringify({ ...s.toProject(), savedAt: '' });
const strip = <T,>(x: T): T => JSON.parse(JSON.stringify(x, (_k, v) => (v instanceof Map ? [...v] : v)));

describe('App Master Volume: the gain stage itself', () => {
  it('gain follows the slider; mute gives silence; level is clamped to 0..200 %', () => {
    expect(monitorGain({ level: 0.5, muted: false })).toBe(0.5);
    expect(monitorGain({ level: 1.7, muted: true })).toBe(0);
    expect(monitorGain({ level: 9, muted: false })).toBe(APP_VOLUME_MAX);
    expect(monitorGain({ level: -1, muted: false })).toBe(0);
  });
  it('the soft limiter leaves normal levels untouched and never lets the output exceed full scale', () => {
    for (let x = -KNEE; x <= KNEE; x += 0.01) expect(softLimit(x)).toBeCloseTo(x, 12);
    for (let x = 0; x <= 2; x += 0.001) { expect(Math.abs(softLimit(x))).toBeLessThanOrEqual(1); if (x > 0.001) expect(softLimit(x)).toBeGreaterThanOrEqual(softLimit(x - 0.001)); }
  });
  it('through the real curve, halving the slider halves the output (expected ratio within 0.1 %)', () => {
    const curve = limiterCurve(), n = curve.length;
    const shape = (u: number) => { const p = (u + 1) / 2 * (n - 1), i = Math.min(n - 2, Math.floor(p)), f = p - i; return curve[i]! * (1 - f) + curve[i + 1]! * f; }; // WaveShaper's linear lookup
    for (const x of [0.05, 0.2, 0.4, 0.45]) {
      const full = shape(x * 1 / APP_VOLUME_MAX), half = shape(x * 0.5 / APP_VOLUME_MAX), dbl = shape(x * 2 / APP_VOLUME_MAX);
      expect(full).toBeCloseTo(x, 3); expect(half / full).toBeCloseTo(0.5, 3); expect(dbl / full).toBeCloseTo(2, 3);
    }
  });
  it('the in-app video player follows it up to 100 % and mute', () => {
    expect(mediaElementVolume({ level: 0.4, muted: false })).toEqual({ volume: 0.4, muted: false });
    expect(mediaElementVolume({ level: 1.8, muted: false })).toEqual({ volume: 1, muted: false });
    expect(mediaElementVolume({ level: 0.8, muted: true }).muted).toBe(true);
  });
});

describe('App Master Volume: where it sits in the app', () => {
  it('project sound goes project volume -> app volume -> limiter -> speakers; the slider moves only the app stage, smoothly', () => {
    const s = new Studio(); audioLog.nodes.length = 0;
    const master = s.synth.output() as unknown as { to: unknown[]; gain: { value: number; targets: number[] } };
    const mon = s.synth.monitor() as unknown as { to: { kind: string; to: unknown[] }[]; gain: { value: number; targets: number[] } };
    expect(master.to).toEqual([mon]);
    expect(mon.to[0]!.kind).toBe('shaper'); expect(mon.to[0]!.to).toEqual([audioLog.destination]);
    const projectGain = master.gain.value;
    s.setAppVolume({ level: 0.5 });
    expect(mon.gain.targets.at(-1)).toBeCloseTo(0.5 / APP_VOLUME_MAX, 9); // setTargetAtTime: a ramp, not a jump (no click)
    s.setAppVolume({ muted: true }); expect(mon.gain.targets.at(-1)).toBe(0);
    s.setAppVolume({ muted: false }); expect(mon.gain.targets.at(-1)).toBeCloseTo(0.5 / APP_VOLUME_MAX, 9); // unmute restores the chosen level
    expect(master.gain.value).toBe(projectGain); expect(s.volume).toBe(1);   // the project volume (saved into videos) is untouched
  });
  it('the metronome is heard through the app volume, keeping its own click level', () => {
    const s = new Studio(); s.setAppVolume({ level: 1 });
    const mon = s.synth.monitor(); audioLog.nodes.length = 0;
    (s as unknown as { beep(): void }).beep();
    const clickGain = audioLog.nodes.find(n => n.kind === 'gain')!;
    expect(clickGain.to).toEqual([mon]);
  });
  it('is remembered on this device after a restart, but is not part of the project or the recovery backup', () => {
    const a = loaded(); a.setAppVolume({ level: 0.37, muted: true });
    expect(loadAppVolume()).toEqual({ level: 0.37, muted: true });
    const b = new Studio(); expect(b.appVolume).toEqual({ level: 0.37, muted: true }); expect(b.synth.monitorGainValue).toBe(0);
    expect(JSON.stringify(a.toProject())).not.toMatch(/appVolume|0\.37/);
    b.setAppVolume({ level: 1, muted: false });
  });
  it('no recording, MIDI, project, instrument or export module reads it', () => {
    const root = join(process.cwd(), 'apps', 'web', 'src'), users: string[] = [];
    const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(f) && /from '\.{1,2}\/(\.\.\/)?monitor'/.test(readFileSync(p, 'utf8'))) users.push(relative(root, p).replace(/\\/g, '/')); } };
    walk(root);
    expect(users.sort()).toEqual(['audio.ts', 'playback/VideoPlayer.tsx', 'state/studio.ts', 'workspaces/AppVolumeControl.tsx']);
  });
});

describe('App Master Volume never changes what is saved or exported', () => {
  it('MIDI bytes, .mlab project and 2D/3D export snapshots are identical before and after moving it', () => {
    const s = loaded(); s.setAppVolume({ level: 1, muted: false });
    const before = { midi: sha(s.midiBytes()), project: proj(s), notes: strip(s.notes), cc: strip(s.cc), s2: strip(snapshot2d(s, getSettings(), { ...getSettings().viz })), s3: strip(snapshot3d(s, getSettings())) };
    for (const v of [{ level: 0.1 }, { level: 2 }, { muted: true }, { level: 0.73, muted: false }]) {
      s.setAppVolume(v);
      expect(sha(s.midiBytes())).toBe(before.midi);
      expect(proj(s)).toBe(before.project);
      expect(strip(s.notes)).toEqual(before.notes); expect(strip(s.cc)).toEqual(before.cc);
      expect(strip(snapshot2d(s, getSettings(), { ...getSettings().viz }))).toEqual(before.s2);
      expect(strip(snapshot3d(s, getSettings()))).toEqual(before.s3);
    }
    s.setAppVolume({ level: 1, muted: false });
  });
  it('the exported audio (sampled-instrument renderPcm16 WAV sent to FFmpeg) is byte-identical at 10 %, 100 %, 200 % and muted', async () => {
    const s = loaded();
    const send = async () => {
      const snap = snapshot2d(s, getSettings(), { ...getSettings().viz }), parts: Uint8Array[] = [];
      const c: CompositionAudio = { notes: snap.notes, controllers: snap.controllers, timeline: snap.timeline, channelInstruments: snap.channelInstruments, defaultInstrument: snap.defaultInstrument, sampleRate: 48000, tailSec: 1, pedal: 'respect', effects: snap.effects, fineTuneCents: snap.fineTuneCents, volume: snap.volume };
      const h = createHash('sha256');
      await sendExportAudio(async (cmd: string, arg?: unknown) => { if (cmd === 'render_audio_chunk') { h.update(arg as Uint8Array); parts.push(arg as Uint8Array); } return undefined as never; }, c, 48000 * 12, () => false);
      return { hash: h.digest('hex'), bytes: parts.reduce((n, p) => n + p.length, 0) };
    };
    s.setAppVolume({ level: 1, muted: false }); const ref = await send();
    expect(ref.bytes).toBe(44 + 48000 * 12 * 4);
    for (const v of [{ level: 0.1 }, { level: 2 }, { muted: true }]) { s.setAppVolume(v); expect(await send()).toEqual(ref); }
    s.setAppVolume({ level: 1, muted: false });
  }, 120000);
});
