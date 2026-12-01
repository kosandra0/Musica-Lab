import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pumpLive } from '../src/instruments/livePump';

type Msg = { want?: number; l?: Float32Array; r?: Float32Array };
interface Port { onmessage: ((e: { data: Msg }) => void) | null; postMessage(m: Msg): void }
interface Ring { port: { onmessage: (e: { data: { port: Port } }) => void; postMessage(m: unknown): void }; fill: number; target: number; process(i: unknown, o: Float32Array[][]): boolean }

/** Loads the real audio worklet and connects it to the real producer through a fake message channel that can be held back (a busy worker). */
function rig() {
  let Ring!: new () => Ring;
  class Base { port = { onmessage: null, postMessage() {} }; }
  new Function('AudioWorkletProcessor', 'registerProcessor', readFileSync(join(process.cwd(), 'apps', 'web', 'public', 'live-worklet.js'), 'utf8'))(Base, (_: string, c: new () => Ring) => { Ring = c; });
  const ring = new Ring();
  const toWorker: Msg[] = [];
  let rendered = 0;
  const pump = pumpLive((l) => { l.fill(0.5); rendered += l.length; }, (l, r) => port.onmessage!({ data: { l, r } }));
  const port: Port = { onmessage: null, postMessage: m => toWorker.push(m) };
  ring.port.onmessage({ data: { port } });
  const out = [[new Float32Array(128), new Float32Array(128)]];
  /** one audio quantum (2.7 ms); the worker handles its mail unless it is stalled. Returns false on silence. */
  const tick = (stalled = false): boolean => { ring.process(null, out); if (!stalled) for (const m of toWorker.splice(0)) pump(m.want!); return out[0]![0]![0] !== 0; };
  return { ring, tick, rendered: () => rendered };
}
const MAX_QUEUE = 1536 + 127; // about 35 ms at 48 kHz

describe('live keyboard latency', () => {
  it('keeps only a few milliseconds of sound queued', () => {
    const t = rig();
    for (let i = 0; i < 500; i++) t.tick();
    expect(t.ring.fill).toBeLessThanOrEqual(1024 + 127);
    expect(t.tick()).toBe(true);
  });
  it('never keeps the delay of a stall: the queue stays small after the engine was busy', () => {
    const t = rig();
    for (let i = 0; i < 100; i++) t.tick();
    for (let s = 0; s < 20; s++) {
      for (let i = 0; i < 90; i++) t.tick(true);   // 240 ms busy
      for (let i = 0; i < 20; i++) { t.tick(); expect(t.ring.fill).toBeLessThanOrEqual(MAX_QUEUE); }
    }
    expect(t.tick()).toBe(true);
  });
  it('grows a little after dropouts and shrinks again when the computer keeps up', () => {
    const t = rig();
    for (let i = 0; i < 100; i++) t.tick();
    const low = t.ring.target;
    for (let s = 0; s < 3; s++) { for (let i = 0; i < 30; i++) t.tick(true); for (let i = 0; i < 20; i++) t.tick(); }
    expect(t.ring.target).toBeGreaterThan(low);
    for (let i = 0; i < 30000; i++) t.tick();       // 80 s without a dropout
    expect(t.ring.target).toBe(low);
  });
  it('renders exactly what is asked for, so nothing piles up behind the speakers', () => {
    const t = rig();
    for (let i = 0; i < 1000; i++) t.tick();
    expect(t.rendered()).toBeLessThanOrEqual(1000 * 128 + MAX_QUEUE);
  });
});
