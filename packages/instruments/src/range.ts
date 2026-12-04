/**
 * Keys outside an instrument's sampled range (MuseScore_General's piano has samples only for keys 12-108) stay silent in a SoundFont
 * synthesizer. RangeRouter sits in front of a synthesizer and, for such a key, plays it one to three octaves nearer the middle on a hidden
 * channel that has the same instrument, controllers and tuning, plus a coarse tuning of the same number of octaves back, so the key sounds at
 * its true pitch. The MIDI notes themselves are never changed: this is only a rendering decision.
 *
 * The SAME router is used by live keyboard monitoring, Studio playback and the offline render behind audio and 2D/3D video export, so a key
 * sounds identical everywhere. Each render creates its own router (no state carries over between renders).
 */
import type { SpessaSynthProcessor } from 'spessasynth_core';

/** Furthest a silent key is moved to find a sample, in octaves. */
export const MAX_RANGE_OCTAVES = 3;
/** Controllers that belong to the channel itself (bank select, RPN/NRPN selection and data): never copied raw to the hidden channels. */
const OWN = new Set([0, 32, 6, 38, 96, 97, 98, 99, 100, 101]);
type Ctl = Parameters<SpessaSynthProcessor['controllerChange']>[1];
interface VoiceView { isActive: boolean; channel: number; midiNote: number; startTime: number }

export class RangeRouter {
  /** each source channel's instrument */
  private patch = new Map<number, { bank: number; lsb: number; program: number }>();
  /** hidden channels: source channel * 8 + octave slot -> synthesizer channel */
  private shadows = new Map<number, number>();
  private shadowSet = new Set<number>();
  /**
   * Where each held note of a key went, oldest first: source channel * 128 + key -> [synthesizer channel, key played], or null when it
   * played on its own channel. The synthesizer pairs every note-off with the OLDEST unreleased note-on of that key, so this is a queue too:
   * a key struck again while it still sounds gets two entries, and each note-off releases exactly one of them.
   */
  private sounding = new Map<number, ([number, number] | null)[]>();
  /** last value of every ordinary controller per source channel (copied to a hidden channel when it is created) */
  private ctl = new Map<number, Map<number, number>>();
  /** per source channel: selected RPN (msb, lsb) and the data last written to RPN 0 (bend range), 1 (fine tuning) and 2 (coarse tuning) */
  private rpn = new Map<number, { msb: number; lsb: number; data: Map<number, [number, number]> }>();
  private bendValue = new Map<number, number>();
  private pressure = new Map<number, number>();
  /** out-of-range keys played on a hidden channel, and keys that stayed silent (no sample within MAX_RANGE_OCTAVES) - diagnostics */
  remapped = 0; unplayable = 0;

  constructor(private readonly synth: SpessaSynthProcessor) {
    // Coarse tuning then changes only the pitch, not which sample is chosen (the hidden channels rely on this).
    synth.setSystemParameter('pitchBasedKeyShift', true);
  }

  private send(ch: number, c: number, v: number): void { this.synth.controllerChange(ch, c as Ctl, v); }
  private isShadow(ch: number): boolean { return this.shadowSet.has(ch); }

  /** a channel and its hidden copies */
  private targets(ch: number): number[] {
    const out = [ch];
    if (!this.isShadow(ch)) for (const [slot, to] of this.shadows) if (slot >> 3 === ch) out.push(to);
    return out;
  }
  private shadowsOf(ch: number): [number, number][] { // [synth channel, octaves]
    const out: [number, number][] = [];
    for (const [slot, to] of this.shadows) if (slot >> 3 === ch) out.push([to, (slot & 7) - MAX_RANGE_OCTAVES]);
    return out;
  }
  private writeRpn(to: number, msb: number, lsb: number, d: [number, number]): void {
    for (const [c, v] of [[101, msb], [100, lsb], [6, d[0]], [38, d[1]], [101, 127], [100, 127]] as const) this.send(to, c, v);
  }

  program(ch: number, bank: number, lsb: number, program: number): void {
    this.patch.set(ch, { bank, lsb, program });
    for (const to of this.targets(ch)) { this.send(to, 0, bank); this.send(to, 32, lsb); this.synth.programChange(to, program); }
  }

  private shadowOf(ch: number, octaves: number): number {
    const slot = ch * 8 + octaves + MAX_RANGE_OCTAVES;
    const known = this.shadows.get(slot); if (known !== undefined) return known;
    const s = this.synth, to = s.midiChannels.length;
    s.createMIDIChannel();
    this.shadows.set(slot, to); this.shadowSet.add(to);
    const p = this.patch.get(ch);
    if (p) { this.send(to, 0, p.bank); this.send(to, 32, p.lsb); s.programChange(to, p.program); }
    for (const [c, v] of this.ctl.get(ch) ?? []) this.send(to, c, v);
    const r = this.rpn.get(ch);
    for (const [k, d] of r?.data ?? []) if (k !== 2) this.writeRpn(to, 0, k, d);
    const coarse = r?.data.get(2)?.[0] ?? 64;
    this.writeRpn(to, 0, 2, [Math.max(0, Math.min(127, coarse + 12 * octaves)), 0]);
    const b = this.bendValue.get(ch); if (b !== undefined) s.pitchWheel(to, b);
    const pr = this.pressure.get(ch); if (pr !== undefined) s.channelPressure(to, pr);
    return to;
  }

  /** true when the last note-on of `key` on synthesizer channel `ch` started at least one voice (the bank has a sample for it) */
  private started(ch: number, key: number): boolean {
    const s = this.synth as unknown as { voices: VoiceView[]; currentTime: number };
    for (const v of s.voices) if (v.isActive && v.channel === ch && v.midiNote === key && v.startTime === s.currentTime) return true;
    return false;
  }

  noteOn(ch: number, key: number, vel: number): void {
    if (vel <= 0) { this.noteOff(ch, key); return; }
    const k = ch * 128 + key;
    let q = this.sounding.get(k); if (!q) this.sounding.set(k, q = []);
    this.synth.noteOn(ch, key, vel);
    if (ch === 9 || this.isShadow(ch) || this.started(ch, key)) { q.push(null); return; }
    const dir = key >= 64 ? 1 : -1; // silent key: try one, two, three octaves towards the middle
    for (let n = 1; n <= MAX_RANGE_OCTAVES; n++) {
      const played = key - 12 * n * dir; if (played < 0 || played > 127) break;
      const to = this.shadowOf(ch, n * dir);
      this.synth.noteOn(to, played, vel);
      if (this.started(to, played)) { q.push([to, played]); this.remapped++; return; }
      this.synth.noteOff(to, played); // keep that channel's note-on/off pairs matched
    }
    q.push(null); this.unplayable++;
  }
  noteOff(ch: number, key: number): void {
    const k = ch * 128 + key, q = this.sounding.get(k), s = q?.shift();
    if (s) this.synth.noteOff(s[0], s[1]);
    if (q && !q.length) this.sounding.delete(k);
    this.synth.noteOff(ch, key);
  }

  cc(ch: number, c: number, v: number): void {
    if (this.isShadow(ch)) { this.send(ch, c, v); return; }
    if (!OWN.has(c)) {
      for (const to of this.targets(ch)) this.send(to, c, v);
      let m = this.ctl.get(ch); if (!m) this.ctl.set(ch, m = new Map());
      if (c === 120 || c === 121 || c === 123) { // all sound off, reset all controllers, all notes off: no state worth copying
        if (c === 121) m.clear();
        for (const key of [...this.sounding.keys()]) if (key >> 7 === ch) this.sounding.delete(key);
      } else m.set(c, v);
      return;
    }
    this.send(ch, c, v);
    let r = this.rpn.get(ch); if (!r) this.rpn.set(ch, r = { msb: 127, lsb: 127, data: new Map() });
    if (c === 101) r.msb = v; else if (c === 100) r.lsb = v;
    else if (c === 98 || c === 99) { r.msb = 127; r.lsb = 127; } // NRPN selected: data no longer goes to an RPN
    else if ((c === 6 || c === 38) && r.msb === 0 && r.lsb <= 2) {
      const d = r.data.get(r.lsb) ?? [r.lsb === 2 ? 64 : 0, 0];
      if (c === 6) d[0] = v; else d[1] = v;
      r.data.set(r.lsb, d);
      // bend range and fine tuning follow on the hidden channels; coarse tuning keeps their octave offset
      for (const [to, oct] of this.shadowsOf(ch)) this.writeRpn(to, 0, r.lsb, r.lsb === 2 ? [Math.max(0, Math.min(127, d[0] + 12 * oct)), d[1]] : d);
    }
  }
  bend(ch: number, v: number): void { if (!this.isShadow(ch)) this.bendValue.set(ch, v); for (const to of this.targets(ch)) this.synth.pitchWheel(to, v); }
  channelPressure(ch: number, v: number): void { if (!this.isShadow(ch)) this.pressure.set(ch, v); for (const to of this.targets(ch)) this.synth.channelPressure(to, v); }
  polyPressure(ch: number, key: number, v: number): void {
    const q = this.sounding.get(ch * 128 + key), s = q?.[q.length - 1];
    if (s) this.synth.polyPressure(s[0], s[1], v); else this.synth.polyPressure(ch, key, v);
  }
  /** Forgets which keys sound where (after all-sound-off on every channel, for a seek or reset). Hidden channels and their setup stay. */
  clearSounding(): void { this.sounding.clear(); }
}
