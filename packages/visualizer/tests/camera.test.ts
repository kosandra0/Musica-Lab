import { describe, expect, it } from 'vitest';
import { CAMERA_PRESETS, clampAdjust, cameraPose } from '../src';

const dist = (p: ReturnType<typeof cameraPose>) => p.position.distanceTo(p.target);

describe('3D camera angles', () => {
  it('offers the specification angles, including close-up hands and wide cinematic', () => {
    expect(CAMERA_PRESETS.map(p => p.name)).toEqual(expect.arrayContaining(['Top-down', 'Angled', 'Close-up hands', 'Wide cinematic']));
  });
  it('the close-up is much nearer than the full-keyboard angles, which never get closer than the 88 keys need', () => {
    const close = dist(cameraPose('closeup', 38, 16 / 9, false)), classic = dist(cameraPose('classic', 42, 16 / 9, false)), wide = dist(cameraPose('wide', 34, 16 / 9, false));
    expect(close).toBeLessThan(classic * 0.7);
    expect(wide).toBeGreaterThan(classic);
    // a narrow (portrait-like) view pulls back further so the keyboard still fits
    expect(dist(cameraPose('classic', 42, 0.8, false))).toBeGreaterThan(classic);
  });
  it('height and distance adjust the chosen angle, within safe limits', () => {
    const base = cameraPose('angled', 42, 16 / 9, false), higher = cameraPose('angled', 42, 16 / 9, false, { height: 1.4, distance: 1 });
    expect(higher.position.y).toBeGreaterThan(base.position.y);
    const far = cameraPose('angled', 42, 16 / 9, false, { height: 1, distance: 1.5 });
    expect(dist(far) / dist(base)).toBeCloseTo(1.5, 5);
    expect(clampAdjust({ height: 9, distance: 0 })).toEqual({ height: 1.6, distance: 1 });
    expect(clampAdjust({ height: 0.1, distance: 0.1 })).toEqual({ height: 0.5, distance: 0.6 });
  });
  it('is deterministic and moves toward the player when the hands are shown', () => {
    expect(cameraPose('low', 52, 16 / 9, true)).toEqual(cameraPose('low', 52, 16 / 9, true));
    expect(cameraPose('classic', 42, 16 / 9, true).target.z).toBe(cameraPose('classic', 42, 16 / 9, false).target.z + 4);
  });
});
