import { BLACK_WIDTH, KEYBOARD_WIDTH, WHITE_GAP, isBlackKey } from './layout';

/**
 * Keyboard sizes for the 3D piano. Positions use the same world frame as the 88-key layout (x = 0 is the middle of A0..C8), so notes, keys
 * and hands line up whatever range is shown; only the camera framing and the drawn keys change with the range.
 */
export type KeyboardPreset = '44' | '61' | '76' | '88' | '102' | 'custom';
export interface KeyRange { low: number; high: number }
export const KEYBOARD_PRESETS: { id: KeyboardPreset; name: string; low: number; high: number }[] = [
  { id: '44', name: '44 keys (F2 to C6)', low: 41, high: 84 },
  { id: '61', name: '61 keys (C2 to C7)', low: 36, high: 96 },
  { id: '76', name: '76 keys (E1 to G7)', low: 28, high: 103 },
  { id: '88', name: '88 keys (A0 to C8)', low: 21, high: 108 },
  { id: '102', name: '102 keys (C0 to F8)', low: 12, high: 113 },
];
export const DEFAULT_RANGE: KeyRange = { low: 21, high: 108 };
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const pitchName = (p: number): string => `${NAMES[((p % 12) + 12) % 12]}${Math.floor(p / 12) - 1}`;

/** The range for a preset, or the custom low/high (kept to MIDI 0..127, at least one octave, low < high). */
export function resolveKeyRange(preset: KeyboardPreset | undefined, custom?: Partial<KeyRange>): KeyRange {
  const p = KEYBOARD_PRESETS.find(k => k.id === preset);
  if (p) return { low: p.low, high: p.high };
  if (preset !== 'custom') return { ...DEFAULT_RANGE };
  let low = Math.round(Number(custom?.low ?? DEFAULT_RANGE.low)), high = Math.round(Number(custom?.high ?? DEFAULT_RANGE.high));
  if (!Number.isFinite(low)) low = DEFAULT_RANGE.low;
  if (!Number.isFinite(high)) high = DEFAULT_RANGE.high;
  low = Math.min(115, Math.max(0, low)); high = Math.min(127, Math.max(low + 11, high));
  return { low, high };
}
export const rangeKeyCount = (r: KeyRange): number => r.high - r.low + 1;

const BLACK_OFFSET: Record<number, number> = { 1: -0.07, 3: 0.07, 6: -0.08, 8: 0, 10: 0.08 };
/** White keys from A0 (pitch 21) up to, not including, `pitch`; negative below A0. Valid for any MIDI pitch. */
export function whiteIndexAny(pitch: number): number {
  let n = 0;
  if (pitch >= 21) { for (let p = 21; p < pitch; p++) if (!isBlackKey(p)) n++; }
  else { for (let p = pitch; p < 21; p++) if (!isBlackKey(p)) n--; }
  return n;
}
export interface KeyGeomAny { pitch: number; black: boolean; x: number; width: number }
/** World x (centre) and width of any MIDI key, in the 88-key world frame. Equal to keyGeometry() for A0..C8. */
export function keyGeomAny(pitch: number): KeyGeomAny {
  const black = isBlackKey(pitch), wi = whiteIndexAny(pitch);
  const cx = black ? wi + (BLACK_OFFSET[((pitch % 12) + 12) % 12] ?? 0) : wi + 0.5;
  return { pitch, black, x: cx - KEYBOARD_WIDTH / 2, width: black ? BLACK_WIDTH : 1 - WHITE_GAP };
}
/** Left and right world x of the keyboard for a range (outer edges of its outermost keys), its centre and width. */
export function rangeSpan(r: KeyRange): { left: number; right: number; center: number; width: number } {
  const a = keyGeomAny(r.low), b = keyGeomAny(r.high);
  const left = a.black ? a.x - BLACK_WIDTH / 2 : a.x - 0.5, right = b.black ? b.x + BLACK_WIDTH / 2 : b.x + 0.5;
  return { left, right, center: (left + right) / 2, width: right - left };
}
