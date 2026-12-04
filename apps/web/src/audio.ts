import { MusicalTimeline, renderAudio, type NoteEvent } from '@musica-lab/core';
import { APP_VOLUME_MAX, limiterCurve } from './monitor';

/**
 * Playback and live-preview tones. The built-in voice is an honest placeholder, NOT a realistic instrument.
 * Sampled instruments are gated on the SF2 licensing/proof-of-concept step (spec 4.4).
 * Playback plays the SAME deterministic render used by the video pipeline (renderAudio), scheduled on
 * AudioContext.currentTime. The position reported here comes from the audio clock only.
 */
export class BasicSynth {
  private ctx: AudioContext | null = null;
  private src: AudioBufferSourceNode | null = null;
  private startCtxTime = 0;
  private startSec = 0;
  private cache: { notes: readonly NoteEvent[]; tl: MusicalTimeline; cc: unknown; buf: AudioBuffer } | null = null;

  context(): AudioContext { return (this.ctx ??= new AudioContext()); }
  private master: GainNode | null = null;
  private level = 1;
  /** Project volume (also written into exported videos). Everything the project plays goes through it, then through monitor(). */
  output(): GainNode { if (!this.master) { this.master = this.context().createGain(); this.master.gain.value = this.level; this.master.connect(this.monitor()); } return this.master; }
  setVolume(v: number): void { this.level = Number.isFinite(v) ? Math.min(1.5, Math.max(0, v)) : 1; if (this.master) this.master.gain.setTargetAtTime(this.level, this.context().currentTime, 0.02); }
  /**
   * App Master Volume (listening only, see monitor.ts): app volume -> soft limiter -> speakers. Sounds that are not part of the project
   * (the metronome) connect here directly. Offline renders never pass through this.
   */
  private monitorIn: GainNode | null = null;
  private monitorLevel = 1;
  monitor(): GainNode {
    if (!this.monitorIn) {
      const ctx = this.context(), g = ctx.createGain(), shaper = ctx.createWaveShaper();
      g.gain.value = this.monitorLevel / APP_VOLUME_MAX; // the limiter curve takes the signal divided by APP_VOLUME_MAX
      shaper.curve = limiterCurve(); shaper.oversample = 'none';
      g.connect(shaper).connect(ctx.destination);
      this.monitorIn = g;
    }
    return this.monitorIn;
  }
  /** Sets the listening level smoothly (about 30 ms) so dragging the slider does not click. */
  setMonitorGain(gain: number): void {
    this.monitorLevel = Math.min(APP_VOLUME_MAX, Math.max(0, Number.isFinite(gain) ? gain : 1));
    if (this.monitorIn && this.ctx) this.monitorIn.gain.setTargetAtTime(this.monitorLevel / APP_VOLUME_MAX, this.ctx.currentTime, 0.01);
  }
  get monitorGainValue(): number { return this.monitorLevel; }
  get sampleRate(): number { return this.ctx?.sampleRate ?? 48000; }
  /** Audio-clock time at which the current playback's `startSec` sounds (for scheduling the metronome on the same clock). */
  get clockOrigin(): number { return this.startCtxTime; }

  private buffer(notes: readonly NoteEvent[], tl: MusicalTimeline, cc64: { tick: number; value: number }[]): AudioBuffer {
    const ctx = this.context();
    if (this.cache && this.cache.notes === notes && this.cache.tl === tl && this.cache.cc === cc64) return this.cache.buf;
    const r = renderAudio([...notes], tl, { sampleRate: ctx.sampleRate, tailSec: 1, pedal: 'respect', cc64 });
    const buf = ctx.createBuffer(1, Math.max(1, r.samples.length), r.sampleRate);
    buf.copyToChannel(r.samples as Float32Array<ArrayBuffer>, 0);
    this.cache = { notes, tl, cc: cc64, buf };
    return buf;
  }

  /** Start playback of the cached render at `fromSec`. `onEnd` fires only when it reaches the end naturally. */
  play(notes: readonly NoteEvent[], tl: MusicalTimeline, fromSec: number, cc64: { tick: number; value: number }[], onEnd: () => void): number {
    this.stop();
    const ctx = this.context();
    void ctx.resume();
    const buf = this.buffer(notes, tl, cc64);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.output());
    this.startCtxTime = ctx.currentTime + 0.05;
    this.startSec = Math.max(0, Math.min(fromSec, buf.duration));
    src.onended = onEnd;
    src.start(this.startCtxTime, this.startSec);
    this.src = src;
    return buf.duration;
  }

  /** Starts playback of an already rendered stereo composition (sampled instruments) at `fromSec`. Same timing rules as play(). */
  playBuffer(a: { left: Float32Array; right: Float32Array; sampleRate: number; mono?: boolean }, fromSec: number, onEnd: () => void, key?: unknown): number {
    this.stop();
    const ctx = this.context();
    void ctx.resume();
    const buf = this.rendered && this.rendered.key === key && key !== undefined ? this.rendered.buf : this.toBuffer(a);
    if (key !== undefined) this.rendered = { key, buf };
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.output());
    this.startCtxTime = ctx.currentTime + 0.05;
    this.startSec = Math.max(0, Math.min(fromSec, buf.duration));
    src.onended = onEnd;
    src.start(this.startCtxTime, this.startSec);
    this.src = src;
    return buf.duration;
  }
  private rendered: { key: unknown; buf: AudioBuffer } | null = null;
  private toBuffer(a: { left: Float32Array; right: Float32Array; sampleRate: number; mono?: boolean }): AudioBuffer {
    const ctx = this.context();
    const buf = ctx.createBuffer(a.mono ? 1 : 2, Math.max(1, a.left.length), a.sampleRate);
    buf.copyToChannel(a.left as Float32Array<ArrayBuffer>, 0);
    if (!a.mono) buf.copyToChannel(a.right as Float32Array<ArrayBuffer>, 1);
    return buf;
  }
  private previewSrc: AudioBufferSourceNode | null = null;
  /** Plays a short audition separately from the project's playback (does not move the playhead). */
  playPreview(a: { left: Float32Array; right: Float32Array; sampleRate: number; mono?: boolean }): number {
    this.stopPreview();
    const ctx = this.context(); void ctx.resume();
    const buf = this.toBuffer(a); const src = ctx.createBufferSource(); src.buffer = buf; src.connect(this.output()); src.onended = () => { if (this.previewSrc === src) this.previewSrc = null; };
    src.start(); this.previewSrc = src; return buf.duration;
  }
  stopPreview(): void { if (this.previewSrc) { this.previewSrc.onended = null; try { this.previewSrc.stop(); } catch { /* already stopped */ } this.previewSrc = null; } }

  /** Position in seconds from the audio clock. */
  position(): number {
    return this.ctx ? this.startSec + Math.max(0, this.ctx.currentTime - this.startCtxTime) : 0;
  }

  /** Plays a short chord using the same engine (instrument preview). */
  previewChord(pitches: number[]): void {
    const tl = new MusicalTimeline(480);
    const notes: NoteEvent[] = pitches.map((p, i) => ({ id: 'pv' + i, channel: 0, pitch: p, velocity: 84, releaseVelocity: 0, startTick: 0, durationTicks: 960 }));
    this.play(notes, tl, 0, [], () => {});
  }

  /** Short preview tone for live MIDI input. */
  tone(pitch: number, velocity: number, on: boolean, held: Map<number, () => void>): void {
    const ctx = this.context();
    void ctx.resume();
    if (!on) { held.get(pitch)?.(); held.delete(pitch); return; }
    held.get(pitch)?.();
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
    g.gain.value = 0.2 * (velocity / 127) ** 1.5;
    osc.connect(g).connect(this.output());
    osc.start();
    held.set(pitch, () => { g.gain.setTargetAtTime(0, ctx.currentTime, 0.05); osc.stop(ctx.currentTime + 0.4); });
  }

  stop(): void {
    if (this.src) { this.src.onended = null; try { this.src.stop(); } catch { /* already stopped */ } this.src.disconnect(); this.src = null; }
  }
}
