import { describe, expect, it } from 'vitest';
import { buildNotation, decomposeDuration, toMusicXml, toText, toMarkdown, spell, type NoteEvent } from '../src';

const N = (id: string, pitch: number, startTick: number, durationTicks: number): NoteEvent =>
  ({ id, channel: 0, pitch, velocity: 80, releaseVelocity: 0, startTick, durationTicks });
const opts = { ppq: 480, beatsPerBar: 4, beatUnit: 4 };

describe('notation', () => {
  it('decomposes durations into note values that sum exactly', () => {
    for (const d of [120, 360, 480, 720, 1920, 840, 1080, 1800]) {
      const parts = decomposeDuration(d, 480);
      expect(parts.reduce((s, p) => s + p.div, 0)).toBe(d);
    }
    expect(decomposeDuration(720, 480)[0]).toMatchObject({ type: 'quarter', dots: 1 });
  });
  it('every measure of every staff sums to the bar length (rests fill gaps)', () => {
    const notes = [N('a', 72, 0, 480), N('b', 48, 960, 480), N('c', 67, 1700, 900), N('d', 60, 3840, 480)];
    const m = buildNotation(notes, opts);
    expect(m.measures.length).toBe(3);
    for (const me of m.measures) for (const st of me.staves) expect(st.reduce((s, e) => s + e.durDiv, 0)).toBe(1920);
  });
  it('splits notes across the barline with ties', () => {
    const m = buildNotation([N('a', 72, 1680, 480)], opts);
    const first = m.measures[0]!.staves[0].filter(e => !e.rest).at(-1)!;
    const second = m.measures[1]!.staves[0].find(e => !e.rest)!;
    expect(first.heads[0]!.tieStart).toBe(true);
    expect(second.heads[0]!.tieStop).toBe(true);
    expect(first.durDiv + second.durDiv).toBe(480);
  });
  it('groups simultaneous notes as a chord and splits staves at middle C', () => {
    const m = buildNotation([N('a', 60, 0, 480), N('b', 64, 0, 480), N('c', 48, 0, 480)], opts);
    expect(m.measures[0]!.staves[0][0]!.heads.map(h => h.pitch)).toEqual([60, 64]);
    expect(m.measures[0]!.staves[1][0]!.heads.map(h => h.pitch)).toEqual([48]);
  });
  it('quantises loose timing to the grid', () => {
    const m = buildNotation([N('a', 72, 13, 470)], opts);
    expect(m.measures[0]!.staves[0][0]).toMatchObject({ rest: false, startDiv: 0, durDiv: 480 });
  });
  it('spells pitches and emits well-formed MusicXML with backup and both clefs', () => {
    expect(spell(61)).toEqual({ step: 'C', alter: 1, octave: 4 });
    const xml = toMusicXml(buildNotation([N('a', 61, 0, 480), N('b', 40, 0, 480)], { ...opts, title: 'A & B <test>' }));
    expect(xml).toContain('<work-title>A &amp; B &lt;test&gt;</work-title>');
    expect(xml).toContain('<alter>1</alter>');
    expect(xml).toContain('<sign>F</sign>');
    expect(xml).toContain('<backup><duration>1920</duration></backup>');
    const tags = (xml.match(/<(\/?)([a-z-]+)(?:\s[^>]*)?(\/?)>/g) ?? []).filter(t => !t.endsWith('/>') && !t.startsWith('<?') && !t.startsWith('<!'));
    const stack: string[] = [];
    for (const t of tags) { const name = t.replace(/[<>/]/g, '').split(' ')[0]!; if (t.startsWith('</')) expect(stack.pop()).toBe(name); else stack.push(name); }
    expect(stack).toEqual([]);
  });
  it('writes text and markdown exports', () => {
    const m = buildNotation([N('a', 72, 0, 480)], opts);
    expect(toText(m)).toContain('RH: C5(quarter)');
    expect(toMarkdown(m)).toContain('```text');
  });
});
