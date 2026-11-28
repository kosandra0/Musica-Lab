/** Standard MIDI File parser/writer + note pairing. */
export type MidiEventType =
  | 'noteOn' | 'noteOff' | 'cc' | 'program' | 'pitchBend'
  | 'channelPressure' | 'polyPressure' | 'tempo' | 'timeSig' | 'meta';

export interface MidiEvent {
  tick: number;
  type: MidiEventType;
  channel: number;
  a?: number; // note / cc number / program / 14-bit bend
  b?: number; // velocity / cc value
  uspq?: number;
  num?: number;
  den?: number;
  metaType?: number;
  data?: number[];
}
export interface MidiTrack { name: string; events: MidiEvent[] }
export interface MidiDocument { format: 0 | 1 | 2; ppq: number; tracks: MidiTrack[] }

export class MidiParseError extends Error {}

class Reader {
  p = 0;
  constructor(public d: Uint8Array) {}
  u8(): number {
    if (this.p >= this.d.length) throw new MidiParseError('Unexpected end of MIDI data');
    return this.d[this.p++]!;
  }
  u16(): number { return (this.u8() << 8) | this.u8(); }
  u32(): number { return ((this.u8() << 24) | (this.u8() << 16) | (this.u8() << 8) | this.u8()) >>> 0; }
  vlq(): number {
    let v = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.u8();
      v = (v << 7) | (b & 0x7f);
      if (!(b & 0x80)) return v;
    }
    throw new MidiParseError('Bad variable-length quantity');
  }
  str(n: number): string {
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(this.u8());
    return s;
  }
}

export function parseMidi(data: Uint8Array): MidiDocument {
  const r = new Reader(data);
  if (r.str(4) !== 'MThd') throw new MidiParseError('Not a MIDI file (missing MThd)');
  const hl = r.u32();
  if (hl < 6) throw new MidiParseError('Bad header length');
  const format = r.u16();
  const nTracks = r.u16();
  const division = r.u16();
  r.p += hl - 6;
  if (format > 2) throw new MidiParseError('Unsupported MIDI format ' + format);
  if (division & 0x8000) throw new MidiParseError('SMPTE time division is not supported');
  if (division === 0) throw new MidiParseError('Zero PPQ');
  if (nTracks > 4096) throw new MidiParseError('Too many tracks');

  const tracks: MidiTrack[] = [];
  while (tracks.length < nTracks && r.p + 8 <= data.length) {
    const id = r.str(4);
    const len = r.u32();
    const end = Math.min(r.p + len, data.length);
    if (id !== 'MTrk') { r.p = end; continue; }
    const tr: MidiTrack = { name: '', events: [] };
    let tick = 0;
    let running = 0;
    while (r.p < end) {
      tick += r.vlq();
      let st = r.u8();
      if (st < 0x80) {
        if (!running) throw new MidiParseError('Running status without prior status');
        r.p--;
        st = running;
      }
      if (st === 0xff) {
        const mt = r.u8();
        const ml = r.vlq();
        const bytes: number[] = [];
        for (let i = 0; i < ml; i++) bytes.push(r.u8());
        if (mt === 0x51 && ml === 3) tr.events.push({ tick, type: 'tempo', channel: 0, uspq: (bytes[0]! << 16) | (bytes[1]! << 8) | bytes[2]! });
        else if (mt === 0x58 && ml >= 2) tr.events.push({ tick, type: 'timeSig', channel: 0, num: bytes[0]!, den: 2 ** bytes[1]! });
        else if (mt === 0x03) tr.name = String.fromCharCode(...bytes);
        else if (mt !== 0x2f) tr.events.push({ tick, type: 'meta', channel: 0, metaType: mt, data: bytes });
        running = 0;
      } else if (st === 0xf0 || st === 0xf7) {
        r.p += r.vlq();
        running = 0;
      } else {
        running = st;
        const ch = st & 15;
        const kind = st & 0xf0;
        const a = r.u8();
        if (kind === 0xc0) tr.events.push({ tick, type: 'program', channel: ch, a });
        else if (kind === 0xd0) tr.events.push({ tick, type: 'channelPressure', channel: ch, a });
        else {
          const b = r.u8();
          if (kind === 0x90) tr.events.push(b === 0 ? { tick, type: 'noteOff', channel: ch, a, b: 0 } : { tick, type: 'noteOn', channel: ch, a, b });
          else if (kind === 0x80) tr.events.push({ tick, type: 'noteOff', channel: ch, a, b });
          else if (kind === 0xa0) tr.events.push({ tick, type: 'polyPressure', channel: ch, a, b });
          else if (kind === 0xb0) tr.events.push({ tick, type: 'cc', channel: ch, a, b });
          else if (kind === 0xe0) tr.events.push({ tick, type: 'pitchBend', channel: ch, a: a | (b << 7) });
        }
      }
    }
    r.p = end;
    tracks.push(tr);
  }
  return { format: format as 0 | 1 | 2, ppq: division, tracks };
}

function pushVlq(n: number, out: number[]): void {
  const b = [n & 0x7f];
  while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80);
  out.push(...b);
}
const ORDER: Record<string, number> = { tempo: 0, timeSig: 0, meta: 0, program: 1, cc: 2, pitchBend: 2, noteOff: 3, noteOn: 4 };

export function writeMidi(doc: MidiDocument): Uint8Array {
  const out: number[] = [];
  const w16 = (v: number) => out.push((v >> 8) & 255, v & 255);
  const w32 = (v: number, o: number[] = out) => o.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
  out.push(0x4d, 0x54, 0x68, 0x64);
  w32(6);
  w16(doc.tracks.length > 1 ? 1 : doc.format);
  w16(doc.tracks.length);
  w16(doc.ppq);
  for (const tr of doc.tracks) {
    const t: number[] = [];
    let last = 0;
    if (tr.name) {
      pushVlq(0, t);
      t.push(0xff, 3);
      pushVlq(tr.name.length, t);
      for (const c of tr.name) t.push(c.charCodeAt(0) & 127);
    }
    const evs = tr.events
      .map((e, i) => ({ e, i }))
      .sort((x, y) => x.e.tick - y.e.tick || (ORDER[x.e.type] ?? 2) - (ORDER[y.e.type] ?? 2) || x.i - y.i);
    for (const { e } of evs) {
      pushVlq(e.tick - last, t);
      last = e.tick;
      const ch = e.channel & 15;
      switch (e.type) {
        case 'noteOn': t.push(0x90 | ch, e.a!, e.b!); break;
        case 'noteOff': t.push(0x80 | ch, e.a!, e.b ?? 0); break;
        case 'cc': t.push(0xb0 | ch, e.a!, e.b!); break;
        case 'polyPressure': t.push(0xa0 | ch, e.a!, e.b!); break;
        case 'program': t.push(0xc0 | ch, e.a!); break;
        case 'channelPressure': t.push(0xd0 | ch, e.a!); break;
        case 'pitchBend': t.push(0xe0 | ch, e.a! & 127, (e.a! >> 7) & 127); break;
        case 'tempo': t.push(0xff, 0x51, 3, (e.uspq! >> 16) & 255, (e.uspq! >> 8) & 255, e.uspq! & 255); break;
        case 'timeSig': t.push(0xff, 0x58, 4, e.num!, Math.round(Math.log2(e.den!)), 24, 8); break;
        case 'meta': t.push(0xff, e.metaType!); pushVlq(e.data!.length, t); t.push(...e.data!); break;
      }
    }
    pushVlq(0, t);
    t.push(0xff, 0x2f, 0);
    out.push(0x4d, 0x54, 0x72, 0x6b);
    w32(t.length);
    out.push(...t);
  }
  return Uint8Array.from(out);
}

export interface NoteEvent {
  id: string; channel: number; pitch: number; velocity: number;
  releaseVelocity: number; startTick: number; durationTicks: number;
  /** hand chosen by the user (Studio); absent = automatic from the split point. Never written to .mid files, kept in projects. */
  hand?: HandSide;
}
export type HandSide = 'left' | 'right';
/** The hand that plays a note: the user's choice if there is one, otherwise right at or above the split pitch. Used by notation, 2D, 3D and the hands. */
export const noteHand = (n: { pitch: number; hand?: HandSide }, splitPitch: number): HandSide => n.hand ?? (n.pitch >= splitPitch ? 'right' : 'left');

/**
 * Pairs noteOn/noteOff per (channel,pitch) FIFO, so overlapping same-pitch notes stay separate.
 * At equal ticks, noteOff sorts before noteOn so repeated notes do not merge.
 * Unterminated notes end at `endTick`.
 */
/**
 * Pairs note-ons with note-offs per channel and pitch, first-on with first-off.
 * Files: at one tick an off sorts before an on (a note ending where the same pitch restarts). Recordings (`arrivalOrder`): events are already in the order they
 * ARRIVED, so that order is kept at equal ticks: an off that arrived after its on must never be paired with an earlier or later note instead.
 */
export function pairNotes(events: MidiEvent[], endTick?: number, opts: { arrivalOrder?: boolean } = {}): NoteEvent[] {
  const sorted = events
    .filter(e => e.type === 'noteOn' || e.type === 'noteOff')
    .map((e, i) => ({ e, i }))
    .sort((x, y) => x.e.tick - y.e.tick || (opts.arrivalOrder || x.e.type === y.e.type ? x.i - y.i : x.e.type === 'noteOff' ? -1 : 1));
  const open = new Map<number, NoteEvent[]>();
  const notes: NoteEvent[] = [];
  let n = 0;
  for (const { e } of sorted) {
    const key = e.channel * 128 + e.a!;
    if (e.type === 'noteOn') {
      const note: NoteEvent = { id: 'n' + n++, channel: e.channel, pitch: e.a!, velocity: e.b!, releaseVelocity: 0, startTick: e.tick, durationTicks: 0 };
      let q = open.get(key);
      if (!q) { q = []; open.set(key, q); }
      q.push(note);
      notes.push(note);
    } else {
      const note = open.get(key)?.shift();
      if (note) { note.durationTicks = opts.arrivalOrder ? Math.max(1, e.tick - note.startTick) : e.tick - note.startTick; note.releaseVelocity = e.b ?? 0; }
    }
  }
  const lastTick = endTick ?? events.reduce((m, e) => Math.max(m, e.tick), 0);
  for (const q of open.values()) for (const note of q) note.durationTicks = Math.max(0, lastTick - note.startTick);
  return notes.sort((a, b) => a.startTick - b.startTick || a.pitch - b.pitch);
}

export function notesToEvents(notes: NoteEvent[]): MidiEvent[] {
  return notes.flatMap(n => [
    { tick: n.startTick, type: 'noteOn' as const, channel: n.channel, a: n.pitch, b: n.velocity },
    { tick: n.startTick + n.durationTicks, type: 'noteOff' as const, channel: n.channel, a: n.pitch, b: n.releaseVelocity },
  ]);
}
