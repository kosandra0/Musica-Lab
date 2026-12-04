import { describe, expect, it, vi } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.hoisted(() => {
  const mem = new Map<string, string>(), el = { dataset: {} as Record<string, string>, style: { setProperty: () => {}, removeProperty: () => {} }, classList: { add: () => {}, toggle: () => {}, remove: () => {} } };
  Object.assign(globalThis, {
    localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); }, removeItem: (k: string) => { mem.delete(k); } },
    document: { documentElement: el, baseURI: 'http://localhost/', getElementById: () => null, createElement: () => ({ ...el }), head: { appendChild: () => {} }, addEventListener: () => {} }, window: { matchMedia: () => ({ matches: false, addEventListener: () => {} }), addEventListener: () => {} },
  });
});
import { parseProject, PROJECT_VERSION, ProjectParseError, serializeProject } from '@musica-lab/core';
import { Studio } from '../src/state/studio';

/**
 * Projects saved by earlier releases must open in this version without losing anything, and save back in a form that opens again.
 * Uses the owner's own projects in `Musical Projects/Projects` READ-ONLY when present (git-ignored, never committed or written);
 * the synthetic cases below run everywhere.
 */
const DIR = join(process.cwd(), 'Musical Projects', 'Projects');
const real = existsSync(DIR) ? readdirSync(DIR).filter(f => f.endsWith('.mlab')) : [];
const musical = (p: ReturnType<typeof parseProject>) => ({ timing: p.timing, notes: p.notes, controllers: p.controllers, tracks: p.tracks, takes: p.takes });

describe.skipIf(!real.length)('projects saved by earlier Musica-Lab versions (owner files, read-only)', () => {
  for (const f of real) {
    it(`${f}: opens, keeps all musical data and settings, saves and reopens identically`, () => {
      const text = readFileSync(join(DIR, f), 'utf8');
      const orig = parseProject(text);
      const s = new Studio();
      s.loadProject(orig, { name: f });
      expect(s.notes.length).toBe(orig.notes.length);
      const saved = s.toProject();
      const again = parseProject(serializeProject(saved));
      expect(musical(again)).toEqual(musical(orig));                                   // notes, controllers, tempo map, tracks/instruments, takes
      expect(again.title).toBe(orig.title);
      expect(again.version).toBe(PROJECT_VERSION);                                     // schema unchanged by this release
      // every top-level field and every extra field of the old file is still there (unknown fields are preserved)
      for (const k of Object.keys(JSON.parse(text.replace(/^﻿/, '')))) expect(Object.keys(JSON.parse(serializeProject(saved)))).toContain(k);
      for (const k of Object.keys(orig.extra ?? {})) expect(Object.keys(again.extra ?? {})).toContain(k);
    });
  }
});

describe('portability safety (synthetic)', () => {
  const base = () => { const s = new Studio(); s.loadDemo(); return JSON.parse(serializeProject(s.toProject())) as Record<string, unknown>; };
  it('a web-saved project opens in desktop terms and back: the edition only labels the file', () => {
    const p = base(); p.app = { name: 'Musica-Lab', edition: 'web', version: '2.0.0' };
    const a = parseProject(JSON.stringify(p)); const d = { ...p, app: { name: 'Musica-Lab', edition: 'desktop', version: '2.0.0' } };
    expect(musical(parseProject(JSON.stringify(d)))).toEqual(musical(a));
  });
  it('unknown optional fields from a future minor release survive a load and save', () => {
    const p = base(); p.futureThing = { keep: [1, 2, 3] };
    const s = new Studio(); s.loadProject(parseProject(JSON.stringify(p)));
    expect(JSON.parse(serializeProject(s.toProject())).futureThing).toEqual({ keep: [1, 2, 3] });
  });
  it('a newer schema version is refused with a message, never migrated or rewritten', () => {
    const p = base(); p.version = PROJECT_VERSION + 1;
    expect(() => parseProject(JSON.stringify(p))).toThrow(ProjectParseError);
    expect(() => parseProject(JSON.stringify(p))).toThrow(/newer version/);
  });
  it('malformed and hostile files are rejected without loading anything', () => {
    for (const bad of ['', 'not json', '{"format":"other"}', JSON.stringify({ ...base(), notes: [{ pitch: 999 }] }), JSON.stringify({ ...base(), notes: 'x' })]) expect(() => parseProject(bad)).toThrow();
  });
  it('the app volume (listening level) is never written into a project', () => {
    const s = new Studio(); s.loadDemo(); s.setAppVolume({ level: 0.42, muted: true });
    expect(serializeProject(s.toProject())).not.toMatch(/appVolume|"muted":true/);
    s.setAppVolume({ level: 1, muted: false });
  });
});
