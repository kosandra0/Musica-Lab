import { noteHand } from './midi';
import type { NoteEvent } from './midi';

/**
 * MIDI -> notation interpretation layer (spec section 7). Output is a NotationModel which is rendered to SVG/PDF (engrave.ts),
 * MusicXML and text. Interpretation rules (documented; MIDI does not record notation intent, so these are inferences the user can correct):
 *  - up to two rhythmic voices per staff: notes that start together with the same length form a chord; when a note is still held
 *    while others move (a held bass under a melody, a chord with different lengths), the held notes go to a second voice instead of
 *    being cut short. `voices: 'single'` restores the old one-voice reading (chord length = longest note, capped at the next onset).
 *  - tuplets (triplets, quintuplets) only inside a beat whose onsets ALL sit on the tuplet grid, at least two of them off the straight
 *    grid, and the straight grid explains them clearly worse. Near-misses stay straight. `tuplets: 'off'` disables this.
 *  - spelling follows `keyFifths` (sharps in sharp keys and C, flats in flat keys), unless `spelling` or a per-note override says otherwise.
 * Notation-only choices never change the MIDI notes they are built from.
 */
export interface NotationOptions {
  ppq: number;
  beatsPerBar: number;
  beatUnit: number;      // denominator: 4 = quarter
  gridDivisor?: number;  // quantise to 1/gridDivisor of a quarter (default 4 = sixteenths)
  splitPitch?: number;   // treble if pitch >= splitPitch (default 60)
  keyFifths?: number;
  title?: string;
  /** 'auto' (default): up to two voices per staff; 'single': one voice per staff. */
  voices?: 'auto' | 'single';
  /** 'auto' (default): detect triplets and quintuplets where the timing supports them; 'triplets': triplets only; 'off': none. */
  tuplets?: 'auto' | 'triplets' | 'off';
  /** Enharmonic spelling of black keys: follow the key (default), or always sharps / flats. */
  spelling?: 'key' | 'sharps' | 'flats';
  /** Per-note enharmonic override by note id: 1 = spell with a sharp, -1 = with a flat. Notation only. */
  spellOverrides?: Record<string, 1 | -1>;
  /** Beam grouping: within each beat (default), or none (flags only). */
  beaming?: 'beat' | 'none';
  /** Tempo marks to print (from the project's tempo map). */
  tempos?: { tick: number; bpm: number }[];
}

export interface NoteHead { pitch: number; tieStart: boolean; tieStop: boolean; /** enharmonic preference (1 sharp, -1 flat) from an override */ prefer?: 1 | -1 }
export interface Tuplet { actual: number; normal: number; start: boolean; stop: boolean }
export interface ScoreEvent { startDiv: number; durDiv: number; rest: boolean; heads: NoteHead[]; type: string; dots: number; voice?: 1 | 2; tuplet?: Tuplet }
/** `staves` holds voice 1 of each staff (always fills the bar); `voice2` holds the second voice where one is needed (empty otherwise). */
export interface Measure { number: number; staves: [ScoreEvent[], ScoreEvent[]]; voice2: [ScoreEvent[], ScoreEvent[]] }
export interface NotationModel { divisions: number; measureDiv: number; opts: NotationOptions; measures: Measure[]; tupletBeats: number; voice2Measures: number }

/** Note-value table in quarter-note multiples. */
const VALUES: { q: number; type: string; dots: number }[] = [
  { q: 4, type: 'whole', dots: 0 }, { q: 3, type: 'half', dots: 1 }, { q: 2, type: 'half', dots: 0 },
  { q: 1.5, type: 'quarter', dots: 1 }, { q: 1, type: 'quarter', dots: 0 },
  { q: 0.75, type: 'eighth', dots: 1 }, { q: 0.5, type: 'eighth', dots: 0 },
  { q: 0.375, type: '16th', dots: 1 }, { q: 0.25, type: '16th', dots: 0 },
  { q: 0.1875, type: '32nd', dots: 1 }, { q: 0.125, type: '32nd', dots: 0 },
];

/** Greedy split of a duration (in divisions) into representable note values. */
export function decomposeDuration(durDiv: number, divisions: number): { q: number; type: string; dots: number; div: number }[] {
  const out: { q: number; type: string; dots: number; div: number }[] = [];
  let rem = durDiv;
  while (rem > 0) {
    const v = VALUES.find(x => Math.round(x.q * divisions) <= rem && Math.round(x.q * divisions) > 0);
    if (!v) throw new Error(`Cannot represent duration ${rem} at ${divisions} divisions`);
    const div = Math.round(v.q * divisions);
    out.push({ ...v, div });
    rem -= div;
  }
  return out;
}

/** Beat length used for tuplet detection: one beat of a simple metre (none in compound metres, where triplet feel is the metre itself). */
const simpleBeat = (o: NotationOptions, divisions: number): number => (o.beatUnit === 8 && o.beatsPerBar % 3 === 0 && o.beatsPerBar > 3 ? 0 : Math.round((divisions * 4) / o.beatUnit));
const NORMAL: Record<number, number> = { 3: 2, 5: 4 };

/**
 * Beats (index -> tuplet size) where the onsets support a tuplet reading. Conservative on purpose:
 *  - the performance must follow the beat at all: in at least 60% of the beats that have notes, a note starts within 1/12 beat of the
 *    beat (a free-time recording has onsets everywhere, and some would land near tuplet positions by chance);
 *  - every onset in the beat lies within 20% of a tuplet step of the tuplet grid;
 *  - every onset at a tuplet position the straight grid does not share fits the tuplet grid at least twice as well as the straight grid;
 *  - triplets need both inner positions, quintuplets at least four of their five positions.
 */
export function detectTupletBeats(starts: readonly number[], beatDiv: number, gridDiv: number, allowed: readonly number[]): Map<number, number> {
  const out = new Map<number, number>();
  if (!beatDiv || !starts.length || !allowed.length) return out;
  const early = beatDiv / 12, byBeat = new Map<number, number[]>();
  for (const t of starts) { const b = Math.floor((t + early) / beatDiv); (byBeat.get(b) ?? byBeat.set(b, []).get(b)!).push(t - b * beatDiv); }
  const onBeat = [...byBeat.values()].filter(rel => rel.some(r => Math.abs(r) <= early)).length / byBeat.size;
  if (onBeat < 0.6) return out;
  for (const [b, rel] of byBeat) {
    let best = 0, bestErr = Infinity;
    for (const n of allowed) {
      if (beatDiv % n) continue;
      const u = beatDiv / n, tol = u * 0.2;
      const errT = rel.map(r => Math.abs(r - Math.round(r / u) * u));
      if (Math.max(...errT) > tol || rel.some(r => Math.round(r / u) >= n)) continue;
      const positions = new Set(rel.map(r => Math.round(r / u)));
      if (n === 3 ? !(positions.has(1) && positions.has(2)) : positions.size < 4) continue;
      const clear = rel.every((r, i) => {
        const k = Math.round(r / u); if (k === 0) return true;
        const pos = k * u; if (Math.abs(pos - Math.round(pos / gridDiv) * gridDiv) <= gridDiv * 0.25) return true; // a position both grids share
        const errS = Math.abs(r - Math.round(r / gridDiv) * gridDiv);
        return errT[i]! * 2 <= errS;
      });
      if (!clear) continue;
      const mean = errT.reduce((s, e) => s + e, 0) / errT.length;
      if (mean < bestErr) { best = n; bestErr = mean; }
    }
    if (best) out.set(b, best);
  }
  return out;
}

interface Placed { start: number; end: number; pitches: number[]; prefer: Map<number, 1 | -1>; voice: 1 | 2 }

export function buildNotation(notes: NoteEvent[], opts: NotationOptions): NotationModel {
  const divisions = opts.ppq;
  const grid = Math.max(1, Math.round(divisions / (opts.gridDivisor ?? 4)));
  const measureDiv = Math.round((opts.beatsPerBar * 4 * divisions) / opts.beatUnit);
  const split = opts.splitPitch ?? 60;
  const beatDiv = simpleBeat(opts, divisions);
  const allowed = opts.tuplets === 'off' ? [] : opts.tuplets === 'triplets' ? [3] : [3, 5];
  const globalPrefer: 1 | -1 | undefined = opts.spelling === 'sharps' ? 1 : opts.spelling === 'flats' ? -1 : undefined;

  const staffNotes: [NoteEvent[], NoteEvent[]] = [[], []];
  for (const n of notes) staffNotes[noteHand(n, split) === 'right' ? 0 : 1].push(n); // a hand the user chose decides the staff

  let tupletBeatCount = 0;
  const staffData = staffNotes.map(list => {
    const tb = allowed.length ? detectTupletBeats(list.map(n => n.startTick), beatDiv, grid, allowed) : new Map<number, number>();
    tupletBeatCount += tb.size;
    const early = beatDiv ? beatDiv / 12 : 0;
    const unitAt = (t: number): { u: number; b: number } => { if (!beatDiv) return { u: grid, b: -1 }; const b = Math.floor((t + early) / beatDiv); const n = tb.get(b); return n ? { u: beatDiv / n, b } : { u: grid, b: -1 }; };
    const snap = (t: number) => { const { u, b } = unitAt(t); if (b < 0) return Math.round(t / grid) * grid; const bs = b * beatDiv; return bs + Math.min(beatDiv, Math.max(0, Math.round((t - bs) / u) * u)); };
    const snapEnd = (start: number, end: number) => { const { u, b } = unitAt(Math.max(start, end - 1)); const e = b < 0 ? Math.round(end / grid) * grid : b * beatDiv + Math.round((end - b * beatDiv) / u) * u; return Math.max(start + unitAt(start).u, e); };
    const qn = list.map(n => { const s = snap(n.startTick); return { n, s, e: snapEnd(s, n.startTick + n.durationTicks) }; });
    return { tb, qn };
  });

  const endDiv = Math.max(measureDiv, ...staffData.flatMap(d => d.qn.map(x => x.e)));
  const nMeasures = Math.ceil(endDiv / measureDiv);
  const measures: Measure[] = Array.from({ length: nMeasures }, (_, i) => ({ number: i + 1, staves: [[], []] as [ScoreEvent[], ScoreEvent[]], voice2: [[], []] as [ScoreEvent[], ScoreEvent[]] }));

  staffData.forEach(({ tb, qn }, staffIdx) => {
    // ---- voice assignment ----
    const byStart = new Map<number, typeof qn>();
    for (const x of qn) (byStart.get(x.s) ?? byStart.set(x.s, []).get(x.s)!).push(x);
    const starts = [...byStart.keys()].sort((a, b) => a - b);
    const placed: Placed[] = [];
    const cur: Record<1 | 2, Placed | null> = { 1: null, 2: null };
    const mk = (s: number, grp: typeof qn, voice: 1 | 2, end?: number): Placed => {
      const prefer = new Map<number, 1 | -1>();
      for (const x of grp) { const o = opts.spellOverrides?.[x.n.id] ?? globalPrefer; if (o) prefer.set(x.n.pitch, o); }
      return { start: s, end: end ?? Math.max(...grp.map(x => x.e)), pitches: [...new Set(grp.map(x => x.n.pitch))].sort((a, b) => a - b), prefer, voice };
    };
    // overlaps up to an eighth note (or one grid step if coarser) are legato playing, not a second line: the earlier note is shortened
    const legato = Math.max(grid, Math.round(divisions / 2));
    const free = (p: Placed | null, s: number) => !p || p.end <= s || (p.end - s <= legato && p.end - s < (p.end - p.start) * 0.6);
    for (const s of starts) {
      const grp = byStart.get(s)!;
      if (opts.voices === 'single') { const p = mk(s, grp, 1); placed.push(p); cur[1] = p; continue; }
      const f1 = free(cur[1], s), f2 = free(cur[2], s);
      const lens = [...new Set(grp.map(x => x.e))];
      if (f1 && (f2 || !cur[2])) {
        if (lens.length === 1) { const p = mk(s, grp, 1); placed.push(p); cur[1] = p; }
        else {
          // different lengths at one onset: the part holding the highest note stays in voice 1, the rest becomes voice 2
          const top = grp.reduce((a, b) => (b.n.pitch > a.n.pitch ? b : a));
          const upper = grp.filter(x => x.e === top.e), lower = grp.filter(x => x.e !== top.e);
          const p1 = mk(s, upper, 1), p2 = mk(s, lower, 2); placed.push(p1, p2); cur[1] = p1; cur[2] = p2;
        }
      } else if (f1) { const p = mk(s, grp, 1); placed.push(p); cur[1] = p; }
      else if (f2) {
        // voice 1 is still sounding. If the new notes lie above it, they are the upper line: the held notes move to voice 2.
        const held = cur[1]!, lowNew = Math.min(...grp.map(x => x.n.pitch));
        const v2Clear = !placed.some(p => p.voice === 2 && p.end > held.start && p.start < held.end);
        if (lowNew > Math.max(...held.pitches) && v2Clear) { held.voice = 2; cur[2] = held; const p = mk(s, grp, 1); placed.push(p); cur[1] = p; }
        else { const p = mk(s, grp, 2); placed.push(p); cur[2] = p; }
      } else { const p = mk(s, grp, 1); placed.push(p); cur[1] = p; } // both voices busy: fall back to one line (the held note is shortened below)
    }
    // each voice is a monophonic line of chords: an event lasts at most until the next onset of its voice
    for (const v of [1, 2] as const) {
      const line = placed.filter(p => p.voice === v).sort((a, b) => a.start - b.start);
      line.forEach((p, i) => { const nx = line[i + 1]; if (nx && nx.start < p.end) p.end = nx.start; });
    }

    // ---- placement: split at bar lines and tuplet-beat edges, decompose into note values ----
    const tupletAt = (t: number): number => (beatDiv ? tb.get(Math.floor(t / beatDiv)) ?? 0 : 0);
    const emit = (voice: 1 | 2, start: number, dur: number, pitches: number[], prefer: Map<number, 1 | -1>) => {
      const cuts = new Set<number>([start, start + dur]);
      for (let b = Math.ceil(start / measureDiv) * measureDiv; b < start + dur; b += measureDiv) cuts.add(b);
      if (beatDiv) for (const [b] of tb) for (const c of [b * beatDiv, (b + 1) * beatDiv]) if (c > start && c < start + dur) cuts.add(c);
      const pts = [...cuts].sort((a, b) => a - b);
      const pieces: { s: number; d: number }[] = [];
      for (let i = 0; i + 1 < pts.length; i++) pieces.push({ s: pts[i]!, d: pts[i + 1]! - pts[i]! });
      const subs: { s: number; div: number; type: string; dots: number; n: number }[] = [];
      for (const pc of pieces) {
        const n = tupletAt(pc.s);
        if (n && pc.d < beatDiv) {
          const normal = NORMAL[n]!;
          let off = pc.s;
          for (const sv of decomposeDuration(Math.round((pc.d * n) / normal), divisions)) { const actual = Math.round((sv.div * normal) / n); subs.push({ s: off, div: actual, type: sv.type, dots: sv.dots, n }); off += actual; }
        } else { let off = pc.s; for (const sv of decomposeDuration(pc.d, divisions)) { subs.push({ s: off, div: sv.div, type: sv.type, dots: sv.dots, n: 0 }); off += sv.div; } }
      }
      subs.forEach((sv, i) => {
        const m = measures[Math.floor(sv.s / measureDiv)]!;
        const list = voice === 1 ? m.staves[staffIdx as 0 | 1] : m.voice2[staffIdx as 0 | 1];
        list.push({
          startDiv: sv.s, durDiv: sv.div, rest: pitches.length === 0, type: sv.type, dots: sv.dots, voice,
          heads: pitches.map(p => ({ pitch: p, tieStart: i < subs.length - 1, tieStop: i > 0, ...(prefer.get(p) ? { prefer: prefer.get(p)! } : {}) })),
          ...(sv.n ? { tuplet: { actual: sv.n, normal: NORMAL[sv.n]!, start: false, stop: false } } : {}),
        });
      });
    };
    const totalEnd = nMeasures * measureDiv;
    for (const v of [1, 2] as const) {
      const line = placed.filter(p => p.voice === v).sort((a, b) => a.start - b.start);
      if (v === 2 && !line.length) continue;
      let cursor = 0;
      for (const p of line) {
        if (p.start > cursor) emit(v, cursor, p.start - cursor, [], new Map());
        emit(v, p.start, p.end - p.start, p.pitches, p.prefer);
        cursor = p.end;
      }
      if (cursor < totalEnd) emit(v, cursor, totalEnd - cursor, [], new Map());
    }
    // a second voice is shown only in bars where it has notes
    for (const m of measures) if (m.voice2[staffIdx]!.every(e => e.rest)) m.voice2[staffIdx as 0 | 1] = [];
    // tuplet brackets: first and last event of each tuplet beat, per voice
    for (const m of measures) for (const list of [m.staves[staffIdx]!, m.voice2[staffIdx]!]) {
      let prevBeat = -1, last: ScoreEvent | null = null;
      for (const e of list) {
        if (!e.tuplet) { if (last?.tuplet) last.tuplet.stop = true; last = e; prevBeat = -1; continue; }
        const b = Math.floor(e.startDiv / beatDiv);
        if (b !== prevBeat) { if (last?.tuplet) last.tuplet.stop = true; e.tuplet.start = true; prevBeat = b; }
        last = e;
      }
      if (last?.tuplet) last.tuplet.stop = true;
    }
  });
  const voice2Measures = measures.filter(m => m.voice2[0].length || m.voice2[1].length).length;
  return { divisions, measureDiv, opts, measures, tupletBeats: tupletBeatCount, voice2Measures };
}

const STEPS_SHARP = [['C', 0], ['C', 1], ['D', 0], ['D', 1], ['E', 0], ['F', 0], ['F', 1], ['G', 0], ['G', 1], ['A', 0], ['A', 1], ['B', 0]] as const;
const STEPS_FLAT = [['C', 0], ['D', -1], ['D', 0], ['E', -1], ['E', 0], ['F', 0], ['G', -1], ['G', 0], ['A', -1], ['A', 0], ['B', -1], ['B', 0]] as const;
/**
 * Spelling of a MIDI pitch in a key: sharps in sharp keys and C, flats in flat keys. Exact for keys from five flats to five sharps
 * (the range the key detection uses); MIDI cannot say which enharmonic the composer meant, so this is a convention.
 */
export function spell(pitch: number, keyFifths = 0): { step: string; alter: number; octave: number } {
  const [step, alter] = (keyFifths < 0 ? STEPS_FLAT : STEPS_SHARP)[((pitch % 12) + 12) % 12]!;
  return { step, alter, octave: Math.floor(pitch / 12) - 1 };
}
/** Spelling of one notehead: a per-note or global enharmonic preference wins over the key. */
export const spellHead = (h: { pitch: number; prefer?: 1 | -1 }, keyFifths = 0) => spell(h.pitch, h.prefer ?? keyFifths);
const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B'], FLAT_ORDER = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];
/** Alteration the key signature gives a letter (+1 sharp, -1 flat, 0). */
export function keyAlter(step: string, keyFifths: number): number {
  if (keyFifths > 0) return SHARP_ORDER.slice(0, keyFifths).includes(step) ? 1 : 0;
  if (keyFifths < 0) return FLAT_ORDER.slice(0, -keyFifths).includes(step) ? -1 : 0;
  return 0;
}
/** Letters of the key signature in drawing order. */
export const keySignatureSteps = (keyFifths: number): string[] => (keyFifths >= 0 ? SHARP_ORDER.slice(0, keyFifths) : FLAT_ORDER.slice(0, -keyFifths));
/**
 * Key signature from the notes (-5 .. +5 fifths): the major scale that holds the most sounding time, ties going to fewer accidentals.
 * A minor key shares its relative major's signature, so it is found too. A suggestion: the user can override it.
 */
export function inferKeyFifths(notes: readonly { pitch: number; durationTicks: number }[]): number {
  if (!notes.length) return 0;
  const w = new Array<number>(12).fill(0);
  for (const n of notes) w[((n.pitch % 12) + 12) % 12]! += Math.max(1, n.durationTicks);
  let best = 0, bestScore = -1;
  for (const f of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5]) {
    const tonic = (((7 * f) % 12) + 12) % 12;
    const score = [0, 2, 4, 5, 7, 9, 11].reduce((s, d) => s + w[(tonic + d) % 12]!, 0);
    if (score > bestScore * 1.0001) { best = f; bestScore = score; }
  }
  return best;
}
export const KEY_NAMES: Record<number, string> = { [-5]: 'D♭ major / B♭ minor', [-4]: 'A♭ major / F minor', [-3]: 'E♭ major / C minor', [-2]: 'B♭ major / G minor', [-1]: 'F major / D minor', 0: 'C major / A minor', 1: 'G major / E minor', 2: 'D major / B minor', 3: 'A major / F♯ minor', 4: 'E major / C♯ minor', 5: 'B major / G♯ minor' };
/** Beat length used for beaming: a dotted quarter in compound metres (6/8, 9/8, 12/8), otherwise one beat of the time signature. */
export function beamBeatDiv(m: Pick<NotationModel, 'divisions' | 'opts'>): number {
  const { beatsPerBar: b, beatUnit: u } = m.opts;
  if (u === 8 && b % 3 === 0 && b > 3) return Math.round(m.divisions * 1.5);
  return Math.round((m.divisions * 4) / u);
}
const BEAMABLE = new Set(['eighth', '16th', '32nd']);
export const beamLevel = (type: string): number => (type === 'eighth' ? 1 : type === '16th' ? 2 : type === '32nd' ? 3 : 0);
/** Indices of events (sorted by start) that share a beam: consecutive, touching, beamable notes within one beat. Groups of one are left out. */
export function beamGroups(evs: readonly ScoreEvent[], measureStartDiv: number, beatDiv: number): number[][] {
  const groups: number[][] = []; let cur: number[] = [];
  const flush = () => { if (cur.length > 1) groups.push(cur); cur = []; };
  evs.forEach((e, i) => {
    if (e.rest || !BEAMABLE.has(e.type)) { flush(); return; }
    const prev = cur.length ? evs[cur[cur.length - 1]!]! : null;
    const sameBeat = prev && Math.floor((prev.startDiv - measureStartDiv) / beatDiv) === Math.floor((e.startDiv - measureStartDiv) / beatDiv);
    if (prev && (!sameBeat || prev.startDiv + prev.durDiv !== e.startDiv)) flush();
    cur.push(i);
  });
  flush();
  return groups;
}
const esc = (s: string) => s.replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]!));

export function toMusicXml(m: NotationModel): string {
  const o = m.opts;
  const x: string[] = [];
  x.push('<?xml version="1.0" encoding="UTF-8"?>');
  x.push('<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">');
  x.push('<score-partwise version="4.0">');
  x.push(`<work><work-title>${esc(o.title ?? 'Musica-Lab score')}</work-title></work>`);
  x.push('<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>');
  x.push('<part id="P1">');
  const fifths = o.keyFifths ?? 0, beat = beamBeatDiv(m);
  const tempoAt = tempoMarks(m);
  m.measures.forEach((me, mi) => {
    x.push(`<measure number="${me.number}">`);
    if (mi === 0) {
      x.push(`<attributes><divisions>${m.divisions}</divisions><key><fifths>${fifths}</fifths></key>` +
        `<time><beats>${o.beatsPerBar}</beats><beat-type>${o.beatUnit}</beat-type></time><staves>2</staves>` +
        '<clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>');
    }
    const bpm = tempoAt.get(mi);
    if (bpm) x.push(`<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${bpm}</per-minute></metronome></direction-type><staff>1</staff><sound tempo="${bpm}"/></direction>`);
    const lines: { evs: ScoreEvent[]; staff: number; voice: number; stem?: 'up' | 'down' }[] = [];
    me.staves.forEach((evs, si) => {
      const two = me.voice2[si]!.length > 0;
      lines.push({ evs, staff: si + 1, voice: si * 4 + 1, ...(two ? { stem: 'up' as const } : {}) });
      if (two) lines.push({ evs: me.voice2[si]!, staff: si + 1, voice: si * 4 + 2, stem: 'down' });
    });
    lines.forEach((ln, li) => {
      if (li > 0) x.push(`<backup><duration>${m.measureDiv}</duration></backup>`);
      const evs = ln.evs;
      const groups = o.beaming === 'none' ? [] : beamGroups(evs, mi * m.measureDiv, beat);
      const beamOf = new Map<number, string>(); for (const g of groups) g.forEach((idx, k) => beamOf.set(idx, k === 0 ? 'begin' : k === g.length - 1 ? 'end' : 'continue'));
      const accState = new Map<string, number>();
      for (const [ei, e] of evs.entries()) {
        const heads = e.rest ? [null] : e.heads;
        heads.forEach((h, hi) => {
          const parts: string[] = ['<note>'];
          if (hi > 0) parts.push('<chord/>');
          if (!h) parts.push('<rest/>');
          else { const sp = spellHead(h, fifths); parts.push(`<pitch><step>${sp.step}</step>${sp.alter ? `<alter>${sp.alter}</alter>` : ''}<octave>${sp.octave}</octave></pitch>`); }
          parts.push(`<duration>${e.durDiv}</duration>`);
          if (h?.tieStop) parts.push('<tie type="stop"/>');
          if (h?.tieStart) parts.push('<tie type="start"/>');
          parts.push(`<voice>${ln.voice}</voice><type>${e.type}</type>`);
          for (let d = 0; d < e.dots; d++) parts.push('<dot/>');
          if (h && !h.tieStop) { const sp = spellHead(h, fifths), k = sp.step + sp.octave, cur = accState.get(k) ?? keyAlter(sp.step, fifths); if (cur !== sp.alter) { parts.push(`<accidental>${sp.alter === 1 ? 'sharp' : sp.alter === -1 ? 'flat' : 'natural'}</accidental>`); accState.set(k, sp.alter); } }
          if (e.tuplet) parts.push(`<time-modification><actual-notes>${e.tuplet.actual}</actual-notes><normal-notes>${e.tuplet.normal}</normal-notes></time-modification>`);
          if (h && ln.stem) parts.push(`<stem>${ln.stem}</stem>`);
          parts.push(`<staff>${ln.staff}</staff>`);
          if (h && hi === 0 && beamOf.has(ei)) for (let lv = 1; lv <= beamLevel(e.type); lv++) parts.push(`<beam number="${lv}">${beamOf.get(ei)}</beam>`);
          const nots: string[] = [];
          if (h?.tieStop) nots.push('<tied type="stop"/>');
          if (h?.tieStart) nots.push('<tied type="start"/>');
          if (hi === 0 && e.tuplet?.start) nots.push(`<tuplet type="start" bracket="${beamOf.has(ei) ? 'no' : 'yes'}"/>`);
          if (hi === 0 && e.tuplet?.stop) nots.push('<tuplet type="stop"/>');
          if (nots.length) parts.push('<notations>' + nots.join('') + '</notations>');
          parts.push('</note>');
          x.push(parts.join(''));
        });
      }
    });
    x.push('</measure>');
  });
  x.push('</part>', '</score-partwise>');
  return x.join('\n');
}
/** Measure index -> tempo (BPM, rounded) where the tempo is set or changes (from `opts.tempos`). */
export function tempoMarks(m: Pick<NotationModel, 'measureDiv' | 'opts'>): Map<number, number> {
  const out = new Map<number, number>(); let last = -1;
  for (const t of [...(m.opts.tempos ?? [])].sort((a, b) => a.tick - b.tick)) {
    const bpm = Math.round(t.bpm); if (bpm === last || !(bpm > 0)) continue;
    out.set(Math.floor(t.tick / m.measureDiv), bpm); last = bpm;
  }
  return out;
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const nm = (p: number, f = 0) => (f < 0 ? FLAT_NAMES : NAMES)[p % 12]! + (Math.floor(p / 12) - 1);
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

/** Plain-text score: one line per measure per staff. */
export function toText(m: NotationModel): string {
  const lines: string[] = [`${m.opts.title ?? 'Musica-Lab score'} — ${m.opts.beatsPerBar}/${m.opts.beatUnit}, key ${KEY_NAMES[m.opts.keyFifths ?? 0] ?? 'C major / A minor'}`, 'Note names: scientific pitch notation (middle C = C4).', ''];
  for (const me of m.measures) {
    lines.push(`Measure ${me.number}`);
    const f = m.opts.keyFifths ?? 0;
    const one = (e: ScoreEvent) => (e.rest ? `r(${e.type}${'.'.repeat(e.dots)})` : `${e.heads.length > 1 ? '[' + e.heads.map(h => nm(h.pitch, h.prefer ?? f)).join(' ') + ']' : nm(e.heads[0]!.pitch, e.heads[0]!.prefer ?? f)}(${e.type}${'.'.repeat(e.dots)}${e.heads[0]!.tieStart ? '~' : ''})`);
    const fmt = (evs: ScoreEvent[]) => { const out: string[] = []; for (const e of evs) { if (e.tuplet?.start) out.push(`${e.tuplet.actual}:${e.tuplet.normal}{`); out.push(one(e)); if (e.tuplet?.stop) out.push('}'); } return out.join(' ').replace(/\{ /g, '{').replace(/ \}/g, '}'); };
    me.staves.forEach((evs, si) => {
      lines.push(`  ${si === 0 ? 'RH' : 'LH'}: ${fmt(evs)}`);
      if (me.voice2[si]!.length) lines.push(`  ${si === 0 ? 'RH' : 'LH'} voice 2: ${fmt(me.voice2[si]!)}`);
    });
  }
  return lines.join('\n');
}

export function toMarkdown(m: NotationModel): string {
  return `# ${m.opts.title ?? 'Musica-Lab score'}\n\n*Time signature ${m.opts.beatsPerBar}/${m.opts.beatUnit}, ${m.measures.length} measures*\n\n` +
    '```text\n' + toText(m) + '\n```\n';
}
