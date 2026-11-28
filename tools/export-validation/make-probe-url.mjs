// usage: node --experimental-transform-types make-probe-url.mjs <midi> <w> <h> <fps> <frameList,comma> <out.txt>
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const ROOT = process.env.MUSICA_LAB_ROOT ?? process.cwd(); // repository root
const { pairNotes, parseMidi } = await import(pathToFileURL(`${ROOT}/packages/core/src/midi.ts`).href);
const [, , midi, w, h, fps, frames, outFile] = process.argv;
const doc = parseMidi(new Uint8Array(readFileSync(midi)));
const all = doc.tracks.flatMap(t => t.events);
const notes = doc.tracks.flatMap(t => pairNotes(t.events)).map((n, i) => ({ ...n, id: 'i' + i }));
const payload = {
  w: +w, h: +h, quality: 'balanced', shadows: 'off', themeId: 'classical', customAccent: '#8fa8d8', camera: 'classic', fov: 42, cameraMotion: 'none', showKeyboard: true,
  shared: { lookaheadSec: 2.5, visualSustain: 'cc64', simulatedPedalSec: 0.5, velocityMode: 'brightness', noteWidth: 0.86 },
  ppq: doc.ppq, tempos: all.filter(e => e.type === 'tempo').map(e => ({ tick: e.tick, uspq: e.uspq })), notes,
  cc64: all.filter(e => e.type === 'cc' && e.a === 64).map(e => ({ tick: e.tick, value: e.b })),
  pitches: [...new Set(notes.map(n => n.pitch))],
  frames: frames.split(',').map(i => ({ index: +i, fps: +fps })),
  grid: Array.from({ length: 300 }, (_, i) => ({ x: 6 + (i % 30) * Math.floor((+w - 12) / 30), y: 6 + Math.floor(i / 30) * Math.floor((+h - 12) / 10) })),
};
writeFileSync(outFile, 'http://127.0.0.1:5173/viz-probe.html#' + btoa(encodeURIComponent(JSON.stringify(payload))));
console.log('payload chars', readFileSync(outFile, 'utf8').length);
