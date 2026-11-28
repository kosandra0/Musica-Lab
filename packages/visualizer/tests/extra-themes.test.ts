import { describe, expect, it } from 'vitest';
import { DEFAULT_BRANDING, THEMES, THEMES_2D, THEME_FAMILIES, familiesAreValid, layoutBranding, normalizeBranding } from '../src';

const extra = THEME_FAMILIES.slice(8);
describe('the twenty calm looks', () => {
  it('each has a 2D theme, a 3D theme and a family, with unique ids', () => {
    expect(extra).toHaveLength(20); expect(familiesAreValid()).toBe(true);
    for (const list of [THEMES_2D, THEMES, THEME_FAMILIES]) expect(new Set(list.map(t => t.id)).size).toBe(list.length);
  });
  it('are light to draw: a still background, no vignette, spot, fog or extra lights', () => {
    for (const f of extra) {
      const a = THEMES_2D.find(t => t.id === f.theme2d)!, b = THEMES.find(t => t.id === f.theme3d)!;
      expect([a.bgStyle, a.vignette, a.spot, b.look]).toEqual(['gradient', undefined, undefined, undefined]);
      for (const colour of [a.bgTop, a.bgBottom, a.whiteKey, a.blackKey, a.accent, a.grid, a.text, ...a.palette, b.lane, b.floor]) expect(colour).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
  it('keep notes clearly visible against the background', () => {
    const lum = (h: string) => { const c = [1, 3, 5].map(i => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!; };
    for (const f of extra) { const t = THEMES_2D.find(x => x.id === f.theme2d)!; for (const n of t.palette) { const [hi, lo] = [lum(n), lum(t.bgTop)].sort((x, y) => y - x); expect((hi! + 0.05) / (lo! + 0.05), `${t.name} ${n}`).toBeGreaterThan(3); } }
  });
});

describe('song name on the video', () => {
  const W = 1920, H = 1080, tw = (px: number) => px * 6;
  const on = (p: Partial<typeof DEFAULT_BRANDING>) => ({ ...DEFAULT_BRANDING, enabled: true, ...p });
  it('is drawn on its own, at its own size and position', () => {
    const l = layoutBranding(on({ songTitle: 'River Flows in You' }), W, H, null, tw);
    expect(l.name).toBeNull(); expect(l.song!.fontPx).toBe(Math.round(0.05 * H)); expect(l.song!.align).toBe('center'); expect(l.bounds).not.toBeNull();
  });
  it('stacks logo, song, name when they share a position, inside the frame', () => {
    const l = layoutBranding(on({ songTitle: 'Song', name: 'Ada', showLogo: true, songPos: 'br', namePos: 'br', logoPos: 'br' }), W, H, { w: 200, h: 200 }, tw);
    expect(l.logo!.y + l.logo!.h).toBeLessThan(l.song!.y); expect(l.song!.y + l.song!.h).toBeLessThan(l.name!.y);
    expect(l.name!.y + l.name!.h).toBeLessThanOrEqual(H); expect(l.logo!.x + l.logo!.w).toBeLessThanOrEqual(W);
  });
  it('is validated when read back', () => { const n = normalizeBranding({ songTitle: 'x'.repeat(300), songPos: 'zz', songColor: 'blue' }); expect([n.songTitle.length, n.songPos, n.songColor]).toEqual([120, 'tc', '#ffffff']); });
});
