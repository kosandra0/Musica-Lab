import { inferKeyFifths, type MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import { buildScoreStrip, type ScoreStrip } from '@musica-lab/visualizer';
import type { ScoreSettings } from './studio';

/** The scrolling score for the 3D Score + keyboard view, with the same notation choices as the Sheet Music page. */
export function scoreStripFor(notes: readonly NoteEvent[], timeline: MusicalTimeline, score: ScoreSettings): ScoreStrip | null {
  if (!notes.length) return null;
  return buildScoreStrip(notes, timeline, {
    gridDivisor: score.gridDivisor, splitPitch: score.splitPitch, keyFifths: score.keyFifths ?? inferKeyFifths(notes),
    voices: score.voices ?? 'auto', tuplets: score.tuplets ?? 'auto', spelling: score.spelling ?? 'key', beaming: score.beaming ?? 'beat', spellOverrides: score.spellOverrides,
    tempos: timeline.tempos.map(t => ({ tick: t.tick, bpm: 6e7 / t.uspq })),
  });
}
