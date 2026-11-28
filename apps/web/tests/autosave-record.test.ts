import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Autosaver, memoryStore, type RecoveryRecord } from '../src/state/recovery';
import { buildTake } from '../src/state/recorder';
import type { RawMidi } from '../src/midiInput';

const rec = (n: number): RecoveryRecord => ({ savedAt: n, title: 't' + n, noteCount: n, text: '{}' });

describe('Autosaver', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('writes once after a quiet period, not on every change', async () => {
    const store = memoryStore(); const w = vi.spyOn(store, 'write'); let n = 0;
    const a = new Autosaver(() => rec(++n), store, 1000, 10000);
    for (let i = 0; i < 20; i++) { a.notify(); await vi.advanceTimersByTimeAsync(200); } // 4 s of continuous edits
    expect(w).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1100);
    expect(w).toHaveBeenCalledTimes(1);
  });
  it('still writes during endless edits, at the latest after maxMs', async () => {
    const store = memoryStore(); const w = vi.spyOn(store, 'write'); let n = 0;
    const a = new Autosaver(() => rec(++n), store, 1000, 5000);
    for (let i = 0; i < 40; i++) { a.notify(); await vi.advanceTimersByTimeAsync(500); } // 20 s without a pause
    expect(w.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(a.lastSavedAt).not.toBeNull();
  });
  it('flush writes immediately; nothing is written when there is nothing to save', async () => {
    const store = memoryStore(); let have = false;
    const a = new Autosaver(() => (have ? rec(1) : null), store, 1000, 5000);
    await a.flush(); expect(store.value).toBeNull();
    have = true; await a.flush(); expect(store.value?.title).toBe('t1');
  });
  it('discard removes the stored copy and cancels pending writes', async () => {
    const store = memoryStore(); const a = new Autosaver(() => rec(2), store, 1000, 5000);
    await a.flush(); expect(store.value).not.toBeNull();
    a.notify(); await a.discard(); await vi.advanceTimersByTimeAsync(6000);
    expect(store.value).toBeNull();
  });
  it('survives a failing store (reports the error, keeps working)', async () => {
    const store = memoryStore(); let fail = true;
    store.write = async r => { if (fail) throw new Error('disk full'); store.value = r; };
    const a = new Autosaver(() => rec(3), store, 1000, 5000);
    await a.flush(); expect(a.lastError).toBe('disk full');
    fail = false; await a.flush(); expect(a.lastError).toBeNull(); expect(store.value?.noteCount).toBe(3);
  });
  it('writes never overlap', async () => {
    const store = memoryStore(); let running = 0, maxRunning = 0;
    store.write = async r => { running++; maxRunning = Math.max(maxRunning, running); await new Promise(res => setTimeout(res, 50)); store.value = r; running--; };
    const a = new Autosaver(() => rec(4), store, 1000, 5000);
    const all = [a.flush(), a.flush(), a.flush()]; await vi.advanceTimersByTimeAsync(500); await Promise.all(all);
    expect(maxRunning).toBe(1);
  });
});

describe('buildTake (recorded MIDI to a take)', () => {
  const on = (us: number, pitch: number, vel = 90): RawMidi => ({ micros: us, status: 0x90, d1: pitch, d2: vel });
  const off = (us: number, pitch: number): RawMidi => ({ micros: us, status: 0x80, d1: pitch, d2: 0 });
  it('places notes relative to time zero at the recording tempo (120 BPM, 480 PPQ: one second = 960 ticks)', () => {
    const t = buildTake([on(1_000_000, 60), off(1_500_000, 60), on(2_000_000, 64), off(2_250_000, 64)], 1_000_000, 480, 500000, 'x')!;
    expect(t.notes.map(n => [n.pitch, n.startTick, n.durationTicks])).toEqual([[60, 0, 480], [64, 960, 240]]);
    expect(t.durationTicks).toBe(1200);
  });
  it('a pick-up note struck before time zero is kept at tick 0, not dropped', () => {
    const t = buildTake([on(900_000, 60), off(1_200_000, 60)], 1_000_000, 480, 500000, 'x')!;
    expect(t.notes[0]!.startTick).toBe(0);
  });
  it('notes still held at the end are closed, pedal events are kept, and an empty take is null', () => {
    const t = buildTake([on(0, 60), { micros: 100_000, status: 0xb0, d1: 64, d2: 127 }, off(300_000, 62)], 0, 480, 500000, 'x')!;
    expect(t.notes.length).toBe(1); expect(t.notes[0]!.durationTicks).toBeGreaterThan(0);
    expect(t.controllers.map(c => [c.type, c.a, c.b])).toEqual([['cc', 64, 127]]);
    expect(buildTake([{ micros: 5, status: 0xb0, d1: 64, d2: 127 }], 0, 480, 500000, 'x')).toBeNull();
  });
  it('unique ids per note', () => {
    const t = buildTake([on(0, 60), off(100_000, 60), on(200_000, 60), off(300_000, 60)], 0, 480, 500000, 'tk')!;
    expect(new Set(t.notes.map(n => n.id)).size).toBe(2);
  });
});
