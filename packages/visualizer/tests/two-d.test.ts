import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { createCanvas } from '@napi-rs/canvas';
import { MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import {
  DEFAULT_2D, DEFAULT_SETTINGS, FallingNotes2D, THEMES_2D, layoutKeys, newCustomTheme, prepareScene, resolveRange, resolveTheme2D, snapRange,
  type Theme2D, type Viz2DSettings, type VizSettings,
} from '../src';

const N = (id: string, pitch: number, startTick: number, durationTicks: number, velocity = 90, channel = 0): NoteEvent =>
  ({ id, channel, pitch, velocity, releaseVelocity: 0, startTick, durationTicks });
const TL = new MusicalTimeline(480); // 120 BPM: 960 ticks per second
const W = 1040, H = 600; // 52 white keys -> exactly 20 px each; keyboard 120 px; hit line y = 480; 2.5 s lookahead -> 192 px / s
const HIT = 480, PPS = 192;

/** Everything decorative off, so pixels are exactly background / note colour. */
const PLAIN: Viz2DSettings = { ...DEFAULT_2D, themeId: 'mono', background: 'black', gridVisible: false, glow: 0, bloom: 0, particles: 0, trails: 0, motionBlur: 0, ripple: false, impactGlow: false, keyGlow: false, ambient: false, gradientAnim: false,
  noteStyle: 'solid', noteOpacity: 1, velocityIntensity: false, colorMode: 'single', cornerRadius: 0, labels: 'off', keyboardHeight: 0.2 };

function make(notes: NoteEvent[], opts: { s?: Partial<Viz2DSettings>; shared?: Partial<VizSettings>; cc?: { tick: number; value: number }[]; tl?: MusicalTimeline; theme?: Theme2D; w?: number; h?: number } = {}) {
  const w = opts.w ?? W, h = opts.h ?? H;
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const r = new FallingNotes2D(ctx);
  const s2 = { ...PLAIN, ...(opts.s ?? {}) };
  const shared: VizSettings = { ...DEFAULT_SETTINGS, visualSustain: 'off', ...(opts.shared ?? {}) };
  r.resize(w, h, 1);
  r.setScene(prepareScene(notes, opts.tl ?? TL, opts.cc ?? [], shared));
  r.setSettings(s2, { lookaheadSec: shared.lookaheadSec });
  r.setTheme(opts.theme ?? resolveTheme2D(s2.themeId, []));
  const px = (x: number, y: number) => { const d = ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data; return [d[0]!, d[1]!, d[2]!]; };
  const frame = () => ctx.getImageData(0, 0, w, h).data;
  const digest = () => createHash('md5').update(Buffer.from(frame().buffer)).digest('hex');
  const column = (x: number) => ctx.getImageData(Math.round(x), 0, 1, h).data;
  return { r, canvas, ctx, px, frame, digest, column, w, h };
}
const isBg = (c: number[]) => c[0] === 0 && c[1] === 0 && c[2] === 0;
const keyCenterX = (r: FallingNotes2D, p: number) => { const k = r.keyRect(p)!; return k.x + k.w / 2; };
/** Vertical extent [top, bottom] of non-background pixels in a column above the keyboard. */
function extent(col: Uint8ClampedArray, limit: number): [number, number] | null {
  let top = -1, bot = -1;
  for (let y = 0; y < limit; y++) { if (col[y * 4]! + col[y * 4 + 1]! + col[y * 4 + 2]! > 0) { if (top < 0) top = y; bot = y; } }
  return top < 0 ? null : [top, bot];
}

describe('2D keyboard layout and pitch mapping', () => {
  it('lays 88 keys across the full width with exact white-key spacing', () => {
    const l = layoutKeys(1040, resolveRange('full', []));
    expect(l.keys.size).toBe(88); expect(l.whiteCount).toBe(52); expect(l.whiteW).toBe(20);
    expect(l.keys.get(21)!.x).toBe(0);
    const last = l.keys.get(108)!; expect(last.x + last.w).toBeCloseTo(1040, 9);
    expect(l.keys.get(60)!.x).toBe(23 * 20); // C4 is white key index 23
    let prev = -1; for (let p = 21; p <= 108; p++) { const k = l.keys.get(p)!; expect(k.x + k.w / 2).toBeGreaterThan(prev); prev = k.x + k.w / 2; }
    expect(l.keys.get(61)!.black).toBe(true);
    expect(l.keys.get(61)!.w).toBeCloseTo(12, 9);
  });
  it('resolves visible ranges and always starts/ends on white keys', () => {
    expect(resolveRange('61', [])).toEqual({ low: 36, high: 96 });
    expect(resolveRange('49', [])).toEqual({ low: 36, high: 84 });
    expect(snapRange(37, 97)).toEqual({ low: 36, high: 98 });
    const fit = resolveRange('fit', [60, 64, 67]);
    expect(fit.low).toBeLessThanOrEqual(57); expect(fit.high).toBeGreaterThanOrEqual(70); expect(fit.high - fit.low).toBeGreaterThanOrEqual(36);
    expect(layoutKeys(900, fit).whiteCount).toBeGreaterThan(20);
  });
});

describe('2D note positioning, duration and impact timing (pixel exact)', () => {
  const notes = [N('a', 60, 1920, 960)]; // C4 from 2.0 s to 3.0 s
  it('places a note over its key with height equal to its duration', () => {
    const m = make(notes); m.r.renderAt(1.0);
    const col = m.column(keyCenterX(m.r, 60));
    const e = extent(col, HIT - 4)!;
    expect(Math.abs(e[0] - (HIT - 2.0 * PPS))).toBeLessThanOrEqual(1);          // top = 2.0 s ahead of the keys
    expect(Math.abs(e[1] - (HIT - 1.0 * PPS))).toBeLessThanOrEqual(1);          // bottom = 1.0 s ahead
    expect(Math.abs((e[1] - e[0] + 1) - 1.0 * PPS)).toBeLessThanOrEqual(2);     // 1.0 s long = 192 px
    // not drawn on neighbouring keys
    expect(extent(m.column(keyCenterX(m.r, 62)), HIT - 4)).toBeNull();
    expect(extent(m.column(keyCenterX(m.r, 59)), HIT - 4)).toBeNull();
  });
  it('lands exactly on the keyboard at the onset time and keeps moving down smoothly', () => {
    const m = make(notes);
    const bottoms: number[] = [];
    for (const t of [1.9, 1.95, 2.0]) { m.r.renderAt(t); const e = extent(m.column(keyCenterX(m.r, 60)), HIT - 4)!; bottoms.push(e[1]); }
    expect(bottoms[2]).toBeGreaterThanOrEqual(HIT - 6);                     // at onset the bottom edge is on the key tops
    expect(bottoms[1]! - bottoms[0]!).toBeGreaterThan(5); expect(bottoms[1]! - bottoms[0]!).toBeLessThan(13); // 0.05 s * 192 px/s = 9.6 px
  });
  it('presses the key at the note onset and releases it after the note ends', () => {
    const m = make(notes, { s: { keyGlow: false } });
    const probe = m.r.keyProbe(60)!;
    m.r.renderAt(1.5); const rest = m.px(probe.x, probe.y);
    m.r.renderAt(2.2); const down = m.px(probe.x, probe.y);
    m.r.renderAt(3.6); const after = m.px(probe.x, probe.y);
    expect(down).not.toEqual(rest);       // key colour changes while the note sounds
    expect(after).toEqual(rest);          // and returns after release
  });
  it('follows tempo changes from the shared timeline', () => {
    const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }, { tick: 960, uspq: 250000 }]); // 120 BPM then 240 BPM at 1.0 s
    const m = make([N('a', 60, 1440, 480)], { tl }); // starts at 1.25 s, ends 1.5 s
    m.r.renderAt(0.5);
    const e = extent(m.column(keyCenterX(m.r, 60)), HIT - 4)!;
    expect(Math.abs(e[1] - (HIT - 0.75 * PPS))).toBeLessThanOrEqual(1);
    expect(Math.abs(e[0] - (HIT - 1.0 * PPS))).toBeLessThanOrEqual(1);
  });
});

describe('chords, overlaps and velocity', () => {
  it('draws every note of a chord on its own key', () => {
    const m = make([N('a', 60, 960, 480), N('b', 64, 960, 480), N('c', 67, 960, 480)]); m.r.renderAt(0.5);
    for (const p of [60, 64, 67]) expect(extent(m.column(keyCenterX(m.r, p)), HIT - 4)).not.toBeNull();
    expect(extent(m.column(keyCenterX(m.r, 62)), HIT - 4)).toBeNull();
  });
  it('keeps overlapping same-pitch notes both visible, the later one narrower', () => {
    const m = make([N('a', 60, 960, 1920), N('b', 60, 1440, 960)]); m.r.renderAt(0.2);
    const k = m.r.keyRect(60)!;
    const rowY = HIT - 1.6 * PPS; // 1.6 s ahead: inside both notes
    const row = m.ctx.getImageData(Math.floor(k.x), Math.round(rowY), Math.ceil(k.w), 1).data;
    let lit = 0; for (let i = 0; i < row.length; i += 4) if (row[i]! > 0) lit++;
    expect(lit).toBeGreaterThan(10); expect(lit).toBeLessThanOrEqual(Math.ceil(k.w * PLAIN.noteWidth));
    // layering: the narrower, later note leaves the first note's edges
    const nOverlap = prepareScene([N('a', 60, 960, 1920), N('b', 60, 1440, 960)], TL, [], DEFAULT_SETTINGS);
    expect(nOverlap.notes.map(p => p.layer)).toEqual([0, 1]);
  });
  it('maps velocity to brightness and, optionally, to width', () => {
    const soft = make([N('a', 60, 960, 960, 25)], { s: { velocityIntensity: true } }); soft.r.renderAt(0.5);
    const loud = make([N('a', 60, 960, 960, 120)], { s: { velocityIntensity: true } }); loud.r.renderAt(0.5);
    const y = HIT - 1.5 * PPS; const sum = (c: number[]) => c[0]! + c[1]! + c[2]!;
    expect(sum(loud.px(keyCenterX(loud.r, 60), y))).toBeGreaterThan(sum(soft.px(keyCenterX(soft.r, 60), y)));
    const flat = make([N('a', 60, 960, 960, 25)], { s: { velocityIntensity: false, velocityWidth: false } }); flat.r.renderAt(0.5);
    const wide = make([N('a', 60, 960, 960, 25)], { s: { velocityIntensity: false, velocityWidth: true } }); wide.r.renderAt(0.5);
    const litWidth = (m: ReturnType<typeof make>) => { const k = m.r.keyRect(60)!; const row = m.ctx.getImageData(Math.floor(k.x) - 2, Math.round(y), Math.ceil(k.w) + 4, 1).data; let n = 0; for (let i = 0; i < row.length; i += 4) if (row[i]! > 0) n++; return n; };
    expect(litWidth(wide)).toBeLessThan(litWidth(flat));
  });
});

describe('visual sustain (CC64) is independent of the performance', () => {
  const notes = [N('a', 60, 0, 240)]; // 0 .. 0.25 s
  const cc = [{ tick: 0, value: 127 }, { tick: 1920, value: 0 }]; // pedal until 2.0 s
  it('keeps the key down through the pedal only when visual sustain follows CC64', () => {
    const on = make(notes, { cc, shared: { visualSustain: 'cc64' }, s: { keyGlow: false } });
    const off = make(notes, { cc, shared: { visualSustain: 'off' }, s: { keyGlow: false } });
    const probe = on.r.keyProbe(60)!;
    on.r.renderAt(5); const restOn = on.px(probe.x, probe.y); on.r.renderAt(1.0); const heldOn = on.px(probe.x, probe.y);
    off.r.renderAt(5); const restOff = off.px(probe.x, probe.y); off.r.renderAt(1.0); const heldOff = off.px(probe.x, probe.y);
    expect(heldOn).not.toEqual(restOn);     // pedal-held key still depressed at 1.0 s
    expect(heldOff).toEqual(restOff);       // sustain display off: key already released
  });
  it('shows a sustain tail above the written note, and the SUSTAIN indicator, only when enabled', () => {
    const on = make([N('a', 60, 960, 240)], { cc: [{ tick: 0, value: 127 }, { tick: 3840, value: 0 }], shared: { visualSustain: 'cc64' } });
    on.r.renderAt(0.5);
    const e = extent(on.column(keyCenterX(on.r, 60)), HIT - 4)!;
    expect(e[0]).toBeLessThan(HIT - 0.5 * PPS - 20);           // tail extends far above the 0.25 s written note
    const off = make([N('a', 60, 960, 240)], { cc: [{ tick: 0, value: 127 }, { tick: 3840, value: 0 }], shared: { visualSustain: 'off' } });
    off.r.renderAt(0.5);
    const e2 = extent(off.column(keyCenterX(off.r, 60)), HIT - 4)!;
    expect(e2[1] - e2[0] + 1).toBeLessThanOrEqual(0.25 * PPS + 2);
  });
  it('never changes the scene data (notes and CC events are read-only inputs)', () => {
    for (const mode of ['off', 'cc64', 'simulated'] as const) {
      const ns = [Object.freeze(N('a', 60, 0, 240)), Object.freeze(N('b', 62, 100, 300))];
      const c = Object.freeze([Object.freeze({ tick: 0, value: 127 }), Object.freeze({ tick: 1000, value: 0 })]) as { tick: number; value: number }[];
      const before = JSON.stringify([ns, c]);
      const m = make(ns as NoteEvent[], { cc: c, shared: { visualSustain: mode } }); m.r.renderAt(0.3);
      expect(JSON.stringify([ns, c])).toBe(before);
    }
  });
});

describe('determinism, seeking, effects and themes', () => {
  const notes = [N('a', 60, 960, 480), N('b', 64, 1440, 480), N('c', 67, 1920, 960), N('d', 72, 2880, 240)];
  const FX: Partial<Viz2DSettings> = { glow: 0.6, bloom: 0.5, particles: 0.7, trails: 0.5, motionBlur: 0.5, ripple: true, impactGlow: true, keyGlow: true, ambient: true, gradientAnim: true, noteStyle: 'glass', background: 'aurora' };
  it('renders identical pixels for the same time regardless of what was drawn before (seek, pause, resume)', () => {
    const m = make(notes, { s: FX });
    m.r.renderAt(1.6); const a = m.digest();
    m.r.renderAt(0.2); m.r.renderAt(3.4); m.r.renderAt(1.601); m.r.renderAt(1.6); const b = m.digest();
    expect(b).toBe(a);
  });
  it('renderFrame(n, fps) equals renderAt(n / fps) and two renderers agree (effects on)', () => {
    const m1 = make(notes, { s: FX }), m2 = make(notes, { s: FX });
    for (const fps of [30, 60, 90]) { m1.r.renderFrame(75, fps); const a = m1.digest(); m2.r.renderAt(75 / fps); expect(m2.digest()).toBe(a); }
  });
  it('snaps to frame times when an fps is given', () => {
    const m = make(notes, { s: FX });
    m.r.renderAt(1.0 + 0.004, { fps: 30 }); const a = m.digest(); m.r.renderAt(1.0 - 0.004, { fps: 30 }); expect(m.digest()).toBe(a);
  });
  it('each effect changes the picture, and turning it off restores the plain frame', () => {
    const t = 2.05; // shortly after the C4/E4 onsets so ripples, particles and flashes are alive
    const plain = make(notes); plain.r.renderAt(t); const base = plain.digest();
    for (const [name, patch] of Object.entries({
      glow: { glow: 0.8 }, trails: { trails: 0.8 }, particles: { particles: 0.8 }, ripple: { ripple: true }, impact: { impactGlow: true }, bloom: { bloom: 0.8 }, keyGlow: { keyGlow: true }, blur: { motionBlur: 0.8 },
    } as Record<string, Partial<Viz2DSettings>>)) {
      const m = make(notes, { s: patch }); m.r.renderAt(t);
      expect(m.digest(), `effect ${name} should change the frame`).not.toBe(base);
    }
    const back = make(notes, { s: { ...FX } }); back.r.setSettings({ ...PLAIN }, { lookaheadSec: 2.5 }); back.r.renderAt(t);
    expect(back.digest()).toBe(base);
  });
  it('reduced-effects mode removes the expensive effects', () => {
    const t = 2.05;
    const a = make(notes, { s: { reducedEffects: true, particles: 0.9, bloom: 0.9, ripple: true, motionBlur: 0.9, ambient: true } }); a.r.renderAt(t);
    const b = make(notes, { s: { reducedEffects: true } }); b.r.renderAt(t);
    expect(a.digest()).toBe(b.digest());
  });
  it('renders every built-in theme with distinct pictures, plus custom themes', () => {
    expect(THEMES_2D).toHaveLength(35); // 15 original + 20 calm looks
    expect(THEMES_2D.map(t => t.id)).toEqual(['midnight', 'aurora', 'ocean', 'sunset', 'pastel', 'classical', 'mono', 'emerald', 'lavender', 'cinematic', 'silent-moon', 'rose-quartz', 'frosted-glass', 'deep-space', 'golden-hour', 'concert-black', 'ivory-ebony', 'walnut-study', 'royal-navy', 'recital-burgundy', 'slate-modern', 'graphite-blue', 'teal-studio', 'indigo-night', 'carbon-lime', 'champagne', 'pearl-mist', 'plum-silk', 'sage-linen', 'pure-black', 'ink-and-sky', 'soft-grey', 'midnight-copper', 'smoked-jade', 'blueprint']);
    const seen = new Set<string>();
    for (const th of THEMES_2D) {
      const m = make(notes, { s: { ...DEFAULT_2D, themeId: th.id, labels: 'octaves' }, theme: th, w: 520, h: 300 }); m.r.renderAt(2.1);
      seen.add(m.digest());
      for (const v of [th.bgTop, th.bgBottom, th.whiteKey, th.blackKey, th.accent, th.glow, th.grid, ...th.palette]) expect(v).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(seen.size).toBe(THEMES_2D.length);
    const custom = newCustomTheme(THEMES_2D[0]!, 'Mine', 'custom-1'); custom.accent = '#ff0000'; custom.palette = ['#ff0000', '#0000ff'];
    expect(resolveTheme2D('custom-1', [custom]).name).toBe('Mine');
    expect(resolveTheme2D('missing', [custom]).id).toBe('midnight');
    const m = make(notes, { theme: custom, s: { ...PLAIN, colorMode: 'pitch' }, w: 520, h: 300 }); m.r.renderAt(1.5);
    expect(m.digest()).not.toBe(seen.values().next().value);
  });
  it('supports every background style and note style without error', () => {
    for (const background of ['theme', 'charcoal', 'black', 'gradient', 'blue', 'purple', 'aurora', 'grid', 'custom'] as const)
      for (const noteStyle of ['gradient', 'solid', 'glass'] as const) { const m = make(notes, { s: { ...DEFAULT_2D, background, noteStyle }, w: 320, h: 200 }); expect(() => m.r.renderAt(2.1)).not.toThrow(); }
  });
  it('keeps the background no brighter than the notes', () => {
    for (const th of THEMES_2D) {
      const m = make([N('a', 60, 960, 960, 127)], { s: { ...DEFAULT_2D, themeId: th.id, ambient: true, glow: 0, trails: 0, impactGlow: false, keyGlow: false }, theme: th, w: 520, h: 300 }); m.r.renderAt(0.5);
      const bg = m.px(6, 6), note = m.px(keyCenterX(m.r, 60), HIT_OF(m) - 1.5 * pps(m));
      expect(bg[0]! + bg[1]! + bg[2]!).toBeLessThan(note[0]! + note[1]! + note[2]!);
    }
  });
});
const HIT_OF = (m: { r: FallingNotes2D }) => m.r.keyboardTop;
const pps = (m: { r: FallingNotes2D }) => m.r.keyboardTop / 2.5;

describe('long playback without drift', () => {
  it('keeps every note landing exactly on the keys across a 10-minute performance with tempo changes', () => {
    const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 451128 }, { tick: 200000, uspq: 523810 }]);
    const notes = Array.from({ length: 295 }, (_, i) => N('n' + i, 40 + ((i * 7) % 45), Math.round(tl.secondsToTicks(1.3 + i * 2)), 300));
    const m = make(notes, { tl });
    const hit = m.r.keyboardTop;
    for (const i of [0, 1, 2, 3, 150, 290, 291, 292, 293, 294]) {
      const onset = tl.ticksToSeconds(notes[i]!.startTick);
      m.r.renderAt(onset - 0.5);                                   // half a second before the strike
      const e = extent(m.column(keyCenterX(m.r, notes[i]!.pitch)), hit - 4)!;
      expect(Math.abs(e[1] - (hit - 0.5 * (hit / 2.5)))).toBeLessThanOrEqual(1);
    }
  });
});

describe('performance presets', () => {
  it('renders at every preset and the lightest preset still shows notes and keys', () => {
    for (const performance of ['low', 'balanced', 'high', 'ultra'] as const) {
      const m = make([N('a', 60, 960, 480)], { s: { ...DEFAULT_2D, performance }, w: 400, h: 240 });
      expect(() => m.r.renderAt(1.1)).not.toThrow();
    }
    const low = make([N('a', 60, 960, 480)], { s: { ...PLAIN, performance: 'low', reducedEffects: true } });
    low.r.renderAt(0.5);
    expect(extent(low.column(keyCenterX(low.r, 60)), HIT - 4)).not.toBeNull();
  });
});
