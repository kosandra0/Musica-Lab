import { describe, expect, it } from 'vitest';
import { MusicalTimeline, beatsBetween, countInBeats } from '../src';

describe('metronome beats', () => {
  it('4/4 at 120 BPM: a click every 0.5 s, downbeat every 2 s', () => {
    const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }]);
    const b = beatsBetween(tl, 0, 4);
    expect(b.length).toBe(8);
    expect(b.map(x => x.sec)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
    expect(b.filter(x => x.downbeat).map(x => x.sec)).toEqual([0, 2]);
    expect(b[5]).toMatchObject({ bar: 1, beatInBar: 1 });
  });
  it('is half-open and starts mid-way correctly (no duplicate at the boundary)', () => {
    const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }]);
    const a = beatsBetween(tl, 0, 1.25), c = beatsBetween(tl, 1.25, 3);
    expect([...a, ...c].map(x => x.sec)).toEqual([0, 0.5, 1, 1.5, 2, 2.5]);
  });
  it('follows tempo changes exactly like the notes do', () => {
    const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }, { tick: 1920, uspq: 250000 }]); // 120 BPM for one bar, then 240 BPM
    const b = beatsBetween(tl, 0, 4);
    expect(b.slice(0, 4).map(x => x.sec)).toEqual([0, 0.5, 1, 1.5]);
    expect(b[4]!.sec).toBeCloseTo(2, 9); expect(b[5]!.sec).toBeCloseTo(2.25, 9);
    for (const x of b) expect(x.sec).toBeCloseTo(tl.ticksToSeconds(x.tick), 9);
  });
  it('6/8 clicks on eighth notes with a downbeat every 6', () => {
    const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }], [{ tick: 0, num: 6, den: 8 }]);
    const b = beatsBetween(tl, 0, 3); // eighth = 0.25 s at 120 BPM -> 12 beats in 3 s
    expect(b.length).toBe(12);
    expect(b.filter(x => x.downbeat).map(x => x.sec)).toEqual([0, 1.5]);
  });
  it('time-signature change restarts the bar count at the change', () => {
    const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }], [{ tick: 0, num: 4, den: 4 }, { tick: 1920, num: 3, den: 4 }]);
    const b = beatsBetween(tl, 0, 6);
    expect(b[4]).toMatchObject({ tick: 1920, bar: 1, beatInBar: 0, downbeat: true });
    expect(b[7]).toMatchObject({ bar: 2, beatInBar: 0, downbeat: true });
  });
  it('count-in: N bars of clicks ending one beat before time zero', () => {
    const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }]);
    const c = countInBeats(tl, 2);
    expect(c.length).toBe(8);
    expect(c[0]).toEqual({ offsetSec: -4, downbeat: true }); expect(c[7]!.offsetSec).toBe(-0.5); expect(c.filter(x => x.downbeat).length).toBe(2);
    expect(countInBeats(tl, 0)).toEqual([]);
  });
});
