import { soundingEndTick, sustainSpans, type MidiEvent, type MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import { findInstrument, DEFAULT_SF_INSTRUMENT_ID } from './catalog';
import type { ChannelSetup, PerfEvent, RenderSpec } from './engine';

export interface PerformanceInput {
  notes: NoteEvent[];
  /** control change, pitch bend, program change, pressure events (note and meta events are ignored) */
  controllers: MidiEvent[];
  timeline: MusicalTimeline;
  /** instrument chosen by the user for a channel (a catalog id). A channel without an entry follows the file's program changes. */
  channelInstruments: Record<number, string>;
  /** instrument for channels with neither a user choice nor a program change */
  defaultInstrument?: string;
  sampleRate: number;
  tailSec: number;
  /** 'respect' sends the sustain pedal (CC64) to the synthesizer; 'ignore' removes it so notes stop at note-off */
  pedal: 'respect' | 'ignore';
  endTick?: number;
  /** force the output length (the host knows the video's audio length from the whole composition, not only the notes sent here) */
  totalSamples?: number;
}
export interface BuiltPerformance { spec: RenderSpec; durationSec: number; usedInstruments: string[] }

const PRIORITY = { program: 0, cc: 1, bend: 1, channelPressure: 1, polyPressure: 1, noteOff: 2, noteOn: 3 } as const;

/**
 * Converts a composition to synthesizer events. Time comes ONLY from the musical timeline (tick to sample), the same conversion the
 * visualizer and the basic renderer use. The output length follows the basic renderer's rule (last sounding end plus the tail) so a
 * video's audio and picture always have the same duration, whichever instrument is chosen.
 */
export function buildRenderSpec(inp: PerformanceInput): BuiltPerformance {
  const { notes, controllers, timeline: tl, sampleRate: sr } = inp;
  const lastTick = inp.endTick ?? notes.reduce((m, n) => Math.max(m, n.startTick + n.durationTicks), 0);
  const cc64 = controllers.filter(e => e.type === 'cc' && e.a === 64).map(e => ({ tick: e.tick, value: e.b ?? 0 }));
  const spans = inp.pedal === 'respect' ? sustainSpans(cc64, lastTick) : [];
  let maxEnd = lastTick;
  for (const n of notes) maxEnd = Math.max(maxEnd, soundingEndTick(n, spans));
  const totalSamples = inp.totalSamples ?? Math.round((tl.ticksToSeconds(maxEnd) + inp.tailSec) * sr);
  const at = (tick: number) => Math.min(totalSamples, Math.max(0, tl.ticksToSample(tick, sr)));

  const fallback = findInstrument(inp.defaultInstrument ?? DEFAULT_SF_INSTRUMENT_ID) ?? findInstrument(DEFAULT_SF_INSTRUMENT_ID)!;
  const channels = new Set<number>([...notes.map(n => n.channel), ...controllers.map(e => e.channel)]);
  const setups: ChannelSetup[] = [];
  const used = new Set<string>();
  const ev: (PerfEvent & { order: number; pri: number })[] = [];
  let order = 0;
  const push = (e: PerfEvent, pri: number) => { ev.push({ ...e, order: order++, pri }); };

  for (const ch of [...channels].sort((a, b) => a - b)) {
    const chosen = inp.channelInstruments[ch] ? findInstrument(inp.channelInstruments[ch]!) : undefined;
    const programEvents = controllers.filter(e => e.type === 'program' && e.channel === ch).sort((a, b) => a.tick - b.tick);
    if (ch === 9) { // GM percussion channel: the bank's drum kit; program changes choose the kit
      const first = programEvents.find(e => e.tick <= 0);
      setups.push({ channel: 9, bank: 0, program: first?.a ?? 0 });
      for (const p of programEvents.filter(e => e.tick > 0)) push({ sample: at(p.tick), kind: 'program', channel: 9, bank: 0, bankLsb: 0, program: p.a ?? 0 }, PRIORITY.program);
      used.add('gm-drums');
      continue;
    }
    if (chosen) { // the user's explicit choice wins over the file's program changes
      setups.push({ channel: ch, bank: chosen.bank, bankLsb: chosen.lsb, program: chosen.program, ...(chosen.volume !== undefined ? { volume: chosen.volume } : {}) }); used.add(chosen.id);
    } else {
      const first = programEvents.find(e => e.tick <= 0);
      const inst = first ? (findInstrument(`sf-0-0-${first.a ?? 0}`) ?? fallback) : fallback;
      setups.push({ channel: ch, bank: inst.bank, bankLsb: inst.lsb, program: inst.program }); used.add(inst.id);
      for (const p of programEvents.filter(e => e.tick > 0)) {
        const next = findInstrument(`sf-0-0-${p.a ?? 0}`) ?? fallback; used.add(next.id);
        push({ sample: at(p.tick), kind: 'program', channel: ch, bank: next.bank, bankLsb: next.lsb, program: next.program }, PRIORITY.program);
      }
    }
  }
  for (const e of controllers) {
    const ch = e.channel, s = at(e.tick);
    if (e.type === 'cc') { if (e.a === 64 && inp.pedal === 'ignore') continue; push({ sample: s, kind: 'cc', channel: ch, controller: e.a ?? 0, value: e.b ?? 0 }, PRIORITY.cc); }
    else if (e.type === 'pitchBend') push({ sample: s, kind: 'bend', channel: ch, value: e.a ?? 8192 }, PRIORITY.bend);
    else if (e.type === 'channelPressure') push({ sample: s, kind: 'channelPressure', channel: ch, value: e.a ?? 0 }, PRIORITY.channelPressure);
    else if (e.type === 'polyPressure') push({ sample: s, kind: 'polyPressure', channel: ch, pitch: e.a ?? 0, value: e.b ?? 0 }, PRIORITY.polyPressure);
  }
  const expressive = new Set(setups.filter(c => findInstrument(`sf-${c.bank}-${c.bankLsb ?? 0}-${c.program}`)?.variant === 'expressive').map(c => c.channel));
  for (const n of notes) {
    // Expressive presets take their dynamics from CC2: identical to the velocity, sent just before the note (the bank's recommended use).
    if (expressive.has(n.channel)) push({ sample: at(n.startTick), kind: 'cc', channel: n.channel, controller: 2, value: Math.max(1, n.velocity) }, PRIORITY.cc);
    // A note is released at its own end, or later if the pedal that covers its end is still down (the synthesizer applies the pedal itself,
    // so the note-off is sent at the written end and the synth holds it). With the pedal ignored there are no pedal events.
    push({ sample: at(n.startTick), kind: 'noteOn', channel: n.channel, pitch: n.pitch, velocity: Math.max(1, n.velocity) }, PRIORITY.noteOn);
    push({ sample: at(n.startTick + n.durationTicks), kind: 'noteOff', channel: n.channel, pitch: n.pitch }, PRIORITY.noteOff);
  }
  ev.sort((a, b) => a.sample - b.sample || a.pri - b.pri || a.order - b.order);
  const events = ev.map(({ order: _o, pri: _p, ...e }) => e as PerfEvent);
  return { spec: { sampleRate: sr, channels: setups, events, totalSamples }, durationSec: totalSamples / sr, usedInstruments: [...used] };
}
