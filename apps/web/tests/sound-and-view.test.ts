import { describe, expect, it } from 'vitest';
import { BRAND_FONTS, DEFAULT_2D, DEFAULT_BRANDING, normalizeBranding } from '@musica-lab/visualizer';

describe('video name fonts and sustain length', () => {
  it('offers ten or eleven Windows fonts and rejects unknown ones', () => {
    expect(Object.keys(BRAND_FONTS).length).toBeGreaterThanOrEqual(10);
    expect(DEFAULT_BRANDING.nameFont).toBe('segoe');
    expect(normalizeBranding({ nameFont: 'impact' }).nameFont).toBe('impact');
    expect(normalizeBranding({ nameFont: 'nope' }).nameFont).toBe('segoe');
  });
  it('sustain length defaults to the full held time', () => { expect(DEFAULT_2D.sustainLength).toBe(1); });
});
