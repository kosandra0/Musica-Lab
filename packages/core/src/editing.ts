import type { NoteEvent } from './midi';

export interface QuantizeOptions { gridTicks: number; strength?: number; swing?: number; quantizeEnd?: boolean }
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function quantizeNotes(notes: NoteEvent[], o: QuantizeOptions): NoteEvent[] {
  const s = o.strength ?? 1;
  const g = o.gridTicks;
  return notes.map(n => {
    const idx = Math.round(n.startTick / g);
    let target = idx * g;
    if (o.swing && idx % 2 === 1) target += Math.round(g * o.swing * 0.5);
    const start = Math.round(n.startTick + (target - n.startTick) * s);
    let dur = Math.max(1, n.durationTicks);
    if (o.quantizeEnd) {
      const end = Math.round((n.startTick + n.durationTicks) / g) * g;
      dur = Math.max(g, end - target);
    }
    return { ...n, startTick: start, durationTicks: dur };
  });
}
export const transposeNotes = (notes: NoteEvent[], semis: number): NoteEvent[] =>
  notes.map(n => ({ ...n, pitch: clamp(n.pitch + semis, 0, 127) }));
export const scaleVelocity = (notes: NoteEvent[], factor: number, add = 0): NoteEvent[] =>
  notes.map(n => ({ ...n, velocity: clamp(Math.round(n.velocity * factor + add), 1, 127) }));

export function splitNote(n: NoteEvent, tick: number, newId: string): NoteEvent[] {
  if (tick <= n.startTick || tick >= n.startTick + n.durationTicks) return [n];
  return [
    { ...n, durationTicks: tick - n.startTick },
    { ...n, id: newId, startTick: tick, durationTicks: n.startTick + n.durationTicks - tick },
  ];
}
export function mergeNotes(a: NoteEvent, b: NoteEvent): NoteEvent {
  const start = Math.min(a.startTick, b.startTick);
  const end = Math.max(a.startTick + a.durationTicks, b.startTick + b.durationTicks);
  return { ...a, startTick: start, durationTicks: end - start };
}

/** Reversible command history over immutable note arrays. */
export interface EditCommand { label: string; apply(notes: NoteEvent[]): NoteEvent[] }
export class EditHistory {
  private past: NoteEvent[][] = [];
  private future: NoteEvent[][] = [];
  constructor(public notes: NoteEvent[]) {}
  run(cmd: EditCommand): void { this.past.push(this.notes); this.notes = cmd.apply(this.notes); this.future = []; }
  undo(): boolean { const p = this.past.pop(); if (!p) return false; this.future.push(this.notes); this.notes = p; return true; }
  redo(): boolean { const f = this.future.pop(); if (!f) return false; this.past.push(this.notes); this.notes = f; return true; }
}
