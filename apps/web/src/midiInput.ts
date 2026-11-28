import type { MidiEvent } from '@musica-lab/core';

/** One captured message. `src` is the input port it came from and `seq` the arrival order over all ports; both are kept in the raw take. */
export interface RawMidi { micros: number; status: number; d1: number; d2: number; src?: string; seq?: number }

export function webMidiSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function' && window.isSecureContext;
}

/** Live input adapter. Permission is requested only when connect() is called (spec MID-01). */
export class WebMidiInput {
  private access: MIDIAccess | null = null;
  private handler: ((e: MIDIMessageEvent) => void) | null = null;
  private attached = new Set<string>();
  /** Ports whose messages are accepted. Nothing is listened to until the user (or a remembered choice) selects it: bridge ports such as loopMIDI often echo the same keys. */
  private selected = new Set<string>();
  private seq = 0;
  /** highest number of messages seen from a port that is not selected (diagnostics only, they are not recorded) */
  ignored = 0;
  /** Diagnostic mode: count messages of the ports that are NOT selected, without recording or sounding them (compare ports safely). */
  private diag = false; private diagAttached = new Set<string>();
  onDiag: (m: RawMidi, portId: string, portName: string) => void = () => {};
  setDiagnostic(on: boolean): void { this.diag = on; this.refresh(); }
  onState: (inputs: { id: string; name: string }[]) => void = () => {};
  onMessage: (m: RawMidi, inputId: string) => void = () => {};

  async connect(): Promise<void> {
    if (!webMidiSupported()) throw new Error('Web MIDI is not available in this browser or context. Import a MIDI file instead.');
    this.access = await navigator.requestMIDIAccess({ sysex: false });
    this.access.onstatechange = () => this.refresh();
    this.refresh();
  }
  /** Chooses which ports are listened to (exactly these, no others). Listeners are removed from ports that are no longer selected. */
  select(ids: string[]): void { this.selected = new Set(ids); this.refresh(); }
  get selectedIds(): string[] { return [...this.selected]; }

  private refresh(): void {
    if (!this.access) return;
    const list: { id: string; name: string }[] = [];
    const ids = new Set<string>();
    this.access.inputs.forEach(inp => {
      list.push({ id: inp.id, name: inp.name ?? 'Unknown device' });
      ids.add(inp.id);
      if (!this.selected.has(inp.id) && this.attached.has(inp.id)) { inp.onmidimessage = null; this.attached.delete(inp.id); }
      if (!this.selected.has(inp.id) && this.diag && !this.diagAttached.has(inp.id)) {
        inp.onmidimessage = e => { const d = e.data; if (d && d.length) this.onDiag({ micros: Math.round(e.timeStamp * 1000), status: d[0]!, d1: d[1] ?? 0, d2: d[2] ?? 0, src: inp.id }, inp.id, inp.name ?? ''); };
        this.diagAttached.add(inp.id);
      } else if (!this.diag && this.diagAttached.has(inp.id) && !this.selected.has(inp.id)) { inp.onmidimessage = null; this.diagAttached.delete(inp.id); }
      if (this.selected.has(inp.id) && !this.attached.has(inp.id)) {
        this.diagAttached.delete(inp.id);
        // one listener per input id: reconnects never add duplicates (MID-07)
        inp.onmidimessage = e => {
          const d = e.data;
          if (!d || d.length < 1) return;
          // e.timeStamp is in the performance.now() domain: monotonic, never Date.now()
          this.onMessage({ micros: Math.round(e.timeStamp * 1000), status: d[0]!, d1: d[1] ?? 0, d2: d[2] ?? 0, src: inp.id, seq: this.seq++ }, inp.id);
        };
        this.attached.add(inp.id);
      }
    });
    for (const id of [...this.attached]) if (!ids.has(id)) this.attached.delete(id);
    this.onState(list);
  }

  disconnect(): void {
    this.access?.inputs.forEach(i => { i.onmidimessage = null; });
    if (this.access) this.access.onstatechange = null;
    this.attached.clear();
    this.access = null;
    void this.handler;
  }
}

/**
 * Convert raw messages (relative to originMicros) to tick-based events at a fixed tempo. Nothing is quantized or delayed: a message's tick
 * is its exact time rounded to the nearest tick (at 480 PPQ and 120 BPM one tick is about 1.04 ms). Order of messages is preserved.
 * Note on, note off, control change (sustain CC64, modulation CC1 and every other controller), pitch bend, program change,
 * channel pressure and polyphonic pressure are kept; system messages (clock, active sensing) are ignored.
 */
export function rawToEvents(raw: RawMidi[], originMicros: number, ppq: number, uspq: number): MidiEvent[] {
  const out: MidiEvent[] = [];
  for (const m of raw) {
    const tick = Math.max(0, Math.round(((m.micros - originMicros) * ppq) / uspq));
    const ch = m.status & 15;
    const kind = m.status & 0xf0;
    if (kind === 0x90) out.push(m.d2 === 0 ? { tick, type: 'noteOff', channel: ch, a: m.d1, b: 0 } : { tick, type: 'noteOn', channel: ch, a: m.d1, b: m.d2 });
    else if (kind === 0x80) out.push({ tick, type: 'noteOff', channel: ch, a: m.d1, b: m.d2 });
    else if (kind === 0xb0) out.push({ tick, type: 'cc', channel: ch, a: m.d1, b: m.d2 });
    else if (kind === 0xe0) out.push({ tick, type: 'pitchBend', channel: ch, a: m.d1 | (m.d2 << 7) });
    else if (kind === 0xc0) out.push({ tick, type: 'program', channel: ch, a: m.d1 });
    else if (kind === 0xd0) out.push({ tick, type: 'channelPressure', channel: ch, a: m.d1 });
    else if (kind === 0xa0) out.push({ tick, type: 'polyPressure', channel: ch, a: m.d1, b: m.d2 });
  }
  return out;
}
