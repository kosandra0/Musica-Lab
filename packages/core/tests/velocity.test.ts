import { describe, expect, it } from 'vitest';
import { evenVelocities, velocityStats, type NoteEvent } from '../src';

const notes = (...v: number[]): NoteEvent[] => v.map((velocity, i) => ({ id: 'n' + i, channel: 0, pitch: 60 + i, velocity, releaseVelocity: 0, startTick: i * 10, durationTicks: 5 }));

describe('even velocity', () => {
  it('sums up the playing; one hard strike barely moves the middle value', () => {
    expect(velocityStats(notes(60, 62, 64, 66, 127))).toMatchObject({ count: 5, min: 60, max: 127, median: 64, mean: 75.8 });
    expect(velocityStats(notes(10, 20))!.median).toBe(15);
    expect(velocityStats(notes(70, 70))!.spread).toBe(0);
    expect(velocityStats([])).toBeNull();
  });
  it('makes every note equal and changes nothing else', () => {
    const before = notes(1, 50, 127), after = evenVelocities(before, 80);
    expect(after.map(n => n.velocity)).toEqual([80, 80, 80]);
    expect(after.map(({ velocity: _, ...rest }) => rest)).toEqual(before.map(({ velocity: _, ...rest }) => rest));
    expect(before.map(n => n.velocity)).toEqual([1, 50, 127]);
  });
  it('can move only part of the way, and stays in range', () => {
    expect(evenVelocities(notes(40, 120), 80, 0.5).map(n => n.velocity)).toEqual([60, 100]);
    expect(evenVelocities(notes(40), 999).map(n => n.velocity)).toEqual([127]);
    expect(evenVelocities(notes(40), -5).map(n => n.velocity)).toEqual([1]);
  });
});
