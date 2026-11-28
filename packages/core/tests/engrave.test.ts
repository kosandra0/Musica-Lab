import { describe, expect, it } from 'vitest';
import { buildNotation, engrave, pitchY, dia, type NoteEvent } from '../src';

const N = (id: string, pitch: number, startTick: number, durationTicks: number): NoteEvent =>
  ({ id, channel: 0, pitch, velocity: 80, releaseVelocity: 0, startTick, durationTicks });
const opts = { ppq: 480, beatsPerBar: 4, beatUnit: 4 };

describe('engraver', () => {
  it('maps pitches to staff positions (E4 on the treble bottom line, G2 on the bass bottom line)', () => {
    expect(dia(64)).toBe(30); expect(dia(60)).toBe(28); expect(dia(43)).toBe(18);
    expect(pitchY(64, 0, 100)).toBe(100);           // E4 sits on the bottom line
    expect(pitchY(67, 0, 100)).toBe(100 - 8);       // G4 is on the second line
    expect(pitchY(60, 0, 100)).toBe(108);           // middle C: first ledger line below the treble staff
    expect(pitchY(43, 1, 100)).toBe(100);           // G2 on the bass bottom line
    expect(pitchY(77, 0, 100)).toBe(100 - 32);      // F5 is on the top line (4 line gaps of 8 px above the bottom line)
  });
  it('produces one SVG page for a short score and several for a long one', () => {
    const short = engrave(buildNotation([N('a', 72, 0, 480)], opts));
    expect(short.pageCount).toBe(1);
    expect(short.pages[0]).toMatch(/^<svg [^>]*viewBox="0 0 820 1060"/);
    const many = Array.from({ length: 160 }, (_, i) => N('n' + i, 60 + (i % 12), i * 480, 480));
    const long = engrave(buildNotation(many, opts), { systemsPerPage: 3 });
    expect(long.pageCount).toBeGreaterThan(1);
    expect(long.pages).toHaveLength(long.pageCount);
    expect(long.measures).toBe(40);
  });
  it('draws noteheads, stems, ledger lines, sharps and bar lines', () => {
    const svg = engrave(buildNotation([N('a', 61, 0, 480), N('b', 40, 0, 480)], opts)).pages[0]!;
    expect((svg.match(/data-head="1"/g) ?? []).length).toBe(2);       // two vector noteheads
    expect(svg).toContain('data-acc="1"');                             // the sharp of C#4
    expect(svg).toContain('data-final="1"');                           // final (thick) bar line
    expect(svg).toContain('data-glyph="gClef"'); expect(svg).toContain('data-glyph="fClef"');
    expect(svg).not.toContain('Segoe UI Symbol');                      // music symbols no longer depend on a system font
  });
  it('is deterministic and escapes the title', () => {
    const m = buildNotation([N('a', 72, 0, 480)], opts);
    expect(engrave(m, { title: 'A & <B>' }).pages[0]).toBe(engrave(m, { title: 'A & <B>' }).pages[0]);
    expect(engrave(m, { title: 'A & <B>' }).pages[0]).toContain('A &amp; &lt;B&gt;');
  });
  it('produces balanced XML tags', () => {
    const svg = engrave(buildNotation([N('a', 72, 0, 480), N('b', 48, 480, 960)], opts)).pages[0]!;
    const open = (svg.match(/<(svg|text)[ >]/g) ?? []).length, close = (svg.match(/<\/(svg|text)>/g) ?? []).length;
    expect(open).toBe(close);
  });
});
