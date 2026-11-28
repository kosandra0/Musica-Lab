import type { EffectSettings, RenderSpec } from '@musica-lab/instruments';
import { instrumentHost } from '../instruments/host';
import workletUrl from './player.worklet.ts?worker&url';

export interface PlayerEvents { started: () => void; ended: () => void; restart: () => void; failed: (message: string) => void }

/**
 * Main-thread side of live playback: the instrument worker synthesizes, an audio worklet mixes and plays. Positions are seconds of the
 * composition as given (so already at the chosen speed). Nothing is rendered in advance.
 */
export class StreamPlayer {
  private node: AudioWorkletNode | null = null;
  private setup: Promise<void> | null = null;
  private fx: EffectSettings | null = null;
  private gen = 0;
  private events: PlayerEvents | null = null;
  private rate = 48000;
  private endSample = 0;
  /** last position reported by the worklet (samples) and the audio-clock time of that report */
  private at = 0;
  private reportedAt = 0;
  private running = false;
  constructor(private readonly context: () => AudioContext, private readonly output: () => AudioNode) {}

  private prepare(): Promise<void> {
    return (this.setup ??= (async () => {
      const ctx = this.context();
      await ctx.audioWorklet.addModule(workletUrl);
      this.node = new AudioWorkletNode(ctx, 'stream-player', { numberOfInputs: 0, outputChannelCount: [2] });
      this.node.port.onmessage = e => this.report(e.data as { gen: number; at: number; started: boolean });
      this.node.connect(this.output());
      if (this.fx) this.node.port.postMessage({ fx: this.fx });
    })().catch(e => { this.setup = null; throw e; }));
  }
  private report(d: { gen: number; at: number; started: boolean }): void {
    if (d.gen !== this.gen || !this.events || !d.started) return;
    this.at = d.at; this.reportedAt = this.context().currentTime;
    if (!this.running) { this.running = true; this.events.started(); }
    if (this.at >= this.endSample) { const done = this.events; this.events = null; done.ended(); }
  }
  setEffects(fx: EffectSettings): void { this.fx = fx; this.node?.port.postMessage({ fx }); }
  /** Starts (or restarts) at `from` seconds. `reset` false keeps held notes ringing, as for a change of speed. */
  play(spec: RenderSpec, from: number, reset: boolean, events: PlayerEvents): void {
    const gen = ++this.gen;
    this.events = events; this.running = false;
    this.rate = spec.sampleRate; this.endSample = spec.totalSamples; this.at = Math.max(0, Math.round(from * spec.sampleRate));
    const fail = (message: string) => { if (gen === this.gen && this.events) { this.events = null; events.failed(message); } };
    void this.context().resume();
    void this.prepare().then(() => {
      if (gen !== this.gen || !this.events) return;
      const channel = new MessageChannel();
      instrumentHost.streamFailed = fail;
      instrumentHost.onStreamReset = () => { if (this.events) this.events.restart(); };
      this.node!.port.postMessage({ port: channel.port1, gen, at: this.at }, [channel.port1]);
      instrumentHost.streamStart(spec, { position: this.at, gen, sampleRate: spec.sampleRate, reset }, channel.port2);
    }).catch(e => fail(e instanceof Error ? e.message : String(e)));
  }
  /** The composition was edited (same timeline): heard from the next fraction of a second. */
  update(spec: RenderSpec): void { if (!this.events) return; this.endSample = spec.totalSamples; instrumentHost.streamUpdate(spec); }
  /** seconds */
  time(): number {
    const smooth = this.running ? Math.min(0.05, Math.max(0, this.context().currentTime - this.reportedAt)) : 0;
    return this.at / this.rate + smooth;
  }
  stop(): void {
    if (!this.events && !this.running) return;
    this.gen++; this.events = null; this.running = false;
    this.node?.port.postMessage({ stop: true }); instrumentHost.streamStop();
  }
}
