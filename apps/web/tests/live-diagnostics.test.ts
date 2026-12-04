import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LiveCore, LIVE_VOICES } from '../src/instruments/liveCore';

// Counters behind Settings → Audio → Show audio diagnostics. They are read about every 43 ms, never per note.
describe('live engine diagnostics counters', () => {
  it('report voices, early fades, out-of-range keys and background unpacking honestly', async () => {
    const file = readFileSync(join(process.cwd(), 'apps', 'web', 'public', 'soundfonts', 'MuseScore_General.sf3'));
    const core = new LiveCore(48000, () => {});
    expect(core.diagnostics()).toMatchObject({ voices: 0, ready: false });
    await core.handle({ type: 'start', bank: file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), extra: [], keep: [], channels: [{ channel: 0, bank: 0, program: 0 }] });
    const l = new Float32Array(128), r = new Float32Array(128), run = (n: number) => { for (let i = 0; i < n; i++) core.render(l, r); };
    const d0 = core.diagnostics();
    expect(d0).toMatchObject({ voices: 0, cap: LIVE_VOICES, stolen: 0, remapped: 0, unplayable: 0, ready: true });
    expect(d0.warming).toBeGreaterThan(0);

    void core.handle({ type: 'event', ev: { k: 'on', ch: 0, a: 60, b: 100 } }); run(4);
    expect(core.diagnostics().voices).toBeGreaterThan(0);

    void core.handle({ type: 'event', ev: { k: 'on', ch: 0, a: 120, b: 100 } }); run(4); // above the piano's samples (12-108)
    expect(core.diagnostics().remapped).toBe(1);

    void core.handle({ type: 'event', ev: { k: 'cc', ch: 0, a: 64, b: 127 } }); // pedal down: nothing is released
    for (let k = 0; k < 160; k++) { void core.handle({ type: 'event', ev: { k: 'on', ch: 0, a: 30 + (k % 70), b: 90 } }); void core.handle({ type: 'event', ev: { k: 'off', ch: 0, a: 30 + (k % 70) } }); run(1); }
    const d = core.diagnostics();
    expect(d.stolen).toBeGreaterThan(0);                 // the oldest sounds faded early to keep headroom
    expect(d.voices).toBeLessThanOrEqual(LIVE_VOICES);
  }, 60000);
});
