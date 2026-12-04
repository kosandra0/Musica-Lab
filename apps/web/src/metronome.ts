import { beatsBetween, countInBeats, type MusicalTimeline } from '@musica-lab/core';

export interface ClickOptions { volume: number; accentFirstBeat: boolean }

/**
 * Metronome clicks scheduled on the Web Audio clock (never setTimeout for timing): a short look-ahead loop hands each click to the
 * audio thread at an exact AudioContext time. Beat positions come from the SAME timeline (tempo map + time signature) that playback,
 * the visualizer and the video export use, so the click and the music cannot disagree.
 */
export class Clicker {
  private timer: ReturnType<typeof setInterval> | null = null;
  private live = new Set<OscillatorNode>();
  constructor(private readonly context: () => AudioContext, private readonly out?: () => AudioNode) {}

  /** One click at audio time `when`. Accent = higher pitch. */
  click(when: number, accent: boolean, volume: number): void {
    const ctx = this.context();
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = accent ? 1568 : 1046.5;
    const peak = Math.max(0.0002, 0.22 * volume * volume);
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(peak, when + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
    osc.connect(gain).connect(this.out?.() ?? ctx.destination); // the app's listening volume, not the project volume
    osc.start(when); osc.stop(when + 0.07);
    this.live.add(osc);
    osc.onended = () => { this.live.delete(osc); osc.disconnect(); gain.disconnect(); };
  }

  /** Clicks for the project while it plays: music second `fromSec` sounds at audio time `ctxTimeAtFrom`. Runs until stop(). */
  run(tl: MusicalTimeline, fromSec: number, ctxTimeAtFrom: number, o: ClickOptions): void {
    this.stop();
    let cursor = fromSec;
    const tick = () => {
      const horizon = fromSec + (this.context().currentTime - ctxTimeAtFrom) + 0.4;
      if (horizon <= cursor) return;
      for (const b of beatsBetween(tl, cursor, horizon)) this.click(ctxTimeAtFrom + (b.sec - fromSec), o.accentFirstBeat && b.downbeat, o.volume);
      cursor = horizon;
    };
    tick();
    this.timer = setInterval(tick, 60);
  }

  /** Schedules `bars` bars of count-in clicks ending at `originCtxTime`, then returns nothing; the caller starts music/recording at that time. */
  countIn(tl: MusicalTimeline, bars: number, originCtxTime: number, o: ClickOptions): void {
    for (const c of countInBeats(tl, bars)) this.click(originCtxTime + c.offsetSec, o.accentFirstBeat && c.downbeat, o.volume);
  }

  /** Length of a count-in in seconds (0 for none). */
  static countInSeconds(tl: MusicalTimeline, bars: number): number {
    const c = countInBeats(tl, bars);
    return c.length ? -c[0]!.offsetSec : 0;
  }

  stop(): void {
    if (this.timer !== null) { clearInterval(this.timer); this.timer = null; }
    for (const o of this.live) { try { o.stop(); } catch { /* already stopped */ } }
    this.live.clear();
  }
}
