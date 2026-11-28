// Opt-in (INSTRUMENT_VALIDATE=1, node --expose-gc): where does memory go when many renders / many instruments are used in one session?
import { describe, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MusicalTimeline } from '@musica-lab/core';
import { INSTRUMENTS, SoundfontEngine, buildRenderSpec } from '../src';
const SF = join(process.cwd(), 'apps', 'web', 'public', 'soundfonts', 'MuseScore_General.sf3');
const on = process.env.INSTRUMENT_VALIDATE === '1' && existsSync(SF);
const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }]);
const notes = [60, 64, 67, 36, 84].map((p, i) => ({ id: 'n' + i, channel: 0, pitch: p, velocity: 90, releaseVelocity: 0, startTick: i * 960, durationTicks: 900 }));
const mb = () => { (globalThis as { gc?: () => void }).gc?.(); const m = process.memoryUsage(); return `rss ${Math.round(m.rss / 1048576)} MB, arrayBuffers ${Math.round(m.arrayBuffers / 1048576)} MB`; };
describe.skipIf(!on)('memory behaviour', () => {
  it('same instrument 40 times, then 40 different instruments', async () => {
    const b = readFileSync(SF); const eng = await SoundfontEngine.fromBytes(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    const run = (id: string) => eng.render(buildRenderSpec({ notes, controllers: [], timeline: tl, channelInstruments: { 0: id }, sampleRate: 48000, tailSec: 1, pedal: 'respect' }).spec);
    console.log('[memexp] start', mb());
    run('sf-0-0-0'); console.log('[memexp] after 1 render', mb());
    for (let i = 1; i <= 40; i++) { run('sf-0-0-0'); if (i % 10 === 0) console.log(`[memexp] same instrument x${i}`, mb(), 'decoded', Math.round(eng.decodedBytes/1048576)+' MB, released '+eng.decodedReleases+'x'); }
    const list = INSTRUMENTS.filter(x => x.variant === 'main').slice(0, 60);
    list.forEach((inst, i) => { run(inst.id); if ((i + 1) % 15 === 0) console.log(`[memexp] ${i + 1} different instruments`, mb(), 'decoded', Math.round(eng.decodedBytes/1048576)+' MB, released '+eng.decodedReleases+'x'); });
  }, 600000);
});
