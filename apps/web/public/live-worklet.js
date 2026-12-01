/* Live instrument output. The worklet asks the instrument worker for exactly as much sound as it wants queued (a few milliseconds), over a
 * MessagePort, so a busy moment can only cause a short silence: the delay between a key and its sound never builds up. Silence on underrun. */
const MIN_TARGET = 1024, MAX_TARGET = 1536, STEP = 256; // queued frames: 21 to 32 ms at 48 kHz (shorter than 21 ms drops out on a two-core PC)
const CALM = 240000; // frames without a dropout (about 5 s) before the queue is made shorter again
class LiveRing extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 4096; this.l = new Float32Array(this.size); this.r = new Float32Array(this.size); this.src = null; this.target = MIN_TARGET; this.peak = 0; this.n = 0;
    this.reset();
    this.port.onmessage = e => {
      const d = e.data;
      if (d && d.port) { this.reset(); this.src = d.port; this.src.onmessage = ev => this.push(ev.data.l, ev.data.r); this.ask(); }
    };
  }
  reset() { this.w = 0; this.rd = 0; this.fill = 0; this.used = 0; this.asked = 0; this.playing = false; this.calm = 0; }
  ask() { const want = this.used + this.target; if (this.src && want > this.asked) { this.asked = want; this.src.postMessage({ want }); } }
  push(l, r) {
    for (let i = 0; i < l.length; i++) {
      if (this.fill === this.size) { this.rd = (this.rd + 1) % this.size; this.fill--; } // overflow: drop the oldest
      this.l[this.w] = l[i]; this.r[this.w] = r[i]; this.w = (this.w + 1) % this.size; this.fill++;
    }
  }
  process(_i, outputs) {
    const o = outputs[0], L = o[0], R = o[1] ?? o[0];
    let got = 0;
    for (let i = 0; i < L.length; i++) {
      if (this.fill > 0) { L[i] = this.l[this.rd]; R[i] = this.r[this.rd]; this.rd = (this.rd + 1) % this.size; this.fill--; got++; const a = Math.abs(L[i]); if (a > this.peak) this.peak = a; }
      else { L[i] = 0; R[i] = 0; }
    }
    this.used += got;
    if (got === L.length) {
      this.playing = true; this.calm += got;
      if (this.calm >= CALM) { this.calm = 0; this.target = Math.max(MIN_TARGET, this.target - STEP); }
    } else if (this.playing) { // a dropout (counted once, however long it lasts): queue a little more from now on
      this.playing = false; this.calm = 0; this.target = Math.min(MAX_TARGET, this.target + STEP);
    }
    this.ask();
    if (++this.n % 16 === 0) { this.port.postMessage({ peak: this.peak, fill: this.fill, target: this.target }); this.peak = 0; }
    return true;
  }
}
registerProcessor('live-ring', LiveRing);
