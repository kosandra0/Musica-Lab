// Imported file by file, not from the package index: the audio thread lacks browser functions (such as TextEncoder) that other parts use.
import { SoundfontEngine, type ChannelSetup, type DecodedSample, type LiveSynth } from '../../../../packages/instruments/src/engine';
import { normalizeEffects } from '../../../../packages/instruments/src/effects';

export interface LiveEvent { k: 'on' | 'off' | 'cc' | 'bend' | 'pressure' | 'program'; ch: number; a?: number; b?: number; bank?: number; lsb?: number }
export type LiveMsg =
  /** `bank` is sent with the first start only; `extra` are the other banks not sent before, `keep` all the other banks still wanted */
  | { type: 'start'; bank?: ArrayBuffer; extra: { id: string; offset: number; bytes: ArrayBuffer }[]; keep: string[]; channels: ChannelSetup[]; effects?: unknown }
  | { type: 'event'; ev: LiveEvent }
  /** samples unpacked by a background worker (see liveDecode.worker.ts) */
  | { type: 'samples'; list: DecodedSample[] }
  | { type: 'stop' };
export interface LiveDiagnostics { voices: number; cap: number; stolen: number; remapped: number; unplayable: number; warming: number; ready: boolean }
export type LiveReply = { type: 'ready' } | { type: 'error'; message: string };
/**
 * Most voices sounding at once while playing live (a piano key uses up to 4). With samples unpacked off the audio thread, 128 voices took
 * about 0.25 ms per 2.67 ms block on the owner's Pentium G3240 (Node, 2026-12-02); the oldest sounds fade out early to keep 32 free.
 */
export const LIVE_VOICES = 128;

/**
 * The live synthesizer, running on the audio thread itself: a key is sounded in the very next audio block, with no sound queued between
 * the synthesizer and the speakers. (It is a separate class from the audio worklet so that it can be tested outside a browser.)
 */
export class LiveCore {
  private engine: SoundfontEngine | null = null;
  private synth: LiveSynth | null = null;
  private warmer: LiveSynth | null = null;
  private jobs: (readonly [channel: number, pitch: number, velocity: number])[] = [];
  private banks = new Set<string>();
  private held = new Set<number>();
  private quiet = 0; private calls = 0;
  private queue: Promise<void> = Promise.resolve();
  constructor(private readonly sampleRate: number, private readonly post: (m: LiveReply) => void) {}
  /** samples still to be unpacked in the background */
  get warming(): number { return this.jobs.length; }
  /** Live engine counters for the diagnostics panel (sent with the level meter, about every 43 ms). */
  diagnostics(): LiveDiagnostics { return { ...(this.synth?.diagnostics() ?? { voices: 0, cap: LIVE_VOICES, stolen: 0, remapped: 0, unplayable: 0 }), warming: this.jobs.length, ready: !!this.synth }; }

  handle(m: LiveMsg): Promise<void> {
    if (m.type === 'event') { this.event(m.ev); return this.queue; }
    if (m.type === 'samples') {
      this.engine?.installSamples(m.list);
      // The background worker unpacks every sample of the instruments, so the audio thread stops unpacking samples itself while the
      // keyboard is idle: one such unpack takes up to a tenth of a second, which cut out notes still ringing under the pedal.
      if (this.warmer) { this.warmer.dispose(); this.warmer = null; this.jobs = []; }
      return this.queue;
    }
    this.queue = this.queue.then(async () => {
      this.release();
      if (m.type === 'stop') return;
      try { await this.start(m); this.post({ type: 'ready' }); }
      catch (e) { this.release(); this.post({ type: 'error', message: e instanceof Error ? e.message : String(e) }); }
    });
    return this.queue;
  }
  private async start(m: Extract<LiveMsg, { type: 'start' }>): Promise<void> {
    if (m.bank) { this.engine = await SoundfontEngine.fromBytes(m.bank); this.banks.clear(); }
    const engine = this.engine;
    if (!engine) throw new Error('The instrument bank is not loaded.');
    for (const id of [...this.banks]) if (!m.keep.includes(id)) { engine.removeUserBank(id); this.banks.delete(id); }
    for (const b of m.extra) { engine.addUserBank(b.id, b.bytes, b.offset); this.banks.add(b.id); }
    const synth = engine.createLive(this.sampleRate, m.channels);
    synth.setEffects(normalizeEffects(m.effects)); // the same mixer chain as playback and export
    synth.limitVoices(LIVE_VOICES);
    this.synth = synth;
    this.warmer = engine.createLive(this.sampleRate, m.channels);
    // Samples to unpack before they are first needed: middle keys and normal playing strength first.
    const heard = [...new Map(m.channels.filter(c => c.channel !== 9).map(c => [`${c.bank}:${c.bankLsb ?? 0}:${c.program}`, c.channel])).values()];
    const pitches = Array.from({ length: 88 }, (_, i) => 21 + i).sort((a, b) => Math.abs(a - 64) - Math.abs(b - 64));
    const jobs = (keys: number[], velocities: number[]) => velocities.flatMap(v => keys.flatMap(p => heard.map(ch => [ch, p, v] as const)));
    // The three middle octaves are unpacked before the piano reports ready (about a second); the rest follows while the keyboard is idle.
    for (const job of jobs(pitches.slice(0, 37), [72, 96])) this.warmer.warm(...job);
    this.jobs = [...jobs(pitches.slice(37), [72, 96]), ...jobs(pitches, [48, 120, 24])];
  }
  private release(): void { this.synth?.dispose(); this.warmer?.dispose(); this.synth = this.warmer = null; this.jobs = []; this.held.clear(); }
  private event(e: LiveEvent): void {
    const s = this.synth; if (!s) return;
    this.quiet = 0;
    if (e.k === 'on') { s.noteOn(e.ch, e.a!, e.b!); this.held.add(e.ch * 128 + e.a!); }
    else if (e.k === 'off') { s.noteOff(e.ch, e.a!); this.held.delete(e.ch * 128 + e.a!); }
    else if (e.k === 'cc') { s.cc(e.ch, e.a!, e.b!); if (e.a === 123 || e.a === 120) this.held.clear(); }
    else if (e.k === 'bend') s.bend(e.ch, e.a!);
    else if (e.k === 'pressure') s.channelPressure(e.ch, e.a!);
    else s.setProgram(e.ch, e.bank ?? 0, e.lsb ?? 0, e.a!);
  }
  /** One audio block (at most 128 frames). */
  render(l: Float32Array, r: Float32Array): void {
    if (!this.synth) return;
    this.synth.block(l, r, l.length);
    this.quiet += l.length;
    // Unpacking can take longer than one block, so it only happens while no key is held and none was touched for a second.
    if (this.warmer && this.held.size === 0 && this.quiet > this.sampleRate && ++this.calls % 4 === 0) {
      const job = this.jobs.shift();
      if (job) this.warmer.warm(...job); else { this.warmer.dispose(); this.warmer = null; }
    }
  }
}
