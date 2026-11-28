// Opt-in (LONG_STRESS=1): 20- and 30-minute compositions through the whole non-video chain with the sampled piano:
// MIDI parse, project save/reload, scene preparation, audio render (time and memory), and timing drift measured on the rendered audio itself.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MusicalTimeline, createProject, pairNotes, parseMidi, parseProject, serializeProject } from '@musica-lab/core';
import { DEFAULT_SETTINGS, prepareScene } from '@musica-lab/visualizer';
import { audioOnsets } from '../../render/src';
import { SoundfontEngine, buildRenderSpec } from '../src';

const SF = join(process.cwd(), 'apps', 'web', 'public', 'soundfonts', 'MuseScore_General.sf3');
const ENABLED = process.env.LONG_STRESS === '1' && existsSync(SF);
const SR = 48000;
const mb = () => { (globalThis as { gc?: () => void }).gc?.(); const m = process.memoryUsage(); return { rssMB: Math.round(m.rss / 1048576), arrayBuffersMB: Math.round(m.arrayBuffers / 1048576) }; };

describe.skipIf(!ENABLED)('long compositions end to end (sampled piano)', () => {
  for (const minutes of [20, 30]) {
    it(`${minutes} minutes`, async () => {
      const t0 = performance.now(); const base = mb();
      const doc = parseMidi(new Uint8Array(readFileSync(join(process.cwd(), 'tests', 'fixtures', `export-long-${minutes}.mid`))));
      const all = doc.tracks.flatMap(t => t.events);
      const tempos = all.filter(e => e.type === 'tempo').map(e => ({ tick: e.tick, uspq: e.uspq! }));
      const tl = new MusicalTimeline(doc.ppq, tempos);
      const notes = doc.tracks.flatMap(t => pairNotes(t.events)).map((n, i) => ({ ...n, id: 'i' + i }));
      const controllers = all.filter(e => e.type === 'cc');

      // save and reload as a .mlab project: nothing may change
      const p = createProject({ app: { name: 'Musica-Lab', edition: 'desktop', version: '0.1.0' }, title: `Long ${minutes}`, ppq: doc.ppq, tempos, timeSigs: [{ tick: 0, num: 4, den: 4 }], notes, controllers,
        tracks: [{ channel: 0, muted: false, instrument: { id: 'sf-0-0-0' } }], editing: { gridDivisor: 4, splitPitch: 60, positionSec: 0, metronome: { enabled: false, volume: 0.6, accentFirstBeat: true, countInBars: 0, countdownSec: 0 }, defaultInstrument: 'sf-0-0-0' },
        visualization: { mode: '2d', viz: {}, viz2d: {}, customThemes2d: [] } });
      const text = serializeProject(p); const back = parseProject(text);
      expect(back.notes).toEqual(notes); expect(back.controllers).toEqual(controllers); expect(back.timing.tempos).toEqual(tempos);

      const scene = prepareScene(notes, tl, controllers.filter(e => e.a === 64).map(e => ({ tick: e.tick, value: e.b ?? 0 })), { ...DEFAULT_SETTINGS, visualSustain: 'cc64' });
      expect(scene.notes.length).toBe(notes.length);

      const sf = readFileSync(SF); const eng = await SoundfontEngine.fromBytes(sf.buffer.slice(sf.byteOffset, sf.byteOffset + sf.byteLength));
      const built = buildRenderSpec({ notes, controllers, timeline: tl, channelInstruments: { 0: 'sf-0-0-0' }, sampleRate: SR, tailSec: 1, pedal: 'respect' });
      const r0 = performance.now();
      const audio = eng.render(built.spec)!;
      const renderSec = (performance.now() - r0) / 1000;
      const after = mb();
      // isolated notes (start of each block, 1 s after the previous block's last sound): onset error first 20 vs last 20 on the rendered audio
      const mono = new Float32Array(audio.left.length); for (let i = 0; i < mono.length; i++) mono[i] = (audio.left[i]! + audio.right[i]!) * 0.5;
      const iso = scene.notes.filter((n, i, a) => n.startSec > 1 && a.every(o => o === n || o.visualEndSec + 0.6 < n.startSec || o.startSec > n.visualEndSec + 0.6)).slice(0, 4000);
      const idx = [...iso.slice(0, 20), ...iso.slice(-20)];
      const onsets = audioOnsets(mono, SR, idx.map(n => n.startSec));
      const err = onsets.map((s, i) => (s / SR - idx[i]!.startSec) * 1000);
      const avg = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
      const summary = { minutes, notes: notes.length, tempoChanges: tempos.length, mlabKB: Math.round(text.length / 1024), lengthSec: +(audio.left.length / SR).toFixed(2), expectedSec: +built.durationSec.toFixed(2), renderSec: +renderSec.toFixed(1), realtimeFactor: +(audio.left.length / SR / renderSec).toFixed(1),
        peak: +audio.peak.toFixed(3), onsetErrFirst20Ms: +avg(err.slice(0, 20)).toFixed(2), onsetErrLast20Ms: +avg(err.slice(-20)).toFixed(2), onsetErrMaxAbsMs: +Math.max(...err.map(Math.abs)).toFixed(2), isolatedChecked: iso.length, memBeforeMB: base.rssMB, memAfterRenderMB: after.rssMB, totalSec: +((performance.now() - t0) / 1000).toFixed(1) };
      console.log('[long]', JSON.stringify(summary));
      expect(audio.left.length).toBe(built.spec.totalSamples);
      expect(Math.abs(avg(err.slice(-20)) - avg(err.slice(0, 20)))).toBeLessThan(2);
      expect(Math.max(...err.map(Math.abs))).toBeLessThan(10);
      expect(audio.peak).toBeLessThanOrEqual(1);
    }, 1_200_000);
  }
});
