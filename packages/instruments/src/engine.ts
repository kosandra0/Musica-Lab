/**
 * Soundfont engine: renders a MIDI performance to audio with spessasynth_core (Apache-2.0) and a SoundFont 2/3 bank.
 * The SAME function produces live-playback audio, the audio of exported videos and the Node test renders, so a note sounds identical
 * everywhere (no separate "live" and "export" interpretations). Rendering is offline and deterministic: event times are converted to
 * sample positions once, and the synthesizer is advanced exactly to each event before it is applied (sample-accurate, no block rounding).
 */
import { BasicSoundBank, SoundBankLoader, SpessaLog, SpessaSynthProcessor } from 'spessasynth_core';
import { StbVorbis } from 'stb-vorbis';
import { checkSoundFontHeader, type BankInspection } from './userbanks';
import { EffectChain, type EffectSettings } from './effects';

/** Warnings from the synthesizer (for example a missing preset) are collected, not printed, so tests and the UI can inspect them. */
const collected: string[] = [];
SpessaLog.logFunctions.warn = (...a: unknown[]) => { if (collected.length < 200) collected.push(a.map(String).join(' ')); };
export const takeEngineWarnings = (): string[] => collected.splice(0, collected.length);

export interface ChannelSetup {
  /** MIDI channel 0-15 */ channel: number;
  /** bank select MSB / LSB and program (General MIDI numbering, 0-127) */ bank: number; bankLsb?: number; program: number;
  /** channel volume (CC7) set before the first note, for loud presets; volume changes in the file still apply */ volume?: number;
}
export type PerfEvent =
  | { sample: number; kind: 'noteOn'; channel: number; pitch: number; velocity: number }
  | { sample: number; kind: 'noteOff'; channel: number; pitch: number }
  | { sample: number; kind: 'cc'; channel: number; controller: number; value: number }
  | { sample: number; kind: 'program'; channel: number; bank: number; bankLsb: number; program: number }
  | { sample: number; kind: 'bend'; channel: number; value: number }          // 0..16383, centre 8192
  | { sample: number; kind: 'channelPressure'; channel: number; value: number }
  | { sample: number; kind: 'polyPressure'; channel: number; pitch: number; value: number };

export interface RenderSpec {
  sampleRate: number;
  channels: ChannelSetup[];
  /** events sorted by `sample` (stable for equal samples: the order given is kept) */
  events: PerfEvent[];
  /** length of the output in samples; the synth keeps running to the end so release tails are rendered */
  totalSamples: number;
  /** mixer effects (EQ, reverb, ...); absent or disabled = untouched output */
  effects?: EffectSettings;
}
/** Upper bound for decoded sample data kept in memory (bytes): the least recently used samples are dropped and decoded again when needed. */
export const DECODED_SAMPLE_BUDGET = 192 * 1024 * 1024;
/** Fixed gain applied to the synthesizer output, and the level above which the soft limiter starts to act. */
export const MASTER_GAIN = 3, LIMIT_KNEE = 0.8;
/** Unpacked audio of one sample of a bank (MAIN_BANK or an imported/bundled bank id), handed from a background thread to the audio thread. */
export interface DecodedSample { bank: string; index: number; data: Float32Array; rate: number }
export const MAIN_BANK = 'main';
/** A synthesizer voice, as far as live voice management needs it (spessasynth_core internals, checked against version 4.4.12). */
interface Voice { isActive: boolean; channel: number; midiNote: number; startTime: number; overrideReleaseVolEnv: number; isInRelease: boolean; releaseVoice(time: number, minNoteLength?: number): void }
/** Fade-out used to free a live voice: -5400 timecents, about 45 ms. */
const FADE_TC = -5400;
/** Voices kept free for the next keys while playing live (a piano key uses up to 4 voices; this leaves room for an 8-note chord). */
export const VOICE_HEADROOM = 32;
/** First synthesizer channel used for hidden octave-shifted copies of the instruments (0-15 are the normal MIDI channels). */
const SHADOW_FIRST = 16;
const softLimit = (x: number): number => { const a = Math.abs(x); return a <= LIMIT_KNEE ? x : Math.sign(x) * (LIMIT_KNEE + (1 - LIMIT_KNEE) * Math.tanh((a - LIMIT_KNEE) / (1 - LIMIT_KNEE))); };
export interface RenderResult { left: Float32Array; right: Float32Array; sampleRate: number; /** highest absolute sample after gain and limiter */ peak: number; /** true when the soft limiter had to act */ scaled: boolean }

/**
 * Decoded sample data stays inside the loaded bank after a render (about 30 MB per instrument used) and the synthesizer's own budget only
 * forgets samples, it does not free them. After each render the engine therefore releases ALL decoded samples whenever the total exceeds
 * this budget (they decode again on demand, a few hundred milliseconds); this keeps memory bounded on 8 GB and 4 GB machines.
 */
/** Hosts recycle the engine (terminate the worker, load again) after this many renders to cap the library's per-synth memory. */
export const RECYCLE_AFTER_RENDERS = 6;
export const DECODED_KEEP_BYTES = 128 * 1024 * 1024;

/**
 * A persistent real-time synthesizer for live keyboard monitoring. It uses the SAME bank object (no second copy of the samples), the same
 * channel setup, master gain and limiter as offline rendering, so a key played live sounds like the same note in playback and in an exported video.
 */
export class LiveSynth {
  private synth: SpessaSynthProcessor | null;
  private extra: string[] = [];
  private fx: EffectChain | null = null;
  private rate: number;
  /** Live keys go through the same mixer chain as playback and export. */
  setEffects(s: EffectSettings | undefined): void { const c = new EffectChain(s, this.rate); this.fx = c.active ? c : null; }
  constructor(bank: BasicSoundBank, sampleRate: number, channels: ChannelSetup[], extra: { id: string; bank: BasicSoundBank; offset: number }[] = []) {
    this.rate = sampleRate;
    this.synth = new SpessaSynthProcessor(sampleRate, { eventsEnabled: false, effectsEnabled: true, decodedSampleBudget: DECODED_SAMPLE_BUDGET });
    this.synth.soundBankManager.addSoundBank(bank, 'live');
    for (const x of extra) { this.synth.soundBankManager.addSoundBank(x.bank, 'user-' + x.id, x.offset); this.extra.push('user-' + x.id); }
    while (this.synth.midiChannels.length < 16) this.synth.createMIDIChannel();
    // Coarse tuning changes only the pitch, not which sample is chosen (needed by the octave-shifted shadow channels below).
    this.synth.setSystemParameter('pitchBasedKeyShift', true);
    for (const c of channels) {
      this.setProgram(c.channel, c.bank, c.bankLsb ?? 0, c.program);
      if (c.volume !== undefined) { this.patch.get(c.channel)!.volume = c.volume; this.cc(c.channel, 7, c.volume); }
    }
    this.bank = bank;
  }
  private bank: BasicSoundBank;
  /** each channel's instrument, so the hidden shadow channels can copy it */
  private patch = new Map<number, { bank: number; lsb: number; program: number; volume?: number }>();
  /** shadow channels: (channel * 4 + octave slot) -> synthesizer channel */
  private shadows = new Map<number, number>();
  /** where each sounding key went: (channel * 128 + key) -> [synthesizer channel, key played] */
  private sounding = new Map<number, [number, number]>();
  setProgram(channel: number, bank: number, lsb: number, program: number): void {
    const p = this.patch.get(channel); this.patch.set(channel, { ...p, bank, lsb, program });
    this.applyPatch(channel, channel);
    for (const [slot, to] of this.shadows) if (slot >> 3 === channel) this.applyPatch(to, channel);
  }
  private applyPatch(to: number, channel: number): void {
    const s = this.synth!, p = this.patch.get(channel); type C = Parameters<typeof s.controllerChange>[1];
    if (!p) return;
    s.controllerChange(to, 0 as C, p.bank); s.controllerChange(to, 32 as C, p.lsb); s.programChange(to, p.program);
    if (to !== channel && p.volume !== undefined) s.controllerChange(to, 7 as C, p.volume);
  }
  /**
   * A bank has samples only for part of the 128 keys (MuseScore_General's piano: 12-108), so other keys (a higher keyboard octave,
   * transpose) would be silent. Such a key is played one to three octaves nearer the middle on a hidden channel (16 and up) that has the
   * same instrument and is tuned back by the same number of octaves, so it sounds at its true pitch.
   */
  private shadowOf(channel: number, octaves: number): number {
    const slot = channel * 8 + octaves + 3;
    const known = this.shadows.get(slot); if (known !== undefined) return known;
    const s = this.synth!; type C = Parameters<typeof s.controllerChange>[1];
    const to = SHADOW_FIRST + slot;
    while (s.midiChannels.length <= to) s.createMIDIChannel();
    this.shadows.set(slot, to);
    this.applyPatch(to, channel);
    // RPN 2, coarse tuning: data value 64 = no shift
    for (const [c, v] of [[101, 0], [100, 2], [6, 64 + 12 * octaves], [38, 0], [101, 127], [100, 127]] as const) s.controllerChange(to, c as C, v);
    s.controllerChange(to, 64 as C, s.midiChannels[channel]!.midiControllers[64]! >> 7); // current pedal
    return to;
  }
  /** true when the last note-on of `key` on synthesizer channel `ch` started at least one voice (the bank has a sample for it) */
  private started(ch: number, key: number): boolean {
    const s = this.synth as unknown as { voices: { isActive: boolean; channel: number; midiNote: number; startTime: number }[]; currentTime: number };
    for (const v of s.voices) if (v.isActive && v.channel === ch && v.midiNote === key && v.startTime === s.currentTime) return true;
    return false;
  }
  private cap = 256;
  private get core(): { voices: Voice[]; currentTime: number } { return this.synth as unknown as { voices: Voice[]; currentTime: number }; }
  /** Starts a short fade-out of one voice (FADE_TC), instead of letting it be cut off mid-wave. */
  private fade(v: Voice): void { v.overrideReleaseVolEnv = FADE_TC; v.isInRelease = false; v.releaseVoice(this.core.currentTime, 0); }
  /**
   * Called before a key starts. When every voice is busy the synthesizer reuses the oldest one at once, which cuts that sound off
   * mid-wave (a click; with the pedal down and fast chords this happened on almost every note). Instead, a key struck again fades its
   * previous sound (as a piano's hammer damps the string), and the oldest sounds fade out early enough that VOICE_HEADROOM voices stay free.
   */
  private makeRoom(ch: number, key: number): void {
    const vs = this.core.voices, cap = Math.min(this.cap, vs.length);
    let busy = 0;
    for (let i = 0; i < cap; i++) {
      const v = vs[i]!; if (!v.isActive || v.overrideReleaseVolEnv === FADE_TC) continue;
      if (v.channel === ch && v.midiNote === key) { this.fade(v); continue; }
      busy++;
    }
    for (let excess = busy - (cap - VOICE_HEADROOM); excess > 0; excess--) {
      let oldest: Voice | null = null;
      for (let i = 0; i < cap; i++) { const v = vs[i]!; if (v.isActive && v.overrideReleaseVolEnv !== FADE_TC && (!oldest || v.startTime < oldest.startTime)) oldest = v; }
      if (!oldest) return;
      this.fade(oldest);
    }
  }
  noteOn(ch: number, pitch: number, vel: number): void {
    const k = ch * 128 + pitch;
    this.sounding.delete(k);
    if (vel > 0) this.makeRoom(ch, pitch);
    this.synth!.noteOn(ch, pitch, vel);
    if (ch === 9 || ch >= 16 || this.started(ch, pitch)) return;
    const dir = pitch >= 64 ? 1 : -1; // silent key: try one, two, three octaves towards the middle
    for (let n = 1; n <= 3; n++) {
      const key = pitch - 12 * n * dir; if (key < 0 || key > 127) return;
      const to = this.shadowOf(ch, n * dir);
      this.synth!.noteOn(to, key, vel);
      if (this.started(to, key)) { this.sounding.set(k, [to, key]); return; }
    }
  }
  noteOff(ch: number, pitch: number): void {
    const k = ch * 128 + pitch, s = this.sounding.get(k);
    if (s) { this.synth!.noteOff(s[0], s[1]); this.sounding.delete(k); } else this.synth!.noteOff(ch, pitch);
  }
  /** a channel and its shadows */
  private targets(ch: number): number[] {
    const out = [ch];
    if (ch < 16) for (const [slot, to] of this.shadows) if (slot >> 3 === ch) out.push(to);
    return out;
  }
  cc(ch: number, controller: number, value: number): void {
    // tuning/parameter messages and bank select stay on the channel itself (the shadows keep their own tuning)
    const own = controller === 0 || controller === 32 || controller === 6 || controller === 38 || (controller >= 96 && controller <= 101);
    for (const c of own ? [ch] : this.targets(ch)) this.synth!.controllerChange(c, controller as Parameters<SpessaSynthProcessor['controllerChange']>[1], value);
    if (controller === 120 || controller === 123) for (const k of [...this.sounding.keys()]) if (k >> 7 === ch) this.sounding.delete(k);
  }
  bend(ch: number, value: number): void { for (const c of this.targets(ch)) this.synth!.pitchWheel(c, value); }
  channelPressure(ch: number, v: number): void { for (const c of this.targets(ch)) this.synth!.channelPressure(c, v); }
  /** Renders up to 128 frames into l and r (same gain and limiter as offline). */
  block(l: Float32Array, r: Float32Array, n: number): void {
    l.fill(0, 0, n); r.fill(0, 0, n);
    this.synth!.process(l, r, 0, n);
    if (this.fx) { for (let i = 0; i < n; i++) { l[i] = l[i]! * MASTER_GAIN; r[i] = r[i]! * MASTER_GAIN; } this.fx.process(l, r, n); for (let i = 0; i < n; i++) { l[i] = softLimit(l[i]!); r[i] = softLimit(r[i]!); } return; }
    for (let i = 0; i < n; i++) { l[i] = softLimit(l[i]! * MASTER_GAIN); r[i] = softLimit(r[i]! * MASTER_GAIN); }
  }
  /** Limits how many voices sound at once (the oldest and quietest give way), to bound the work done per audio block. */
  limitVoices(cap: number): void { this.cap = cap; this.synth!.setSystemParameter('voiceCap', cap); }
  /**
   * Sounds one key silently so its samples are unpacked before the first real press (unpacking on demand delays that note by a tenth of a
   * second or more). Use on a throwaway synthesizer: the unpacked samples stay in the shared bank.
   */
  warm(channel: number, pitch: number, velocity: number): void {
    this.noteOn(channel, pitch, velocity);
    this.synth!.process(new Float32Array(128), new Float32Array(128), 0, 128);
    this.cc(channel, 120, 0); // all sound off
  }
  dispose(): void {
    if (!this.synth) return;
    try { this.synth.soundBankManager.deleteSoundBank('live', false); } catch { /* already detached */ }
    for (const id of this.extra) { try { this.synth.soundBankManager.deleteSoundBank(id, false); } catch { /* already detached */ } }
    this.synth.destroy(); this.synth = null;
  }
}

/**
 * A synthesizer that plays a composition while it is being edited. It renders block by block just ahead of the speakers, so a change of notes,
 * instruments, tuning, tempo or position is heard at once and nothing has to be rendered in advance. Output has the master gain applied but no
 * effects and no limiter (the playback mixer applies both). `spec.events` must be in time order, as buildRenderSpec produces them.
 */
export class StreamSynth {
  private synth: SpessaSynthProcessor;
  private attached = new Set<string>();
  private spec: RenderSpec = { sampleRate: 48000, channels: [], totalSamples: 0, events: [] };
  private index = 0;
  /** notes currently held down: channel * 128 + pitch -> count */
  private held = new Map<number, number>();
  position = 0;
  constructor(private readonly main: BasicSoundBank, readonly sampleRate: number, private readonly extra: () => { id: string; bank: BasicSoundBank; offset: number }[]) {
    this.synth = new SpessaSynthProcessor(sampleRate, { eventsEnabled: false, effectsEnabled: true, decodedSampleBudget: DECODED_SAMPLE_BUDGET });
    this.synth.soundBankManager.addSoundBank(main, 'main');
  }
  private cc(channel: number, controller: number, value: number): void { this.synth.controllerChange(channel, controller as Parameters<SpessaSynthProcessor['controllerChange']>[1], value); }
  private program(channel: number, bank: number, lsb: number, program: number): void { this.cc(channel, 0, bank); this.cc(channel, 32, lsb); this.synth.programChange(channel, program); }
  private on(ch: number, pitch: number, velocity: number): void { this.synth.noteOn(ch, pitch, velocity); const k = ch * 128 + pitch; this.held.set(k, (this.held.get(k) ?? 0) + 1); }
  private off(ch: number, pitch: number): void { this.synth.noteOff(ch, pitch); const k = ch * 128 + pitch, n = (this.held.get(k) ?? 0) - 1; if (n > 0) this.held.set(k, n); else this.held.delete(k); }
  private apply(e: PerfEvent): void {
    const s = this.synth;
    switch (e.kind) {
      case 'noteOn': this.on(e.channel, e.pitch, e.velocity); break;
      case 'noteOff': this.off(e.channel, e.pitch); break;
      case 'cc': this.cc(e.channel, e.controller, e.value); break;
      case 'program': this.program(e.channel, e.bank, e.bankLsb, e.program); break;
      case 'bend': s.pitchWheel(e.channel, e.value); break;
      case 'channelPressure': s.channelPressure(e.channel, e.value); break;
      case 'polyPressure': s.polyPressure(e.channel, e.pitch, e.value); break;
    }
  }
  /** Takes a new composition and continues at `position`. `reset` (start and seek) silences everything first; without it held notes ring on. */
  load(spec: RenderSpec, position: number, reset: boolean): void {
    for (const u of this.extra()) if (!this.attached.has(u.id)) { this.synth.soundBankManager.addSoundBank(u.bank, 'user-' + u.id, u.offset); this.attached.add(u.id); }
    const channels = Math.max(16, ...spec.channels.map(c => c.channel + 1), ...spec.events.map(e => e.channel + 1));
    while (this.synth.midiChannels.length < channels) this.synth.createMIDIChannel();
    if (reset) { for (let ch = 0; ch < this.synth.midiChannels.length; ch++) { this.cc(ch, 64, 0); this.cc(ch, 120, 0); } this.held.clear(); }
    this.spec = spec; this.position = Math.max(0, Math.round(position));
    for (const c of spec.channels) {
      this.program(c.channel, c.bank, c.bankLsb ?? 0, c.program); if (c.volume !== undefined) this.cc(c.channel, 7, c.volume);
      for (const [n, v] of [[101, 0], [100, 1], [6, 64], [38, 0], [101, 127], [100, 127]] as const) this.cc(c.channel, n, v); // standard tuning; the spec's own tuning follows
    }
    // Catch up: the state of every controller before this point, and which notes are down here.
    const down = new Map<number, { velocity: number; sample: number; n: number }>(), pedal = new Map<number, number>();
    let i = 0;
    for (; i < spec.events.length && spec.events[i]!.sample < this.position; i++) {
      const e = spec.events[i]!;
      if (e.kind === 'noteOn') { const k = e.channel * 128 + e.pitch; down.set(k, { velocity: e.velocity, sample: e.sample, n: (down.get(k)?.n ?? 0) + 1 }); }
      else if (e.kind === 'noteOff') { const k = e.channel * 128 + e.pitch, d = down.get(k); if (d && --d.n <= 0) down.delete(k); }
      else if (e.kind === 'cc' && e.controller === 64) pedal.set(e.channel, e.value);
      else this.apply(e);
    }
    this.index = i;
    for (const [k, n] of [...this.held]) for (let j = down.get(k)?.n ?? 0; j < n; j++) this.off(k >> 7, k & 127); // notes that were removed or moved
    for (const c of spec.channels) this.cc(c.channel, 64, pedal.get(c.channel) ?? 0);
    // Sound what should be down and is not: after a seek, or when an edit gave a held note a new pitch. Long-faded notes are not struck again.
    for (const [k, d] of down) if (!this.held.has(k) && this.position - d.sample < 4 * this.sampleRate) this.on(k >> 7, k & 127, d.velocity);
  }
  /** The next `l.length` frames. */
  render(l: Float32Array, r: Float32Array): void {
    const total = l.length, events = this.spec.events;
    l.fill(0); r.fill(0);
    for (let done = 0; done < total;) {
      while (this.index < events.length && events[this.index]!.sample <= this.position) this.apply(events[this.index++]!);
      const next = this.index < events.length ? events[this.index]!.sample - this.position : total;
      const n = Math.max(1, Math.min(128, next, total - done));
      this.synth.process(l, r, done, n);
      done += n; this.position += n;
    }
    for (let i = 0; i < total; i++) { l[i] = l[i]! * MASTER_GAIN; r[i] = r[i]! * MASTER_GAIN; }
  }
  silence(): void { for (let ch = 0; ch < this.synth.midiChannels.length; ch++) { this.cc(ch, 64, 0); this.cc(ch, 120, 0); } this.held.clear(); }
  dispose(): void {
    try { this.synth.soundBankManager.deleteSoundBank('main', false); } catch { /* already detached */ }
    for (const id of this.attached) { try { this.synth.soundBankManager.deleteSoundBank('user-' + id, false); } catch { /* already detached */ } }
    this.synth.destroy();
  }
}

export class SoundfontEngine {
  private releases = 0;
  /** A real-time synthesizer on the shared bank (see LiveSynth). */
  createLive(sampleRate: number, channels: ChannelSetup[]): LiveSynth { return new LiveSynth(this.bank, sampleRate, channels, this.userList()); }
  /** A synthesizer for playing a composition while it is edited (see StreamSynth). */
  createStream(sampleRate: number): StreamSynth { return new StreamSynth(this.bank, sampleRate, () => this.userList()); }

  // ---- imported banks (desktop): kept parsed here, attached next to the built-in bank with a bank-number offset
  private user = new Map<string, { bank: BasicSoundBank; offset: number }>();
  private userList(): { id: string; bank: BasicSoundBank; offset: number }[] { return [...this.user].map(([id, v]) => ({ id, ...v })); }
  hasUserBank(id: string): boolean { return this.user.has(id); }
  /** Parses and keeps an imported bank. Throws an Error with a readable message if the file is not usable. */
  addUserBank(id: string, bytes: ArrayBuffer, offset: number): void { this.user.set(id, { bank: SoundBankLoader.fromArrayBuffer(bytes), offset }); }
  removeUserBank(id: string): void { this.user.delete(id); }

  // ---- unpacking samples away from the audio thread (live monitoring)
  private bankById(id: string): BasicSoundBank | undefined { return id === MAIN_BANK ? this.bank : this.user.get(id)?.bank; }
  /**
   * Every sample the given channels' instruments use, as (bank id, index into that bank's samples). A channel's bank number selects an
   * imported or bundled bank when it is at or above that bank's offset and the bank has the preset; otherwise the built-in bank.
   */
  liveSamples(channels: ChannelSetup[]): { bank: string; index: number }[] {
    const out: { bank: string; index: number }[] = [], seen = new Set<string>();
    const add = (id: string, bank: BasicSoundBank, msb: number, lsb: number, program: number): boolean => {
      const p = bank.presets.find(x => !x.isGMGSDrum && x.bankMSB === msb && x.bankLSB === lsb && x.program === program)
        ?? bank.presets.find(x => !x.isGMGSDrum && x.bankMSB === msb && x.program === program);
      if (!p) return false;
      for (const z of p.zones) for (const iz of z.instrument.zones) {
        for (const s of [iz.sample, iz.sample.linkedSample]) {
          const i = s ? bank.samples.indexOf(s) : -1, k = `${id}:${i}`;
          if (i >= 0 && !seen.has(k)) { seen.add(k); out.push({ bank: id, index: i }); }
        }
      }
      return true;
    };
    for (const c of channels) {
      if (c.channel === 9) continue;
      const users = [...this.user].filter(([, u]) => u.offset <= c.bank).sort((a, b) => b[1].offset - a[1].offset);
      if (users.some(([id, u]) => add(id, u.bank, c.bank - u.offset, c.bankLsb ?? 0, c.program))) continue;
      if (!add(MAIN_BANK, this.bank, c.bank, c.bankLsb ?? 0, c.program)) add(MAIN_BANK, this.bank, 0, 0, c.program); // the synthesizer falls back to bank 0 too
    }
    return out;
  }
  /** Unpacks one sample and returns a copy of its audio (the bank here keeps nothing, so memory stays flat). */
  decodeSample(bankId: string, index: number): DecodedSample | null {
    const s = this.bankById(bankId)?.samples[index]; if (!s) return null;
    const data = s.getAudioData().slice();
    s.releaseDecoded();
    return { bank: bankId, index, data, rate: s.sampleRate };
  }
  /** Gives samples their unpacked audio, so playing them never unpacks on the audio thread. Cheap: no copy, no decoding. */
  installSamples(list: DecodedSample[]): void {
    for (const d of list) { const s = this.bankById(d.bank)?.samples[d.index]; if (s && s.sampleRate === d.rate) s.setAudioData(d.data, d.rate); }
  }
  /** Checks an imported file without keeping it: header, parse, and a preset list. Never throws. */
  static async inspect(bytes: ArrayBuffer): Promise<BankInspection> {
    const head = new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength));
    const bad = checkSoundFontHeader(head, bytes.byteLength);
    if (bad) return { ok: false, error: bad };
    try {
      await StbVorbis.ready;
      const bank = SoundBankLoader.fromArrayBuffer(bytes.slice(0));
      const presets = bank.presets.map(p => ({ bank: p.bankMSB, lsb: p.bankLSB, program: p.program, name: p.name, drum: p.isGMGSDrum }));
      const melodic = presets.filter(p => !p.drum);
      if (!melodic.length) return { ok: false, error: 'The bank contains no melodic instruments (only drum kits or nothing), so it cannot be used for playing notes.' };
      const selectable = melodic.filter(p => p.bank <= 7 && p.lsb === 0).length;
      if (!selectable) return { ok: false, error: 'None of the bank\'s instruments use a bank number Musica-Lab can address (supported: banks 0 to 7).' };
      // play-test: render a short middle C on (up to 40, evenly spread) selectable presets; a bank whose instruments all stay silent or throw is refused
      const pick = bank.presets.filter(p => !p.isGMGSDrum && p.bankMSB <= 7 && p.bankLSB === 0);
      const step = Math.max(1, Math.ceil(pick.length / 40)), tested = pick.filter((_, i) => i % step === 0);
      const eng = new SoundfontEngine(bank), silent: string[] = [];
      for (const p of tested) {
        try {
          const r = eng.render({ sampleRate: 22050, channels: [{ channel: 0, bank: p.bankMSB, bankLsb: 0, program: p.program }], totalSamples: 7000, events: [{ sample: 0, kind: 'noteOn', channel: 0, pitch: 60, velocity: 100 }] });
          if (!r || r.peak < 0.0005) silent.push(p.name);
        } catch { silent.push(p.name); }
      }
      if (tested.length && silent.length === tested.length) return { ok: false, error: 'None of the checked instruments produced any sound. The bank is probably damaged or uses features that cannot be played.' };
      return { ok: true, presets, melodic: melodic.length, drumKits: presets.length - melodic.length, selectable, format: 'SoundFont', silent, checked: tested.length };
    } catch (e) { return { ok: false, error: `The file is damaged or not a supported SoundFont: ${e instanceof Error ? e.message : String(e)}` }; }
  }
  private constructor(private readonly bank: BasicSoundBank) {}
  /** how many times decoded samples were released to stay inside the memory budget (diagnostics) */
  get decodedReleases(): number { return this.releases; }
  /** Bytes of decoded sample data currently held (4 bytes per sample point). */
  get decodedBytes(): number { let t = 0; for (const smp of this.bank.samples) if (smp.isDecoded) t += smp.sampleLength * 4; return t; }
  /** Releases decoded samples if more than DECODED_KEEP_BYTES are held. */
  trimMemory(): boolean {
    if (this.decodedBytes <= DECODED_KEEP_BYTES) return false;
    for (const smp of this.bank.samples) smp.releaseDecoded();
    this.releases++; return true;
  }
  /** The compressed (SF3/Ogg Vorbis) sample decoder starts asynchronously, so loading is async too. */
  static async fromBytes(sf: ArrayBuffer): Promise<SoundfontEngine> { await StbVorbis.ready; return new SoundfontEngine(SoundBankLoader.fromArrayBuffer(sf)); }
  get presetCount(): number { return this.bank.presets.length; }
  presets(): { bank: number; lsb: number; program: number; name: string; drum: boolean }[] {
    return this.bank.presets.map(p => ({ bank: p.bankMSB, lsb: p.bankLSB, program: p.program, name: p.name, drum: p.isGMGSDrum }));
  }

  /**
   * Offline render. `onProgress(0..1)` is called about every second of audio; `shouldCancel()` aborts (returns null).
   * If the mix would exceed full scale it is scaled down as a whole (deterministic: same composition, same gain).
   */
  private rendersDone = 0;
  /**
   * Renders done by this engine. Each render uses a FRESH synthesizer (a reused one is not bit-identical to a fresh one: modulation
   * state of the effects carries over), and the library keeps about 7 MB per synthesizer alive even after destroy(). Hosts therefore
   * recycle the whole engine (the web app: its worker) every RECYCLE_AFTER_RENDERS renders; Node tests simply do not care.
   */
  get renders(): number { return this.rendersDone; }
  dispose(): void { /* synthesizers are created and destroyed per render; nothing is held here */ }

  /** Runs the synthesizer over the spec in 128-sample blocks (sample-accurate events) and hands each finished block, with master gain and limiter applied, to `sink`. Returns false if cancelled. */
  private run(spec: RenderSpec, sink: (l: Float32Array, r: Float32Array, pos: number, n: number) => void, onProgress?: (f: number) => void, shouldCancel?: () => boolean): boolean {
    const { sampleRate, totalSamples } = spec;
    const synth = new SpessaSynthProcessor(sampleRate, { eventsEnabled: false, effectsEnabled: true, decodedSampleBudget: DECODED_SAMPLE_BUDGET });
    try {
      synth.soundBankManager.addSoundBank(this.bank, 'main');
      for (const u of this.userList()) synth.soundBankManager.addSoundBank(u.bank, 'user-' + u.id, u.offset);
      const apply = (e: PerfEvent) => {
        switch (e.kind) {
          case 'noteOn': synth.noteOn(e.channel, e.pitch, e.velocity); break;
          case 'noteOff': synth.noteOff(e.channel, e.pitch); break;
          case 'cc': synth.controllerChange(e.channel, e.controller as Parameters<typeof synth.controllerChange>[1], e.value); break;
          case 'program': synth.controllerChange(e.channel, 0 as Parameters<typeof synth.controllerChange>[1], e.bank); synth.controllerChange(e.channel, 32 as Parameters<typeof synth.controllerChange>[1], e.bankLsb); synth.programChange(e.channel, e.program); break;
          case 'bend': synth.pitchWheel(e.channel, e.value); break;
          case 'channelPressure': synth.channelPressure(e.channel, e.value); break;
          case 'polyPressure': synth.polyPressure(e.channel, e.pitch, e.value); break;
        }
      };
      const channelsNeeded = Math.max(16, ...spec.channels.map(c => c.channel + 1), ...spec.events.map(e => e.channel + 1));
      while (synth.midiChannels.length < channelsNeeded) synth.createMIDIChannel();
      for (const c of spec.channels) { apply({ sample: 0, kind: 'program', channel: c.channel, bank: c.bank, bankLsb: c.bankLsb ?? 0, program: c.program }); if (c.volume !== undefined) apply({ sample: 0, kind: 'cc', channel: c.channel, controller: 7, value: c.volume }); }

      const CHUNK = 128; // the synthesizer renders at most 128 samples per call
      const l = new Float32Array(CHUNK), r = new Float32Array(CHUNK);
      let pos = 0, ei = 0, nextReport = sampleRate;
      const fx = new EffectChain(spec.effects, sampleRate); // fresh per render: repeated renders stay bit-identical
      // The pitch shifter delays its output by `lat` samples: render that much longer and drop the first `lat` output samples, so the
      // finished audio starts exactly with the notes (no extra delay between a visible attack and the sound). lat = 0 otherwise.
      const lat = fx.active ? fx.latency : 0, end = totalSamples + lat;
      while (pos < end) {
        while (ei < spec.events.length && spec.events[ei]!.sample <= pos) apply(spec.events[ei++]!);
        const nextEvent = ei < spec.events.length ? Math.min(spec.events[ei]!.sample, end) : end;
        const n = Math.max(1, Math.min(CHUNK, nextEvent - pos));
        l.fill(0, 0, n); r.fill(0, 0, n);
        synth.process(l, r, 0, n);
        if (fx.active) {
          for (let i = 0; i < n; i++) { l[i] = l[i]! * MASTER_GAIN; r[i] = r[i]! * MASTER_GAIN; } fx.process(l, r, n); for (let i = 0; i < n; i++) { l[i] = softLimit(l[i]!); r[i] = softLimit(r[i]!); }
          const skip = Math.max(0, lat - pos), out = pos + skip - lat, m = Math.min(n - skip, totalSamples - out);
          if (m > 0) { if (skip) { l.copyWithin(0, skip, skip + m); r.copyWithin(0, skip, skip + m); } sink(l, r, out, m); }
          pos += n; if (pos >= nextReport) { nextReport += sampleRate; onProgress?.(Math.min(1, pos / totalSamples)); if (shouldCancel?.()) return false; } continue;
        }
        // Level: the raw synth output is quiet (about -20 dBFS for a few notes), so a FIXED master gain is applied, followed by a local soft limiter
        // that only acts on peaks above 0.8. Nothing depends on the rest of the piece: a note sounds the same wherever it is, in playback and export.
        for (let i = 0; i < n; i++) { l[i] = softLimit(l[i]! * MASTER_GAIN); r[i] = softLimit(r[i]! * MASTER_GAIN); }
        sink(l, r, pos, n);
        pos += n;
        if (pos >= nextReport) { nextReport += sampleRate; onProgress?.(pos / totalSamples); if (shouldCancel?.()) return false; }
      }
      onProgress?.(1);
      return true;
    } finally {
      // Detach the shared bank FIRST: destroy() also destroys every bank still attached to the synth, which would silence later renders.
      try { synth.soundBankManager.deleteSoundBank('main', false); } catch { /* already detached */ }
      for (const u of this.userList()) { try { synth.soundBankManager.deleteSoundBank('user-' + u.id, false); } catch { /* already detached */ } }
      synth.destroy();
      this.rendersDone++;
      this.trimMemory();
    }
  }

  /** Offline render to float arrays (live playback needs floats). `onProgress(0..1)` about once per second of audio; `shouldCancel()` aborts (returns null). */
  render(spec: RenderSpec, onProgress?: (f: number) => void, shouldCancel?: () => boolean): RenderResult | null {
    const left = new Float32Array(spec.totalSamples), right = new Float32Array(spec.totalSamples);
    let peak = 0;
    const ok = this.run(spec, (l, r, pos, n) => { left.set(l.subarray(0, n), pos); right.set(r.subarray(0, n), pos); for (let i = 0; i < n; i++) { const a = Math.abs(l[i]!), b = Math.abs(r[i]!); if (a > peak) peak = a; if (b > peak) peak = b; } }, onProgress, shouldCancel);
    return ok ? { left, right, sampleRate: spec.sampleRate, peak, scaled: peak > LIMIT_KNEE } : null;
  }

  /**
   * Offline render straight to interleaved 16-bit stereo PCM (what the video's WAV contains). Same samples as render() followed by the WAV encoder,
   * but only 4 bytes per frame are kept instead of 8 (plus no second copy): a 20-minute piece needs 230 MB instead of 700 MB.
   */
  renderPcm16(spec: RenderSpec, onProgress?: (f: number) => void, shouldCancel?: () => boolean): { pcm: Int16Array; sampleRate: number; peak: number } | null {
    const pcm = new Int16Array(spec.totalSamples * 2);
    let peak = 0;
    const q = (x: number) => Math.max(-32768, Math.min(32767, Math.round(x * 32767)));
    const ok = this.run(spec, (l, r, pos, n) => { for (let i = 0; i < n; i++) { pcm[(pos + i) * 2] = q(l[i]!); pcm[(pos + i) * 2 + 1] = q(r[i]!); const a = Math.abs(l[i]!), b = Math.abs(r[i]!); if (a > peak) peak = a; if (b > peak) peak = b; } }, onProgress, shouldCancel);
    return ok ? { pcm, sampleRate: spec.sampleRate, peak } : null;
  }
}
