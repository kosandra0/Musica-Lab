import { describe, expect, it } from 'vitest';
import { MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import { DEFAULT_SETTINGS, KEYBOARD_WIDTH, KEY_TOP, KEY_TRAVEL, PRESS_SEC, assignFingering, buildHandsTimeline, handPoseAt, isBlackKey, keyGeometry, prepareScene, type HandPose, type FingerNo } from '../src';

const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }]); // 120 BPM: 480 ticks = 0.5 s
const N = (id: string, pitch: number, startTick: number, durationTicks = 200, velocity = 90): NoteEvent => ({ id, channel: 0, pitch, velocity, releaseVelocity: 0, startTick, durationTicks });
const build = (notes: NoteEvent[]) => {
  const scene = prepareScene(notes, tl, [], { ...DEFAULT_SETTINGS, visualSustain: 'off' });
  const a = assignFingering(scene);
  return { scene, a, tl: buildHandsTimeline(a) };
};
const keyX = (p: number) => keyGeometry(p).centerX - KEYBOARD_WIDTH / 2;
const fingerFor = (pose: HandPose, f: FingerNo) => pose.fingers.find(x => x.finger === f)!;
const rightHand = (notes: NoteEvent[]) => { const b = build(notes); return { ...b, at: (t: number) => handPoseAt(b.tl, 'right', t) }; };

describe('hand motion follows the performance', () => {
  it('while a note sounds, exactly one finger presses its key, and its tip is on that key (x) and follows the key depth (y)', () => {
    const h = rightHand([N('a', 64, 480, 480)]);               // E4 from 0.5 s to 1.0 s
    const p = h.at(0.8);
    const pressing = p.fingers.filter(f => f.pressing);
    expect(pressing).toHaveLength(1);
    const f = pressing[0]!;
    expect(f.pitch).toBe(64);
    expect(f.tip.x).toBeCloseTo(keyX(64), 5);
    const top = KEY_TOP.white - KEY_TRAVEL.white * f.depth;
    expect(f.tip.y).toBeCloseTo(top + 0.4 * 0.55, 1);          // pad rests on the (fully pressed) key surface
    expect(f.depth).toBe(1);
    expect(f.solution.error).toBeLessThan(0.05);               // the finger can really reach it
  });

  it('no finger presses before the note starts or after it ends, and the key depth ramps like the key does', () => {
    const h = rightHand([N('a', 64, 480, 480)]);
    expect(h.at(0.3).fingers.some(f => f.pressing)).toBe(false);
    expect(h.at(1.2).fingers.some(f => f.pressing)).toBe(false);
    const early = h.at(0.5 + PRESS_SEC / 2).fingers.find(f => f.pressing)!;
    expect(early.depth).toBeGreaterThan(0.2); expect(early.depth).toBeLessThan(0.8);
  });

  it('a finger comes down onto the key just in time: it is lifted before the note and touching at the start', () => {
    const h = rightHand([N('a', 64, 480, 480)]);
    const f = (t: number) => fingerFor(h.at(t), h.a[0]!.finger as FingerNo);
    expect(f(0.30).tip.y).toBeGreaterThan(f(0.5).tip.y + 0.3);  // 0.2 s before: clearly above the key
    expect(f(0.5).tip.y).toBeLessThan(0.5);                     // at the start: on the key
    expect(Math.abs(f(0.5).tip.x - keyX(64))).toBeLessThan(0.05);
  });

  it('louder notes are approached from higher than soft ones, and the wrist dips more', () => {
    const soft = rightHand([N('a', 64, 960, 200, 25)]), loud = rightHand([N('a', 64, 960, 200, 120)]);
    const peak = (h: typeof soft) => { let m = 0; for (let t = 0.4; t < 1.0; t += 0.01) { const fp = fingerFor(h.at(t), h.a[0]!.finger as FingerNo); m = Math.max(m, fp.tip.y); } return m; };
    expect(peak(loud)).toBeGreaterThan(peak(soft) + 0.1);
    const wrist = (h: typeof soft, t: number) => h.at(t).frame.wrist.y;
    expect(wrist(loud, 1.04)).toBeLessThan(wrist(soft, 1.04));
  });

  it('a chord is pressed by distinct fingers, all on their own keys at the same moment', () => {
    const h = rightHand([N('a', 60, 480, 480), N('b', 64, 480, 480), N('c', 67, 480, 480)]);
    const pr = h.at(0.8).fingers.filter(f => f.pressing);
    expect(pr.map(f => f.pitch).sort()).toEqual([60, 64, 67]);
    expect(new Set(pr.map(f => f.finger)).size).toBe(3);
    for (const f of pr) expect(f.tip.x).toBeCloseTo(keyX(f.pitch!), 5);
    // the wrist sits among the pressed keys
    const xs = pr.map(f => f.tip.x); expect(h.at(0.8).frame.wrist.x).toBeGreaterThan(Math.min(...xs) - 4); expect(h.at(0.8).frame.wrist.x).toBeLessThan(Math.max(...xs) + 1);
  });

  it('the hand travels across the keyboard: wrist x follows a leap from the low to the high register smoothly', () => {
    const h = rightHand([N('a', 62, 0, 240), N('b', 91, 2400, 240)]);
    const x0 = h.at(0.1).frame.wrist.x, x1 = h.at(5.35).frame.wrist.x;
    expect(x1 - x0).toBeGreaterThan(keyX(91) - keyX(62) - 6);
    let maxStep = 0, prev = h.at(1.0).frame.wrist.x;
    for (let t = 1.01; t < 5; t += 1 / 30) { const x = h.at(t).frame.wrist.x; maxStep = Math.max(maxStep, Math.abs(x - prev)); prev = x; }
    expect(maxStep).toBeLessThan(2.5);                          // no teleporting between frames at 30 FPS
  });

  it('left and right hands play their own notes, the left hand mirrored (thumb on the inside)', () => {
    const b = build([N('l', 48, 480, 480), N('r', 72, 480, 480)]);
    const L = handPoseAt(b.tl, 'left', 0.8), R = handPoseAt(b.tl, 'right', 0.8);
    expect(L.fingers.filter(f => f.pressing).map(f => f.pitch)).toEqual([48]); expect(R.fingers.filter(f => f.pressing).map(f => f.pitch)).toEqual([72]);
    expect(L.frame.wrist.x).toBeLessThan(R.frame.wrist.x);
    const thumbL = fingerFor(L, 1).tip.x, littleL = fingerFor(L, 5).tip.x, thumbR = fingerFor(R, 1).tip.x, littleR = fingerFor(R, 5).tip.x;
    expect(thumbL).toBeGreaterThan(littleL); expect(thumbR).toBeLessThan(littleR);
  });

  it('black keys are pressed on their own (higher, nearer the back) surface', () => {
    const h = rightHand([N('a', 61, 480, 480)]);
    const f = h.at(0.8).fingers.find(x => x.pressing)!;
    expect(isBlackKey(61)).toBe(true);
    expect(f.tip.z).toBeLessThan(3.2); expect(f.tip.y).toBeGreaterThan(0.05); expect(f.solution.error).toBeLessThan(0.1);
  });

  it('a hand with no notes is not shown; a hand with notes always is', () => {
    const b = build([N('r', 72, 0, 240)]);
    expect(handPoseAt(b.tl, 'left', 0.1).shown).toBe(false); expect(handPoseAt(b.tl, 'right', 3).shown).toBe(true);
  });

  it('is deterministic and independent of the order in which frames are asked for', () => {
    const notes = [60, 62, 64, 65, 67, 69, 71, 72].map((p, i) => N('n' + i, p, i * 240, 220, 60 + i * 8));
    const b1 = build(notes), b2 = build(notes);
    const times = [0.05, 0.9, 0.31, 1.77, 0.31, 0.9];
    const forward = times.map(t => JSON.stringify(handPoseAt(b1.tl, 'right', t)));
    const again = [...times].reverse().map(t => JSON.stringify(handPoseAt(b2.tl, 'right', t))).reverse();
    expect(again).toEqual(forward);
  });

  it('finger joints never jump between consecutive frames of a fast run (30 FPS): bounded angle change', () => {
    const run = Array.from({ length: 24 }, (_, i) => N('r' + i, 60 + [0, 2, 4, 5, 7, 9, 11, 12][i % 8]! + (i >= 16 ? 12 : 0), i * 120, 100, 80));
    const b = build(run);
    let worst = 0; let prev = handPoseAt(b.tl, 'right', 0);
    for (let t = 1 / 30; t < 2.8; t += 1 / 30) {
      const cur = handPoseAt(b.tl, 'right', t);
      cur.fingers.forEach((f, i) => { worst = Math.max(worst, Math.abs(f.solution.mcpFlex - prev.fingers[i]!.solution.mcpFlex), Math.abs(f.solution.pipFlex - prev.fingers[i]!.solution.pipFlex)); });
      prev = cur;
    }
    expect(worst).toBeLessThan(1.1);                             // under ~63 degrees per frame even in a fast run
  });

  it('every pressing finger reaches its key (tip error small) across a varied piece', () => {
    const notes: NoteEvent[] = [];
    for (let i = 0; i < 40; i++) notes.push(N('m' + i, 60 + ((i * 7) % 24), i * 480, 400, 50 + ((i * 13) % 70)), N('c' + i, 40 + ((i * 5) % 14), i * 480, 400));
    const b = build(notes);
    const errs: number[] = [];
    for (const side of ['left', 'right'] as const) for (let t = 0; t < 20; t += 0.037) for (const f of handPoseAt(b.tl, side, t).fingers) if (f.pressing) errs.push(f.solution.error);
    errs.sort((x, y) => x - y);
    expect(errs.length).toBeGreaterThan(100);
    expect(errs[Math.floor(errs.length * 0.98)]!).toBeLessThan(0.1);   // 98 percent of pressing frames: fingertip within 0.1 key widths (2 mm) of the key
    expect(errs[errs.length - 1]!).toBeLessThan(1.0);                  // worst case: a legato leap where the wrist leaves slightly before the old note ends
  });
});
