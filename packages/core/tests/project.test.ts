import { describe, expect, it } from 'vitest';
import { DEFAULT_METRONOME, PROJECT_VERSION, ProjectParseError, createProject, parseProject, serializeProject, type NoteEvent } from '../src';

const note = (i: number, over: Partial<NoteEvent> = {}): NoteEvent => ({ id: 'n' + i, channel: 0, pitch: 60 + (i % 12), velocity: 80, releaseVelocity: 0, startTick: i * 240, durationTicks: 200, ...over });
const sample = () => createProject({
  app: { name: 'Musica-Lab', edition: 'web', version: '0.1.0' }, title: 'Étude "test"', ppq: 480,
  tempos: [{ tick: 0, uspq: 500000 }, { tick: 1920, uspq: 400000 }], timeSigs: [{ tick: 0, num: 3, den: 4 }],
  notes: [note(0), note(1, { channel: 3, velocity: 127 }), note(2)], controllers: [{ tick: 0, type: 'cc', channel: 0, a: 64, b: 127 }, { tick: 480, type: 'cc', channel: 0, a: 64, b: 0 }],
  tracks: [{ channel: 0, muted: false, instrument: { id: 'basic-voice' } }, { channel: 3, muted: true, instrument: { id: 'basic-voice' } }],
  editing: { gridDivisor: 8, splitPitch: 62, positionSec: 1.25, metronome: { ...DEFAULT_METRONOME, enabled: true, countInBars: 2 } },
  visualization: { mode: '3d', viz: { themeId: 'classical' }, viz2d: { themeId: 'aurora' }, customThemes2d: [{ id: 'c1' }] },
  takes: [{ id: 't1', name: 'Take 1', createdAt: '2026-11-25T00:00:00.000Z', notes: [note(5)], controllers: [], durationTicks: 1000 }],
  savedAt: new Date('2026-11-25T01:02:03Z'),
});

describe('.mlab project format', () => {
  it('round-trips every part of the project exactly', () => {
    const p = sample();
    const back = parseProject(serializeProject(p));
    expect(back).toEqual(p);
    expect(back.version).toBe(PROJECT_VERSION);
  });
  it('keeps unknown extra top-level fields (forward compatibility)', () => {
    const o = JSON.parse(serializeProject(sample())); o.futureThing = { a: 1 };
    const p = parseProject(JSON.stringify(o));
    expect(p.extra).toEqual({ futureThing: { a: 1 } });
    expect(JSON.parse(serializeProject(p)).futureThing).toEqual({ a: 1 });
  });
  it('refuses a file from a newer version with a clear message, and non-project files', () => {
    const o = JSON.parse(serializeProject(sample())); o.version = PROJECT_VERSION + 1;
    expect(() => parseProject(JSON.stringify(o))).toThrow(/newer version/);
    expect(() => parseProject('not json')).toThrow(ProjectParseError);
    expect(() => parseProject('{"hello":1}')).toThrow(/not a Musica-Lab project/);
  });
  it('rejects invalid data instead of loading it', () => {
    const bad = (mut: (o: any) => void) => { const o = JSON.parse(serializeProject(sample())); mut(o); return () => parseProject(JSON.stringify(o)); };
    expect(bad(o => { o.notes[0].pitch = 200; })).toThrow(/pitch/);
    expect(bad(o => { o.notes[0].durationTicks = 0; })).toThrow(/duration/);
    expect(bad(o => { o.notes[1].id = o.notes[0].id; })).toThrow(/share the id/);
    expect(bad(o => { o.timing.ppq = 0; })).toThrow(/PPQ/);
    expect(bad(o => { o.timing.tempos[0].uspq = 5; })).toThrow(/Tempo 1/);
    expect(bad(o => { o.controllers[0].type = 'evil'; })).toThrow(/unknown type/);
  });
  it('fills defaults for a minimal file and tolerates a BOM', () => {
    const p = parseProject('﻿' + JSON.stringify({ format: 'musica-lab-project', version: 1, timing: { ppq: 480 } }));
    expect(p.notes).toEqual([]); expect(p.editing.gridDivisor).toBe(4); expect(p.editing.metronome).toEqual(DEFAULT_METRONOME); expect(p.timing.timeSigs).toEqual([{ tick: 0, num: 4, den: 4 }]);
  });
  it('handles a large project (200 000 notes) quickly and compactly', () => {
    const p = sample(); p.notes = Array.from({ length: 200_000 }, (_, i) => note(i, { pitch: 21 + (i % 88), channel: i % 4 }));
    const t0 = performance.now(); const text = serializeProject(p); const back = parseProject(text); const ms = performance.now() - t0;
    expect(back.notes.length).toBe(200_000); expect(ms).toBeLessThan(5000); expect(text.length).toBeLessThan(30 * 1024 * 1024);
  });
});
