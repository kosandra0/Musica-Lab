import { describe, expect, it } from 'vitest';
import { MusicalTimeline, buildNotation, createProject, noteHand, parseProject, serializeProject, DEFAULT_METRONOME, type NoteEvent } from '@musica-lab/core';
import { DEFAULT_2D, DEFAULT_SETTINGS, FallingNotes2D, THEMES_2D, assignFingering, prepareScene, visibleNotes } from '../src';

const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }]);
const N = (id: string, pitch: number, startTick: number, hand?: 'left' | 'right'): NoteEvent => ({ id, channel: 0, pitch, velocity: 90, releaseVelocity: 0, startTick, durationTicks: 400, ...(hand ? { hand } : {}) });

describe('left/right hand assignment', () => {
  it('a manual hand wins over the split point; automatic notes follow the split', () => {
    expect(noteHand({ pitch: 72 }, 60)).toBe('right');
    expect(noteHand({ pitch: 72, hand: 'left' }, 60)).toBe('left');
    expect(noteHand({ pitch: 40, hand: 'right' }, 60)).toBe('right');
    expect(noteHand({ pitch: 59 }, 60)).toBe('left');
  });
  it('the scene, the visible notes and the fingering all use the same hand', () => {
    const notes = [N('a', 72, 0, 'left'), N('b', 48, 0), N('c', 64, 0), N('d', 50, 0, 'right')];
    const sc = prepareScene(notes, tl, [], { ...DEFAULT_SETTINGS, visualSustain: 'off', handSplit: 60 });
    const by = Object.fromEntries(sc.notes.map(p => [p.note.id, p.hand]));
    expect(by).toEqual({ a: 'left', b: 'left', c: 'right', d: 'right' });
    const vis = Object.fromEntries(visibleNotes(sc, 0.1, { lookaheadSec: 2.5 }).map(v => [v.id, v.hand]));
    expect(vis).toEqual(by);
    const f = Object.fromEntries(assignFingering(sc).map(x => [x.noteId, x.hand]));
    expect(f).toEqual(by);
  });
  it('moving the split point re-assigns only the automatic notes', () => {
    const notes = [N('a', 62, 0), N('b', 62, 480, 'left')];
    const at = (split: number) => prepareScene(notes, tl, [], { ...DEFAULT_SETTINGS, handSplit: split }).notes.map(p => p.hand);
    expect(at(60)).toEqual(['right', 'left']);
    expect(at(64)).toEqual(['left', 'left']);
  });
  it('the score puts a manually assigned note on its hand\'s staff', () => {
    const m = buildNotation([N('a', 72, 0, 'left'), N('b', 48, 0, 'right')], { ppq: 480, beatsPerBar: 4, beatUnit: 4, splitPitch: 60 });
    const staffOf = (pitch: number) => m.measures[0]!.staves.findIndex(st => st.some(e => e.heads.some(h => h.pitch === pitch)));
    expect(staffOf(72)).toBe(1); // bass staff (left hand)
    expect(staffOf(48)).toBe(0); // treble staff (right hand)
  });
  it('the hand is saved in the project and read back; files without it stay automatic', () => {
    const p = createProject({ app: { name: 'Musica-Lab', edition: 'web', version: 't' }, title: 't', ppq: 480, tempos: [{ tick: 0, uspq: 500000 }], timeSigs: [{ tick: 0, num: 4, den: 4 }], notes: [N('a', 72, 0, 'left'), N('b', 50, 0)], controllers: [], tracks: [], editing: { gridDivisor: 4, splitPitch: 60, positionSec: 0, metronome: DEFAULT_METRONOME }, visualization: { mode: '2d', viz: {}, viz2d: {}, customThemes2d: [] } });
    const back = parseProject(serializeProject(p));
    expect(back.notes[0]!.hand).toBe('left');
    expect('hand' in back.notes[1]!).toBe(false);
    const bad = JSON.parse(serializeProject(p)); bad.notes[1].hand = 'middle';
    expect('hand' in parseProject(JSON.stringify(bad)).notes[1]!).toBe(false);
  });
  it('2D colours notes by hand when asked', () => {
    // a tiny canvas stub records fill colours of the note bodies
    const fills: string[] = [];
    const g = { addColorStop: () => {} };
    const ctx = new Proxy({}, { get: (_t, k) => (k === 'createLinearGradient' || k === 'createRadialGradient' ? () => g : k === 'measureText' ? () => ({ width: 10 }) : () => {}), set: (_t, k, v) => { if (k === 'fillStyle' && typeof v === 'string') fills.push(v.toLowerCase()); return true; } }) as unknown as CanvasRenderingContext2D;
    const r = new FallingNotes2D(ctx);
    r.setTheme(THEMES_2D[0]!);
    r.resize(400, 300, 1);
    r.setSettings({ ...DEFAULT_2D, noteStyle: 'solid', velocityIntensity: false, glow: 0, trails: 0, impactGlow: false, keyGlow: false }, { handColors: true, leftColor: '#112233', rightColor: '#ddeeff' });
    r.setScene(prepareScene([N('a', 72, 960, 'left'), N('b', 48, 960, 'right')], tl, [], { ...DEFAULT_SETTINGS, handSplit: 60 }));
    r.renderAt(0.2);
    expect(fills).toContain('#112233');
    expect(fills).toContain('#ddeeff');
  });
});
