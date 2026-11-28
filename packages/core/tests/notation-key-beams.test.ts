import { describe, expect, it } from 'vitest';
import { beamGroups, buildNotation, engrave, inferKeyFifths, keyAlter, spell, toMusicXml, toText, type NoteEvent } from '../src';

const N = (i: number, pitch: number, start: number, dur: number): NoteEvent => ({ id: 'n' + i, channel: 0, pitch, velocity: 80, releaseVelocity: 0, startTick: start, durationTicks: dur });
const scale = (pcs: number[], base = 60, dur = 240) => pcs.map((p, i) => N(i, base + p, i * dur, dur));
const C_MAJOR = [0, 2, 4, 5, 7, 9, 11, 12], F_MAJOR = [0, 2, 4, 5, 7, 9, 11, 12].map(p => p + 5), D_MAJOR = [2, 4, 6, 7, 9, 11, 13, 14], EB_MAJOR = [3, 5, 7, 8, 10, 12, 14, 15];
const svgOf = (notes: NoteEvent[], keyFifths?: number) => engrave(buildNotation(notes, { ppq: 480, beatsPerBar: 4, beatUnit: 4, keyFifths })).pages.join('');

describe('key signature, spelling, accidentals and beams', () => {
  it('detects the key from the notes', () => {
    expect(inferKeyFifths(scale(C_MAJOR))).toBe(0);
    expect(inferKeyFifths(scale(F_MAJOR))).toBe(-1);
    expect(inferKeyFifths(scale(D_MAJOR))).toBe(2);
    expect(inferKeyFifths(scale(EB_MAJOR))).toBe(-3);
    expect(inferKeyFifths([])).toBe(0);
  });
  it('spells black keys as flats in flat keys and sharps otherwise', () => {
    expect(spell(70, -1)).toEqual({ step: 'B', alter: -1, octave: 4 });
    expect(spell(70, 0)).toEqual({ step: 'A', alter: 1, octave: 4 });
    expect(spell(66, 2)).toEqual({ step: 'F', alter: 1, octave: 4 });
    expect(keyAlter('B', -1)).toBe(-1); expect(keyAlter('F', 2)).toBe(1); expect(keyAlter('C', 2)).toBe(1); expect(keyAlter('G', 2)).toBe(0);
  });
  it('draws the key signature and no accidental on notes that are in the key', () => {
    const f = svgOf(scale(F_MAJOR), -1);
    expect((f.match(/data-key="flat"/g) ?? []).length).toBe(2);       // one flat on each staff
    expect(f).not.toMatch(/data-acc=/);                                 // B flat is in the key
    const d = svgOf(scale(D_MAJOR), 2);
    expect((d.match(/data-key="sharp"/g) ?? []).length).toBe(4);
    expect(d).not.toMatch(/data-acc=/);
  });
  it('writes a natural when a note leaves the key, and carries accidentals to the end of the bar', () => {
    // F major, bar 1: B natural, B natural again (no second sign), then B flat (needs a flat back)
    const notes = [N(0, 71, 0, 480), N(1, 71, 480, 480), N(2, 70, 960, 480), N(3, 65, 1440, 480)];
    const svg = svgOf(notes, -1);
    expect((svg.match(/data-acc="0"/g) ?? []).length).toBe(1);
    expect((svg.match(/data-acc="-1"/g) ?? []).length).toBe(1);
    const xml = toMusicXml(buildNotation(notes, { ppq: 480, beatsPerBar: 4, beatUnit: 4, keyFifths: -1 }));
    expect(xml).toContain('<fifths>-1</fifths>');
    expect((xml.match(/<accidental>natural<\/accidental>/g) ?? []).length).toBe(1);
    expect((xml.match(/<accidental>flat<\/accidental>/g) ?? []).length).toBe(1);
    expect(xml).toContain('<step>B</step><alter>-1</alter>');
  });
  it('beams eighths within each beat instead of drawing flags', () => {
    const eighths = Array.from({ length: 8 }, (_, i) => N(i, 72, i * 240, 240));
    const m = buildNotation(eighths, { ppq: 480, beatsPerBar: 4, beatUnit: 4 });
    expect(beamGroups(m.measures[0]!.staves[0], 0, 480)).toEqual([[0, 1], [2, 3], [4, 5], [6, 7]]);
    const svg = engrave(m).pages.join('');
    expect((svg.match(/data-beam="1"/g) ?? []).length).toBe(4);
    expect(svg).not.toMatch(/data-flag=/); // no flags on beamed notes
    const xml = toMusicXml(m);
    expect((xml.match(/<beam number="1">begin<\/beam>/g) ?? []).length).toBe(4);
    expect((xml.match(/<beam number="1">end<\/beam>/g) ?? []).length).toBe(4);
  });
  it('sixteenths get a second beam; a lone eighth keeps its flag; rests break beams', () => {
    const notes = [N(0, 72, 0, 120), N(1, 72, 120, 120), N(2, 72, 240, 120), N(3, 72, 360, 120), N(4, 74, 480, 240), N(5, 76, 1200, 240)];
    const m = buildNotation(notes, { ppq: 480, beatsPerBar: 4, beatUnit: 4 });
    const svg = engrave(m).pages.join('');
    expect((svg.match(/data-beam="2"/g) ?? []).length).toBe(3); // three segments link four sixteenths
    expect(svg).toMatch(/data-flag="1"/); // the separated eighths keep flags
  });
  it('compound metre beams by dotted quarter', () => {
    const notes = Array.from({ length: 6 }, (_, i) => N(i, 67, i * 240, 240));
    const m = buildNotation(notes, { ppq: 480, beatsPerBar: 6, beatUnit: 8 });
    expect(beamGroups(m.measures[0]!.staves[0], 0, 720)).toEqual([[0, 1, 2], [3, 4, 5]]);
  });
  it('the text export states the key and the octave convention', () => {
    const t = toText(buildNotation(scale(F_MAJOR), { ppq: 480, beatsPerBar: 4, beatUnit: 4, keyFifths: -1 }));
    expect(t).toContain('key F major / D minor'); expect(t).toContain('middle C = C4'); expect(t).toContain('Bb4');
  });
});
