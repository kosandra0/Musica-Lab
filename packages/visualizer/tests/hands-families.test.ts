import { describe, expect, it } from 'vitest';
import { MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import { DEFAULT_LOOK, DEFAULT_SETTINGS, HAND_PRESETS, THEMES, THEME_FAMILIES, assignFingering, familiesAreValid, familyOf, prepareScene, wristPitch } from '../src';

const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }]);
const N = (id: string, pitch: number, startTick: number, durationTicks = 200): NoteEvent => ({ id, channel: 0, pitch, velocity: 90, releaseVelocity: 0, startTick, durationTicks });
const scene = (notes: NoteEvent[]) => prepareScene(notes, tl, [], { ...DEFAULT_SETTINGS, visualSustain: 'off' });

describe('fingering engine (data only; no hand model exists yet)', () => {
  it('splits hands by pitch and gives every note exactly one assignment', () => {
    const notes = [N('a', 48, 0), N('b', 64, 0), N('c', 60, 480), N('d', 59, 480)];
    const f = assignFingering(scene(notes));
    expect(f.length).toBe(4);
    expect(f.find(x => x.noteId === 'b')!.hand).toBe('right'); expect(f.find(x => x.noteId === 'a')!.hand).toBe('left');
    expect(f.find(x => x.noteId === 'c')!.hand).toBe('right'); expect(f.find(x => x.noteId === 'd')!.hand).toBe('left');
    for (const x of f) expect([1, 2, 3, 4, 5]).toContain(x.finger);
  });
  it('an ascending right-hand scale uses ascending fingers within a hand position and is not all one finger', () => {
    const scale = [60, 62, 64, 65, 67].map((p, i) => N('s' + i, p, i * 240));
    const f = assignFingering(scene(scale)).filter(x => x.hand === 'right').sort((a, b) => a.startSec - b.startSec);
    expect(f.map(x => x.finger)).toEqual([1, 2, 3, 4, 5]);
  });
  it('a chord gets distinct fingers, ordered with pitch (mirrored for the left hand)', () => {
    const right = assignFingering(scene([N('a', 60, 0), N('b', 64, 0), N('c', 67, 0)])).sort((x, y) => x.pitch - y.pitch);
    expect(right.map(x => x.finger)).toEqual([1, 3, 5]);
    const left = assignFingering(scene([N('a', 36, 0), N('b', 43, 0), N('c', 48, 0)])).sort((x, y) => x.pitch - y.pitch);
    expect(left.map(x => x.finger)).toEqual([5, 3, 1]);
    expect(new Set(left.map(x => x.finger)).size).toBe(3);
  });
  it('a repeated pitch keeps its finger; a long leap may change finger', () => {
    const f = assignFingering(scene([N('a', 64, 0), N('b', 64, 240), N('c', 64, 480)])).map(x => x.finger);
    expect(new Set(f).size).toBe(1);
  });
  it('is deterministic and driven only by the scene (same input, same output; input order does not matter)', () => {
    const notes = Array.from({ length: 60 }, (_, i) => N('n' + i, 48 + ((i * 7) % 30), i * 120, 100));
    const a = assignFingering(scene(notes)), b = assignFingering(scene([...notes].reverse()));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
  it('more than five simultaneous notes in one hand are flagged as overflow instead of being hidden', () => {
    const f = assignFingering(scene([62, 64, 65, 67, 69, 71].map((p, i) => N('o' + i, p, 0))));
    expect(f.filter(x => x.overflow).length).toBe(1);
  });
  it('the wrist follows the music between registers (a pure function of time)', () => {
    const notes = [N('a', 60, 0, 240), N('b', 84, 1920, 240)];
    const a = assignFingering(scene(notes));
    const early = wristPitch(a, 'right', 0.1)!, mid = wristPitch(a, 'right', 1.5)!, late = wristPitch(a, 'right', 2.05)!;
    expect(early).toBe(60); expect(late).toBe(84); expect(mid).toBeGreaterThan(60); expect(mid).toBeLessThan(84);
    expect(wristPitch(a, 'left', 1)).toBeNull();
  });
});

describe('hand presets and theme families', () => {
  it('has the five requested hand appearances, as data only', () => {
    expect(HAND_PRESETS.map(h => h.id)).toEqual(['natural', 'glass', 'porcelain', 'wireframe', 'cinematic']);
    for (const h of HAND_PRESETS) { expect(h.color).toMatch(/^#[0-9a-f]{6}$/i); expect(h.opacity).toBeGreaterThan(0); expect(h.opacity).toBeLessThanOrEqual(1); }
  });
  it('every theme family points at real 2D and 3D themes and a real hand preset; families can be recognised', () => {
    expect(familiesAreValid()).toBe(true);
    expect(THEME_FAMILIES.length).toBeGreaterThanOrEqual(8);
    expect(familyOf('silent-moon', 'midnight-glass')?.id).toBe('silent-moon');
    expect(familyOf('silent-moon', 'ivory')).toBeNull();
  });
  it('the five new 3D themes configure lights, fog, shine, shadow and glow with valid values, and differ from each other', () => {
    const ids = ['concert-hall', 'midnight-glass', 'mahogany', 'polar-lights', 'ivory'];
    const looks = ids.map(id => ({ ...DEFAULT_LOOK, ...(THEMES.find(t => t.id === id)!.look ?? {}) }));
    for (const L of looks) {
      for (const c of [L.ambientColor, L.keyColor, L.fillColor, L.fogColor, L.specular]) expect(c).toMatch(/^#[0-9a-f]{6}$/i);
      expect(L.ambientIntensity).toBeGreaterThan(0.3); expect(L.keyIntensity).toBeGreaterThan(0.3);
      expect(L.fogFar).toBeGreaterThan(L.fogNear); expect(L.shininess).toBeGreaterThan(0); expect(L.shadowOpacity).toBeGreaterThan(0); expect(L.shadowOpacity).toBeLessThanOrEqual(1);
      expect(L.tailOpacity).toBeGreaterThan(0); expect(L.tailOpacity).toBeLessThanOrEqual(1);
    }
    expect(new Set(looks.map(l => JSON.stringify(l))).size).toBe(5);
  });
});
