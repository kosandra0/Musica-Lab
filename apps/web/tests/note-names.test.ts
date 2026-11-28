import { describe, expect, it } from 'vitest';
import { noteNameLabel } from '../../../packages/visualizer/src/two-d/FallingNotes2D';
import { DEFAULT_2D } from '../../../packages/visualizer/src/two-d/settings2d';

describe('names on falling notes', () => {
  it('is off by default', () => { expect(DEFAULT_2D.noteNames).toBe(false); });
  it('names naturals and sharps with the octave when there is room', () => {
    expect(noteNameLabel(60, 30, 60, 1)?.text).toBe('C4');
    expect(noteNameLabel(61, 30, 60, 1)?.text).toBe('C#4');
    expect(noteNameLabel(21, 30, 60, 1)?.text).toBe('A0');
  });
  it('drops the octave on narrow notes but never drops the name', () => {
    expect(noteNameLabel(61, 14, 60, 1)).toMatchObject({ text: 'C#', inside: true });
    expect(noteNameLabel(60, 8, 60, 1)).toMatchObject({ text: 'C', size: 8 });
  });
  it('names short notes too, centred on them', () => {
    expect(noteNameLabel(60, 30, 6, 1)).toMatchObject({ text: 'C4', inside: false });
    for (let pitch = 21; pitch <= 108; pitch++) for (const [w, h] of [[6, 3], [12, 10], [22, 14], [40, 200]] as const) { const l = noteNameLabel(pitch, w, h, 0.9); expect(l.text.length).toBeGreaterThan(0); expect(l.size).toBeGreaterThanOrEqual(8); }
  });
  it('grows with the size setting', () => { expect(noteNameLabel(60, 40, 60, 1.6).size).toBeGreaterThan(noteNameLabel(60, 40, 60, 0.8).size); });
});
