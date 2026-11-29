import { describe, expect, it } from 'vitest';
import { LOGO_FPS, logoFrameIndex } from '../src/export/logoVideo';
import { LOGO_VIDEO_MAX_BYTES, chooseLogo, getBranding, isVideoLogoFile } from '../src/state/branding';

describe('video logo', () => {
  it('picks the logo picture from the video time and loops the clip', () => {
    expect(logoFrameIndex(0, 3)).toBe(0);
    expect(logoFrameIndex(1, 3)).toBe(LOGO_FPS);
    expect(logoFrameIndex(3, 3)).toBe(0);
    expect(logoFrameIndex(7.5, 3)).toBe(1.5 * LOGO_FPS);
    // a 60 FPS video shows each logo picture twice
    expect([0, 1, 2, 3].map(f => logoFrameIndex(f / 60, 3))).toEqual([0, 0, 1, 1]);
    expect(logoFrameIndex(10, 0.001)).toBe(0);
  });
  it('recognises videos by type or file name, and leaves pictures to the picture reader', () => {
    for (const [name, type] of [['a.mp4', 'video/mp4'], ['a.MKV', ''], ['a.avi', 'video/avi'], ['a.gif', 'image/gif'], ['a.webm', '']]) expect(isVideoLogoFile({ name: name!, type: type! })).toBe(true);
    for (const [name, type] of [['a.png', 'image/png'], ['a.jpg', 'image/jpeg'], ['a.webp', 'image/webp'], ['a.txt', 'text/plain']]) expect(isVideoLogoFile({ name: name!, type: type! })).toBe(false);
  });
  it('refuses a video of 10 MB or more and keeps the current logo', async () => {
    const before = getBranding().logo;
    await chooseLogo({ name: 'big.mp4', type: 'video/mp4', size: LOGO_VIDEO_MAX_BYTES } as File);
    expect(getBranding().error).toContain('smaller than 10 MB');
    expect(getBranding().busy).toBe('');
    expect(getBranding().logo).toBe(before);
  });
});
