import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import { DEFAULT_EFFECTS, LIMIT_KNEE } from '@musica-lab/instruments';
import { streamSpec } from '../src/instruments/composition';

describe('live playback', () => {
  it('the playback mixer uses the same limiter knee as the offline renderer', () => {
    expect(readFileSync(join(process.cwd(), 'apps', 'web', 'src', 'playback', 'player.worklet.ts'), 'utf8')).toContain(`const KNEE = ${LIMIT_KNEE};`);
  });
  it('sends the player the notes and tuning, but leaves effects to the mixer', () => {
    const notes: NoteEvent[] = [{ id: 'a', channel: 0, pitch: 60, velocity: 90, releaseVelocity: 0, startTick: 480, durationTicks: 480 }];
    const spec = streamSpec({ notes, controllers: [], timeline: new MusicalTimeline(480), channelInstruments: {}, defaultInstrument: 'sf-0-0-0', sampleRate: 48000, tailSec: 1, pedal: 'respect', effects: { ...structuredClone(DEFAULT_EFFECTS), enabled: true }, fineTuneCents: 20 });
    expect(spec.effects).toBeUndefined();
    expect(spec.events.filter(e => e.kind === 'noteOn').map(e => e.sample)).toEqual([24000]);
    expect(spec.events.some(e => e.kind === 'cc' && e.controller === 6)).toBe(true);
    expect(spec.totalSamples).toBe(96000);
  });
});
