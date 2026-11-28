import { MusicalTimeline } from './timeline';
import type { NoteEvent } from './midi';

export interface SustainSpan { startTick: number; endTick: number }

/** Pedal-down spans from CC64 events (value >= 64 is down). */
export function sustainSpans(cc64: { tick: number; value: number }[], endTick: number): SustainSpan[] {
  const spans: SustainSpan[] = [];
  let down: number | null = null;
  for (const e of [...cc64].sort((a, b) => a.tick - b.tick)) {
    if (e.value >= 64 && down === null) down = e.tick;
    else if (e.value < 64 && down !== null) { spans.push({ startTick: down, endTick: e.tick }); down = null; }
  }
  if (down !== null) spans.push({ startTick: down, endTick });
  return spans;
}

/** Sounding end of a note in pedal-aware mode: held until the pedal that covers its release lifts. */
export function soundingEndTick(n: NoteEvent, spans: SustainSpan[]): number {
  const end = n.startTick + n.durationTicks;
  const s = spans.find(sp => sp.startTick <= end && end < sp.endTick);
  return s ? s.endTick : end;
}

export interface RenderPlan { fps: number; sampleRate: number; frameCount: number; sampleCount: number; durationSec: number }

/** Deterministic plan: frame n sits at t = n / fps, computed from the integer index only. */
export function planRender(tl: MusicalTimeline, lastTick: number, fps: number, sampleRate: number, tailSec = 1): RenderPlan {
  const durationSec = tl.ticksToSeconds(lastTick) + tailSec;
  return {
    fps, sampleRate, durationSec,
    frameCount: Math.ceil(durationSec * fps - 1e-9),
    sampleCount: Math.round(durationSec * sampleRate),
  };
}
export const frameTimeSec = (frame: number, fps: number): number => frame / fps;
export const frameToSample = (frame: number, fps: number, sampleRate: number): number => Math.round((frame * sampleRate) / fps);
/** Frame at which a note's visual strike lands: nearest frame to the audio attack. */
export const strikeFrame = (tl: MusicalTimeline, tick: number, fps: number): number => Math.round(tl.ticksToSeconds(tick) * fps);
