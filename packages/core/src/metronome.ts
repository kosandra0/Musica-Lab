import type { MusicalTimeline } from './timeline';

/** One metronome click position, derived from the SAME tempo map and time signatures as playback and export. */
export interface Beat { tick: number; sec: number; bar: number; beatInBar: number; downbeat: boolean }

/**
 * All beats with fromSec <= time < toSec. A beat is one note value of the time signature's denominator
 * (4/4 -> quarter notes, 6/8 -> eighth notes). Tempo changes move the beats exactly as they move the notes.
 */
export function beatsBetween(tl: MusicalTimeline, fromSec: number, toSec: number): Beat[] {
  const out: Beat[] = [];
  if (!(toSec > fromSec)) return out;
  const fromTick = Math.max(0, tl.secondsToTicks(Math.max(0, fromSec)));
  const toTick = tl.secondsToTicks(toSec);
  const sigs = [...tl.timeSigs].sort((a, b) => a.tick - b.tick);
  let barsBefore = 0;
  for (let i = 0; i < sigs.length; i++) {
    const sig = sigs[i]!, end = i + 1 < sigs.length ? sigs[i + 1]!.tick : Infinity;
    const beatTicks = (tl.ppq * 4) / sig.den, num = Math.max(1, sig.num);
    const limit = Math.min(end, toTick);
    let k = Math.max(0, Math.ceil((fromTick - sig.tick) / beatTicks - 1e-9));
    for (; ; k++) {
      const tick = sig.tick + k * beatTicks;
      if (tick >= limit - 1e-9) break;
      out.push({ tick, sec: tl.ticksToSeconds(tick), bar: barsBefore + Math.floor(k / num), beatInBar: k % num, downbeat: k % num === 0 });
      if (out.length > 200_000) return out; // safety: never build an unbounded list
    }
    if (Number.isFinite(end)) barsBefore += Math.ceil((end - sig.tick) / (beatTicks * num));
  }
  return out;
}

/** Count-in clicks before the start: `bars` bars of the first time signature at the first tempo. Offsets are negative seconds (the last click is one beat before 0). */
export function countInBeats(tl: MusicalTimeline, bars: number): { offsetSec: number; downbeat: boolean }[] {
  const sig = tl.timeSigs[0] ?? { tick: 0, num: 4, den: 4 };
  const beatSec = tl.ticksToSeconds((tl.ppq * 4) / sig.den) - tl.ticksToSeconds(0);
  const total = Math.max(0, Math.round(bars)) * sig.num;
  return Array.from({ length: total }, (_, i) => ({ offsetSec: -(total - i) * beatSec, downbeat: i % sig.num === 0 }));
}
