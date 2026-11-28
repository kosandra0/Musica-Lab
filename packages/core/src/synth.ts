import { MusicalTimeline } from './timeline';
import type { NoteEvent } from './midi';
import { sustainSpans, soundingEndTick, type SustainSpan } from './render';

/**
 * Deterministic offline additive synth (no randomness, no wall-clock).
 * NOT a realistic instrument: it is the built-in "Basic Piano-ish" voice used until a
 * licensed sampled instrument passes the SF2 gate (spec 4.4/4.5).
 * Note onsets are placed at the sample computed from the absolute tick (sample-accurate).
 */
export interface AudioRenderOptions {
  sampleRate: number;
  tailSec: number;
  /** 'respect' applies CC64 to audio; 'ignore' releases at note-off. */
  pedal: 'respect' | 'ignore';
  cc64: { tick: number; value: number }[];
  /** Optional hard end tick for the timeline (defaults to the last note end). */
  endTick?: number;
}

export interface RenderedAudio { sampleRate: number; channels: 1; samples: Float32Array; peak: number; firstOnsetSample: number }

const PARTIALS = [1, 0.55, 0.32, 0.2, 0.12, 0.07];
const ATTACK = 0.003;
const RELEASE_TAU = 0.05;

export function renderAudio(notes: NoteEvent[], tl: MusicalTimeline, o: AudioRenderOptions): RenderedAudio {
  const sr = o.sampleRate;
  const lastTick = o.endTick ?? notes.reduce((m, n) => Math.max(m, n.startTick + n.durationTicks), 0);
  const spans: SustainSpan[] = o.pedal === 'respect' ? sustainSpans(o.cc64, lastTick) : [];
  let maxEnd = lastTick;
  for (const n of notes) maxEnd = Math.max(maxEnd, soundingEndTick(n, spans));
  const total = Math.round((tl.ticksToSeconds(maxEnd) + o.tailSec) * sr);
  const out = new Float32Array(total);
  let firstOnset = Number.POSITIVE_INFINITY;

  for (const n of notes) {
    const s0 = tl.ticksToSample(n.startTick, sr);
    const s1 = tl.ticksToSample(soundingEndTick(n, spans), sr);
    firstOnset = Math.min(firstOnset, s0);
    const f = 440 * 2 ** ((n.pitch - 69) / 12);
    const amp = 0.18 * (n.velocity / 127) ** 1.4;
    const tau = 0.5 + (1 - n.pitch / 127) * 2.5;
    const releaseSamples = Math.round(RELEASE_TAU * 8 * sr);
    const end = Math.min(total, s1 + releaseSamples);
    const w = (2 * Math.PI * f) / sr;
    for (let i = s0; i < end; i++) {
      const t = (i - s0) / sr;
      let env = Math.exp(-t / tau) * Math.min(1, t / ATTACK);
      if (i >= s1) env *= Math.exp(-(i - s1) / sr / RELEASE_TAU);
      let v = 0;
      for (let k = 0; k < PARTIALS.length; k++) {
        const h = k + 1;
        if (f * h >= sr / 2) break;
        v += PARTIALS[k]! * Math.sin(w * h * (i - s0));
      }
      out[i] = out[i]! + v * env * amp;
    }
  }
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    const x = Math.tanh(out[i]! * 1.2); // soft limiter keeps headroom, deterministic
    out[i] = x;
    peak = Math.max(peak, Math.abs(x));
  }
  return { sampleRate: sr, channels: 1, samples: out, peak, firstOnsetSample: Number.isFinite(firstOnset) ? firstOnset : 0 };
}

/** 16-bit PCM mono WAV encoder. */
export function encodeWav(a: RenderedAudio): Uint8Array {
  const n = a.samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, a.sampleRate, true); v.setUint32(28, a.sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(a.samples[i]! * 32767))), true);
  return new Uint8Array(buf);
}
