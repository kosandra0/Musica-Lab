import { describe, expect, it } from 'vitest';
import { MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import { DEFAULT_2D, DEFAULT_SETTINGS, FallingNotes2D, THEMES_2D, effective, prepareScene } from '../src';

const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }]);
const N = (id: string, pitch: number, startTick: number): NoteEvent => ({ id, channel: 0, pitch, velocity: 100, releaseVelocity: 0, startTick, durationTicks: 960 });

/** Records additive fills (the beams are the only additive rectangles when glow and the others are off). */
function run(lightBeams: number, t: number) {
  let mode = 'source-over'; const additiveRects: number[][] = [];
  const g = { addColorStop: () => {} };
  const ctx = new Proxy({}, {
    get: (_o, k) => (k === 'createLinearGradient' || k === 'createRadialGradient' ? () => g : k === 'measureText' ? () => ({ width: 10 }) : k === 'fillRect' ? (...a: number[]) => { if (mode === 'lighter') additiveRects.push(a); } : k === 'globalCompositeOperation' ? mode : () => {}),
    set: (_o, k, v) => { if (k === 'globalCompositeOperation') mode = v; return true; },
  }) as unknown as CanvasRenderingContext2D;
  const r = new FallingNotes2D(ctx);
  r.setTheme(THEMES_2D.find(x => x.bgStyle !== 'aurora' && x.bgStyle !== 'blue' && x.bgStyle !== 'purple')!);
  r.resize(400, 300, 1);
  r.setSettings({ ...DEFAULT_2D, background: 'black', glow: 0, trails: 0, impactGlow: false, keyGlow: false, ripple: false, particles: 0, bloom: 0, lightBeams });
  r.setScene(prepareScene([N('a', 60, 0), N('b', 64, 0)], tl, [], { ...DEFAULT_SETTINGS, visualSustain: 'off' }));
  r.renderAt(t);
  return additiveRects;
}

describe('2D light beams (optional effect)', () => {
  it('is off by default and draws nothing then', () => {
    expect(DEFAULT_2D.lightBeams).toBe(0);
    expect(run(0, 0.3)).toHaveLength(0);
  });
  it('rises from each sounding key, and only while it sounds', () => {
    expect(run(0.8, 0.3)).toHaveLength(2);   // two sounding keys
    expect(run(0.8, 5)).toHaveLength(0);     // long after the notes
  });
  it('is deterministic and switched off by reduced effects', () => {
    expect(run(0.8, 0.3)).toEqual(run(0.8, 0.3));
    expect(effective({ ...DEFAULT_2D, lightBeams: 1, reducedEffects: true }).lightBeams).toBe(0);
  });
});
