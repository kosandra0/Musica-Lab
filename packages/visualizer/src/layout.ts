/** Piano geometry (no WebGL). Units: one white key = 1.0 wide. Pitches 21 (A0) .. 108 (C8) = 88 keys. */
export const LOW_PITCH = 21;
export const HIGH_PITCH = 108;
export const KEY_COUNT = HIGH_PITCH - LOW_PITCH + 1; // 88
export const WHITE_COUNT = 52;
const BLACK_PCS = new Set([1, 3, 6, 8, 10]);

export const isBlackKey = (pitch: number): boolean => BLACK_PCS.has(((pitch % 12) + 12) % 12);
export const isPianoPitch = (pitch: number): boolean => Number.isInteger(pitch) && pitch >= LOW_PITCH && pitch <= HIGH_PITCH;
/** 0..87 index of a MIDI pitch on the keyboard, or -1 when outside the 88-key range. */
export const pitchToKeyIndex = (pitch: number): number => (isPianoPitch(pitch) ? pitch - LOW_PITCH : -1);
export const keyIndexToPitch = (index: number): number => LOW_PITCH + index;

/** Number of white keys strictly below `pitch` (counting from A0). */
export function whiteIndexBelow(pitch: number): number {
  let n = 0;
  for (let p = LOW_PITCH; p < pitch; p++) if (!isBlackKey(p)) n++;
  return n;
}

// Black-key centre offsets from the boundary between neighbouring white keys, in white-key widths.
const BLACK_OFFSET: Record<number, number> = { 1: -0.07, 3: 0.07, 6: -0.08, 8: 0, 10: 0.08 };
export const BLACK_WIDTH = 0.58;
export const WHITE_GAP = 0.04; // visual gap between white keys

export interface KeyGeom { pitch: number; black: boolean; centerX: number; width: number }

/** Centre x (white key units, 0 = left edge of A0) and width of a key. */
export function keyGeometry(pitch: number): KeyGeom {
  if (!isPianoPitch(pitch)) throw new RangeError(`Pitch ${pitch} is outside the 88-key range`);
  if (!isBlackKey(pitch)) {
    return { pitch, black: false, centerX: whiteIndexBelow(pitch) + 0.5, width: 1 - WHITE_GAP };
  }
  const boundary = whiteIndexBelow(pitch); // black key sits on the boundary after the white key below it
  return { pitch, black: true, centerX: boundary + (BLACK_OFFSET[pitch % 12] ?? 0), width: BLACK_WIDTH };
}

/** All 88 key geometries in pitch order. */
export function allKeys(): KeyGeom[] {
  return Array.from({ length: KEY_COUNT }, (_, i) => keyGeometry(LOW_PITCH + i));
}

/** Total keyboard width in white-key units. */
export const KEYBOARD_WIDTH = WHITE_COUNT;

/**
 * Layer index for overlapping notes of the same pitch, so simultaneous bars on one lane stay readable.
 * Layer 0 is the earliest; the width scale narrows with each layer.
 */
export function layerScale(layer: number): number { return Math.max(0.5, 1 - 0.2 * layer); }
