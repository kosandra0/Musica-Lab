import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LiveCore, type LiveReply } from '../src/instruments/liveCore';

const RATE = 48000;
async function started() {
  const file = readFileSync(join(process.cwd(), 'apps', 'web', 'public', 'soundfonts', 'MuseScore_General.sf3'));
  const replies: LiveReply[] = [];
  const core = new LiveCore(RATE, m => replies.push(m));
  await core.handle({ type: 'start', bank: file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), extra: [], keep: [], channels: [{ channel: 0, bank: 0, program: 0 }] });
  const l = new Float32Array(128), r = new Float32Array(128);
  const block = (): number => { core.render(l, r); return Math.max(...l.map(Math.abs)); };
  return { core, replies, block };
}

describe('live keyboard latency', () => {
  it('sounds a key within the next few milliseconds, with nothing queued in front of it', async () => {
    const t = await started();
    expect(t.replies).toEqual([{ type: 'ready' }]);
    for (let i = 0; i < 100; i++) expect(t.block()).toBe(0);
    void t.core.handle({ type: 'event', ev: { k: 'on', ch: 0, a: 60, b: 100 } });
    let blocks = 1; while (t.block() < 0.003 && blocks < 100) blocks++;
    expect((blocks * 128) / RATE).toBeLessThan(0.011);
  }, 60000);
  it('unpacks samples only while the keyboard is idle', async () => {
    const t = await started();
    const all = t.core.warming;
    void t.core.handle({ type: 'event', ev: { k: 'on', ch: 0, a: 60, b: 100 } });
    for (let i = 0; i < 800; i++) t.block(); // 2 s with a key held
    expect(t.core.warming).toBe(all);
    void t.core.handle({ type: 'event', ev: { k: 'off', ch: 0, a: 60 } });
    for (let i = 0; i < 300; i++) t.block(); // less than a second after letting go
    expect(t.core.warming).toBe(all);
    for (let i = 0; i < 400; i++) t.block();
    expect(t.core.warming).toBeLessThan(all);
  }, 60000);
  it('leaves unpacking to the background worker once its samples arrive (no unpacking on the audio thread any more)', async () => {
    const t = await started();
    expect(t.core.warming).toBeGreaterThan(0);
    await t.core.handle({ type: 'samples', list: [] });
    expect(t.core.warming).toBe(0);
    for (let i = 0; i < 800; i++) t.block(); // idle for 2 s: nothing is unpacked here
    expect(t.core.warming).toBe(0);
    void t.core.handle({ type: 'event', ev: { k: 'on', ch: 0, a: 60, b: 100 } });
    let peak = 0; for (let i = 0; i < 20; i++) peak = Math.max(peak, t.block());
    expect(peak).toBeGreaterThan(0.003); // still plays
  }, 60000);
  it('stops cleanly and reports a damaged bank', async () => {
    const t = await started();
    await t.core.handle({ type: 'stop' });
    expect(t.block()).toBe(0);
    await t.core.handle({ type: 'start', bank: new ArrayBuffer(64), extra: [], keep: [], channels: [] });
    expect(t.replies.at(-1)?.type).toBe('error');
  }, 60000);
});
