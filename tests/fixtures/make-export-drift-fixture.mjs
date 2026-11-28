// Generates tests/fixtures/export-drift.mid: 60 isolated notes 2 s apart with irregular sub-frame offsets (about 2 minutes), 120 BPM.
// Used to check that exported video and audio stay aligned over time. Run with:
// node --experimental-transform-types tests/fixtures/make-export-drift-fixture.mjs
import { writeFileSync } from 'node:fs';
import { writeMidi } from '../../packages/core/src/midi.ts';

const pitches = [36, 48, 60, 61, 72, 84, 96, 103];
const events = [];
for (let i = 0; i < 60; i++) {
  const t0 = 1.2345 + i * 2.0 + ((i * 37) % 11) * 0.0031; // irregular offsets so onsets are not frame-aligned
  events.push({ tick: Math.round(t0 * 960), type: 'noteOn', channel: 0, a: pitches[i % pitches.length], b: 70 + (i % 5) * 10 }, { tick: Math.round((t0 + 0.3) * 960), type: 'noteOff', channel: 0, a: pitches[i % pitches.length], b: 0 });
}
writeFileSync(new URL('./export-drift.mid', import.meta.url), writeMidi({ format: 1, ppq: 480, tracks: [{ name: 't', events: [{ tick: 0, type: 'tempo', channel: 0, uspq: 500000 }] }, { name: 'Piano', events }] }));
