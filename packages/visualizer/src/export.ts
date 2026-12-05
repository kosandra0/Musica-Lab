import { planRender, soundingEndTick, sustainSpans, type MusicalTimeline, type NoteEvent, type RenderPlan } from '@musica-lab/core';
import { DEFAULT_SETTINGS, type VizSettings } from './state';
import { prepareScene, type PreparedScene } from './state';

export interface ExportPlanInput {
  notes: readonly NoteEvent[];
  timeline: MusicalTimeline;
  cc64: { tick: number; value: number }[];
  fps: number;
  sampleRate: number;
  tailSec: number;
  /** Audio sustain is independent of the visual sustain mode. */
  audioPedal: 'respect' | 'ignore';
  shared?: Partial<VizSettings>;
  /** 3D keyboard range whose notes are drawn (default: the 88 keys). Never changes the audio or the length. */
  range?: { low: number; high: number };
}
export interface ExportPlan { plan: RenderPlan; scene: PreparedScene; audioEndTick: number }

/**
 * The single source of truth for what a 2D export contains. The video must cover both the audible ring-out
 * and any visual sustain extension; frame n is at t = n / fps and the audio length equals the plan's sample count.
 * Used by the desktop exporter and by the Node render pipeline, so they cannot disagree.
 */
export function planExport2D(i: ExportPlanInput): ExportPlan {
  const lastTick = i.notes.reduce((m, n) => Math.max(m, n.startTick + n.durationTicks), 0);
  const aSpans = i.audioPedal === 'respect' ? sustainSpans(i.cc64, lastTick) : [];
  const audioEndTick = i.notes.reduce((m, n) => Math.max(m, soundingEndTick(n, aSpans)), lastTick);
  const shared: VizSettings = { ...DEFAULT_SETTINGS, ...(i.shared ?? {}) };
  const scene = prepareScene(i.notes, i.timeline, i.cc64, shared, i.range);
  const endTick = Math.max(audioEndTick, Math.ceil(i.timeline.secondsToTicks(scene.durationSec)));
  return { plan: planRender(i.timeline, endTick, i.fps, i.sampleRate, i.tailSec), scene, audioEndTick };
}
