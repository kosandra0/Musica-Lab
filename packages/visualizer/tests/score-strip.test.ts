import { describe, expect, it } from 'vitest';
import { createCanvas, Path2D } from '@napi-rs/canvas';
import { MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import { CAMERA_PRESETS, buildScoreStrip, cameraPose, clampScoreLayout, drawScoreStrip, stripX } from '../src';

const N = (id: string, pitch: number, startTick: number, durationTicks: number): NoteEvent => ({ id, channel: 0, pitch, velocity: 80, releaseVelocity: 0, startTick, durationTicks });
const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }, { tick: 3840, uspq: 1000000 }]); // 120 BPM, then 60 BPM from bar 3
const look = { opacity: 1, staffHighlight: true, background: '#101216', highlight: '#ff0000', playhead: '#00ff00' };
const draw = (strip: NonNullable<ReturnType<typeof buildScoreStrip>>, t: number) => {
  const c = createCanvas(640, 240), ctx = c.getContext('2d');
  drawScoreStrip(ctx as never, strip, t, 640, 240, look, Path2D as never);
  return ctx.getImageData(0, 0, 640, 240).data;
};
const count = (px: Uint8ClampedArray, f: (r: number, g: number, b: number) => boolean) => { let n = 0; for (let i = 0; i < px.length; i += 4) if (f(px[i]!, px[i + 1]!, px[i + 2]!)) n++; return n; };
const red = (r: number, g: number, b: number) => r > 200 && g < 80 && b < 80;

describe('Score + keyboard view: scrolling score', () => {
  it('offers the angle and clamps its layout', () => {
    expect(CAMERA_PRESETS.map(p => p.name)).toContain('Score + keyboard');
    expect(clampScoreLayout({ split: 2, opacity: 0 })).toMatchObject({ split: 0.6, opacity: 0.3, staffHighlight: true, scoreOnly: false });
    const p = cameraPose('scorekeys', 36, 1920 / 648, false);
    expect(p.position.y).toBeGreaterThan(p.target.y); // looks down at the keyboard
  });
  it('an empty project has no score', () => {
    expect(buildScoreStrip([], tl, { splitPitch: 60 })).toBeNull();
  });
  it('a simple melody: the playhead reaches each note exactly when it sounds (tempo change included)', () => {
    const notes = Array.from({ length: 16 }, (_, i) => N('m' + i, 72 + (i % 5), i * 480, 480));
    const s = buildScoreStrip(notes, tl, { splitPitch: 60 })!;
    expect(s.measures.length).toBe(4);
    expect(s.measures[2]!.startSec).toBeCloseTo(4, 6);        // bars 1-2 at 120 BPM = 4 s
    expect(s.measures[3]!.startSec).toBeCloseTo(8, 6);        // bar 3 at 60 BPM = 4 s more
    // x grows with time and onsets map to their anchors
    let prev = -Infinity; for (let t = 0; t < 12; t += 0.25) { const x = stripX(s, t); expect(x).toBeGreaterThanOrEqual(prev); prev = x; }
    expect(stripX(s, tl.ticksToSeconds(8 * 480))).toBeCloseTo(s.anchors.find(a => Math.abs(a.sec - tl.ticksToSeconds(8 * 480)) < 1e-9)!.x, 6);
  });
  it('the sounding notes are highlighted; drawing is deterministic and scrolls with time', () => {
    const notes = [N('a', 72, 0, 960), N('b', 76, 960, 960), N('c', 79, 1920, 1920), N('l', 48, 0, 1920)];
    const s = buildScoreStrip(notes, tl, { splitPitch: 60 })!;
    const a1 = draw(s, 0.2), a2 = draw(s, 0.2), b = draw(s, 1.2);
    expect(Buffer.from(a1).equals(Buffer.from(a2))).toBe(true);
    expect(Buffer.from(a1).equals(Buffer.from(b))).toBe(false);
    expect(count(a1, red)).toBeGreaterThan(20);              // C5 and C3 sounding at 0.2 s (notehead in highlight colour)
    const silent = draw(buildScoreStrip([N('x', 72, 1920, 480)], tl, { splitPitch: 60 })!, 0.2);
    expect(count(silent, red)).toBeLessThan(count(a1, red) / 4); // nothing sounding: only the faint bar highlight
  });
  it('chords, two hands and a long score are engraved on one line', () => {
    const notes: NoteEvent[] = [];
    for (let bar = 0; bar < 60; bar++) { for (const p of [60, 64, 67]) notes.push(N(`c${bar}-${p}`, p + (bar % 3), bar * 1920, 1920)); for (let q = 0; q < 4; q++) notes.push(N(`l${bar}-${q}`, 43 + q * 2, bar * 1920 + q * 480, 480)); }
    const s = buildScoreStrip(notes, new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }]), { splitPitch: 60 })!;
    expect(s.measures.length).toBe(60);
    expect(s.width).toBeGreaterThan(60 * 120);
    expect(s.prims.filter(p => p.t === 'glyph' && p.attr?.includes('data-head')).length).toBe(60 * 3 + 240);
    expect(s.prims.some(p => p.t === 'text' && /\d+ \/ \d+/.test(p.s))).toBe(false); // no page numbers on the strip
    const late = draw(s, 100); expect(count(late, red)).toBeGreaterThan(20);
  });
});
