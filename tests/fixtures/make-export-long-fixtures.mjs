// Generates tests/fixtures/export-long-{2,5,10}.mid: long compositions for end-to-end export validation.
// Each 32-beat block holds an isolated note, a chord, a staccato note, overlapping same-pitch notes, a sustain-pedal
// passage and loud/quiet notes, and the tempo changes at every block (120, 90, 150, 100 BPM, repeating), so tempo
// changes, sustain and many onsets are exercised over minutes. Only pitches from the drift fixture are used, so the
// 3D key probe for 426x240 (probe-drift-426x240.json) applies unchanged. Irregular tick offsets keep onsets off the frame grid.
// Run with: node --experimental-transform-types tests/fixtures/make-export-long-fixtures.mjs
import { writeFileSync } from 'node:fs';
import { writeMidi } from '../../packages/core/src/midi.ts';

const PPQ = 480, BLOCK_BEATS = 32, BPMS = [120, 90, 150, 100];
for (const minutes of [2, 5, 10, 20, 30]) {
  const target = minutes * 60;
  const tempos = [], events = [];
  let tick0 = 0, seconds = 0, block = 0;
  while (seconds < target) {
    const bpm = BPMS[block % BPMS.length];
    tempos.push({ tick: tick0, type: 'tempo', channel: 0, uspq: Math.round(60e6 / bpm) });
    const j = (n) => ((block * 7 + n * 3) % 5) * 3;                   // 0..12 tick jitter: onsets off the frame grid
    const at = (beat, n = 0) => tick0 + Math.round(beat * PPQ) + j(n);
    const note = (beat, len, pitch, vel, n = 0) => { events.push({ tick: at(beat, n), type: 'noteOn', channel: 0, a: pitch, b: vel }, { tick: at(beat + len, n), type: 'noteOff', channel: 0, a: pitch, b: 0 }); };
    note(1, 0.7, [36, 48, 60, 61, 72, 84, 96, 103][block % 8], 90, 1);                     // isolated note
    note(4, 1, 48, 80, 2); note(4, 1, 60, 80, 3); note(4, 1, 72, 80, 4);                    // chord
    note(8, 0.12, 84, 127, 5);                                                              // staccato, maximum velocity
    note(10, 2, 96, 70, 6); note(11, 2, 96, 100, 7);                                        // overlapping same-pitch notes
    events.push({ tick: at(16, 8), type: 'cc', channel: 0, a: 64, b: 127 });                // pedal down
    note(16.5, 0.5, 36, 85, 9); note(20, 0.5, 61, 95, 10);                                  // notes ended while the pedal is held
    events.push({ tick: at(24, 11), type: 'cc', channel: 0, a: 64, b: 0 });                 // pedal up
    note(26, 1, 103, 120, 12); note(29, 1, 60, 40, 13);                                     // loud and quiet
    tick0 += BLOCK_BEATS * PPQ; seconds += BLOCK_BEATS * 60 / bpm; block++;
  }
  writeFileSync(new URL(`./export-long-${minutes}.mid`, import.meta.url), writeMidi({ format: 1, ppq: PPQ, tracks: [{ name: 't', events: tempos }, { name: 'Piano', events }] }));
  console.log(`export-long-${minutes}.mid: ${block} blocks, ${seconds.toFixed(1)} s of music`);
}
