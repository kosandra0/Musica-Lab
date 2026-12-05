import { describe, expect, it } from 'vitest';
import { MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import {
  allKeys, keyGeometry, isBlackKey, pitchToKeyIndex, KEY_COUNT, WHITE_COUNT, KEYBOARD_WIDTH, HIGH_PITCH, LOW_PITCH,
  prepareScene, visibleNotes, keyDepths, pedalDown, velocityIntensity, noteWidthFor, DEFAULT_SETTINGS, PRESS_SEC, THEMES, shade, mixHex,
  type VizSettings,
} from '../src';

const N = (id: string, pitch: number, startTick: number, durationTicks: number, velocity = 80): NoteEvent =>
  ({ id, channel: 0, pitch, velocity, releaseVelocity: 0, startTick, durationTicks });
const tl = new MusicalTimeline(480); // 120 BPM: 960 ticks / second
const S = (o: Partial<VizSettings> = {}): VizSettings => ({ ...DEFAULT_SETTINGS, ...o });

describe('piano layout and pitch mapping', () => {
  it('has 88 keys: 52 white and 36 black, A0..C8', () => {
    const keys = allKeys();
    expect(keys).toHaveLength(88);
    expect(keys.filter(k => !k.black)).toHaveLength(WHITE_COUNT);
    expect(keys.filter(k => k.black)).toHaveLength(36);
    expect(LOW_PITCH).toBe(21); expect(HIGH_PITCH).toBe(108);
  });
  it('maps MIDI pitches to the right keys', () => {
    expect(pitchToKeyIndex(21)).toBe(0);   // A0
    expect(pitchToKeyIndex(60)).toBe(39);  // middle C
    expect(pitchToKeyIndex(108)).toBe(87); // C8
    expect(pitchToKeyIndex(20)).toBe(-1);
    expect(pitchToKeyIndex(109)).toBe(-1);
    expect(isBlackKey(61)).toBe(true);     // C#4
    expect(isBlackKey(60)).toBe(false);
    expect(() => keyGeometry(10)).toThrow(RangeError);
  });
  it('places white keys on a unit grid and black keys between their neighbours', () => {
    expect(keyGeometry(21).centerX).toBeCloseTo(0.5, 9);
    expect(keyGeometry(108).centerX).toBeCloseTo(WHITE_COUNT - 0.5, 9);
    expect(keyGeometry(60).centerX).toBeCloseTo(23.5, 9); // C4 is the 24th white key (index 23)
    for (let p = LOW_PITCH; p <= HIGH_PITCH; p++) {
      if (!isBlackKey(p)) continue;
      const k = keyGeometry(p), lo = keyGeometry(p - 1), hi = keyGeometry(p + 1);
      expect(k.centerX).toBeGreaterThan(lo.centerX); expect(k.centerX).toBeLessThan(hi.centerX);
    }
    expect(KEYBOARD_WIDTH).toBe(52);
  });
});

describe('note-on / note-off, chords and overlaps', () => {
  it('shows a note only while it intersects the visible window and flips phase at note-on/off', () => {
    const scene = prepareScene([N('a', 60, 960, 480)], tl, [], S({ visualSustain: 'off' })); // 1.0 s .. 1.5 s
    expect(visibleNotes(scene, 0, S())).toHaveLength(1);
    expect(visibleNotes(scene, 0, S())[0]!.phase).toBe('upcoming');
    expect(visibleNotes(scene, 1.2, S())[0]!.phase).toBe('playing');
    expect(visibleNotes(scene, 1.5, S())).toHaveLength(0); // ended exactly at 1.5
    expect(visibleNotes(scene, 10, S())).toHaveLength(0);
    expect(visibleNotes(scene, -5, S({ lookaheadSec: 2 }))).toHaveLength(0); // beyond the horizon
  });
  it('keys press at note-on and release after note-off', () => {
    const scene = prepareScene([N('a', 60, 960, 480)], tl, [], S({ visualSustain: 'off' }));
    expect(keyDepths(scene, 0.99).get(60) ?? 0).toBe(0);
    expect(keyDepths(scene, 1.0 + PRESS_SEC).get(60)).toBeCloseTo(1, 6);
    expect(keyDepths(scene, 1.25).get(60)).toBeCloseTo(1, 6);
    expect(keyDepths(scene, 1.5 + 0.2).get(60) ?? 0).toBe(0);
    const mid = keyDepths(scene, 1.5 + 0.045).get(60)!; expect(mid).toBeGreaterThan(0); expect(mid).toBeLessThan(1);
  });
  it('handles chords: every chord key is down at once', () => {
    const scene = prepareScene([N('a', 60, 0, 480), N('b', 64, 0, 480), N('c', 67, 0, 480)], tl, [], S({ visualSustain: 'off' }));
    const d = keyDepths(scene, 0.25);
    expect([60, 64, 67].every(p => d.get(p) === 1)).toBe(true);
    expect(visibleNotes(scene, 0.25, S())).toHaveLength(3);
  });
  it('keeps overlapping same-pitch notes separate and holds the key until both end', () => {
    const scene = prepareScene([N('a', 60, 0, 960), N('b', 60, 480, 960)], tl, [], S({ visualSustain: 'off' })); // 0-1s and 0.5-1.5s
    const v = visibleNotes(scene, 0.6, S());
    expect(v).toHaveLength(2);
    expect(v.map(x => x.layer).sort()).toEqual([0, 1]);
    expect(keyDepths(scene, 1.2).get(60)).toBe(1); // first ended at 1.0, second still down
    expect(keyDepths(scene, 1.6).get(60) ?? 0).toBeLessThan(1); // both ended
    // back-to-back repeats (note-off and note-on at the same tick) are two notes and the key re-strikes
    const rep = prepareScene([N('a', 60, 0, 480), N('b', 60, 480, 480)], tl, [], S({ visualSustain: 'off' }));
    expect(visibleNotes(rep, 0.25, S()).map(v => v.phase)).toEqual(['playing', 'upcoming']);
    expect(visibleNotes(rep, 0.75, S()).map(v => v.phase)).toEqual(['playing']); // first ended exactly at 0.5
    expect(rep.notes).toHaveLength(2);
    expect(rep.notes.map(p => p.layer)).toEqual([0, 0]);
  });
  it('ignores pitches outside the 88-key range instead of throwing', () => {
    const scene = prepareScene([N('lo', 10, 0, 480), N('ok', 60, 0, 480)], tl, [], S());
    expect(scene.notes).toHaveLength(1);
  });
});

describe('velocity representation', () => {
  it('is monotonic, bounded and never invisible', () => {
    let prev = 0;
    for (let v = 1; v <= 127; v++) { const i = velocityIntensity(v); expect(i).toBeGreaterThanOrEqual(prev); prev = i; expect(i).toBeGreaterThan(0.2); expect(i).toBeLessThanOrEqual(1); }
    expect(velocityIntensity(127)).toBeCloseTo(1, 9);
  });
  it('affects note width only in width mode', () => {
    expect(noteWidthFor(20, S({ velocityMode: 'brightness' }))).toBe(DEFAULT_SETTINGS.noteWidth);
    expect(noteWidthFor(20, S({ velocityMode: 'width' }))).toBeLessThan(noteWidthFor(120, S({ velocityMode: 'width' })));
  });
});

describe('sustain visualisation (CC64) is visual-only', () => {
  const notes = [N('a', 60, 0, 240)]; // ends 0.25 s
  const cc = [{ tick: 0, value: 127 }, { tick: 1920, value: 0 }]; // pedal 0..2 s
  it('off: key and bar end at the written note-off', () => {
    const scene = prepareScene(notes, tl, cc, S({ visualSustain: 'off' }));
    expect(scene.notes[0]!.visualEndSec).toBeCloseTo(0.25, 9);
    expect(pedalDown(scene, 1)).toBe(false);
    expect(keyDepths(scene, 1.0).get(60) ?? 0).toBe(0);
  });
  it('cc64: key and tail persist until the pedal lifts', () => {
    const scene = prepareScene(notes, tl, cc, S({ visualSustain: 'cc64' }));
    expect(scene.notes[0]!.visualEndSec).toBeCloseTo(2, 9);
    expect(pedalDown(scene, 1)).toBe(true);
    expect(keyDepths(scene, 1.0).get(60)).toBe(1);
    const v = visibleNotes(scene, 0.1, S())[0]!;
    expect(v.far).toBeGreaterThan(v.writtenFar);
    expect(visibleNotes(scene, 1, S())[0]!.phase).toBe('sustained');
  });
  it('simulated mode needs no CC64 events and is a separate, labelled mode', () => {
    const scene = prepareScene([N('x', 60, 0, 960)], tl, [], S({ visualSustain: 'simulated' }));
    expect(scene.notes[0]!.visualEndSec).toBeGreaterThan(1);
  });
  it('never mutates the performance: inputs are untouched in every mode', () => {
    for (const mode of ['off', 'cc64', 'simulated'] as const) {
      const ns = [N('a', 60, 0, 240), N('b', 62, 100, 300)].map(n => Object.freeze({ ...n }));
      const c = Object.freeze([Object.freeze({ tick: 0, value: 127 }), Object.freeze({ tick: 1000, value: 0 })]) as { tick: number; value: number }[];
      const before = JSON.stringify([ns, c]);
      prepareScene(ns, tl, c, S({ visualSustain: mode }));
      expect(JSON.stringify([ns, c])).toBe(before);
    }
  });
});

describe('timeline: tempo changes, seeking, pause/resume, determinism, drift', () => {
  it('follows tempo changes (note times come from the shared timeline)', () => {
    const t2 = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }, { tick: 960, uspq: 250000 }]);
    const scene = prepareScene([N('a', 60, 1440, 480)], t2, [], S({ visualSustain: 'off' }));
    expect(scene.notes[0]!.startSec).toBeCloseTo(1.25, 9); // 1 s for the first 960 ticks + 0.25 s
    expect(scene.notes[0]!.endSec).toBeCloseTo(1.5, 9);
  });
  it('seeking is stateless: the same time always gives the same visuals, in any visiting order', () => {
    const scene = prepareScene([N('a', 60, 0, 480), N('b', 64, 960, 480), N('c', 67, 1920, 480)], tl, [], S());
    const at = (t: number) => JSON.stringify([visibleNotes(scene, t, S()), [...keyDepths(scene, t)]]);
    const a1 = at(1.1); at(0.2); at(5); const a2 = at(1.1); const a3 = at(1.1);
    expect(a2).toBe(a1); expect(a3).toBe(a1);
  });
  it('pause and resume at the same time gives identical visuals (no hidden clock state)', () => {
    const scene = prepareScene([N('a', 60, 480, 960)], tl, [], S());
    const paused = JSON.stringify(visibleNotes(scene, 0.7, S()));
    for (let i = 0; i < 50; i++) visibleNotes(scene, 0.7 + i * 0.001, S()); // "playing" elsewhere
    expect(JSON.stringify(visibleNotes(scene, 0.7, S()))).toBe(paused);
  });
  it('known timestamps give exact note distances', () => {
    const scene = prepareScene([N('a', 60, 960, 480)], tl, [], S({ visualSustain: 'off' }));
    const v = visibleNotes(scene, 0.4, S({ lookaheadSec: 2.5 }))[0]!;
    expect(v.near).toBeCloseTo(0.6, 9);
    expect(v.far).toBeCloseTo(1.1, 9);
  });
  it('frame snapping: key state at frame n depends only on n/fps', () => {
    const scene = prepareScene([N('a', 60, 960, 480)], tl, [], S({ visualSustain: 'off' }));
    for (const fps of [30, 60, 90]) {
      const a = keyDepths(scene, 33 / fps + 0.0003, fps), b = keyDepths(scene, 33 / fps - 0.0003, fps);
      expect([...a]).toEqual([...b]);
    }
  });
  it('shows no cumulative drift over a 10-minute performance', () => {
    const t3 = new MusicalTimeline(480, [{ tick: 0, uspq: 451128 }, { tick: 200000, uspq: 523810 }]);
    const notes = Array.from({ length: 300 }, (_, i) => N('n' + i, 36 + (i % 60), Math.round(t3.secondsToTicks(1 + i * 2)), 240));
    const scene = prepareScene(notes, t3, [], S({ visualSustain: 'off' }));
    let worst = 0;
    for (const p of scene.notes) {
      const expected = t3.ticksToSeconds(p.note.startTick);
      worst = Math.max(worst, Math.abs(p.startSec - expected));
      const at = visibleNotes(scene, expected, S())[0];
      expect(at?.phase).toBe('playing');
      expect(at!.near).toBe(0);
    }
    expect(worst).toBe(0);
    expect(scene.durationSec).toBeGreaterThan(590);
  });
});

describe('themes', () => {
  it('provides the requested themes with valid hex colours', () => {
    expect(THEMES.map(t => t.id)).toEqual(['classical', 'minimal', 'glass', 'cinematic', 'wood', 'mono', 'concert-hall', 'midnight-glass', 'mahogany', 'polar-lights', 'ivory', 'concert-black', 'ivory-ebony', 'walnut-study', 'royal-navy', 'recital-burgundy', 'slate-modern', 'graphite-blue', 'teal-studio', 'indigo-night', 'carbon-lime', 'champagne', 'pearl-mist', 'plum-silk', 'sage-linen', 'pure-black', 'ink-and-sky', 'soft-grey', 'midnight-copper', 'smoked-jade', 'blueprint', 'velvet-gold', 'arctic-purple', 'midnight-studio', 'aurora-studio', 'warm-classical']);
    for (const t of THEMES) for (const [k, v] of Object.entries(t)) if (k !== 'id' && k !== 'name' && k !== 'look') expect(v).toMatch(/^#[0-9a-f]{6}$/i);
    for (const t of THEMES) for (const k of ['rimColor'] as const) if (t.look?.[k]) expect(t.look[k]).toMatch(/^#[0-9a-f]{6}$/i);
  });
  it('colour helpers are pure and clamped', () => {
    expect(shade('#808080', 1)).toBe('#ffffff'); expect(shade('#808080', -1)).toBe('#000000');
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
  });
});
