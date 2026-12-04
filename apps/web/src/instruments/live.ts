import { findInstrument, AUTO_INSTRUMENT_ID, BASIC_VOICE_ID } from '@musica-lab/instruments';
import { instrumentHost } from './host';
import type { LiveDiagnostics, LiveEvent, LiveMsg, LiveReply } from './liveCore';
import type { DecodeReply } from './liveDecode.worker';
import workletUrl from './live.worklet.ts?worker&url';

/**
 * Live keyboard monitoring with the selected sampled instrument. The audio comes from a real-time synthesizer on the audio thread (an
 * AudioWorklet with the same engine, bank, gain and limiter as playback and export), so nothing is queued between a key and the speakers.
 */
export class LiveMonitor {
  private node: AudioWorkletNode | null = null;
  private starting: Promise<void> | null = null;
  private ready = false;
  private sig = '';
  /** latest meter values from the worklet (for tests and diagnostics) */
  stats: { peak: number; lastPeakAt: number; diag?: LiveDiagnostics; blocks?: number } = { peak: 0, lastPeakAt: 0 };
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
  /** what the audio thread already holds (it keeps the banks between restarts) */
  private hasBank = false; private sent = new Set<string>();
  private reply: ((m: LiveReply) => void) | null = null;
  private async doStart(channels: { channel: number; bank: number; bankLsb: number; program: number; volume?: number }[], sig: string): Promise<void> {
    const ctx = this.context(); void ctx.resume();
    if (!this.node) {
      await ctx.audioWorklet.addModule(workletUrl);
      this.node = new AudioWorkletNode(ctx, 'live-synth', { numberOfInputs: 0, outputChannelCount: [2] });
      this.node.port.onmessage = e => {
        const d = e.data as LiveReply | { type: 'level'; peak: number; diag?: LiveDiagnostics; blocks?: number };
        if (d.type === 'level') this.stats = { peak: d.peak, lastPeakAt: d.peak > 0.001 ? performance.now() : this.stats.lastPeakAt, diag: d.diag, blocks: d.blocks };
        else if (this.reply) this.reply(d); else if (d.type === 'error') { this.ready = false; this.sig = ''; }
      };
      this.node.connect(this.output?.() ?? ctx.destination);
      this.analyser = ctx.createAnalyser(); this.analyser.fftSize = 2048; this.node.connect(this.analyser);
    }
    const banks = instrumentHost.extraBanks(channels), keep = banks.map(b => b.id);
    for (const id of [...this.sent]) if (!keep.includes(id)) this.sent.delete(id);
    for (const k of [...this.installed]) { const id = k.slice(0, k.lastIndexOf(':')); if (id !== 'main' && !keep.includes(id)) this.installed.delete(k); }
    const extra: { id: string; offset: number; bytes: ArrayBuffer }[] = [];
    for (const b of banks) if (!this.sent.has(b.id)) extra.push({ id: b.id, offset: b.offset, bytes: await instrumentHost.bankBytes(b) });
    let bank: ArrayBuffer | undefined;
    if (!this.hasBank) {
      this.installed.clear();
      const res = await fetch(instrumentHost.sfUrl());
      if (!res.ok) throw new Error(`The instrument bank could not be loaded (${res.status}).`);
      bank = await res.arrayBuffer();
    }
    await new Promise<void>((resolve, reject) => {
      this.reply = m => { this.reply = null; if (m.type === 'ready') resolve(); else { this.hasBank = false; this.sent.clear(); reject(new Error(m.message)); } };
      this.send({ type: 'start', ...(bank ? { bank } : {}), extra, keep, channels, effects: this.fx ?? undefined }, [...(bank ? [bank] : []), ...extra.map(x => x.bytes)]);
      this.hasBank = true; for (const x of extra) this.sent.add(x.id);
    });
    this.ready = true; this.sig = sig;
    void this.decodeInBackground(channels).catch(() => { /* keys then unpack on first use, as before */ });
  }
  /** samples already unpacked and handed to the audio thread ("bank:index") */
  private installed = new Set<string>();
  private decoder: Worker | null = null;
  /**
   * Unpacks every sample of the live instruments in a worker and hands the audio to the audio thread. Without this, the first press of each
   * key and loudness unpacked its samples on the audio thread (up to about 0.1 s): that key sounded late and the output stalled (crackles).
   */
  private async decodeInBackground(channels: { channel: number; bank: number; bankLsb: number; program: number }[]): Promise<void> {
    this.decoder?.terminate();
    const w = new Worker(new URL('./liveDecode.worker.ts', import.meta.url), { type: 'module' });
    this.decoder = w;
    try {
      const res = await fetch(instrumentHost.sfUrl());
      if (!res.ok) throw new Error(`bank ${res.status}`);
      const bank = await res.arrayBuffer();
      const extra: { id: string; offset: number; bytes: ArrayBuffer }[] = [];
      for (const b of instrumentHost.extraBanks(channels)) extra.push({ id: b.id, offset: b.offset, bytes: await instrumentHost.bankBytes(b) });
      if (this.decoder !== w) return; // superseded by a newer start or a stop
      await new Promise<void>(resolve => {
        w.onmessage = (e: MessageEvent<DecodeReply>) => {
          const d = e.data;
          if (d.type === 'samples') {
            if (this.decoder !== w || !this.ready) return;
            for (const x of d.list) this.installed.add(`${x.bank}:${x.index}`);
            this.send({ type: 'samples', list: d.list }, d.list.map(x => x.data.buffer));
          } else resolve();
        };
        w.onerror = () => resolve();
        w.postMessage({ bank, extra, channels, skip: [...this.installed] }, [bank, ...extra.map(x => x.bytes)]);
      });
    } finally {
      w.terminate(); if (this.decoder === w) this.decoder = null;
    }
  }
  private send(m: LiveMsg, transfer: Transferable[] = []): void { this.node?.port.postMessage(m, transfer); }
  private event(ev: LiveEvent): void { if (this.ready) this.send({ type: 'event', ev }); }
  noteOn(ch: number, pitch: number, vel: number): void { this.event({ k: 'on', ch, a: pitch, b: vel }); }
  noteOff(ch: number, pitch: number): void { this.event({ k: 'off', ch, a: pitch }); }
  cc(ch: number, controller: number, value: number): void { this.event({ k: 'cc', ch, a: controller, b: value }); }
  bend(ch: number, value: number): void { this.event({ k: 'bend', ch, a: value }); }
  pressure(ch: number, value: number): void { this.event({ k: 'pressure', ch, a: value }); }
  program(ch: number, program: number): void { this.event({ k: 'program', ch, a: program, bank: 0, lsb: 0 }); }
  /** spectral centroid (Hz) and peak of what is being output now: used to check that different instruments really sound different live */
  spectrum(): { centroidHz: number; peak: number } {
    if (!this.analyser) return { centroidHz: 0, peak: 0 };
    const f = new Float32Array(this.analyser.frequencyBinCount); this.analyser.getFloatFrequencyData(f);
    const sr = this.context().sampleRate; let num = 0, den = 0; for (let i = 1; i < f.length; i++) { const m = 10 ** (f[i]! / 20); num += m * (i * sr / this.analyser.fftSize); den += m; }
    return { centroidHz: den > 0 ? num / den : 0, peak: this.stats.peak };
  }
  /** All Notes Off on every channel (stop, disconnect, error recovery). */
  allOff(): void { for (let ch = 0; ch < 16; ch++) { this.cc(ch, 64, 0); this.cc(ch, 123, 0); } }
  stop(): void { this.decoder?.terminate(); this.decoder = null; if (this.ready || this.starting) this.send({ type: 'stop' }); this.ready = false; this.sig = ''; }
}
