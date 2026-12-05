import { describe, expect, it } from 'vitest';
import { DEFAULT_HANDS, HAND_PRESETS, normalizeHands, resolveHandMaterial } from '../src';

describe('hand appearance presets and configuration', () => {
  it('has the five intended looks, with different materials', () => {
    expect(HAND_PRESETS.map(p => p.name)).toEqual(['Natural Studio Hands', 'Translucent Glass Hands', 'Porcelain Hands', 'Minimal Wireframe Hands', 'Cinematic Hands']);
    expect(new Set(HAND_PRESETS.map(p => JSON.stringify([p.color, p.opacity, p.roughness, p.wireframe, p.rimColor]))).size).toBe(5);
    expect(HAND_PRESETS.find(p => p.id === 'glass')!.opacity).toBeLessThan(1);
    expect(HAND_PRESETS.find(p => p.id === 'wireframe')!.wireframe).toBe(true);
  });
  it('material overrides replace single values of the preset and are kept in range; bad values are ignored', () => {
    const base = resolveHandMaterial({ preset: 'natural', overrides: {} });
    const o = resolveHandMaterial({ preset: 'natural', overrides: { color: '#112233', opacity: 5, roughness: -3, wireframe: true, rimColor: 'red' as never, metalness: Number.NaN } });
    expect(o.color).toBe('#112233'); expect(o.opacity).toBe(1); expect(o.roughness).toBe(0); expect(o.wireframe).toBe(true);
    expect(o.rimColor).toBe(base.rimColor); expect(o.metalness).toBe(base.metalness);
  });
  it('normalizeHands repairs stored/imported settings', () => {
    expect(normalizeHands(undefined)).toEqual(DEFAULT_HANDS);
    const n = normalizeHands({ enabled: true, preset: 'nope', scale: 9, splitPitch: 5, overrides: { opacity: 0.5 } });
    expect(n.enabled).toBe(true); expect(n.preset).toBe('natural'); expect(n.scale).toBe(1.3); expect(n.splitPitch).toBe(36); expect(n.overrides.opacity).toBe(0.5);
    expect(DEFAULT_HANDS.enabled).toBe(true);                          // realistic hands are on by default (2026-12-05)
    expect(normalizeHands({ enabled: false }).enabled).toBe(false);    // a stored 'off' is respected
    const m = normalizeHands({ lift: 9, smooth: 0, sleeve: 'bogus' as 'dark', sleeveColor: 'red' } as Parameters<typeof normalizeHands>[0]);
    expect(m.lift).toBe(1.5); expect(m.smooth).toBe(0.6); expect(m.sleeve).toBe('dark'); expect(m.sleeveColor).toBe('#22252c');
  });
});
