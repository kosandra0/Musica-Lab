import { renderAudio, soundingEndTick, sustainSpans, type MidiEvent, type MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import { AUTO_INSTRUMENT_ID, BASIC_VOICE_ID, buildRenderSpec, isSoundfontId, tuningEvents, type EffectSettings, type RenderSpec } from '@musica-lab/instruments';

/** A sampled-instrument channel: a catalog preset, or 'auto' (follow the file's program changes). */
const usesBank = (id: string): boolean => id === AUTO_INSTRUMENT_ID || isSoundfontId(id);
import { instrumentHost, type Pcm16Audio, type StereoAudio } from './host';

/** Everything that decides how a composition sounds. The SAME function renders live playback and the audio of exported videos. */
export interface CompositionAudio {
  notes: readonly NoteEvent[];
  controllers: readonly MidiEvent[];
  timeline: MusicalTimeline;
  /** user-chosen instrument per channel (a catalog id, or 'basic-voice'); channels without an entry use `defaultInstrument` */
  channelInstruments: Record<number, string>;
  defaultInstrument: string;
  sampleRate: number;
  tailSec: number;
  pedal: 'respect' | 'ignore';
  endTick?: number;
  /** mixer (EQ, reverb ...) applied to the sampled instruments; absent = dry */
  effects?: EffectSettings;
  /** instrument fine tuning in cents (-100..100), sent as MIDI RPN 1 at the start of the render; the recording is not changed */
  fineTuneCents?: number;
  /** master volume (0..1.5) written into exported audio; playback applies the same value live */
  volume?: number;
}
/** Adds the mixer and the tuning to a built spec (the same for playback and export). */
function finish(spec: RenderSpec, c: CompositionAudio): RenderSpec {
  const tune = tuningEvents(c.fineTuneCents ?? 0, [...new Set(spec.channels.map(x => x.channel))]);
  return { ...spec, events: tune.length ? [...tune, ...spec.events] : spec.events, ...(c.effects ? { effects: c.effects } : {}) };
}
export interface ComposedAudio extends StereoAudio { /** true when only the basic voice is used: left and right are the same mono signal */ mono: boolean; usedInstruments: string[] }

const instrumentOf = (c: CompositionAudio, ch: number): string => c.channelInstruments[ch] ?? c.defaultInstrument;
/** True if any channel with notes uses a sampled instrument (so the instrument bank is needed). */
export const needsSoundfont = (c: Pick<CompositionAudio, 'notes' | 'channelInstruments' | 'defaultInstrument'>): boolean =>
  c.notes.some(n => usesBank(c.channelInstruments[n.channel] ?? c.defaultInstrument));

/** Same length rule as the basic renderer, over ALL notes: the audio of a video always has the length the video plan expects. */
function lengthSamples(c: CompositionAudio): number {
  const last = c.endTick ?? c.notes.reduce((m, n) => Math.max(m, n.startTick + n.durationTicks), 0);
  const spans = c.pedal === 'respect' ? sustainSpans(c.controllers.filter(e => e.type === 'cc' && e.a === 64).map(e => ({ tick: e.tick, value: e.b ?? 0 })), last) : [];
  let maxEnd = last; for (const n of c.notes) maxEnd = Math.max(maxEnd, soundingEndTick(n, spans));
  return Math.round((c.timeline.ticksToSeconds(maxEnd) + c.tailSec) * c.sampleRate);
}

/** True when every note uses the sampled-instrument engine (no basic-voice notes to mix in): the audio can then stay 16-bit end to end. */
export function sampledOnly(c: CompositionAudio): boolean { return c.notes.length > 0 && c.notes.every(n => usesBank(instrumentOf(c, n.channel))); }

/** Sampled-only compositions rendered straight to interleaved 16-bit PCM (for exported videos): half the memory of the float path. */
export async function renderCompositionPcm16(c: CompositionAudio): Promise<Pcm16Audio> {
  const total = lengthSamples(c);
  const channelInstruments: Record<number, string> = {};
  for (const ch of new Set(c.notes.map(n => n.channel))) { const id = instrumentOf(c, ch); if (id !== AUTO_INSTRUMENT_ID) channelInstruments[ch] = id; }
  const built = buildRenderSpec({ notes: [...c.notes], controllers: [...c.controllers], timeline: c.timeline, channelInstruments, sampleRate: c.sampleRate, tailSec: c.tailSec, pedal: c.pedal, endTick: c.endTick, totalSamples: total });
  return instrumentHost.renderPcm16(finish(built.spec, c));
}

export async function renderComposition(c: CompositionAudio): Promise<ComposedAudio> {
  const total = lengthSamples(c);
  const cc64 = c.controllers.filter(e => e.type === 'cc' && e.a === 64).map(e => ({ tick: e.tick, value: e.b ?? 0 }));
  const sfNotes = c.notes.filter(n => usesBank(instrumentOf(c, n.channel)));
  const basicNotes = c.notes.filter(n => !usesBank(instrumentOf(c, n.channel)));
  const fit = (x: Float32Array): Float32Array => { if (x.length === total) return x; const o = new Float32Array(total); o.set(x.subarray(0, Math.min(x.length, total))); return o; };

  let basic: Float32Array | null = null;
  if (basicNotes.length || !sfNotes.length) basic = fit(renderAudio([...basicNotes], c.timeline, { sampleRate: c.sampleRate, tailSec: c.tailSec, pedal: c.pedal, cc64, endTick: c.endTick }).samples);
  if (!sfNotes.length) return { left: basic!, right: basic!, sampleRate: c.sampleRate, peak: 0, mono: true, usedInstruments: [BASIC_VOICE_ID] };

  const channelInstruments: Record<number, string> = {};
  for (const ch of new Set(sfNotes.map(n => n.channel))) { const id = instrumentOf(c, ch); if (id !== AUTO_INSTRUMENT_ID) channelInstruments[ch] = id; } // auto: leave unset so the file's program changes apply
  const built = buildRenderSpec({ notes: [...sfNotes], controllers: [...c.controllers], timeline: c.timeline, channelInstruments, sampleRate: c.sampleRate, tailSec: c.tailSec, pedal: c.pedal, endTick: c.endTick, totalSamples: total });
  const sf = await instrumentHost.render(finish(built.spec, c));
  const left = fit(sf.left), right = fit(sf.right);
  if (basic) for (let i = 0; i < total; i++) { left[i] = left[i]! + basic[i]!; right[i] = right[i]! + basic[i]!; }
  return { left, right, sampleRate: c.sampleRate, peak: sf.peak, mono: false, usedInstruments: basic ? [...built.usedInstruments, BASIC_VOICE_ID] : built.usedInstruments };
}

/** What the live player needs: the sampled-instrument notes, without effects (the playback mixer applies those) and nothing rendered yet. */
export function streamSpec(c: CompositionAudio): RenderSpec {
  const notes = c.notes.filter(n => usesBank(instrumentOf(c, n.channel)));
  const channelInstruments: Record<number, string> = {};
  for (const ch of new Set(notes.map(n => n.channel))) { const id = instrumentOf(c, ch); if (id !== AUTO_INSTRUMENT_ID) channelInstruments[ch] = id; }
  const built = buildRenderSpec({ notes: [...notes], controllers: [...c.controllers], timeline: c.timeline, channelInstruments, sampleRate: c.sampleRate, tailSec: c.tailSec, pedal: c.pedal, endTick: c.endTick, totalSamples: lengthSamples(c) });
  return finish(built.spec, { ...c, effects: undefined });
}
/** Notes that use the basic test voice (played beside the live player when a project mixes both). */
export const basicVoiceNotes = (c: CompositionAudio): NoteEvent[] => c.notes.filter(n => !usesBank(instrumentOf(c, n.channel)));

/** WAV bytes for the video pipeline, exactly `lengthSamples` long (the video plan defines the length). Basic-voice-only audio stays the original mono file. */
export async function composedToWav(c: ComposedAudio, lengthSamples: number): Promise<Uint8Array> {
  const { encodeWav } = await import('@musica-lab/core');
  const { encodeWavStereo } = await import('@musica-lab/instruments');
  const fit = (x: Float32Array): Float32Array => { if (x.length === lengthSamples) return x; const o = new Float32Array(lengthSamples); o.set(x.subarray(0, Math.min(x.length, lengthSamples))); return o; };
  if (c.mono) return encodeWav({ sampleRate: c.sampleRate, channels: 1, samples: fit(c.left), peak: c.peak, firstOnsetSample: 0 });
  return encodeWavStereo(fit(c.left), fit(c.right), c.sampleRate);
}
