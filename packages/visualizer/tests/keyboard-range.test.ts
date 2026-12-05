import { describe, expect, it } from 'vitest';
import { KEYBOARD_WIDTH, KEYBOARD_PRESETS, keyGeomAny, keyGeometry, rangeKeyCount, rangeSpan, resolveKeyRange, pitchName } from '../src';

describe('keyboard sizes for the 3D piano', () => {
  it('each preset has exactly its number of keys and the standard range', () => {
    for (const p of KEYBOARD_PRESETS) expect(rangeKeyCount(p)).toBe(Number(p.id));
    const r88 = resolveKeyRange('88');
    expect([pitchName(r88.low), pitchName(r88.high)]).toEqual(['A0', 'C8']);
    expect(resolveKeyRange('61')).toEqual({ low: 36, high: 96 });
  });
  it('custom ranges are clamped to MIDI and at least an octave', () => {
    expect(resolveKeyRange('custom', { low: 60, high: 61 })).toEqual({ low: 60, high: 71 });
    expect(resolveKeyRange('custom', { low: -5, high: 500 })).toEqual({ low: 0, high: 127 });
    expect(resolveKeyRange(undefined)).toEqual({ low: 21, high: 108 });
  });
  it('key positions match the 88-key layout and extend past it with the right spacing', () => {
    for (let p = 21; p <= 108; p++) { const a = keyGeomAny(p), b = keyGeometry(p); expect(a.x).toBeCloseTo(b.centerX - KEYBOARD_WIDTH / 2, 9); expect(a.black).toBe(b.black); }
    expect(keyGeomAny(20).x).toBeCloseTo(keyGeomAny(21).x - 0.5, 6);        // G#0 sits on the G0/A0 boundary (same offset as every G#)
    expect(keyGeomAny(19).x).toBeCloseTo(keyGeomAny(21).x - 1, 9);          // G0 is one white key left of A0
  });
  it('the span covers the outer keys of the range', () => {
    const s = rangeSpan(resolveKeyRange('88'));
    expect(s.width).toBeCloseTo(52, 6); expect(s.center).toBeCloseTo(0, 6);
    expect(rangeSpan(resolveKeyRange('102')).width).toBeGreaterThan(s.width);
  });
});

import { MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import { DEFAULT_SETTINGS, assignFingering, buildHandsTimeline, handPoseAt, planExport2D, prepareScene } from '../src';
describe('notes and hands on keyboards wider than 88 keys', () => {
  const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }]);
  const N = (id: string, pitch: number, startTick: number): NoteEvent => ({ id, channel: 0, pitch, velocity: 90, releaseVelocity: 0, startTick, durationTicks: 400 });
  const notes = [N('a', 15, 0), N('b', 60, 0), N('c', 112, 960)];
  const s = { ...DEFAULT_SETTINGS, visualSustain: 'off' as const };
  it('the 2D default keeps A0..C8; a 3D range keeps its own keys', () => {
    expect(prepareScene(notes, tl, [], s).notes.map(n => n.note.pitch).sort((a, b) => a - b)).toEqual([60]);
    expect(prepareScene(notes, tl, [], s, { low: 12, high: 113 }).notes.map(n => n.note.pitch).sort((a, b) => a - b)).toEqual([15, 60, 112]);
    expect(prepareScene(notes, tl, [], s, { low: 36, high: 96 }).notes.map(n => n.note.pitch)).toEqual([60]);
  });
  it('the range never shortens the export (audio and length use every note)', () => {
    const a = planExport2D({ notes, timeline: tl, cc64: [], fps: 30, sampleRate: 48000, tailSec: 1, audioPedal: 'respect', shared: s });
    const b = planExport2D({ notes, timeline: tl, cc64: [], fps: 30, sampleRate: 48000, tailSec: 1, audioPedal: 'respect', shared: s, range: { low: 41, high: 84 } });
    expect(b.plan.frameCount).toBe(a.plan.frameCount); expect(b.plan.sampleCount).toBe(a.plan.sampleCount);
  });
  it('a hand plays a key below A0 at that key', () => {
    const scene = prepareScene(notes, tl, [], s, { low: 12, high: 113 });
    const htl = buildHandsTimeline(assignFingering(scene));
    const L = handPoseAt(htl, 'left', 0.2);
    const f = L.fingers.find(x => x.pressing && x.pitch === 15)!;
    expect(f).toBeTruthy();
    expect(Math.abs(f.tip.x - keyGeomAny(15).x)).toBeLessThan(0.5);
  });
});
