import { pairNotes, type MidiEvent, type NoteEvent } from '@musica-lab/core';
import { rawToEvents, type RawMidi } from '../midiInput';

export interface BuiltTake { notes: NoteEvent[]; controllers: MidiEvent[]; durationTicks: number }
/** A sustain pedal that was already down when a take started. */
export interface HeldPedal { channel: number; value: number }

/**
 * Remembers where each keyboard's sustain pedal (or Sustain button) stands. A keyboard sends CC64 only when it changes, so without this a
 * pedal pressed BEFORE Record would be missing from the take: it was heard while playing but not on playback or in exported videos.
 * It only watches messages; it never alters, adds to or reorders what is captured during the take.
 */
export class PedalState {
  private state = new Map<string, { src: string; channel: number; value: number }>();
  see(m: RawMidi): void {
    if ((m.status & 0xf0) !== 0xb0) return;
    const channel = m.status & 15, src = m.src ?? '', key = `${src}:${channel}`;
    if (m.d1 === 64) this.state.set(key, { src, channel, value: m.d2 });
    else if (m.d1 === 121) this.state.delete(key); // reset all controllers
  }
  /** Forget ports that are no longer listened to (unplugged or deselected): their pedal position is unknown from then on. */
  keepOnly(sources: readonly string[]): void { for (const [k, v] of this.state) if (!sources.includes(v.src)) this.state.delete(k); }
  /** Channels whose pedal is down now (64 or more), one entry per channel. */
  down(): HeldPedal[] {
    const by = new Map<number, number>();
    for (const v of this.state.values()) if (v.value >= 64) by.set(v.channel, Math.max(v.value, by.get(v.channel) ?? 0));
    return [...by].map(([channel, value]) => ({ channel, value }));
  }
}

/**
 * Turns raw MIDI messages into a take. `originMicros` is time zero (the end of the count-in, or the first key press); messages before it
 * (a pick-up note struck early) are clamped to tick 0 rather than dropped. Notes still held when recording stops end at the last event.
 * Returns null when no note was played.
 */
export function buildTake(raw: RawMidi[], originMicros: number, ppq: number, uspq: number, idPrefix: string, held: readonly HeldPedal[] = []): BuiltTake | null {
  // Time zero is the end of the count-in, but a player may start early. Nothing is ever clamped to zero (that piled early notes up at tick 0 and broke their
  // note-off pairing): if a message arrived before time zero the take simply starts at its earliest message.
  const origin = raw.length ? Math.min(originMicros, ...raw.map(m => m.micros)) : originMicros;
  const evs = rawToEvents(raw, origin, ppq, uspq);
  const endTick = evs.reduce((m, e) => Math.max(m, e.tick), 0);
  const notes = pairNotes(evs, endTick + 1, { arrivalOrder: true }).map((n, i) => ({ ...n, id: `${idPrefix}_${i}` }));
  if (!notes.length) return null;
  // every non-note performance event is kept: sustain/modulation/other CCs, pitch bend, program change, aftertouch
  // A pedal already down at Record is written at tick 0, ahead of everything captured (so a release during the take still ends it).
  const controllers: MidiEvent[] = [...held.map(h => ({ tick: 0, type: 'cc' as const, channel: h.channel, a: 64, b: h.value })), ...evs.filter(e => e.type !== 'noteOn' && e.type !== 'noteOff')];
  const durationTicks = notes.reduce((m, n) => Math.max(m, n.startTick + n.durationTicks), 0);
  return { notes, controllers, durationTicks };
}
