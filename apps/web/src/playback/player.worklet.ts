/**
 * Plays the blocks the instrument worker synthesizes, through the same EffectChain and soft limiter as the offline renderer (and so as
 * exported videos). It is the clock of playback: it reports how far it has played, and the worker renders just ahead of that.
 * A change of an effect is heard within a few milliseconds.
 */
import { EffectChain, normalizeEffects } from '../../../../packages/instruments/src/effects';

declare const sampleRate: number;
declare class AudioWorkletProcessor { readonly port: MessagePort }
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

const KNEE = 0.8; // must match LIMIT_KNEE in the instrument engine (checked by a test)
const softLimit = (x: number): number => { const a = Math.abs(x); return a <= KNEE ? x : Math.sign(x) * (KNEE + (1 - KNEE) * Math.tanh((a - KNEE) / (1 - KNEE))); };

interface Block { gen: number; start: number; l: Float32Array; r: Float32Array }
class StreamPlayerProcessor extends AudioWorkletProcessor {
  private chain: EffectChain | null = null;
  private source: MessagePort | null = null;
  private queue: Block[] = [];
  private offset = 0;
  private gen = -1;
  /** position (samples of the composition) of the next frame to be played */
  private at = 0;
  private started = false;
  private quanta = 0;
  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent) => {
      const d = e.data as { fx?: unknown; port?: MessagePort; gen?: number; at?: number; stop?: boolean };
      if (d.fx !== undefined) { const c = new EffectChain(normalizeEffects(d.fx), sampleRate); this.chain = c.active ? c : null; }
      if (d.stop) { this.gen = -1; this.queue = []; this.source?.close(); this.source = null; }
      if (d.port) {
        this.source?.close(); this.source = d.port; this.gen = d.gen!; this.at = d.at!; this.queue = []; this.offset = 0; this.started = false;
        this.source.onmessage = (m: MessageEvent) => { const b = m.data as Block; if (b.gen === this.gen) this.queue.push(b); };
      }
    };
  }
  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0]!, l = out[0]!, r = out[1] ?? out[0]!;
    let i = 0;
    while (i < l.length && this.queue.length) {
      const b = this.queue[0]!, n = Math.min(l.length - i, b.l.length - this.offset);
      l.set(b.l.subarray(this.offset, this.offset + n), i); r.set(b.r.subarray(this.offset, this.offset + n), i);
      i += n; this.offset += n; this.at = b.start + this.offset; this.started = true;
      if (this.offset >= b.l.length) { this.queue.shift(); this.offset = 0; }
    }
    l.fill(0, i); if (r !== l) r.fill(0, i);
    this.chain?.process(l, r, l.length);
    for (let k = 0; k < l.length; k++) { l[k] = softLimit(l[k]!); if (r !== l) r[k] = softLimit(r[k]!); }
    if (this.gen >= 0 && this.quanta++ % 4 === 0) {
      this.source?.postMessage({ gen: this.gen, at: this.at });
      this.port.postMessage({ gen: this.gen, at: this.at, started: this.started });
    }
    return true;
  }
}
registerProcessor('stream-player', StreamPlayerProcessor);
