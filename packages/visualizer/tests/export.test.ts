import { describe, expect, it } from 'vitest';
import { MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import { planExport2D } from '../src';

const tl = new MusicalTimeline(480); // 960 ticks per second
const note: NoteEvent = { id: 'a', channel: 0, pitch: 60, velocity: 90, releaseVelocity: 0, startTick: 960, durationTicks: 480 }; // 1.0 s .. 1.5 s
const base = { notes: [note], timeline: tl, fps: 30, sampleRate: 48000, tailSec: 1 } as const;

describe('shared export plan', () => {
  it('derives frame and sample counts from the timeline: ceil(duration * fps) and round(duration * rate)', () => {
    const { plan } = planExport2D({ ...base, cc64: [], audioPedal: 'respect' });
    expect(plan.durationSec).toBeCloseTo(2.5, 9); // 1.5 s note end + 1 s tail
    expect(plan.frameCount).toBe(75); expect(plan.sampleCount).toBe(120000);
    for (const fps of [30, 60, 90]) expect(planExport2D({ ...base, fps, cc64: [], audioPedal: 'respect' }).plan.frameCount).toBe(Math.ceil(2.5 * fps));
  });
  it('is deterministic', () => {
    const a = planExport2D({ ...base, cc64: [], audioPedal: 'respect' }), b = planExport2D({ ...base, cc64: [], audioPedal: 'respect' });
    expect(a.plan).toEqual(b.plan);
  });
  it('covers the audible pedal ring-out, and a visual-only pedal extends the video but not the audio length rule', () => {
    const cc = [{ tick: 0, value: 127 }, { tick: 4800, value: 0 }]; // pedal until 5.0 s
    const audioOn = planExport2D({ ...base, cc64: cc, audioPedal: 'respect', shared: { visualSustain: 'off' } });
    expect(audioOn.plan.durationSec).toBeCloseTo(6, 9);                                    // audio rings until the pedal lifts (5 s) + tail
    const audioOffVisualOn = planExport2D({ ...base, cc64: cc, audioPedal: 'ignore', shared: { visualSustain: 'cc64' } });
    expect(audioOffVisualOn.plan.durationSec).toBeCloseTo(6, 9);                           // the picture still shows the pedal tail, so the file is as long
    const neither = planExport2D({ ...base, cc64: cc, audioPedal: 'ignore', shared: { visualSustain: 'off' } });
    expect(neither.plan.durationSec).toBeCloseTo(2.5, 9);
  });
  it('follows tempo changes', () => {
    const fast = new MusicalTimeline(480, [{ tick: 0, uspq: 250000 }]); // 240 BPM: everything takes half as long
    expect(planExport2D({ ...base, timeline: fast, cc64: [], audioPedal: 'respect' }).plan.durationSec).toBeCloseTo(1.75, 9);
  });
});
