import { findInstrument, AUTO_INSTRUMENT_ID, BASIC_VOICE_ID } from '@musica-lab/instruments';
import { instrumentHost } from './host';

/**
 * Live keyboard monitoring with the selected sampled instrument. The audio comes from a real-time synthesizer inside the instrument worker
 * (the same engine, bank, gain and limiter as playback and export; no second copy of the samples) and reaches the speakers through an
 * AudioWorklet, with the worker's MessagePort connected to it directly (no main-thread hop for audio).
 */
export class LiveMonitor {
  private node: AudioWorkletNode | null = null;
  private starting: Promise<void> | null = null;
  private ready = false;
  private sig = '';
  /** latest meter values from the worklet (for tests and diagnostics) */
  stats = { peak: 0, fill: 0, target: 0, lastPeakAt: 0 };
  private analyser: AnalyserNode | null = null;
  constructor(private readonly context: () => AudioContext, private readonly output?: () => AudioNode) {}
  get active(): boolean { return this.ready; }

  /** instruments: channel -> catalog id or 'auto'. Channel 9 is the drum channel and keeps the bank's drum kit. */
  private fx: unknown = null;
  async start(instrumentFor: (ch: number) => string, effects?: unknown): Promise<void> {
    this.fx = effects ?? null;
    const channels: { channel: number; bank: number; bankLsb: number; program: number; volume?: number }[] = [];
    for (let ch = 0; ch < 16; ch++) {
      if (ch === 9) { channels.push({ channel: 9, bank: 0, bankLsb: 0, program: 0 }); continue; }
      const id = instrumentFor(ch); const inst = id === AUTO_INSTRUMENT_ID || id === BASIC_VOICE_ID ? findInstrument('sf-0-0-0')! : findInstrument(id) ?? findInstrument('sf-0-0-0')!; // an unknown id is never played live (the caller only starts live for known ids); Grand Piano is just the placeholder program for channels nobody plays
      channels.push({ channel: ch, bank: inst.bank, bankLsb: inst.lsb, program: inst.program, ...(inst.volume !== undefined ? { volume: inst.volume } : {}) });
    }
    const sig = JSON.stringify([channels, this.fx]);
    if (this.ready && sig === this.sig) return;
    if (this.starting) { await this.starting; if (sig === this.sig) return; }
    this.starting = this.doStart(channels, sig).finally(() => { this.starting = null; });
    await this.starting;
  }
  private async doStart(channels: { channel: number; bank: number; bankLsb: number; program: number; volume?: number }[], sig: string): Promise<void> {
    const ctx = this.context(); void ctx.resume();
    if (!this.node) {
      await ctx.audioWorklet.addModule(new URL('live-worklet.js', document.baseURI).href);
      this.node = new AudioWorkletNode(ctx, 'live-ring', { numberOfInputs: 0, outputChannelCount: [2] });
      this.node.port.onmessage = e => { const d = e.data as { peak: number; fill: number; target: number }; this.stats = { peak: d.peak, fill: d.fill, target: d.target, lastPeakAt: d.peak > 0.001 ? performance.now() : this.stats.lastPeakAt }; };
      this.node.connect(this.output?.() ?? ctx.destination);
      this.analyser = ctx.createAnalyser(); this.analyser.fftSize = 2048; this.node.connect(this.analyser);
      instrumentHost.onReset = () => { this.ready = false; this.sig = ''; };
    }
    const ch = new MessageChannel();
    this.node.port.postMessage({ port: ch.port2 }, [ch.port2]);
    await new Promise<void>((resolve, reject) => {
      instrumentHost.liveReady = () => resolve(); instrumentHost.liveFailed = m => reject(new Error(m));
      instrumentHost.liveStart(ctx.sampleRate, channels, ch.port1, this.fx ?? undefined);
    });
    this.ready = true; this.sig = sig;
  }
  noteOn(ch: number, pitch: number, vel: number): void { if (this.ready) instrumentHost.liveEvent({ k: 'on', ch, a: pitch, b: vel }); }
  noteOff(ch: number, pitch: number): void { if (this.ready) instrumentHost.liveEvent({ k: 'off', ch, a: pitch }); }
  cc(ch: number, controller: number, value: number): void { if (this.ready) instrumentHost.liveEvent({ k: 'cc', ch, a: controller, b: value }); }
  bend(ch: number, value: number): void { if (this.ready) instrumentHost.liveEvent({ k: 'bend', ch, a: value }); }
  pressure(ch: number, value: number): void { if (this.ready) instrumentHost.liveEvent({ k: 'pressure', ch, a: value }); }
  program(ch: number, program: number): void { if (this.ready) instrumentHost.liveEvent({ k: 'program', ch, a: program, bank: 0, lsb: 0 }); }
  /** spectral centroid (Hz) and peak of what is being output now: used to check that different instruments really sound different live */
  spectrum(): { centroidHz: number; peak: number } {
    if (!this.analyser) return { centroidHz: 0, peak: 0 };
    const f = new Float32Array(this.analyser.frequencyBinCount); this.analyser.getFloatFrequencyData(f);
    const sr = this.context().sampleRate; let num = 0, den = 0; for (let i = 1; i < f.length; i++) { const m = 10 ** (f[i]! / 20); num += m * (i * sr / this.analyser.fftSize); den += m; }
    return { centroidHz: den > 0 ? num / den : 0, peak: this.stats.peak };
  }
  /** All Notes Off on every channel (stop, disconnect, error recovery). */
  allOff(): void { if (!this.ready) return; for (let ch = 0; ch < 16; ch++) { instrumentHost.liveEvent({ k: 'cc', ch, a: 64, b: 0 }); instrumentHost.liveEvent({ k: 'cc', ch, a: 123, b: 0 }); } }
  stop(): void { if (this.ready || this.starting) instrumentHost.liveStop(); this.ready = false; this.sig = ''; }
}
