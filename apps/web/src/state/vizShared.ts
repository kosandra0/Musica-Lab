import type { VizSettings } from '@musica-lab/visualizer';

/** The visual settings shared by 2D, 3D, the hands and both exports. The hand split is the project's split point (Studio / Sheet Music). */
export const sharedViz = (v: VizSettings, splitPitch: number): VizSettings => ({
  lookaheadSec: v.lookaheadSec, visualSustain: v.visualSustain, simulatedPedalSec: v.simulatedPedalSec, velocityMode: v.velocityMode, noteWidth: v.noteWidth,
  handSplit: splitPitch, handColors: v.handColors ?? false, leftColor: v.leftColor ?? '#5aa9ff', rightColor: v.rightColor ?? '#ffa04d',
});
