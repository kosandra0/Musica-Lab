/**
 * Audio effects (the Sound workspace's mixer). A pure, deterministic block processor: the SAME chain runs inside the offline renderer that
 * produces live playback AND the audio of exported videos, so what is heard in the app is what is exported. A fresh chain is built for
 * every render, so repeated renders are bit-identical. Everything is off by default; with the chain off the output is untouched.
 *
 * Order: pitch shift -> high-pass / low-pass filters -> 5-band EQ -> compressor -> chorus -> delay -> reverb -> master gain -> limiter.
 *
 * Three different "pitch" controls exist and stay separate: MIDI transpose (changes the notes), instrument fine tuning (RPN 1, the
 * synthesizer plays sharper/flatter), and this pitch shift of the FINISHED sound (after synthesis, like a studio pitch shifter).
 */

export interface EqBand { freq: number; gainDb: number; q: number }
export type ReverbType = 'room' | 'studio' | 'hall' | 'cathedral' | 'plate';
export interface EffectSettings {
  /** master switch: false bypasses every effect (identical output to a render without effects) */
  enabled: boolean;
  filters: { enabled: boolean; highpassHz: number; lowpassHz: number };
  /** five bands: low shelf, low-mid, mid, high-mid (peaking), high shelf */
  eq: { enabled: boolean; preset: string; bands: [EqBand, EqBand, EqBand, EqBand, EqBand] };
  compressor: { enabled: boolean; thresholdDb: number; ratio: number; attackMs: number; releaseMs: number; makeupDb: number };
  chorus: { enabled: boolean; rateHz: number; depthMs: number; mix: number };
  delay: { enabled: boolean; timeMs: number; feedback: number; mix: number };
  /** `decay` is the reverb time (RT60) in seconds; `size` 0..1 scales the room; `damping` 0..1 darkens the tail */
  reverb: { enabled: boolean; type: ReverbType; mix: number; decay: number; size: number; preDelayMs: number; damping: number };
  limiter: { enabled: boolean; ceilingDb: number };
  masterGainDb: number;
  /**
   * Pitch shift of the finished sound (time-domain, duration always preserved so the audio stays in sync with the picture).
   * `quality`: 'standard' = 2 overlapping 40 ms grains (sharper attacks), 'smooth' = 4 overlapping 70 ms grains (smoother sustained notes).
   */
  pitch: { enabled: boolean; semitones: number; cents: number; mix: number; quality: 'standard' | 'smooth' };
}

const band = (freq: number, gainDb = 0, q = 0.9): EqBand => ({ freq, gainDb, q });
export const EQ_PRESETS: Record<string, [number, number, number, number, number]> = {
  Flat: [0, 0, 0, 0, 0],
  Warm: [3, 1.5, 0, -1.5, -3],
  Bright: [-1, 0, 0.5, 2.5, 4],
  Soft: [1, 0, -1.5, -3, -5],
  'Piano Clarity': [-1.5, -2, 1, 2, 1.5],
};
export const EQ_FREQS: [number, number, number, number, number] = [100, 300, 1000, 3000, 8000];
export function eqPreset(name: string): EffectSettings['eq']['bands'] {
  const g = EQ_PRESETS[name] ?? EQ_PRESETS.Flat!;
  return [band(EQ_FREQS[0], g[0], 0.7), band(EQ_FREQS[1], g[1]), band(EQ_FREQS[2], g[2]), band(EQ_FREQS[3], g[3]), band(EQ_FREQS[4], g[4], 0.7)];
}
export const REVERB_PRESETS: Record<ReverbType, { label: string; decay: number; size: number; preDelayMs: number; damping: number; mix: number }> = {
  room: { label: 'Room', decay: 0.6, size: 0.35, preDelayMs: 5, damping: 0.5, mix: 0.18 },
  studio: { label: 'Studio', decay: 1.0, size: 0.5, preDelayMs: 10, damping: 0.45, mix: 0.2 },
  hall: { label: 'Concert Hall', decay: 2.2, size: 0.8, preDelayMs: 25, damping: 0.35, mix: 0.25 },
  cathedral: { label: 'Cathedral', decay: 4.5, size: 1, preDelayMs: 45, damping: 0.25, mix: 0.3 },
  plate: { label: 'Plate', decay: 1.6, size: 0.55, preDelayMs: 0, damping: 0.1, mix: 0.22 },
};
export const DEFAULT_EFFECTS: EffectSettings = {
  enabled: false,
  filters: { enabled: false, highpassHz: 30, lowpassHz: 18000 },
  eq: { enabled: false, preset: 'Flat', bands: eqPreset('Flat') },
  compressor: { enabled: false, thresholdDb: -18, ratio: 3, attackMs: 10, releaseMs: 150, makeupDb: 0 },
  chorus: { enabled: false, rateHz: 0.6, depthMs: 3, mix: 0.3 },
  delay: { enabled: false, timeMs: 350, feedback: 0.3, mix: 0.2 },
  reverb: { enabled: false, type: 'hall', ...(({ label: _l, ...r }) => r)(REVERB_PRESETS.hall) },
  limiter: { enabled: false, ceilingDb: -1 },
  masterGainDb: 0,
  pitch: { enabled: false, semitones: 0, cents: 0, mix: 1, quality: 'standard' },
};

const clamp = (x: unknown, lo: number, hi: number, d: number): number => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);
const on = (x: unknown, d: boolean): boolean => (typeof x === 'boolean' ? x : d);
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
/** Validates settings from a project file or storage: unknown or out-of-range values fall back to safe defaults (never throws). */
export function normalizeEffects(raw: unknown): EffectSettings {
  const r = obj(raw), d = DEFAULT_EFFECTS;
  const f = obj(r.filters), e = obj(r.eq), c = obj(r.compressor), ch = obj(r.chorus), de = obj(r.delay), rv = obj(r.reverb), li = obj(r.limiter), pi = obj(r.pitch);
  const rawBands = Array.isArray(e.bands) ? e.bands : [];
  const bands = d.eq.bands.map((b, i) => { const x = obj(rawBands[i]); return { freq: clamp(x.freq, 20, 20000, b.freq), gainDb: clamp(x.gainDb, -18, 18, b.gainDb), q: clamp(x.q, 0.2, 8, b.q) }; }) as EffectSettings['eq']['bands'];
  const type = (Object.keys(REVERB_PRESETS) as ReverbType[]).includes(rv.type as ReverbType) ? (rv.type as ReverbType) : d.reverb.type;
  return {
    enabled: on(r.enabled, d.enabled),
    filters: { enabled: on(f.enabled, false), highpassHz: clamp(f.highpassHz, 10, 1000, d.filters.highpassHz), lowpassHz: clamp(f.lowpassHz, 1000, 20000, d.filters.lowpassHz) },
    eq: { enabled: on(e.enabled, false), preset: typeof e.preset === 'string' ? e.preset.slice(0, 40) : 'Flat', bands },
    compressor: { enabled: on(c.enabled, false), thresholdDb: clamp(c.thresholdDb, -60, 0, d.compressor.thresholdDb), ratio: clamp(c.ratio, 1, 20, d.compressor.ratio), attackMs: clamp(c.attackMs, 0.1, 200, d.compressor.attackMs), releaseMs: clamp(c.releaseMs, 10, 2000, d.compressor.releaseMs), makeupDb: clamp(c.makeupDb, 0, 24, 0) },
    chorus: { enabled: on(ch.enabled, false), rateHz: clamp(ch.rateHz, 0.05, 5, d.chorus.rateHz), depthMs: clamp(ch.depthMs, 0.1, 10, d.chorus.depthMs), mix: clamp(ch.mix, 0, 1, d.chorus.mix) },
    delay: { enabled: on(de.enabled, false), timeMs: clamp(de.timeMs, 20, 2000, d.delay.timeMs), feedback: clamp(de.feedback, 0, 0.9, d.delay.feedback), mix: clamp(de.mix, 0, 1, d.delay.mix) },
    reverb: { enabled: on(rv.enabled, false), type, mix: clamp(rv.mix, 0, 1, d.reverb.mix), decay: clamp(rv.decay, 0.1, 10, d.reverb.decay), size: clamp(rv.size, 0, 1, d.reverb.size), preDelayMs: clamp(rv.preDelayMs, 0, 200, d.reverb.preDelayMs), damping: clamp(rv.damping, 0, 1, d.reverb.damping) },
    limiter: { enabled: on(li.enabled, false), ceilingDb: clamp(li.ceilingDb, -12, 0, d.limiter.ceilingDb) },
    masterGainDb: clamp(r.masterGainDb, -24, 12, 0),
    pitch: { enabled: on(pi.enabled, false), semitones: Math.round(clamp(pi.semitones, -12, 12, 0)), cents: Math.round(clamp(pi.cents, -100, 100, 0)), mix: clamp(pi.mix, 0, 1, 1), quality: pi.quality === 'smooth' ? 'smooth' : 'standard' },
  };
}
const pitchActive = (s: EffectSettings): boolean => !!s.pitch && s.pitch.enabled && s.pitch.mix > 0 && (s.pitch.semitones !== 0 || s.pitch.cents !== 0);
/** Frequency ratio of the pitch shift (1 = none). */
export const pitchRatio = (p: EffectSettings['pitch']): number => Math.pow(2, (p.semitones + p.cents / 100) / 12);
/** True when the chain would change the sound at all. */
export function effectsActive(s: EffectSettings | undefined): boolean {
  if (!s || !s.enabled) return false;
  return s.filters.enabled || s.eq.enabled || s.compressor.enabled || s.chorus.enabled || s.delay.enabled || s.reverb.enabled || s.limiter.enabled || s.masterGainDb !== 0 || pitchActive(s);
}
/** Extra seconds a render needs so delay and reverb tails are not cut off (added to the render length by the caller). */
export function effectsTailSec(s: EffectSettings | undefined): number {
  if (!effectsActive(s)) return 0;
  let t = 0;
  if (s!.reverb.enabled) t = Math.max(t, s!.reverb.decay * (0.6 + 0.6 * s!.reverb.size) + s!.reverb.preDelayMs / 1000);
  if (s!.delay.enabled && s!.delay.feedback > 0) t = Math.max(t, (s!.delay.timeMs / 1000) * Math.ceil(Math.log(0.001) / Math.log(s!.delay.feedback)));
  return Math.min(12, t);
}

const dbToGain = (db: number): number => Math.pow(10, db / 20);

/** RBJ cookbook biquad (transposed direct form II), one per channel. */
class Biquad {
  private b0 = 1; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0; private z1 = [0, 0]; private z2 = [0, 0];
  constructor(kind: 'lowshelf' | 'highshelf' | 'peak' | 'highpass' | 'lowpass', freq: number, sr: number, q: number, gainDb = 0) {
    const f = Math.min(freq, sr * 0.45), w = (2 * Math.PI * f) / sr, cos = Math.cos(w), sin = Math.sin(w), A = Math.pow(10, gainDb / 40);
    let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
    if (kind === 'peak') { const al = sin / (2 * q); b0 = 1 + al * A; b1 = -2 * cos; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cos; a2 = 1 - al / A; }
    else if (kind === 'lowshelf' || kind === 'highshelf') {
      const al = (sin / 2) * Math.sqrt((A + 1 / A) * (1 / q - 1) + 2), s = 2 * Math.sqrt(A) * al, k = kind === 'lowshelf' ? 1 : -1;
      b0 = A * ((A + 1) - k * (A - 1) * cos + s); b1 = 2 * k * A * ((A - 1) - k * (A + 1) * cos); b2 = A * ((A + 1) - k * (A - 1) * cos - s);
      a0 = (A + 1) + k * (A - 1) * cos + s; a1 = -2 * k * ((A - 1) + k * (A + 1) * cos); a2 = (A + 1) + k * (A - 1) * cos - s;
    } else { const al = sin / (2 * q), hp = kind === 'highpass'; b0 = hp ? (1 + cos) / 2 : (1 - cos) / 2; b1 = hp ? -(1 + cos) : 1 - cos; b2 = b0; a0 = 1 + al; a1 = -2 * cos; a2 = 1 - al; }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
  }
  run(x: Float32Array, n: number, c: 0 | 1): void {
    let z1 = this.z1[c]!, z2 = this.z2[c]!;
    for (let i = 0; i < n; i++) { const v = x[i]!, y = this.b0 * v + z1; z1 = this.b1 * v - this.a1 * y + z2; z2 = this.b2 * v - this.a2 * y; x[i] = y; }
    this.z1[c] = Math.abs(z1) < 1e-25 ? 0 : z1; this.z2[c] = Math.abs(z2) < 1e-25 ? 0 : z2; // flush denormals
  }
}

/** Fixed-length circular delay line with fractional (linear) reads. */
class Line {
  readonly buf: Float32Array; private w = 0;
  constructor(len: number) { this.buf = new Float32Array(Math.max(2, len)); }
  push(x: number): void { this.buf[this.w] = x; this.w = (this.w + 1) % this.buf.length; }
  /** value written `d` samples ago (d >= 1) */
  read(d: number): number { const L = this.buf.length, p = this.w - d, i = Math.floor(p), fr = p - i, a = this.buf[((i % L) + L) % L]!, b = this.buf[(((i + 1) % L) + L) % L]!; return a + (b - a) * fr; }
}

/** Freeverb-style reverb: 8 damped combs + 4 all-passes per side, comb feedback chosen from the requested RT60. */
class Reverb {
  private combs: { line: Float32Array; i: number; fb: number; store: number }[][] = [[], []];
  private aps: { line: Float32Array; i: number }[][] = [[], []];
  private pre: Line; private preD: number; private damp: number; private wet: number; private dry: number;
  constructor(s: EffectSettings['reverb'], sr: number) {
    const scale = sr / 44100 * (0.45 + 0.75 * s.size);
    const combT = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617], apT = [556, 441, 341, 225];
    for (const c of [0, 1] as const) {
      const spread = c * 23;
      for (const t of combT) { const len = Math.max(8, Math.round((t + spread) * scale)); this.combs[c]!.push({ line: new Float32Array(len), i: 0, fb: Math.pow(10, (-3 * len) / (s.decay * sr)), store: 0 }); }
      for (const t of apT) this.aps[c]!.push({ line: new Float32Array(Math.max(4, Math.round((t + spread) * sr / 44100))), i: 0 });
    }
    this.preD = Math.round((s.preDelayMs / 1000) * sr); this.pre = new Line(this.preD + 2);
    this.damp = 0.05 + 0.6 * s.damping; this.wet = s.mix; this.dry = 1 - s.mix * 0.5;
  }
  run(l: Float32Array, r: Float32Array, n: number): void {
    const G = 0.015; // input gain of the classic design
    for (let k = 0; k < n; k++) {
      const inL = l[k]!, inR = r[k]!;
      this.pre.push((inL + inR) * G);
      const x = this.preD > 0 ? this.pre.read(this.preD) : (inL + inR) * G;
      const out = [0, 0];
      for (const c of [0, 1] as const) {
        let acc = 0;
        for (const cb of this.combs[c]!) { const y = cb.line[cb.i]!; cb.store = y * (1 - this.damp) + cb.store * this.damp; cb.line[cb.i] = x + cb.store * cb.fb; cb.i = (cb.i + 1) % cb.line.length; acc += y; }
        for (const ap of this.aps[c]!) { const b = ap.line[ap.i]!; ap.line[ap.i] = acc + b * 0.5; ap.i = (ap.i + 1) % ap.line.length; acc = b - acc; }
        out[c] = acc;
      }
      l[k] = inL * this.dry + out[0]! * this.wet * 3; r[k] = inR * this.dry + out[1]! * this.wet * 3;
    }
  }
}

/**
 * Time-domain pitch shifter (synchronised delay-line design). Two read taps move through a delay line at `ratio` times the write
 * speed, each faded in and out with a sin^2 window over one grain (40 ms standard, 80 ms smooth); the two windows are half a grain
 * apart and sum to a constant, so the level is kept. When a tap restarts (its window is silent) its new read position is chosen
 * within +-6 ms by cross-correlation with the tap that is sounding, so the two overlap in phase: this removes the beating that a
 * plain delay-line shifter produces. Duration is unchanged. Both channels share the taps (the stereo image is kept). Cubic
 * (Hermite) interpolation. Deterministic.
 * Latency: the average tap delay, `latency` samples (about 11-30 ms depending on the shift and grain). The dry signal is delayed by the
 * same amount so the wet/dry mix stays aligned, and the offline renderer removes the latency (see engine.run), so played-back and
 * exported audio is not late. Limitation (inherent to short-grain shifting): attacks are spread over a few milliseconds and large
 * shifts sound slightly chorused; live monitoring with the shift on is delayed by the latency.
 */
export class PitchShifter {
  readonly latency: number;
  private readonly bufL: Float32Array; private readonly bufR: Float32Array; private readonly mono: Float32Array; private readonly mask: number;
  private w = 0;
  private readonly taps: { q: number; d: number }[];
  private readonly G: number; private readonly P: number; private readonly rate: number; private readonly dNom: number;
  constructor(private readonly ratio: number, sr: number, quality: 'standard' | 'smooth', private readonly mix = 1) {
    this.G = Math.round((quality === 'smooth' ? 0.08 : 0.04) * sr);
    this.P = Math.round(0.006 * sr);
    this.rate = ratio - 1; // delay decreases by this much per sample
    this.dNom = (ratio > 1 ? 1 + this.rate * this.G : 1) + this.P + 4;
    this.latency = Math.round(this.dNom - (this.rate * this.G) / 2);
    const maxD = this.dNom + this.P + Math.max(0, -this.rate * this.G) + this.P + 64;
    let size = 1; while (size < maxD + 8) size <<= 1;
    this.bufL = new Float32Array(size); this.bufR = new Float32Array(size); this.mono = new Float32Array(size); this.mask = size - 1;
    this.taps = [0, 0.5].map(q => ({ q, d: this.dNom - this.rate * q * this.G }));
  }
  private read(b: Float32Array, d: number): number {
    const p = this.w - 1 - d, i = Math.floor(p), t = p - i, m = this.mask;
    const y0 = b[(i - 1) & m]!, y1 = b[i & m]!, y2 = b[(i + 1) & m]!, y3 = b[(i + 2) & m]!;
    const c1 = 0.5 * (y2 - y0), c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3, c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    return ((c3 * t + c2) * t + c1) * t + y1;
  }
  /** New start delay for a restarting tap: the one near the nominal start whose recent signal best matches the sounding tap's. */
  private aligned(other: number): number {
    const m = this.mask, now = this.w - 1, L = this.P * 2, o = Math.round(other);
    let best = this.dNom, bestScore = -Infinity;
    let refE = 0; for (let i = 0; i < L; i += 4) { const v = this.mono[(now - o - i) & m]!; refE += v * v; }
    if (refE < 1e-9) return best; // silence: nothing to align to
    for (let c = Math.round(this.dNom - this.P); c <= Math.round(this.dNom + this.P); c += 2) {
      let dot = 0, e = 0;
      for (let i = 0; i < L; i += 4) { const a = this.mono[(now - o - i) & m]!, b = this.mono[(now - c - i) & m]!; dot += a * b; e += b * b; }
      const score = dot / Math.sqrt(e + 1e-12);
      if (score > bestScore) { bestScore = score; best = c + (other - o); }
    }
    return best;
  }
  process(l: Float32Array, r: Float32Array, n: number): void {
    const m = this.mask, qInc = 1 / this.G, dry = 1 - this.mix, wet = this.mix, lat = this.latency, [t0, t1] = this.taps as [{ q: number; d: number }, { q: number; d: number }];
    for (let i = 0; i < n; i++) {
      const j = this.w & m; this.bufL[j] = l[i]!; this.bufR[j] = r[i]!; this.mono[j] = 0.5 * (l[i]! + r[i]!); this.w++;
      let yl = 0, yr = 0;
      for (const [t, other] of [[t0, t1], [t1, t0]] as const) {
        if (t.q >= 1) { t.q -= 1; t.d = this.aligned(other.d); }
        const s = Math.sin(Math.PI * t.q), g = s * s;
        if (g > 0) { yl += g * this.read(this.bufL, t.d); yr += g * this.read(this.bufR, t.d); }
        t.d -= this.rate; t.q += qInc;
      }
      const dl = dry ? this.bufL[(this.w - 1 - lat) & m]! : 0, dr = dry ? this.bufR[(this.w - 1 - lat) & m]! : 0;
      l[i] = yl * wet + dl * dry; r[i] = yr * wet + dr * dry;
    }
  }
}

export class EffectChain {
  private pitch: PitchShifter | null = null;
  /** Samples by which the output lags the input (the pitch shifter's delay; 0 without it). Offline renders compensate for it. */
  get latency(): number { return this.pitch?.latency ?? 0; }
  private filters: Biquad[] = []; private eq: Biquad[] = [];
  private comp: { thr: number; ratio: number; att: number; rel: number; makeup: number; env: number } | null = null;
  private chorus: { lines: [Line, Line]; phase: number; inc: number; base: number; depth: number; mix: number } | null = null;
  private delay: { lines: [Line, Line]; d: number; fb: number; mix: number } | null = null;
  private reverb: Reverb | null = null;
  private gain = 1; private limit: { ceil: number; g: number; rel: number } | null = null;
  readonly active: boolean;
  constructor(s: EffectSettings | undefined, sr: number) {
    this.active = effectsActive(s);
    if (!this.active || !s) return;
    if (pitchActive(s)) this.pitch = new PitchShifter(pitchRatio(s.pitch), sr, s.pitch.quality, s.pitch.mix);
    if (s.filters.enabled) { this.filters.push(new Biquad('highpass', s.filters.highpassHz, sr, 0.707), new Biquad('lowpass', s.filters.lowpassHz, sr, 0.707)); }
    if (s.eq.enabled) s.eq.bands.forEach((b, i) => { if (b.gainDb !== 0) this.eq.push(new Biquad(i === 0 ? 'lowshelf' : i === 4 ? 'highshelf' : 'peak', b.freq, sr, b.q, b.gainDb)); });
    if (s.compressor.enabled) { const c = s.compressor; this.comp = { thr: c.thresholdDb, ratio: c.ratio, att: Math.exp(-1 / (c.attackMs / 1000 * sr)), rel: Math.exp(-1 / (c.releaseMs / 1000 * sr)), makeup: dbToGain(c.makeupDb), env: 0 }; }
    if (s.chorus.enabled) { const c = s.chorus, len = Math.ceil((0.02 + c.depthMs / 1000) * sr) + 4; this.chorus = { lines: [new Line(len), new Line(len)], phase: 0, inc: (2 * Math.PI * c.rateHz) / sr, base: 0.012 * sr, depth: (c.depthMs / 1000) * sr, mix: c.mix }; }
    if (s.delay.enabled) { const d = Math.round((s.delay.timeMs / 1000) * sr); this.delay = { lines: [new Line(d + 2), new Line(d + 2)], d, fb: s.delay.feedback, mix: s.delay.mix }; }
    if (s.reverb.enabled) this.reverb = new Reverb(s.reverb, sr);
    this.gain = dbToGain(s.masterGainDb);
    if (s.limiter.enabled) this.limit = { ceil: dbToGain(s.limiter.ceilingDb), g: 1, rel: 1 - Math.exp(-1 / (0.08 * sr)) };
  }
  /** Processes n samples of l and r in place. */
  process(l: Float32Array, r: Float32Array, n: number): void {
    if (!this.active) return;
    this.pitch?.process(l, r, n);
    for (const f of this.filters) { f.run(l, n, 0); f.run(r, n, 1); }
    for (const f of this.eq) { f.run(l, n, 0); f.run(r, n, 1); }
    const c = this.comp;
    if (c) for (let i = 0; i < n; i++) {
      const lvl = Math.max(Math.abs(l[i]!), Math.abs(r[i]!)); c.env = lvl > c.env ? c.att * c.env + (1 - c.att) * lvl : c.rel * c.env + (1 - c.rel) * lvl;
      const db = 20 * Math.log10(c.env + 1e-12), over = db - c.thr, g = (over > 0 ? dbToGain(-over * (1 - 1 / c.ratio)) : 1) * c.makeup;
      l[i] = l[i]! * g; r[i] = r[i]! * g;
    }
    const ch = this.chorus;
    if (ch) for (let i = 0; i < n; i++) {
      ch.lines[0].push(l[i]!); ch.lines[1].push(r[i]!);
      const dL = ch.base + ch.depth * (0.5 + 0.5 * Math.sin(ch.phase)), dR = ch.base + ch.depth * (0.5 + 0.5 * Math.cos(ch.phase));
      ch.phase += ch.inc; if (ch.phase > 2 * Math.PI) ch.phase -= 2 * Math.PI;
      l[i] = l[i]! * (1 - ch.mix * 0.5) + ch.lines[0].read(dL) * ch.mix; r[i] = r[i]! * (1 - ch.mix * 0.5) + ch.lines[1].read(dR) * ch.mix;
    }
    const de = this.delay;
    if (de) for (let i = 0; i < n; i++) {
      const yl = de.lines[0].read(de.d), yr = de.lines[1].read(de.d);
      de.lines[0].push(l[i]! + yr * de.fb); de.lines[1].push(r[i]! + yl * de.fb); // ping-pong between the sides
      l[i] = l[i]! + yl * de.mix; r[i] = r[i]! + yr * de.mix;
    }
    this.reverb?.run(l, r, n);
    if (this.gain !== 1) for (let i = 0; i < n; i++) { l[i] = l[i]! * this.gain; r[i] = r[i]! * this.gain; }
    const li = this.limit;
    if (li) for (let i = 0; i < n; i++) {
      const p = Math.max(Math.abs(l[i]!), Math.abs(r[i]!)), need = p > li.ceil ? li.ceil / p : 1;
      li.g = need < li.g ? need : Math.min(need, li.g + (1 - li.g) * li.rel); // instant attack (never overshoots), smooth release
      l[i] = l[i]! * li.g; r[i] = r[i]! * li.g;
    }
  }
}

/**
 * Instrument fine tuning as standard MIDI: RPN 1 (channel fine tuning, 8192 = 0, +-8192 = +-100 cents) on every used channel at sample 0,
 * then the RPN is closed (null RPN) so later data-entry messages from the file are not misread. Rendering only; the recording is unchanged.
 */
export function tuningEvents(cents: number, channels: number[]): { sample: number; kind: 'cc'; channel: number; controller: number; value: number }[] {
  const c = Math.max(-100, Math.min(100, Math.round(cents)));
  if (!c) return [];
  const v = Math.max(0, Math.min(16383, Math.round(8192 + (c / 100) * 8192)));
  const out: { sample: number; kind: 'cc'; channel: number; controller: number; value: number }[] = [];
  for (const ch of channels) for (const [controller, value] of [[101, 0], [100, 1], [6, v >> 7], [38, v & 127], [101, 127], [100, 127]] as const) out.push({ sample: 0, kind: 'cc', channel: ch, controller, value });
  return out;
}
