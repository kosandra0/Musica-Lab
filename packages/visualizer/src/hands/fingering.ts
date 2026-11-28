/**
 * Hand and finger assignment for the 3D hands (drawn by HandsRenderer from motion.ts): a deterministic fingering engine driven by the
 * SAME prepared scene (same timeline) as the falling notes. It produces data only (which hand, which finger, when each finger is down,
 * where the wrist should be). The fingering is an estimate, never the performer's real fingering.
 *
 * Rules: a note's hand is the one the user chose in Studio, otherwise right at or above the split pitch; notes that start within `chordWindowSec` form a chord;
 * single notes are fingered with a small dynamic programme (cost of moving between fingers versus the written interval, penalties for repeating a
 * finger on different pitches and for long stretches); chords get a fixed spread of fingers. No randomness, no clock: the same scene always gives the same answer.
 */
import type { PreparedNote, PreparedScene } from '../state';

export type Hand = 'left' | 'right';
export type Finger = 1 | 2 | 3 | 4 | 5;   // 1 = thumb ... 5 = little finger
export interface FingerAssignment { noteId: string; pitch: number; hand: Hand; finger: Finger; startSec: number; endSec: number; /** end of the written note (the finger lifts here even if the pedal keeps the sound) */ writtenEndSec: number; velocity: number; chordSize: number; /** more than five notes at once: this note could not get its own finger */ overflow: boolean }
export interface FingeringOptions { splitPitch: number; chordWindowSec: number }
export const DEFAULT_FINGERING: FingeringOptions = { splitPitch: 60, chordWindowSec: 0.03 };

const FINGERS: Finger[] = [1, 2, 3, 4, 5];
/** typical semitones between neighbouring fingers on a relaxed hand */
const STEP = 2;

function chordFingers(k: number, hand: Hand, lowestToHighest: number[]): Finger[] {
  // ascending fingers for the right hand; the left hand mirrors (thumb is its highest note)
  let set: Finger[];
  if (k === 1) set = [3];
  else if (k === 2) set = (lowestToHighest[1]! - lowestToHighest[0]! >= 7) ? [1, 5] : [1, 3];
  else if (k === 3) set = [1, 3, 5];
  else if (k === 4) set = [1, 2, 3, 5];
  else set = [1, 2, 3, 4, 5];
  const asc = set.slice(0, Math.min(k, 5)) as Finger[];
  const out: Finger[] = [];
  for (let i = 0; i < k; i++) out.push(i < asc.length ? asc[i]! : 5);
  // left hand: the lowest note takes the little finger and the highest the thumb, so the order is reversed
  return hand === 'right' ? out : out.slice().reverse();
}

function moveCost(prevPitch: number, prevFinger: Finger, pitch: number, finger: Finger, hand: Hand): number {
  const dir = hand === 'right' ? 1 : -1;
  const interval = pitch - prevPitch;
  const expected = dir * (finger - prevFinger) * STEP;
  let c = Math.abs(interval - expected) * 0.9;
  if (interval === 0 && finger !== prevFinger) c += 4;                    // same pitch: keep the finger
  if (interval !== 0 && finger === prevFinger) c += Math.abs(interval) > 4 ? 1 : 6; // same finger on a different pitch only for a leap
  if (Math.abs(interval) > 9 && finger !== prevFinger) c *= 0.4;          // after a leap any finger may land
  if ((finger === 1 || prevFinger === 1) && Math.abs(interval) <= 2 && finger !== prevFinger) c += 0.3; // thumb crossings are a little awkward
  return c;
}

export function assignFingering(scene: Pick<PreparedScene, 'notes'>, opts: Partial<FingeringOptions> = {}): FingerAssignment[] {
  const o = { ...DEFAULT_FINGERING, ...opts };
  const result: FingerAssignment[] = [];
  for (const hand of ['right', 'left'] as Hand[]) {
    const mine = scene.notes.filter(p => (p.note.hand ?? p.hand ?? (p.note.pitch >= o.splitPitch ? 'right' : 'left')) === hand).sort((a, b) => a.startSec - b.startSec || a.note.pitch - b.note.pitch);
    // group chords
    const groups: PreparedNote[][] = [];
    for (const p of mine) { const g = groups[groups.length - 1]; if (g && p.startSec - g[0]!.startSec <= o.chordWindowSec) g.push(p); else groups.push([p]); }
    // dynamic programme over groups; a chord has one fixed state (its spread), a single note has five
    type St = { finger: Finger; cost: number; back: number; fingers?: Finger[] };
    const layers: St[][] = [];
    for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi]!, pitches = g.map(p => p.note.pitch).sort((a, b) => a - b);
      const refPitch = hand === 'right' ? pitches[0]! : pitches[pitches.length - 1]!;   // the note the thumb side sits on
      if (g.length > 1) {
        const f = chordFingers(g.length, hand, pitches);
        const rep = f[hand === 'right' ? 0 : f.length - 1]!;
        let best = 0, bc = Infinity;
        const prev = layers[gi - 1];
        if (!prev) bc = 0; else prev.forEach((s, i) => { const c = s.cost + moveCost(groups[gi - 1]![0]!.note.pitch, s.finger, refPitch, rep, hand) * 0.5; if (c < bc) { bc = c; best = i; } });
        layers.push([{ finger: rep, cost: bc, back: best, fingers: f }]);
      } else {
        const prev = layers[gi - 1];
        layers.push(FINGERS.map(f => {
          if (!prev) return { finger: f, cost: Math.abs(f - 3) * 0.15, back: 0 };
          let best = 0, bc = Infinity;
          const pp = groups[gi - 1]!.length > 1 ? (hand === 'right' ? Math.min(...groups[gi - 1]!.map(x => x.note.pitch)) : Math.max(...groups[gi - 1]!.map(x => x.note.pitch))) : groups[gi - 1]![0]!.note.pitch;
          prev.forEach((s, i) => { const c = s.cost + moveCost(pp, s.finger, g[0]!.note.pitch, f, hand); if (c < bc) { bc = c; best = i; } });
          return { finger: f, cost: bc, back: best };
        }));
      }
    }
    // backtrack
    let idx = layers.length ? layers[layers.length - 1]!.reduce((bi, s, i, a) => (s.cost < a[bi]!.cost ? i : bi), 0) : 0;
    for (let gi = layers.length - 1; gi >= 0; gi--) {
      const st = layers[gi]![idx]!, g = groups[gi]!;
      if (st.fingers) {
        const sorted = [...g].sort((a, b) => a.note.pitch - b.note.pitch);
        sorted.forEach((p, i) => result.push({ noteId: p.note.id, pitch: p.note.pitch, hand, finger: st.fingers![i]!, startSec: p.startSec, endSec: p.visualEndSec, writtenEndSec: p.endSec, velocity: p.note.velocity, chordSize: g.length, overflow: g.length > 5 && i >= 5 }));
      } else {
        const p = g[0]!; result.push({ noteId: p.note.id, pitch: p.note.pitch, hand, finger: st.finger, startSec: p.startSec, endSec: p.visualEndSec, writtenEndSec: p.endSec, velocity: p.note.velocity, chordSize: 1, overflow: false });
      }
      idx = st.back;
    }
  }
  return result.sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch);
}

/** Where each hand's wrist should be at time t: the centre pitch of its sounding or next notes, eased between positions. Pure function of the assignment and t. */
export function wristPitch(assignments: readonly FingerAssignment[], hand: Hand, t: number): number | null {
  const mine = assignments.filter(a => a.hand === hand);
  if (!mine.length) return null;
  const sounding = mine.filter(a => a.startSec <= t && t < a.endSec);
  const centre = (xs: FingerAssignment[]) => xs.reduce((s, a) => s + a.pitch, 0) / xs.length;
  if (sounding.length) return centre(sounding);
  const prev = [...mine].reverse().find(a => a.endSec <= t), next = mine.find(a => a.startSec > t);
  if (prev && next) { const span = Math.max(1e-6, next.startSec - prev.endSec), u = Math.min(1, Math.max(0, (t - prev.endSec) / span)), e = u * u * (3 - 2 * u); return prev.pitch + (next.pitch - prev.pitch) * e; }
  return (prev ?? next)!.pitch;
}
