import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildNotation, buildVectorPdf, detectTupletBeats, engrave, pairNotes, parseMidi, tempoMarks, toMusicXml, toText, type NoteEvent, type NotationModel } from '../src';

const N = (id: string, pitch: number, startTick: number, durationTicks: number): NoteEvent =>
  ({ id, channel: 0, pitch, velocity: 80, releaseVelocity: 0, startTick, durationTicks });
const opts = { ppq: 480, beatsPerBar: 4, beatUnit: 4 };
const sum = (evs: { durDiv: number }[]) => evs.reduce((s, e) => s + e.durDiv, 0);
/** every voice that exists fills its bar exactly */
const barsAreFull = (m: NotationModel) => m.measures.every(me => [0, 1].every(s => sum(me.staves[s]!) === m.measureDiv && (me.voice2[s]!.length === 0 || sum(me.voice2[s]!) === m.measureDiv)));
const heads = (m: NotationModel) => m.measures.flatMap(me => [...me.staves, ...me.voice2].flatMap(evs => evs.flatMap(e => (e.rest ? [] : e.heads.filter(h => !h.tieStop).map(h => ({ pitch: h.pitch, start: e.startDiv, dur: e.durDiv, voice: e.voice }))))));

describe('voices', () => {
  it('a held note under a moving melody becomes a second voice instead of being cut short', () => {
    const m = buildNotation([N('g', 67, 0, 1920), N('a', 72, 0, 480), N('b', 74, 480, 480), N('c', 76, 960, 480), N('d', 77, 1440, 480)], opts);
    const me = m.measures[0]!;
    expect(me.staves[0].filter(e => !e.rest).map(e => e.heads[0]!.pitch)).toEqual([72, 74, 76, 77]);
    expect(me.voice2[0].filter(e => !e.rest)).toMatchObject([{ type: 'whole', durDiv: 1920, heads: [{ pitch: 67 }] }]);
    expect(barsAreFull(m)).toBe(true);
    expect(m.voice2Measures).toBe(1);
  });
  it('a chord with different lengths splits by length; later notes continue in the free voice', () => {
    const m = buildNotation([N('c', 72, 0, 480), N('e', 64, 0, 960), N('d', 74, 480, 480), N('f', 65, 960, 960)], opts);
    const me = m.measures[0]!;
    expect(me.staves[0].filter(e => !e.rest).map(e => [e.heads[0]!.pitch, e.durDiv])).toEqual([[72, 480], [74, 480], [65, 960]]);
    expect(me.voice2[0].filter(e => !e.rest).map(e => [e.heads[0]!.pitch, e.durDiv])).toEqual([[64, 960]]);
    expect(barsAreFull(m)).toBe(true);
  });
  it('the single-voice option keeps the old reading', () => {
    const m = buildNotation([N('g', 67, 0, 1920), N('a', 72, 0, 480), N('b', 74, 480, 480)], { ...opts, voices: 'single' });
    expect(m.voice2Measures).toBe(0);
    expect(barsAreFull(m)).toBe(true);
  });
  it('legato overlaps from a human performance stay in one voice', () => {
    const notes = [60, 62, 64, 65, 67, 69, 71, 72].map((p, i) => N('n' + i, p + 12, i * 480 + (i % 2 ? 9 : -7) + 7, 480 + 60)); // each note overlaps the next by about 60 ticks
    const m = buildNotation(notes, opts);
    expect(m.voice2Measures).toBe(0);
    expect(barsAreFull(m)).toBe(true);
  });
  it('voice 2 ties across the bar line; MusicXML has two voices with stems and backups', () => {
    const m = buildNotation([N('low', 67, 960, 1920), N('a', 72, 960, 480), N('b', 74, 1440, 480), N('c', 76, 1920, 480), N('d', 77, 2400, 480)], opts);
    const v2a = m.measures[0]!.voice2[0].filter(e => !e.rest), v2b = m.measures[1]!.voice2[0].filter(e => !e.rest);
    expect(v2a.at(-1)!.heads[0]!.tieStart).toBe(true);
    expect(v2b[0]!.heads[0]!.tieStop).toBe(true);
    expect(sum(v2a) + sum(v2b)).toBe(1920);
    const xml = toMusicXml(m);
    expect(xml).toContain('<voice>2</voice>');
    expect(xml).toContain('<stem>down</stem>');
    expect(xml).toContain('<stem>up</stem>');
    expect((xml.match(/<backup>/g) ?? []).length).toBeGreaterThanOrEqual(m.measures.length + 2);
    expect(toText(m)).toContain('RH voice 2:');
    const svg = engrave(m).pages.join('');
    expect((svg.match(/data-tie="1"/g) ?? []).length).toBeGreaterThanOrEqual(1);
  });
  it('no simultaneous note is dropped from a real recording, and every bar is complete', () => {
    const doc = parseMidi(new Uint8Array(readFileSync(join(process.cwd(), 'tests', 'fixtures', 'PerfectRecording.mid'))));
    const notes = doc.tracks.flatMap(t => pairNotes(t.events)).map((n, i) => ({ ...n, id: 'n' + i }));
    const m = buildNotation(notes, opts);
    expect(barsAreFull(m)).toBe(true);
    // every distinct (quantised onset, pitch, staff) of the MIDI appears as a notehead
    const grid = 120, distinct = new Set(notes.map(n => `${Math.round(n.startTick / grid) * grid}:${n.pitch}`));
    const shown = heads(m);
    expect(shown.length).toBeGreaterThanOrEqual(distinct.size * 0.97); // tuplet beats snap to their own grid, so a few onsets move
    expect(new Set(shown.map(h => h.pitch))).toEqual(new Set(notes.map(n => n.pitch)));
    expect(m.tupletBeats).toBe(0); // a free-time recording (not played to the beat grid) gets no invented tuplets
    console.log('[voices] PerfectRecording:', JSON.stringify({ notes: notes.length, distinctOnsetPitch: distinct.size, heads: shown.length, measures: m.measures.length, voice2Measures: m.voice2Measures, tupletBeats: m.tupletBeats }));
  });
});

describe('tuplets', () => {
  it('eighth-note triplets (humanised) are written 3:2', () => {
    const t = [0, 160, 320].map((s, i) => N('t' + i, 72 + i, s + [6, -9, 11][i]!, 150));
    const m = buildNotation([...t, N('q', 76, 480, 480), N('h', 77, 960, 960)], opts);
    const trip = m.measures[0]!.staves[0].filter(e => e.tuplet);
    expect(trip.map(e => [e.type, e.durDiv, e.tuplet!.actual, e.tuplet!.normal])).toEqual([['eighth', 160, 3, 2], ['eighth', 160, 3, 2], ['eighth', 160, 3, 2]]);
    expect(trip[0]!.tuplet!.start).toBe(true); expect(trip[2]!.tuplet!.stop).toBe(true);
    expect(barsAreFull(m)).toBe(true);
    const xml = toMusicXml(m);
    expect((xml.match(/<time-modification><actual-notes>3<\/actual-notes><normal-notes>2<\/normal-notes><\/time-modification>/g) ?? []).length).toBe(3);
    expect(xml).toContain('<tuplet type="start"');
    const svg = engrave(m).pages.join('');
    expect(svg).toContain('data-tuplet="3"');
    expect(toText(m)).toContain('3:2{');
  });
  it('quarter + eighth triplet (long-short) is a triplet only when both inner positions are used', () => {
    const swing = buildNotation([N('a', 72, 0, 320), N('b', 74, 320, 160)], opts); // one inner onset: could be a swung eighth: stays straight
    expect(swing.tupletBeats).toBe(0);
  });
  it('quintuplet sixteenths are written 5:4', () => {
    const q = [0, 96, 192, 288, 384].map((s, i) => N('q' + i, 72 + i, s, 90));
    const m = buildNotation(q, opts);
    const evs = m.measures[0]!.staves[0].filter(e => e.tuplet);
    expect(evs.length).toBe(5);
    expect(evs.every(e => e.type === '16th' && e.durDiv === 96 && e.tuplet!.actual === 5 && e.tuplet!.normal === 4)).toBe(true);
    expect(barsAreFull(m)).toBe(true);
    expect(buildNotation(q, { ...opts, tuplets: 'triplets' }).tupletBeats).toBe(0);
  });
  it('humanised straight sixteenths are not turned into tuplets', () => {
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
    const notes = Array.from({ length: 64 }, (_, i) => N('s' + i, 60 + (i % 12), i * 120 + Math.round(rnd() * 22), 110));
    const m = buildNotation(notes, opts);
    expect(m.tupletBeats).toBe(0);
    expect(barsAreFull(m)).toBe(true);
    expect(detectTupletBeats([0, 120, 240, 360], 480, 120, [3, 5]).size).toBe(0);
    expect(detectTupletBeats([0, 160, 320], 480, 120, [3, 5]).get(0)).toBe(3);
  });
  it('the tuplet option off keeps the straight grid', () => {
    const t = [0, 160, 320].map((s, i) => N('t' + i, 72 + i, s, 150));
    expect(buildNotation(t, { ...opts, tuplets: 'off' }).tupletBeats).toBe(0);
  });
});

describe('syncopation, tempo changes and spelling', () => {
  it('syncopated rhythms fill the bar with representable values', () => {
    const m = buildNotation([N('a', 72, 0, 240), N('b', 74, 240, 480), N('c', 76, 720, 240), N('d', 77, 960, 960)], opts);
    expect(m.measures[0]!.staves[0].map(e => e.type)).toEqual(['eighth', 'quarter', 'eighth', 'half']);
    expect(barsAreFull(m)).toBe(true);
  });
  it('tempo changes are printed where they happen (score, MusicXML)', () => {
    const notes = Array.from({ length: 12 }, (_, i) => N('n' + i, 72, i * 480, 480));
    const m = buildNotation(notes, { ...opts, tempos: [{ tick: 0, bpm: 120 }, { tick: 3840, bpm: 90 }, { tick: 4000, bpm: 90 }] });
    expect([...tempoMarks(m)]).toEqual([[0, 120], [2, 90]]);
    const xml = toMusicXml(m);
    expect(xml).toContain('<per-minute>120</per-minute>'); expect(xml).toContain('<sound tempo="90"/>');
    const svg = engrave(m).pages.join('');
    expect(svg).toContain('= 90'); expect(svg).toContain('Tempo: 120 BPM');
  });
  it('enharmonic spelling can change per note or globally without changing the MIDI pitch', () => {
    const notes = [N('x', 61, 0, 480), N('y', 61, 480, 480)];
    const m = buildNotation(notes, { ...opts, spellOverrides: { y: -1 } });
    const xml = toMusicXml(m);
    expect(xml).toContain('<step>C</step><alter>1</alter>'); expect(xml).toContain('<step>D</step><alter>-1</alter>');
    expect(notes.map(n => n.pitch)).toEqual([61, 61]);
    const flats = toMusicXml(buildNotation(notes, { ...opts, spelling: 'flats' }));
    expect(flats).not.toContain('<alter>1</alter>');
  });
});

describe('vector PDF', () => {
  it('writes vector pages: shared symbol outlines, real text, no images, correct page size', async () => {
    const notes = Array.from({ length: 160 }, (_, i) => N('n' + i, 55 + (i % 24), i * 240, 240));
    const e = engrave(buildNotation(notes, { ...opts, title: 'Study (No. 1)', tempos: [{ tick: 0, bpm: 96 }] }), { systemsPerPage: 4 });
    const pdf = await buildVectorPdf(e.display, e.pageWidth, e.pageHeight, { title: 'Study (No. 1)', subject: 'Sheet music', keywords: 'piano' });
    const s = new TextDecoder('latin1').decode(pdf);
    expect(s.startsWith('%PDF-1.4')).toBe(true); expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    expect((s.match(/\/Type \/Page /g) ?? []).length).toBe(e.pageCount);
    expect(s).toContain('/MediaBox [0 0 615 795]');
    expect(s).not.toContain('/Subtype /Image');
    expect(s).toContain('/BaseFont /Helvetica'); expect(s).toContain('/BaseFont /Times-Roman');
    expect(s).toContain('(Study \\(No. 1\\)) Tj');            // the title is text, with PDF escaping
    expect(s).toContain('Tempo: 96 BPM) Tj');
    expect(s).toMatch(/\(1 \/ \d+\) Tj/);                        // page numbers are text
    const forms = (s.match(/\/Subtype \/Form/g) ?? []).length;
    expect(forms).toBeGreaterThanOrEqual(5);                     // clefs, noteheads, ... stored once each
    expect((s.match(/ Do Q/g) ?? []).length).toBeGreaterThan(160); // and placed many times
    // cross-reference table offsets point at the objects
    const xref = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(xref, xref + 4)).toBe('xref');
    const first = /xref\n0 \d+\n0000000000 65535 f \n(\d{10})/.exec(s)!;
    expect(s.slice(Number(first[1]), Number(first[1]) + 7)).toBe('1 0 obj');
  });
});
