// Generates tests/fixtures/export-full.mid for 2D-vs-3D export validation (120 BPM, 960 ticks per second).
// Contents: single notes, a simultaneous chord, overlapping same-pitch notes, short/long durations, velocity variations, sustain pedal.
// Run with: node --experimental-transform-types tests/fixtures/make-export-full-fixture.mjs
import { writeFileSync } from 'node:fs';
import { writeMidi } from '../../packages/core/src/midi.ts';

const T = s => Math.round(s * 960);
const events = [];
const note = (t, dur, pitch, vel) => events.push({ tick: T(t), type: 'noteOn', channel: 0, a: pitch, b: vel }, { tick: T(t + dur), type: 'noteOff', channel: 0, a: pitch, b: 0 });
note(0.5, 0.4, 48, 70);                                   // single low note, medium velocity
note(2.0, 1.0, 72, 110);                                  // single long note, loud
note(4.0, 0.6, 60, 80); note(4.0, 0.6, 64, 95); note(4.0, 0.6, 67, 110); // chord C-E-G, three velocities
note(5.5, 1.0, 69, 90); note(6.0, 1.0, 69, 60);           // overlapping notes on the SAME pitch (5.5-6.5 and 6.0-7.0)
note(8.0, 0.15, 88, 127);                                 // staccato, maximum velocity
events.push({ tick: T(8.9), type: 'cc', channel: 0, a: 64, b: 127 });          // pedal down
note(9.0, 0.25, 55, 100);                                 // short note under the pedal
events.push({ tick: T(11.0), type: 'cc', channel: 0, a: 64, b: 0 });           // pedal up at 11.0 s
note(12.2, 0.25, 86, 100);                                // control note without pedal
writeFileSync(new URL('./export-full.mid', import.meta.url), writeMidi({ format: 1, ppq: 480, tracks: [{ name: 't', events: [{ tick: 0, type: 'tempo', channel: 0, uspq: 500000 }] }, { name: 'Piano', events }] }));
