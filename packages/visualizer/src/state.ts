import { MusicalTimeline, noteHand, soundingEndTick, sustainSpans, type HandSide, type NoteEvent, type SustainSpan } from '@musica-lab/core';
import { isPianoPitch } from './layout';

/**
 * Pure, deterministic visual state. Everything is a function of (notes, timeline, cc64, settings, t).
 * There is NO clock in this module: callers pass the time (audio clock for preview, frame/fps for export).
 * Visual settings never modify the notes or the CC64 events (inputs are read-only).
 */
export type VisualSustain = 'off' | 'cc64' | 'simulated';
export type VelocityMode = 'brightness' | 'width' | 'off';

export interface VizSettings {
  /** Seconds of music visible above the keyboard. Larger = slower falling notes. */
  lookaheadSec: number;
  visualSustain: VisualSustain;
  /** Simulated pedal: notes at least this long hold a visual pedal for ~0.4 s past their end. */
  simulatedPedalSec: number;
  velocityMode: VelocityMode;
  noteWidth: number; // 0.4..1 fraction of the key width
  /** left/right hand split (MIDI pitch, the project's split point); a note's own hand wins */
  handSplit?: number;
  /** colour falling notes by hand, in 2D and 3D alike */
  handColors?: boolean; leftColor?: string; rightColor?: string;
}

export const DEFAULT_SETTINGS: VizSettings = { lookaheadSec: 2.5, visualSustain: 'cc64', simulatedPedalSec: 0.5, velocityMode: 'brightness', noteWidth: 0.86, handSplit: 60, handColors: false, leftColor: '#5aa9ff', rightColor: '#ffa04d' };

/** Key press/release easing so keys move smoothly but as a pure function of time. */
export const PRESS_SEC = 0.04;
export const RELEASE_SEC = 0.09;

export interface PreparedNote {
  note: NoteEvent;
  startSec: number;
  /** End of the written note. */
  endSec: number;
  /** End of the visually sounding note (extended by the visual pedal when enabled). */
  visualEndSec: number;
  layer: number;
  /** which hand plays it (user choice, else the split point) */
  hand: HandSide;
}

export interface PreparedScene {
  notes: PreparedNote[];
  durationSec: number;
  pedalSpans: { startSec: number; endSec: number }[];
}

export function visualPedalSpans(notes: NoteEvent[], tl: MusicalTimeline, cc64: { tick: number; value: number }[], s: Pick<VizSettings, 'visualSustain' | 'simulatedPedalSec'>): SustainSpan[] {
  const last = notes.reduce((m, n) => Math.max(m, n.startTick + n.durationTicks), 0);
  if (s.visualSustain === 'off') return [];
  if (s.visualSustain === 'cc64') return sustainSpans(cc64, last);
  return notes
    .filter(n => tl.ticksToSeconds(n.startTick + n.durationTicks) - tl.ticksToSeconds(n.startTick) >= s.simulatedPedalSec)
    .map(n => ({ startTick: n.startTick, endTick: n.startTick + n.durationTicks + Math.round(tl.secondsToTicks(0.4)) }));
}

/** Precompute per-note times once per (notes, timeline, cc64, sustain settings). */
/**
 * `range` (3D only) keeps the notes of the keyboard shown (44 to 102 keys or custom); without it the 88 keys A0..C8 are used, which is
 * what the 2D visualizer can draw. The range only changes what is drawn: audio and export length always use every note.
 */
export function prepareScene(notes: readonly NoteEvent[], tl: MusicalTimeline, cc64: { tick: number; value: number }[], s: VizSettings, range?: { low: number; high: number }): PreparedScene {
  const spans = visualPedalSpans([...notes], tl, cc64, s);
  const prepared: PreparedNote[] = [];
  // Lane layers for same-pitch overlaps. A note still visually sounding (pedal tail included) counts as occupying the lane,
  // so repeated notes stay readable. This only affects drawing, never the notes or the audio.
  const byPitch = new Map<number, PreparedNote[]>();
  const shown = range ? (p: number) => Number.isInteger(p) && p >= range.low && p <= range.high : isPianoPitch;
  const sorted = [...notes].filter(n => shown(n.pitch)).sort((a, b) => a.startTick - b.startTick || a.pitch - b.pitch);
  for (const n of sorted) {
    const startSec = tl.ticksToSeconds(n.startTick);
    const endSec = tl.ticksToSeconds(n.startTick + n.durationTicks);
    const visualEndSec = tl.ticksToSeconds(soundingEndTick(n, spans));
    const lane = byPitch.get(n.pitch) ?? [];
    const layer = lane.filter(o => o.visualEndSec > startSec).length;
    const p: PreparedNote = { note: n, startSec, endSec, visualEndSec: Math.max(visualEndSec, endSec), layer, hand: noteHand(n, s.handSplit ?? 60) };
    lane.push(p);
    byPitch.set(n.pitch, lane);
    prepared.push(p);
  }
  const durationSec = prepared.reduce((m, p) => Math.max(m, p.visualEndSec), 0);
  return { notes: prepared, durationSec, pedalSpans: spans.map(sp => ({ startSec: tl.ticksToSeconds(sp.startTick), endSec: tl.ticksToSeconds(sp.endTick) })) };
}

export type NotePhase = 'upcoming' | 'playing' | 'sustained';

export interface VisibleNote {
  id: string;
  pitch: number;
  velocity: number;
  layer: number;
  phase: NotePhase;
  hand: HandSide;
  /** Seconds relative to `t` (negative = already passed). Bar spans [near, far] in time-from-now. */
  near: number;
  far: number;
  /** Seconds the written note ends (for the unsustained part), relative to t. */
  writtenFar: number;
}

/** Notes that intersect the window [t, t + lookahead]. Deterministic and order-stable. */
export function visibleNotes(scene: PreparedScene, t: number, s: Pick<VizSettings, 'lookaheadSec'>): VisibleNote[] {
  const out: VisibleNote[] = [];
  const horizon = t + s.lookaheadSec;
  for (const p of scene.notes) {
    if (p.visualEndSec <= t || p.startSec >= horizon) continue;
    const phase: NotePhase = p.startSec > t ? 'upcoming' : p.endSec > t ? 'playing' : 'sustained';
    out.push({
      id: p.note.id, pitch: p.note.pitch, velocity: p.note.velocity, layer: p.layer, phase, hand: p.hand,
      near: Math.max(0, p.startSec - t), far: Math.min(s.lookaheadSec, p.visualEndSec - t), writtenFar: Math.min(s.lookaheadSec, p.endSec - t),
    });
  }
  return out;
}

const ease = (x: number) => { const c = Math.max(0, Math.min(1, x)); return c * c * (3 - 2 * c); };

/**
 * Key depression 0..1 per pitch at time t, as a pure function of t with short smooth ramps.
 * Overlapping same-pitch notes keep the key down until every one has ended.
 * If `fps` is given, t is first snapped to its frame time (deterministic frame rendering).
 */
export function keyDepths(scene: PreparedScene, t: number, fps?: number): Map<number, number> {
  const tt = fps ? Math.round(t * fps) / fps : t;
  const depth = new Map<number, number>();
  for (const p of scene.notes) {
    if (tt < p.startSec || tt >= p.visualEndSec + RELEASE_SEC) continue;
    const d = tt < p.visualEndSec ? ease((tt - p.startSec) / PRESS_SEC) : 1 - ease((tt - p.visualEndSec) / RELEASE_SEC);
    if (d > (depth.get(p.note.pitch) ?? 0)) depth.set(p.note.pitch, d);
  }
  return depth;
}

export function pedalDown(scene: PreparedScene, t: number): boolean {
  return scene.pedalSpans.some(sp => sp.startSec <= t && t < sp.endSec);
}

/** Velocity (1..127) to a 0..1 intensity. Perceptual curve; never zero so soft notes stay visible. */
export function velocityIntensity(v: number): number { return 0.25 + 0.75 * Math.pow(Math.max(0, Math.min(127, v)) / 127, 0.8); }

/** Width fraction of a note bar for the chosen velocity mode (before layer scaling). */
export function noteWidthFor(v: number, s: Pick<VizSettings, 'velocityMode' | 'noteWidth'>): number {
  return s.velocityMode === 'width' ? s.noteWidth * (0.55 + 0.45 * velocityIntensity(v)) : s.noteWidth;
}
