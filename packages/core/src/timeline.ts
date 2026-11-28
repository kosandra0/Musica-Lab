/** Single authoritative musical timeline: integer ticks <-> microseconds <-> samples. */
export interface TempoChange { tick: number; uspq: number } // microseconds per quarter note
export interface TimeSigChange { tick: number; num: number; den: number }

export class MusicalTimeline {
  readonly tempos: TempoChange[];
  private readonly baseUs: number[];
  constructor(
    public readonly ppq: number,
    tempos: TempoChange[] = [],
    public readonly timeSigs: TimeSigChange[] = [{ tick: 0, num: 4, den: 4 }],
  ) {
    if (!Number.isInteger(ppq) || ppq <= 0) throw new Error('ppq must be a positive integer');
    const sorted = [...tempos].sort((a, b) => a.tick - b.tick);
    const dedup: TempoChange[] = [];
    for (const t of sorted) {
      if (dedup.length && dedup[dedup.length - 1]!.tick === t.tick) dedup[dedup.length - 1] = t;
      else dedup.push(t);
    }
    if (!dedup.length || dedup[0]!.tick > 0) dedup.unshift({ tick: 0, uspq: 500000 });
    this.tempos = dedup;
    this.baseUs = [0];
    for (let i = 1; i < dedup.length; i++) {
      const p = dedup[i - 1]!;
      this.baseUs.push(this.baseUs[i - 1]! + ((dedup[i]!.tick - p.tick) * p.uspq) / ppq);
    }
  }

  private segForTick(tick: number): number {
    let lo = 0;
    let hi = this.tempos.length - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (this.tempos[m]!.tick <= tick) lo = m;
      else hi = m - 1;
    }
    return lo;
  }

  /** Absolute microseconds, derived from the absolute tick (never accumulated). */
  ticksToMicros(tick: number): number {
    const i = this.segForTick(tick);
    const s = this.tempos[i]!;
    return this.baseUs[i]! + ((tick - s.tick) * s.uspq) / this.ppq;
  }
  ticksToSeconds(tick: number): number { return this.ticksToMicros(tick) / 1e6; }

  microsToTicks(us: number): number {
    let i = 0;
    for (let k = this.tempos.length - 1; k >= 0; k--) {
      if (this.baseUs[k]! <= us) { i = k; break; }
    }
    const s = this.tempos[i]!;
    return s.tick + ((us - this.baseUs[i]!) * this.ppq) / s.uspq;
  }
  secondsToTicks(sec: number): number { return this.microsToTicks(sec * 1e6); }

  ticksToSample(tick: number, sampleRate: number): number {
    return Math.round((this.ticksToMicros(tick) * sampleRate) / 1e6);
  }
  bpmAt(tick: number): number { return 6e7 / this.tempos[this.segForTick(tick)]!.uspq; }
}
