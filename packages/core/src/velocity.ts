import type { NoteEvent } from './midi';

/** How loud the keys were struck, summed up. Velocities run from 1 (softest) to 127 (hardest). */
export interface VelocityStats {
  count: number; min: number; max: number;
  mean: number;
  /** the middle value: a few very hard or very soft strikes hardly move it, so it is the suggested common level */
  median: number;
  /** typical distance from the average (standard deviation): 0 means every note is already equal */
  spread: number;
}
export function velocityStats(notes: readonly NoteEvent[]): VelocityStats | null {
  if (!notes.length) return null;
  const v = notes.map(n => n.velocity).sort((a, b) => a - b), n = v.length;
  const mean = v.reduce((s, x) => s + x, 0) / n;
  const median = n % 2 ? v[(n - 1) / 2]! : (v[n / 2 - 1]! + v[n / 2]!) / 2;
  return { count: n, min: v[0]!, max: v[n - 1]!, mean, median, spread: Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / n) };
}
/**
 * Moves every velocity toward `target`: strength 1 makes them all equal to it, 0.5 halves each note's distance from it (the playing
 * keeps some of its expression). Results stay whole numbers from 1 to 127; nothing else about a note changes.
 */
export function evenVelocities(notes: readonly NoteEvent[], target: number, strength = 1): NoteEvent[] {
  const t = Math.min(127, Math.max(1, Math.round(target))), s = Math.min(1, Math.max(0, strength));
  return notes.map(n => ({ ...n, velocity: Math.min(127, Math.max(1, Math.round(n.velocity + (t - n.velocity) * s))) }));
}
