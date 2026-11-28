import { isBlackKey, LOW_PITCH, HIGH_PITCH } from '../layout';
import type { RangeMode } from './settings2d';

export interface Key2D { pitch: number; black: boolean; x: number; w: number }
export interface Layout2D { low: number; high: number; whiteW: number; whiteCount: number; keys: Map<number, Key2D> }

const BLACK_OFFSET: Record<number, number> = { 1: -0.07, 3: 0.07, 6: -0.08, 8: 0, 10: 0.08 };
const BLACK_FRACTION = 0.6;

/** Extend a pitch range so it starts and ends on white keys. */
export function snapRange(low: number, high: number): { low: number; high: number } {
  let l = Math.max(LOW_PITCH, Math.min(low, high)), h = Math.min(HIGH_PITCH, Math.max(low, high));
  while (isBlackKey(l) && l > LOW_PITCH) l--;
  while (isBlackKey(h) && h < HIGH_PITCH) h++;
  return { low: l, high: h };
}

export function resolveRange(mode: RangeMode, pitches: number[]): { low: number; high: number } {
  switch (mode) {
    case '76': return snapRange(28, 103);   // E1..G7
    case '61': return snapRange(36, 96);    // C2..C7
    case '49': return snapRange(36, 84);    // C2..C6
    case 'fit': {
      if (!pitches.length) return { low: LOW_PITCH, high: HIGH_PITCH };
      let lo = Math.min(...pitches) - 3, hi = Math.max(...pitches) + 3;
      if (hi - lo < 36) { const mid = (lo + hi) / 2; lo = Math.floor(mid - 18); hi = Math.ceil(mid + 18); } // at least three octaves
      return snapRange(lo, hi);
    }
    default: return { low: LOW_PITCH, high: HIGH_PITCH };
  }
}

/** Horizontal key geometry for a (white-key-aligned) range across `width` pixels. */
export function layoutKeys(width: number, range: { low: number; high: number }): Layout2D {
  const { low, high } = range;
  let whiteCount = 0;
  for (let p = low; p <= high; p++) if (!isBlackKey(p)) whiteCount++;
  const whiteW = width / whiteCount;
  const keys = new Map<number, Key2D>();
  let wi = 0;
  for (let p = low; p <= high; p++) {
    if (!isBlackKey(p)) { keys.set(p, { pitch: p, black: false, x: wi * whiteW, w: whiteW }); wi++; }
    else {
      const boundary = wi * whiteW; // a black key sits on the boundary after the white key below it
      const w = whiteW * BLACK_FRACTION;
      keys.set(p, { pitch: p, black: true, x: boundary + (BLACK_OFFSET[p % 12] ?? 0) * whiteW - w / 2, w });
    }
  }
  return { low, high, whiteW, whiteCount, keys };
}
