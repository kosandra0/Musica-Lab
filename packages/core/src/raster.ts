import { MusicalTimeline } from './timeline';
import type { NoteEvent } from './midi';
import { sustainSpans, soundingEndTick, type SustainSpan } from './render';

/**
 * Deterministic software rasteriser for the falling-note + keyboard view.
 * Every frame is evaluated at t = frame / fps from the SAME timeline and note list used for audio.
 * Key state flips on integer frames: on = round(start*fps), off = round(end*fps).
 */
export type VisualSustain = 'cc64' | 'off' | 'simulated';

export interface FrameSettings {
  width: number; height: number; fps: number;
  lookaheadSec: number;
  visualSustain: VisualSustain;
  cc64: { tick: number; value: number }[];
  /** Used by the 'simulated' mode only: notes longer than this hold the visual pedal. Does not change audio. */
  simulatedPedalSec?: number;
}

export const LOW_KEY = 21;
export const HIGH_KEY = 108;
const isBlack = (p: number) => [1, 3, 6, 8, 10].includes(p % 12);

export interface KeyRect { x: number; y: number; w: number; h: number }

export function keyLayout(width: number, height: number): { rects: Map<number, KeyRect>; keyboardTop: number } {
  const whites: number[] = [];
  for (let p = LOW_KEY; p <= HIGH_KEY; p++) if (!isBlack(p)) whites.push(p);
  const ww = width / whites.length;
  const kh = Math.round(height * 0.22);
  const top = height - kh;
  const rects = new Map<number, KeyRect>();
  let wi = 0;
  for (let p = LOW_KEY; p <= HIGH_KEY; p++) {
    if (!isBlack(p)) { rects.set(p, { x: Math.floor(wi * ww), y: top, w: Math.max(1, Math.ceil(ww)), h: kh }); wi++; }
  }
  for (let p = LOW_KEY; p <= HIGH_KEY; p++) {
    if (isBlack(p)) {
      const left = rects.get(p - 1);
      if (left) rects.set(p, { x: Math.floor(left.x + left.w - ww * 0.3), y: top, w: Math.max(1, Math.ceil(ww * 0.6)), h: Math.round(kh * 0.6) });
    }
  }
  return { rects, keyboardTop: top };
}

export class FrameRenderer {
  readonly frame: Uint8Array;
  private readonly layout: ReturnType<typeof keyLayout>;
  private readonly spans: SustainSpan[];
  private readonly sounding: number[];
  constructor(private readonly tl: MusicalTimeline, private readonly notes: NoteEvent[], readonly s: FrameSettings) {
    this.frame = new Uint8Array(s.width * s.height * 4);
    this.layout = keyLayout(s.width, s.height);
    const last = notes.reduce((m, n) => Math.max(m, n.startTick + n.durationTicks), 0);
    if (s.visualSustain === 'cc64') this.spans = sustainSpans(s.cc64, last);
    else if (s.visualSustain === 'simulated') {
      const hold = s.simulatedPedalSec ?? 0.5;
      this.spans = notes.filter(n => tl.ticksToSeconds(n.startTick + n.durationTicks) - tl.ticksToSeconds(n.startTick) >= hold)
        .map(n => ({ startTick: n.startTick, endTick: n.startTick + n.durationTicks + tl.secondsToTicks(0.4) }));
    } else this.spans = [];
    this.sounding = notes.map(n => soundingEndTick(n, this.spans));
  }
  /** Is the visual pedal indicator down at this frame? */
  pedalDown(frame: number): boolean {
    const t = frame / this.s.fps;
    return this.spans.some(sp => this.tl.ticksToSeconds(sp.startTick) <= t && t < this.tl.ticksToSeconds(sp.endTick));
  }
  /** Pitches whose key is depressed at this frame (integer-frame decision). */
  activeKeys(frame: number): Set<number> {
    const set = new Set<number>();
    const fps = this.s.fps;
    this.notes.forEach((n, i) => {
      const on = Math.round(this.tl.ticksToSeconds(n.startTick) * fps);
      const off = Math.round(this.tl.ticksToSeconds(this.sounding[i]!) * fps);
      if (frame >= on && frame < Math.max(off, on + 1)) set.add(n.pitch);
    });
    return set;
  }
  private rect(x: number, y: number, w: number, h: number, r: number, g: number, b: number): void {
    const { width, height } = this.s;
    const x0 = Math.max(0, Math.floor(x)), x1 = Math.min(width, Math.floor(x + w));
    const y0 = Math.max(0, Math.floor(y)), y1 = Math.min(height, Math.floor(y + h));
    for (let yy = y0; yy < y1; yy++) {
      let o = (yy * width + x0) * 4;
      for (let xx = x0; xx < x1; xx++) { this.frame[o++] = r; this.frame[o++] = g; this.frame[o++] = b; this.frame[o++] = 255; }
    }
  }
  render(frameIndex: number): Uint8Array {
    const { width, height, fps, lookaheadSec } = this.s;
    const t = frameIndex / fps; // from the integer index only: no accumulation
    this.rect(0, 0, width, height, 18, 20, 26);
    const { rects, keyboardTop } = this.layout;
    const pps = keyboardTop / lookaheadSec;
    this.notes.forEach((n, i) => {
      const k = rects.get(n.pitch);
      if (!k) return;
      const ts = this.tl.ticksToSeconds(n.startTick);
      const te = this.tl.ticksToSeconds(this.sounding[i]!);
      const yb = keyboardTop - (ts - t) * pps;
      const yt = keyboardTop - (te - t) * pps;
      if (yb < 0 || yt > keyboardTop) return;
      const shade = 120 + Math.round((n.velocity / 127) * 120);
      this.rect(k.x, Math.max(0, yt), k.w - 1, Math.min(keyboardTop, yb) - Math.max(0, yt), 60, shade, 220);
    });
    const active = this.activeKeys(frameIndex);
    for (const [p, k] of rects) if (!isBlack(p)) { const on = active.has(p); this.rect(k.x, k.y, k.w - 1, k.h, on ? 255 : 235, on ? 190 : 232, on ? 60 : 224); }
    for (const [p, k] of rects) if (isBlack(p)) { const on = active.has(p); this.rect(k.x, k.y, k.w, k.h, on ? 255 : 25, on ? 160 : 25, on ? 40 : 30); }
    if (this.pedalDown(frameIndex)) this.rect(width - 40, 8, 28, 14, 230, 120, 60); // sustain indicator
    return this.frame;
  }
}
