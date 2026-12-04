import { describe, expect, it } from 'vitest';
import { BRAND_POSITIONS, DEFAULT_BRANDING, compositeOverlay, layoutBranding, normalizeBranding, placeBox, sustainBadgeY } from '../src';

const W = 1920, H = 1080, tw = (px: number) => px * 6; // a 6-em-wide name
const on = (p: Partial<typeof DEFAULT_BRANDING>) => ({ ...DEFAULT_BRANDING, enabled: true, name: 'Ada', ...p });

describe('video branding', () => {
  it('is off by default and draws nothing when off or empty', () => {
    expect(DEFAULT_BRANDING.enabled).toBe(false);
    expect(layoutBranding(DEFAULT_BRANDING, W, H, null, tw).bounds).toBeNull();
    expect(layoutBranding(on({ name: '  ' }), W, H, null, tw).bounds).toBeNull();
  });
  it('places a box in each of the nine positions inside the frame, with the margin', () => {
    const m = 40;
    for (const p of BRAND_POSITIONS) {
      const { x, y } = placeBox(p, 200, 50, W, H, m);
      expect(x).toBeGreaterThanOrEqual(m - 1); expect(y).toBeGreaterThanOrEqual(m - 1);
      expect(x + 200).toBeLessThanOrEqual(W - m + 1); expect(y + 50).toBeLessThanOrEqual(H - m + 1);
    }
    expect(placeBox('tl', 200, 50, W, H, m)).toEqual({ x: 40, y: 40 });
    expect(placeBox('mc', 200, 50, W, H, m)).toEqual({ x: 860, y: 515 });
    expect(placeBox('br', 200, 50, W, H, m)).toEqual({ x: 1680, y: 990 });
  });
  it('scales with the frame height so preview and export match', () => {
    const big = layoutBranding(on({}), 1920, 1080, null, tw).name!, small = layoutBranding(on({}), 480, 270, null, tw).name!;
    expect(big.fontPx / small.fontPx).toBeCloseTo(4, 0);
    expect(big.x / small.x).toBeCloseTo(4, 0);
  });
  it('name and logo are independent, and stack when they share a position', () => {
    const logo = { w: 400, h: 200 };
    const apart = layoutBranding(on({ showLogo: true, logoPos: 'tl', namePos: 'br' }), W, H, logo, tw);
    expect(apart.logo!.x).toBeLessThan(W / 2); expect(apart.name!.x).toBeGreaterThan(W / 2);
    const same = layoutBranding(on({ showLogo: true, logoPos: 'bl', namePos: 'bl' }), W, H, logo, tw);
    expect(same.name!.y).toBeGreaterThan(same.logo!.y + same.logo!.h - 1); // name under the logo
    expect(same.logo!.h).toBe(Math.round(DEFAULT_BRANDING.logoSize * H));
    expect(same.logo!.w).toBe(same.logo!.h * 2); // aspect kept
  });
  it('blends only the overlay rectangle, flipping rows for bottom-up (3D) frames', () => {
    const w = 4, h = 3, frame = new Uint8Array(w * h * 4).fill(100);
    const ov = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 128]); // 2x1: opaque red, half blue
    compositeOverlay(frame, w, h, ov, { x: 1, y: 0, w: 2, h: 1 }, true); // top row of the picture = last row of a bottom-up buffer
    const px = (x: number, y: number) => Array.from(frame.slice((y * w + x) * 4, (y * w + x) * 4 + 4));
    expect(px(1, 2)).toEqual([255, 0, 0, 100]);
    expect(px(2, 2)).toEqual([50, 50, 178, 100]);
    expect(px(0, 2)).toEqual([100, 100, 100, 100]);
    expect(px(1, 0)).toEqual([100, 100, 100, 100]);
  });
  it('validates stored settings', () => {
    const n = normalizeBranding({ enabled: true, name: 'x'.repeat(200), nameSize: 9, textColor: 'red', namePos: 'zz', logoOpacity: -1 });
    expect(n.name.length).toBe(80); expect(n.nameSize).toBe(0.12); expect(n.textColor).toBe('#ffffff'); expect(n.namePos).toBe('tr'); expect(n.logoOpacity).toBe(0.1);
  });
});

describe('SUSTAIN badge and branding', () => {
  it('moves the badge below a branding box it would overlap, and nowhere else', () => {
    expect(sustainBadgeY(560, 70, 20, [], 360)).toBe(10);
    expect(sustainBadgeY(560, 70, 20, [{ x: 20, y: 10, w: 100, h: 40 }], 360)).toBe(10); // logo top left: no clash
    expect(sustainBadgeY(560, 70, 20, [{ x: 480, y: 12, w: 150, h: 22 }], 360)).toBe(40); // name top right: below it
    // name and song stacked top right: below both
    expect(sustainBadgeY(560, 70, 20, [{ x: 480, y: 12, w: 150, h: 22 }, { x: 500, y: 36, w: 130, h: 20 }], 360)).toBe(62);
    // the same layout the preview and the export use, for the default name position (top right) at 640x360
    const lay = layoutBranding({ ...DEFAULT_BRANDING, enabled: true, name: 'Performer Name' }, 640, 360, null, px => px * 8);
    const y = sustainBadgeY(560, 70, 20, [lay.bounds!], 360);
    expect(y).toBeGreaterThanOrEqual(lay.bounds!.y + lay.bounds!.h);
  });
});
