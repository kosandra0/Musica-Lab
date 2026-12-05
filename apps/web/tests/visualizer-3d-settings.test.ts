import { describe, expect, it, vi } from 'vitest';
// settings.ts reads storage and writes the page appearance when imported: minimal stand-ins (as in app-volume.test.ts)
vi.hoisted(() => {
  const mem = new Map<string, string>(), el = { dataset: {} as Record<string, string>, style: { setProperty: () => {}, removeProperty: () => {} }, classList: { add: () => {}, toggle: () => {}, remove: () => {} } };
  Object.assign(globalThis, {
    localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); }, removeItem: (k: string) => { mem.delete(k); } },
    document: { documentElement: el, baseURI: 'http://localhost/', getElementById: () => null, createElement: () => ({ ...el }), head: { appendChild: () => {} }, addEventListener: () => {} }, window: { matchMedia: () => ({ matches: false, addEventListener: () => {} }), addEventListener: () => {} },
  });
});
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_HANDS, DEFAULT_STYLE } from '@musica-lab/visualizer';
import { view3dParams } from '../src/state/view3d';
import { migrateViz } from '../src/state/settings';
import { EXPORT_FPS, RESOLUTIONS, clampCustomSize, isExportFps } from '../src/export/formats';

describe('3D visualizer settings (one mapping for live view and video export)', () => {
  it('maps keyboard size, custom range, style, camera angle and hands, repairing bad values', () => {
    const p = view3dParams({ keyboard: '61', camAngle: 25, camHeight: 1.2, style3d: { noteGlow: 1.2, caseStyle: 'walnut' }, hands: { ...DEFAULT_HANDS, lift: 1.3 } });
    expect(p.range).toEqual({ low: 36, high: 96 });
    expect(p.cameraAdjust).toEqual({ height: 1.2, distance: 1, angle: 25 });
    expect(p.style.noteGlow).toBe(1.2); expect(p.style.caseStyle).toBe('walnut'); expect(p.style.noteDepth).toBe(DEFAULT_STYLE.noteDepth);
    expect(p.hands.lift).toBe(1.3);
    const c = view3dParams({ keyboard: 'custom', keyLow: 30, keyHigh: 32, camAngle: 400, style3d: { noteOpacity: 9 } as never });
    expect(c.range).toEqual({ low: 30, high: 41 });          // at least one octave
    expect(c.cameraAdjust.angle).toBe(40); expect(c.style.noteOpacity).toBe(1);
    expect(view3dParams({}).range).toEqual({ low: 21, high: 108 }); // old settings: 88 keys
  });
  it('turns the realistic hands on once for stored settings, then keeps the user choice', () => {
    const old = migrateViz({ hands: { ...DEFAULT_HANDS, enabled: false } } as never);
    expect(old.hands.enabled).toBe(true); expect(old.handsDefaultV).toBe(1);
    const chosenOff = migrateViz({ hands: { ...DEFAULT_HANDS, enabled: false }, handsDefaultV: 1 } as never);
    expect(chosenOff.hands.enabled).toBe(false);
    expect(old.keyboard).toBe('88'); expect(old.style3d).toEqual(DEFAULT_STYLE); expect(old.camAngle).toBe(0);
  });
  it('the export snapshot carries every 3D look setting', () => {
    const src = readFileSync(resolve(__dirname, '../src/export/snapshot.ts'), 'utf8');
    for (const k of ['keyboard', 'keyLow', 'keyHigh', 'style3d', 'camAngle', 'hands']) expect(src).toMatch(new RegExp('(^|[^A-Za-z0-9])' + k + ':'));
    const v3 = readFileSync(resolve(__dirname, '../src/export/video3d.ts'), 'utf8');
    expect(v3).toMatch(/await view\.ready/); expect(v3).toMatch(/usingStandIns/); expect(v3).toMatch(/view3dParams\(snap\)/);
  });
});

describe('video export formats', () => {
  it('offers exactly the frame rates the native exporter accepts', () => {
    expect([...EXPORT_FPS]).toEqual([24, 30, 48, 60, 90, 120]);
    const rs = readFileSync(resolve(__dirname, '../../desktop/src-tauri/src/lib.rs'), 'utf8');
    expect(rs).toMatch(/pub const EXPORT_FPS: \[u32; 6\] = \[24, 30, 48, 60, 90, 120\];/);
    expect(isExportFps(48)).toBe(true); expect(isExportFps(25)).toBe(false);
  });
  it('resolutions are even and within the native limit; custom sizes are made valid', () => {
    for (const r of RESOLUTIONS) { expect(r.w % 2).toBe(0); expect(r.h % 2).toBe(0); expect(r.w).toBeLessThanOrEqual(3840); expect(r.h).toBeLessThanOrEqual(2160); }
    expect(RESOLUTIONS.some(r => r.w === 3840 && r.h === 2160)).toBe(true);
    expect(clampCustomSize(1601, 899)).toEqual({ w: 1602, h: 900 });
    expect(clampCustomSize(99999, 10)).toEqual({ w: 3840, h: 90 });
  });
});
