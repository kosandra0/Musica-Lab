import { describe, expect, it } from 'vitest';
import { externalPlayerWarning, GUARD, PlaybackGuard, PROFILES } from '../src/playback/guard';

const healthy = (t: number) => ({ nowMs: t, clockSec: t / 1000, frameSec: t / 1000 - 0.02, lastFrameMs: t - 15 });

describe('playback guard: sound must not run ahead of a frozen picture', () => {
  it('stays quiet during healthy playback', () => {
    const g = new PlaybackGuard();
    for (let t = 0; t < 60_000; t += 200) expect(g.check(healthy(t))).toBe('ok');
    expect(g.totalHolds).toBe(0);
  });
  it('holds when the sound gets ahead of the picture, as measured on the 1440p/90 file', () => {
    const g = new PlaybackGuard();
    expect(g.check({ nowMs: 10_000, clockSec: 10, frameSec: 8.1, lastFrameMs: 8100 })).toBe('hold');
    expect(g.maxAheadSec).toBeCloseTo(1.9);
  });
  it('does not call a still clock (ordinary buffering) a freeze', () => {
    expect(new PlaybackGuard().check({ nowMs: 10_000, clockSec: 5, frameSec: 5, lastFrameMs: 2000 })).toBe('ok');
  });
  it('gives the decoder a grace period after play, seek or rejoin', () => {
    const g = new PlaybackGuard();
    g.settle(1000);
    expect(g.check({ nowMs: 1500, clockSec: 3, frameSec: 0, lastFrameMs: 0 })).toBe('ok');
    expect(g.check({ nowMs: 1000 + GUARD.graceMs, clockSec: 3, frameSec: 0, lastFrameMs: 0 })).toBe('hold');
  });
  it('gives up after repeated holds close together, not after rare ones', () => {
    const bad = (t: number) => ({ nowMs: t, clockSec: 5, frameSec: 4, lastFrameMs: t - 1000 });
    const g = new PlaybackGuard();
    expect([g.check(bad(2000)), g.check(bad(5000)), g.check(bad(8000))]).toEqual(['hold', 'hold', 'give-up']);
    const rare = new PlaybackGuard();
    expect([rare.check(bad(2000)), rare.check(bad(30_000)), rare.check(bad(60_000))]).toEqual(['hold', 'hold', 'hold']);
  });
});

describe('profiles and warnings', () => {
  it('warns above Full HD only', () => {
    expect(externalPlayerWarning(1920, 1080, 90)).toBeNull();
    expect(externalPlayerWarning(2560, 1440, 90)).toMatch(/1440p/);
  });
  it('offers the four profiles with the Ultra master untouched at 1440p/90', () => {
    expect(PROFILES.map(p => `${p.res}p${p.fps}`)).toEqual(['720p30', '1080p60', '1440p60', '1440p90']);
  });
});
