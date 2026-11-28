import { describe, expect, it } from 'vitest';
import { sustainSpans, soundingEndTick } from '@musica-lab/core';
import { buildTake, PedalState } from '../src/state/recorder';
import type { RawMidi } from '../src/midiInput';

const M = (ms: number, status: number, d1: number, d2: number, src = 'st50'): RawMidi => ({ micros: ms * 1000, status, d1, d2, src });

describe('sustain already on when Record is pressed', () => {
  it('follows the pedal per port and channel', () => {
    const p = new PedalState();
    for (const v of [127, 0, 127, 0, 127]) p.see(M(0, 0xb0, 64, v)); // the ST-50 Sustain button, as captured on 2026-11-28
    expect(p.down()).toEqual([{ channel: 0, value: 127 }]);
    p.see(M(1, 0xb0, 64, 0)); expect(p.down()).toEqual([]);
    p.see(M(2, 0xb1, 64, 100)); p.see(M(3, 0xb0, 1, 127)); p.see(M(4, 0x90, 64, 127)); // other controllers and notes are not the pedal
    expect(p.down()).toEqual([{ channel: 1, value: 100 }]);
    p.keepOnly(['other']); expect(p.down()).toEqual([]);                                // unplugged or deselected: unknown again
    p.see(M(5, 0xb0, 64, 127)); p.see(M(6, 0xb0, 121, 0)); expect(p.down()).toEqual([]); // reset all controllers
  });
  it('writes the held pedal at tick 0, so the recorded notes ring as they were heard', () => {
    const raw = [M(1000, 0x90, 60, 80), M(1100, 0x80, 60, 0), M(3000, 0x90, 64, 80), M(3100, 0x80, 64, 0)];
    const without = buildTake(raw, 0, 480, 500000, 'a')!, withPedal = buildTake(raw, 0, 480, 500000, 'b', [{ channel: 0, value: 127 }])!;
    expect(without.controllers).toEqual([]);
    expect(withPedal.controllers).toEqual([{ tick: 0, type: 'cc', channel: 0, a: 64, b: 127 }]);
    expect(withPedal.notes.map(n => [n.pitch, n.startTick, n.durationTicks])).toEqual(without.notes.map(n => [n.pitch, n.startTick, n.durationTicks])); // notes unchanged
    const spans = sustainSpans(withPedal.controllers.map(e => ({ tick: e.tick, value: e.b! })), withPedal.durationTicks);
    expect(soundingEndTick(withPedal.notes[0]!, spans)).toBeGreaterThan(withPedal.notes[0]!.startTick + withPedal.notes[0]!.durationTicks);
  });
  it('a release during the take comes after the held value and ends it', () => {
    const raw = [M(1000, 0x90, 60, 80), M(1100, 0x80, 60, 0), M(1500, 0xb0, 64, 0)];
    const t = buildTake(raw, 0, 480, 500000, 'c', [{ channel: 0, value: 127 }])!;
    expect(t.controllers.map(e => [e.tick, e.b])).toEqual([[0, 127], [1440, 0]]);
  });
  it('a pedal that was up adds nothing', () => {
    const p = new PedalState(); p.see(M(0, 0xb0, 64, 0));
    expect(buildTake([M(10, 0x90, 60, 80), M(20, 0x80, 60, 0)], 0, 480, 500000, 'd', p.down())!.controllers).toEqual([]);
  });
});
