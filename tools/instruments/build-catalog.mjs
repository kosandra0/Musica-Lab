// Regenerates packages/instruments/src/data/presets.json from the bundled sound bank (the list of presets it really contains).
// usage: node --experimental-transform-types tools/instruments/build-catalog.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { SoundfontEngine } from '../../packages/instruments/src/engine.ts';
const bytes = readFileSync(new URL('../../apps/web/public/soundfonts/MuseScore_General.sf3', import.meta.url));
const eng = await SoundfontEngine.fromBytes(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const rows = eng.presets().sort((a, b) => a.bank - b.bank || a.lsb - b.lsb || a.program - b.program || a.name.localeCompare(b.name));
writeFileSync(new URL('../../packages/instruments/src/data/presets.json', import.meta.url), JSON.stringify(rows));
console.log(`${rows.length} presets (${rows.filter(r => r.drum).length} drum kits)`);
