import { writeFileSync } from 'node:fs';
import { writeMidi } from '../../packages/core/src/midi.ts';
const n = (t, p, d, v = 90) => [{ tick: t, type: 'noteOn', channel: 0, a: p, b: v }, { tick: t + d, type: 'noteOff', channel: 0, a: p, b: 0 }];
const ev = [60, 64, 67, 72, 67, 64, 60].flatMap((p, i) => n(i * 480, p, 400, 60 + i * 8));
ev.push({ tick: 0, type: 'cc', channel: 0, a: 64, b: 127 }, { tick: 3000, type: 'cc', channel: 0, a: 64, b: 0 });
writeFileSync(new URL('./scale.mid', import.meta.url), writeMidi({ format: 1, ppq: 480, tracks: [{ name: 't', events: [{ tick: 0, type: 'tempo', channel: 0, uspq: 500000 }] }, { name: 'Piano', events: ev }] }));
