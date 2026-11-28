/* Live instrument output: a small ring buffer fed with stereo blocks from the instrument worker over a MessagePort. Silence on underrun. */
class LiveRing extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 16384; this.l = new Float32Array(this.size); this.r = new Float32Array(this.size); this.w = 0; this.rd = 0; this.fill = 0; this.peak = 0; this.n = 0;
    this.port.onmessage = e => {
      const d = e.data;
      if (d && d.l) this.push(d.l, d.r);
      else if (d && d.port) { this.src = d.port; this.src.onmessage = ev => this.push(ev.data.l, ev.data.r); }
    };
  }
  push(l, r) {
    for (let i = 0; i < l.length; i++) {
      if (this.fill === this.size) { this.rd = (this.rd + 1) % this.size; this.fill--; } // overflow: drop the oldest
      this.l[this.w] = l[i]; this.r[this.w] = r[i]; this.w = (this.w + 1) % this.size; this.fill++;
    }
  }
  process(_i, outputs) {
    const o = outputs[0], L = o[0], R = o[1] ?? o[0];
    for (let i = 0; i < L.length; i++) {
      if (this.fill > 0) { L[i] = this.l[this.rd]; R[i] = this.r[this.rd]; this.rd = (this.rd + 1) % this.size; this.fill--; const a = Math.abs(L[i]); if (a > this.peak) this.peak = a; }
      else { L[i] = 0; R[i] = 0; }
    }
    if (++this.n % 16 === 0) { this.port.postMessage({ peak: this.peak, fill: this.fill }); this.peak = 0; }
    return true;
  }
}
registerProcessor('live-ring', LiveRing);
