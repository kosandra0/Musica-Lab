// Generates tests/fixtures/export-sync.mid: 8 isolated notes ~1 s apart with irregular sub-frame offsets, 120 BPM, no pedal.
// Run with: node --experimental-transform-types tests/fixtures/make-export-fixture.mjs
import { writeFileSync } from 'node:fs';
import { writeMidi } from '../../packages/core/src/midi.ts';

const pitches = [36, 48, 60, 61, 72, 84, 96, 103];
const events = [];
pitches.forEach((p, i) => {
  const t0 = 0.5123 + i * 1.0 + ((i * 37) % 11) * 0.0031;
  const start = Math.round(t0 * 960), end = Math.round((t0 + 0.4) * 960); // 960 ticks per second at 120 BPM, PPQ 480
  events.push({ tick: start, type: 'noteOn', channel: 0, a: p, b: 70 + (i % 5) * 10 }, { tick: end, type: 'noteOff', channel: 0, a: p, b: 0 });
});
writeFileSync(new URL('./export-sync.mid', import.meta.url), writeMidi({ format: 1, ppq: 480, tracks: [{ name: 't', events: [{ tick: 0, type: 'tempo', channel: 0, uspq: 500000 }] }, { name: 'Piano', events }] }));
