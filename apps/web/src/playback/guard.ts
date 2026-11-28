/**
 * Keeps a played video's picture with its sound. A <video> element has one clock, driven by the audio: when the decoder falls
 * behind, the sound carries on over a frozen picture. This decides when to hold both and rejoin them, and when to give up.
 * Pure (no DOM), so it is unit-tested.
 */
export const GUARD = {
  /** Sound this far ahead of the last picture shown is a visible fault. */
  maxAheadSec: 0.5,
  /** No new picture for this long while playing is a frozen picture. */
  maxFrozenMs: 750,
  /** This many holds inside the window means this computer cannot play this file. */
  giveUpHolds: 3,
  windowMs: 20_000,
  /** After starting, seeking or rejoining, the decoder gets this long to deliver pictures. */
  graceMs: 1500,
};

export interface GuardSample { nowMs: number; clockSec: number; frameSec: number; lastFrameMs: number }
export type GuardAction = 'ok' | 'hold' | 'give-up';

export class PlaybackGuard {
  private holds: number[] = [];
  private quietUntil = 0;
  maxAheadSec = 0;
  totalHolds = 0;

  /** Call on play, seek and rejoin. */
  settle(nowMs: number): void { this.quietUntil = nowMs + GUARD.graceMs; }
  reset(): void { this.holds = []; this.quietUntil = 0; this.maxAheadSec = 0; this.totalHolds = 0; }

  check(s: GuardSample): GuardAction {
    if (s.nowMs < this.quietUntil) return 'ok';
    const ahead = s.clockSec - s.frameSec;
    const frozen = s.nowMs - s.lastFrameMs;
    if (ahead > this.maxAheadSec) this.maxAheadSec = ahead;
    // a frozen picture only matters if the sound has really moved on (a still clock is ordinary buffering)
    if (!(ahead > GUARD.maxAheadSec || (frozen > GUARD.maxFrozenMs && ahead > 0.25))) return 'ok';
    this.holds = [...this.holds.filter(t => s.nowMs - t < GUARD.windowMs), s.nowMs];
    this.totalHolds++;
    this.settle(s.nowMs);
    return this.holds.length >= GUARD.giveUpHolds ? 'give-up' : 'hold';
  }
}

/** What was measured on the owner's computer (GeForce GT 710): hardware players cannot keep up above Full HD. */
export function externalPlayerWarning(width: number, height: number, fps: number): string | null {
  if (width * height <= 1920 * 1080) return null;
  return `${width}×${height} at ${Math.round(fps)} FPS is above what this PC's graphics card can decode smoothly in ordinary video players (measured: about 32 FPS at 1440p), so the picture may freeze while the sound carries on. The file itself is fine. Play it with the player below, or make a playback copy.`;
}

export const PROFILES = [
  { id: 'compat', name: 'Compatibility', res: '720', fps: '30', quality: 'high', hint: '720p 30 · plays almost anywhere' },
  { id: 'balanced', name: 'Balanced', res: '1080', fps: '60', quality: 'high', hint: '1080p 60 · smooth on this PC' },
  { id: 'high', name: 'High Quality', res: '1440', fps: '60', quality: 'ultra', hint: '1440p 60 · needs a capable player' },
  { id: 'ultra', name: 'Ultra', res: '1440', fps: '90', quality: 'ultra', hint: '1440p 90 master · needs a capable player' },
] as const;
