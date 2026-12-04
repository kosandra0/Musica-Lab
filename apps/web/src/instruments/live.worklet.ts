/** Audio-thread shell around LiveCore: messages in, audio out. */
import { LiveCore, type LiveMsg } from './liveCore';

declare const sampleRate: number;
declare class AudioWorkletProcessor { readonly port: MessagePort }
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

class LiveSynthProcessor extends AudioWorkletProcessor {
  private core = new LiveCore(sampleRate, m => this.port.postMessage(m));
  private peak = 0; private quanta = 0; private broken = false;
  constructor() { super(); this.port.onmessage = (e: MessageEvent) => { this.broken = false; void this.core.handle(e.data as LiveMsg); }; }
  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0]!, l = out[0]!, r = out[1] ?? out[0]!;
    if (!this.broken) {
      try { this.core.render(l, r); }
      catch (e) { this.broken = true; l.fill(0); r.fill(0); this.port.postMessage({ type: 'error', message: e instanceof Error ? e.message : String(e) }); }
    }
    for (let i = 0; i < l.length; i++) { const a = Math.abs(l[i]!); if (a > this.peak) this.peak = a; }
    if (++this.quanta % 16 === 0) { this.port.postMessage({ type: 'level', peak: this.peak, diag: this.core.diagnostics(), blocks: this.quanta }); this.peak = 0; }
    return true;
  }
}
registerProcessor('live-synth', LiveSynthProcessor);
