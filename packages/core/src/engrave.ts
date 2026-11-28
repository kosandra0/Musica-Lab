import { beamBeatDiv, beamGroups, beamLevel, keyAlter, keySignatureSteps, spell, spellHead, tempoMarks, KEY_NAMES, type NoteHead, type NotationModel, type ScoreEvent } from './notation';
import { GLYPHS } from './glyphs';

/**
 * Grand-staff engraver. Pure function: NotationModel -> a display list per page (vector primitives + text), rendered to SVG strings
 * (screen, PNG) and to a vector PDF (pdf.ts) from the same list, so every export shows the same score.
 * Music symbols are SMuFL outlines from the Bravura font (SIL OFL 1.1, see glyphs.ts) drawn as vector paths; titles, tempo, key and
 * numbers are real text. Draws: clefs, key and time signatures, noteheads (seconds in chords on both sides of the stem), stems, flags,
 * beams within each beat, rests, dots, accidentals (with naturals, carried to the end of the bar), ledger lines, ties, two voices per
 * staff (voice 1 stems up, voice 2 stems down), tuplet numbers and brackets, tempo marks.
 * Limitations (honest): horizontal beams, no slurs (MIDI has none), no cross-staff beams, simple collision handling between voices.
 * Output is black ink on paper regardless of the app theme.
 */
export interface EngraveOptions {
  scale?: number;           // 0.6 .. 2
  pageWidth?: number;       // px at scale 1 (96 px per inch)
  pageHeight?: number;
  systemsPerPage?: number;
  title?: string;
  /** print a key / time / tempo line under the title (default true) */
  subtitle?: boolean;
}
export type Prim =
  | { t: 'line'; x1: number; y1: number; x2: number; y2: number; w: number; grey?: boolean }
  | { t: 'rect'; x: number; y: number; w: number; h: number; attr?: string }
  | { t: 'glyph'; g: string; x: number; y: number; size: number; attr?: string; /** notehead / rest: [start, end) in ticks */ ticks?: [number, number] }
  | { t: 'shape'; d: string; attr?: string }                 // filled path in page coordinates (M/L/C/Z, absolute)
  | { t: 'text'; x: number; y: number; s: string; size: number; anchor: 'start' | 'middle' | 'end'; font: 'serif' | 'sans'; bold?: boolean; grey?: boolean };
export interface EngravedScore {
  pages: string[]; display: Prim[][]; pageCount: number; systems: number; measures: number; pageWidth: number; pageHeight: number;
  /** where each measure was drawn (page, left x, width, staff-system top) */
  measureBoxes: { page: number; x: number; w: number; top: number; startTick: number; endTick: number }[];
  /** x of every event onset (both voices, both staves) by tick, for following the music in time */
  anchors: { page: number; tick: number; x: number }[];
}

const GAP = 8;                 // staff line spacing (one staff space)
const STAFF_H = GAP * 4;
const STAFF_DISTANCE = 78;     // between treble bottom line and bass top line
const SYSTEM_H = STAFF_H * 2 + STAFF_DISTANCE + 70;
const MARGIN = 46;
const CLEF_W = 56;
const EM = GAP * 4;            // glyph size: one em = four staff spaces
const K = EM / 1000;           // font units -> px
const HW = (GAP * 295) / 250 / 2; // half the width of a black notehead
const STEM_W = 1.1;
const INK = '#1b1b1f';
const STEP_INDEX: Record<string, number> = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
const n = (v: number) => (Math.round(v * 100) / 100).toString();
const esc = (s: string) => s.replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]!));

/** Diatonic step index of a pitch (octave*7 + letter), e.g. C4 = 28, E4 = 30. */
export const dia = (pitch: number, keyFifths = 0): number => { const sp = spell(pitch, keyFifths); return sp.octave * 7 + STEP_INDEX[sp.step]!; };
const diaHead = (h: NoteHead, keyFifths: number): number => { const sp = spellHead(h, keyFifths); return sp.octave * 7 + STEP_INDEX[sp.step]!; };
const BOTTOM_DIA = [4 * 7 + 2, 2 * 7 + 4]; // treble: E4, bass: G2

/** y of a pitch for a staff whose bottom line is at `bottomY`. */
export function pitchY(pitch: number, staff: 0 | 1, bottomY: number, keyFifths = 0): number {
  return bottomY - ((dia(pitch, keyFifths) - BOTTOM_DIA[staff]!) * GAP) / 2;
}
const headY = (h: NoteHead, staff: 0 | 1, bottomY: number, keyFifths: number) => bottomY - ((diaHead(h, keyFifths) - BOTTOM_DIA[staff]!) * GAP) / 2;
/** Staff positions (letter, octave) of key-signature symbols, in the usual zig-zag. */
const KEY_POS: Record<'sharp' | 'flat', [Record<string, number>, Record<string, number>]> = {
  sharp: [{ F: 5, C: 5, G: 5, D: 5, A: 4, E: 5, B: 4 }, { F: 3, C: 3, G: 3, D: 3, A: 2, E: 3, B: 2 }],
  flat: [{ B: 4, E: 5, A: 4, D: 5, G: 4, C: 5, F: 4 }, { B: 2, E: 3, A: 2, D: 3, G: 2, C: 3, F: 2 }],
};
const ACC_GLYPH: Record<number, string> = { 1: 'accidentalSharp', [-1]: 'accidentalFlat', 0: 'accidentalNatural' };
const REST_GLYPH: Record<string, string> = { whole: 'restWhole', half: 'restHalf', quarter: 'restQuarter', eighth: 'rest8th', '16th': 'rest16th', '32nd': 'rest32nd' };
const FLAG_GLYPH: Record<string, [string, string]> = { eighth: ['flag8thUp', 'flag8thDown'], '16th': ['flag16thUp', 'flag16thDown'], '32nd': ['flag32ndUp', 'flag32ndDown'] };
const gw = (g: string, size = EM) => (GLYPHS[g]?.adv ?? 250) * (size / 1000);

function distinctOnsets(m: NotationModel['measures'][number]): number {
  const s = new Set<number>();
  for (const st of [...m.staves, ...m.voice2]) for (const e of st) s.add(e.startDiv);
  return s.size;
}

export function engrave(model: NotationModel, o: EngraveOptions = {}): EngravedScore {
  const pageW = o.pageWidth ?? 820, pageH = o.pageHeight ?? 1060;
  const HEAD = 34; // room under the title and subtitle on the first page
  const perPage = o.systemsPerPage ?? Math.max(1, Math.floor((pageH - MARGIN * 2 - 40 - HEAD) / SYSTEM_H));
  const usable = pageW - MARGIN * 2;
  const fifths = model.opts.keyFifths ?? 0, keyW = Math.abs(fifths) * 9 + (fifths ? 6 : 0), beat = beamBeatDiv(model);
  const minW = model.measures.map(m => Math.max(120, 30 + distinctOnsets(m) * 30));
  const tempos = tempoMarks(model);

  // break into systems
  const systems: number[][] = [];
  let cur: number[] = [], used = CLEF_W + 30;
  model.measures.forEach((_, i) => {
    if (cur.length && used + minW[i]! > usable) { systems.push(cur); cur = []; used = CLEF_W; }
    cur.push(i); used += minW[i]!;
  });
  if (cur.length) systems.push(cur);

  const display: Prim[][] = [];
  const measureBoxes: EngravedScore['measureBoxes'] = [], anchors: EngravedScore['anchors'] = [];
  const pageCount = Math.max(1, Math.ceil(systems.length / perPage));
  for (let pg = 0; pg < pageCount; pg++) {
    const P: Prim[] = [];
    if (pg === 0) {
      P.push({ t: 'text', x: pageW / 2, y: MARGIN - 6, s: o.title ?? model.opts.title ?? 'Untitled', size: 22, anchor: 'middle', font: 'serif' });
      if (o.subtitle !== false) {
        const first = tempos.get(0);
        const sub = [`Key: ${(KEY_NAMES[fifths] ?? 'C major / A minor').replace(/♭/g, 'b').replace(/♯/g, '#')}`, `Time: ${model.opts.beatsPerBar}/${model.opts.beatUnit}`, ...(first ? [`Tempo: ${first} BPM`] : [])].join('   ·   ');
        P.push({ t: 'text', x: pageW / 2, y: MARGIN + 12, s: sub, size: 10, anchor: 'middle', font: 'sans', grey: true });
      }
    }
    P.push({ t: 'text', x: pageW - MARGIN, y: pageH - 18, s: `${pg + 1} / ${pageCount}`, size: 10, anchor: 'end', font: 'sans', grey: true });
    systems.slice(pg * perPage, (pg + 1) * perPage).forEach((sys, si) => {
      const top = MARGIN + 36 + (pg === 0 ? HEAD : 0) + si * SYSTEM_H;
      const trebleBottom = top + STAFF_H, bassBottom = trebleBottom + STAFF_DISTANCE + STAFF_H;
      const bottoms = [trebleBottom, bassBottom];
      const first = pg * perPage + si === 0;
      const startX = MARGIN + CLEF_W + keyW + (first ? 26 : 0);
      const total = usable - CLEF_W - keyW - (first ? 26 : 0);
      const sumMin = sys.reduce((s, i) => s + minW[i]!, 0);
      const isLast = pg * perPage + si === systems.length - 1;
      const stretch = isLast ? Math.min(total / sumMin, 1.35) : total / sumMin;
      const endX = isLast ? startX + sumMin * stretch : pageW - MARGIN;
      for (const [k, b] of bottoms.entries()) {
        for (let l = 0; l < 5; l++) P.push({ t: 'line', x1: MARGIN, x2: endX, y1: b - l * GAP, y2: b - l * GAP, w: 0.9 });
        P.push(k === 0 ? { t: 'glyph', g: 'gClef', x: MARGIN + 6, y: b - GAP, size: EM } : { t: 'glyph', g: 'fClef', x: MARGIN + 6, y: b - GAP * 3, size: EM });
        // key signature (every system)
        keySignatureSteps(fifths).forEach((st, i) => { const oct = KEY_POS[fifths > 0 ? 'sharp' : 'flat'][k]![st]!; const y = b - (((oct * 7 + STEP_INDEX[st]!) - BOTTOM_DIA[k]!) * GAP) / 2; P.push({ t: 'glyph', g: ACC_GLYPH[fifths > 0 ? 1 : -1]!, x: MARGIN + CLEF_W - 8 + i * 9, y, size: EM, attr: `data-key="${fifths > 0 ? 'sharp' : 'flat'}"` }); });
      }
      P.push({ t: 'line', x1: MARGIN, x2: MARGIN, y1: trebleBottom - STAFF_H, y2: bassBottom, w: 1.4 });
      if (first) {
        const ts = model.opts, tx = MARGIN + CLEF_W + keyW + 8;
        for (const b of bottoms) {
          const digits = (v: number, y: number) => { const s = String(v), w = [...s].reduce((a, c) => a + gw('timeSig' + c), 0); let x = tx - w / 2; for (const c of s) { P.push({ t: 'glyph', g: 'timeSig' + c, x, y, size: EM, attr: 'data-time="1"' }); x += gw('timeSig' + c); } };
          digits(ts.beatsPerBar, b - GAP * 3); digits(ts.beatUnit, b - GAP);
        }
      }
      let x = startX;
      sys.forEach((mi, k) => {
        const w = minW[mi]! * stretch;
        const me = model.measures[mi]!;
        if (k > 0 || !first) P.push({ t: 'text', x: x + 2, y: trebleBottom - STAFF_H - 10, s: String(me.number), size: 9, anchor: 'start', font: 'sans', grey: true });
        const bpm = tempos.get(mi);
        if (bpm && mi > 0) { P.push({ t: 'glyph', g: 'metNoteQuarterUp', x: x + 14, y: trebleBottom - STAFF_H - 22, size: 24 }); P.push({ t: 'text', x: x + 14 + gw('metNoteQuarterUp', 24) + 2, y: trebleBottom - STAFF_H - 22, s: `= ${bpm}`, size: 11, anchor: 'start', font: 'sans' }); }
        else if (bpm && mi === 0) { P.push({ t: 'glyph', g: 'metNoteQuarterUp', x: startX, y: trebleBottom - STAFF_H - 24, size: 24 }); P.push({ t: 'text', x: startX + gw('metNoteQuarterUp', 24) + 2, y: trebleBottom - STAFF_H - 24, s: `= ${bpm}`, size: 11, anchor: 'start', font: 'sans' }); }
        const xOf = (e: ScoreEvent) => x + 16 + ((e.startDiv - mi * model.measureDiv) / model.measureDiv) * (w - 32);
        measureBoxes[mi] = { page: pg, x, w, top: trebleBottom - STAFF_H, startTick: mi * model.measureDiv, endTick: (mi + 1) * model.measureDiv };
        { const seen = new Set<number>(); for (const evs of [...me.staves, ...me.voice2]) for (const e of evs) if (!seen.has(e.startDiv)) { seen.add(e.startDiv); anchors.push({ page: pg, tick: e.startDiv, x: xOf(e) }); } }
        ([0, 1] as const).forEach(staff => {
          const bottom = bottoms[staff]!;
          const two = me.voice2[staff].length > 0;
          const v1 = me.staves[staff], v2 = me.voice2[staff];
          const v1Heads = new Map<number, Set<number>>(); // startDiv -> diatonic steps of voice 1 (to nudge clashing voice-2 heads)
          for (const e of v1) if (!e.rest) v1Heads.set(e.startDiv, new Set(e.heads.map(h => diaHead(h, fifths))));
          for (const [voice, evs] of [[1, v1], [2, v2]] as const) {
            const stem: 'auto' | 'up' | 'down' = two ? (voice === 1 ? 'up' : 'down') : 'auto';
            const xs = evs.map(e => { let ex = xOf(e); if (voice === 2) { const o1 = v1Heads.get(e.startDiv); if (o1 && e.heads.some(h => { const d = diaHead(h, fifths); return o1.has(d) || o1.has(d + 1) || o1.has(d - 1); })) ex += HW * 2 + 1; } return ex; });
            drawVoice(P, evs, xs, staff, bottom, fifths, stem, two ? voice : 0, model.opts.beaming === 'none' ? [] : beamGroups(evs, mi * model.measureDiv, beat), x + w);
          }
        });
        const bx = x + w;
        const finalBar = mi === model.measures.length - 1;
        if (finalBar) { P.push({ t: 'line', x1: bx - 5, x2: bx - 5, y1: trebleBottom - STAFF_H, y2: bassBottom, w: 1 }); P.push({ t: 'rect', x: bx - 2.6, y: trebleBottom - STAFF_H, w: 2.6, h: bassBottom - trebleBottom + STAFF_H, attr: 'data-final="1"' }); }
        else P.push({ t: 'line', x1: bx, x2: bx, y1: trebleBottom - STAFF_H, y2: bassBottom, w: 1 });
        x += w;
      });
    });
    display.push(P);
  }
  const pages = display.map((P, i) => toSvg(P, pageW, pageH, i));
  anchors.sort((a, b) => a.tick - b.tick);
  return { pages, display, pageCount, systems: systems.length, measures: model.measures.length, pageWidth: pageW, pageHeight: pageH, measureBoxes, anchors };
}

/**
 * The whole score as ONE long grand-staff system (for the scrolling score of the Score + Keyboard view). No title, no page number.
 * Height is one system plus room for ledger notes; width grows with the music.
 */
export function engraveStrip(model: NotationModel): EngravedScore {
  const fifths = model.opts.keyFifths ?? 0, keyW = Math.abs(fifths) * 9 + (fifths ? 6 : 0);
  const sum = model.measures.reduce((s, m) => s + Math.max(120, 30 + distinctOnsets(m) * 30), 0);
  const width = Math.ceil(MARGIN * 2 + CLEF_W + keyW + 32 + sum); // the line-break rule counts CLEF_W + 30 before the first bar
  const e = engrave(model, { pageWidth: width, pageHeight: MARGIN * 2 + 40 + SYSTEM_H + 34, systemsPerPage: 1, title: '', subtitle: false });
  const keep = (p: Prim) => !(p.t === 'text' && (p.s === '' || /^\d+ \/ \d+$/.test(p.s)));
  const display = [e.display[0]!.filter(keep)];
  return { ...e, display, pages: [e.pages[0]!], pageCount: 1 };
}

/** One voice of one staff in one measure. `stem` forces the direction when two voices share the staff; `voice` (1/2, 0 = alone) moves rests out of the way. */
function drawVoice(P: Prim[], evs: ScoreEvent[], xs: number[], staff: 0 | 1, bottom: number, fifths: number, stem: 'auto' | 'up' | 'down', voice: number, groups: number[][], measureEnd: number): void {
  const mid = bottom - GAP * 2;
  const beamFor = new Map<number, { up: boolean; y: number }>();
  const dirOf = (ys: number[]) => (stem === 'auto' ? ys.reduce((s, v) => s + v, 0) / ys.length >= mid : stem === 'up');
  for (const g of groups) {
    const ys = g.flatMap(i => evs[i]!.heads.map(h => headY(h, staff, bottom, fifths)));
    const up = dirOf(ys);
    const y = up ? Math.min(Math.min(...ys) - 28, mid) : Math.max(Math.max(...ys) + 28, mid);
    for (const i of g) beamFor.set(i, { up, y });
    const sx = (i: number) => xs[i]! + (up ? HW - STEM_W / 2 : -HW + STEM_W / 2);
    P.push({ t: 'rect', x: sx(g[0]!) - 0.55, y: up ? y : y - 4, w: sx(g[g.length - 1]!) - sx(g[0]!) + 1.1, h: 4, attr: 'data-beam="1"' });
    for (let lv = 2; lv <= 3; lv++) {
      const by = up ? y + (lv - 1) * 6 : y - 4 - (lv - 1) * 6;
      g.forEach((idx, k) => {
        if (beamLevel(evs[idx]!.type) < lv) return;
        const next = g[k + 1], prev = g[k - 1];
        if (next !== undefined && beamLevel(evs[next]!.type) >= lv) P.push({ t: 'rect', x: sx(idx) - 0.55, y: by, w: sx(next) - sx(idx) + 1.1, h: 4, attr: `data-beam="${lv}"` });
        else if (!(prev !== undefined && beamLevel(evs[prev]!.type) >= lv)) { const dx = next !== undefined ? 8 : -8; P.push({ t: 'rect', x: Math.min(sx(idx), sx(idx) + dx), y: by, w: 8, h: 4, attr: `data-beam="${lv}"` }); }
      });
    }
  }
  const acc = new Map<string, number>(); // accidentals carry to the end of the bar, per staff and voice
  const extents: { x: number; top: number; bottom: number; up: boolean }[] = [];
  evs.forEach((e, i) => {
    const nextX = i + 1 < evs.length ? xs[i + 1]! : measureEnd + 12;
    extents.push(drawEvent(P, e, xs[i]!, staff, bottom, fifths, acc, beamFor.get(i), stem, voice, nextX));
  });
  // tuplets: number (and a bracket unless the whole group is beamed) on the stem side
  for (let i = 0; i < evs.length; i++) {
    const e = evs[i]!; if (!e.tuplet?.start) continue;
    let j = i; while (j < evs.length - 1 && !evs[j]!.tuplet?.stop) j++;
    const span = extents.slice(i, j + 1), up = span.some(s => s.up) || stem === 'up';
    const x0 = xs[i]! - HW, x1 = xs[j]! + HW, y = up ? Math.min(...span.map(s => s.top), bottom - STAFF_H) - 10 : Math.max(...span.map(s => s.bottom), bottom) + 16;
    const beamed = groups.some(g => g[0] === i && g[g.length - 1] === j);
    const g = 'tuplet' + e.tuplet.actual, tw = gw(g, 26), cx = (x0 + x1) / 2;
    P.push({ t: 'glyph', g, x: cx - tw / 2, y: y + (up ? 4 : 4), size: 26, attr: `data-tuplet="${e.tuplet.actual}"` });
    if (!beamed) {
      const hook = up ? 5 : -5;
      P.push({ t: 'line', x1: x0, y1: y + hook, x2: x0, y2: y, w: 0.9 }, { t: 'line', x1: x0, y1: y, x2: cx - tw / 2 - 2, y2: y, w: 0.9 });
      P.push({ t: 'line', x1: cx + tw / 2 + 2, y1: y, x2: x1, y2: y, w: 0.9 }, { t: 'line', x1: x1, y1: y, x2: x1, y2: y + hook, w: 0.9 });
    }
  }
}

function drawEvent(P: Prim[], e: ScoreEvent, x: number, staff: 0 | 1, bottom: number, fifths: number, acc: Map<string, number>, beam: { up: boolean; y: number } | undefined, stem: 'auto' | 'up' | 'down', voice: number, nextX: number): { x: number; top: number; bottom: number; up: boolean } {
  const mid = bottom - GAP * 2;
  if (e.rest) {
    const shift = voice === 1 ? -GAP * 2 : voice === 2 ? GAP * 2 : 0;
    const g = REST_GLYPH[e.type] ?? 'restQuarter';
    const y = e.type === 'whole' ? bottom - GAP * 3 + shift : mid + shift;
    P.push({ t: 'glyph', g, x: x - gw(g) / 2, y, size: EM, attr: 'data-rest="1"', ticks: [e.startDiv, e.startDiv + e.durDiv] });
    for (let d = 0; d < e.dots; d++) P.push({ t: 'glyph', g: 'augmentationDot', x: x + gw(g) / 2 + 3 + d * 5, y: mid - GAP / 2 + shift, size: EM });
    return { x, top: y - 12, bottom: y + 12, up: voice !== 2 };
  }
  const ys = e.heads.map(h => headY(h, staff, bottom, fifths));
  const head = e.type === 'whole' ? 'noteheadWhole' : e.type === 'half' ? 'noteheadHalf' : 'noteheadBlack';
  const yMin = Math.min(...ys), yMax = Math.max(...ys);
  const up = beam ? beam.up : stem === 'auto' ? (yMin + yMax) / 2 >= mid : stem === 'up';
  // ledger lines
  const topLine = bottom - STAFF_H;
  for (const y of [yMin, yMax]) {
    for (let ly = bottom + GAP; ly <= y + 0.1; ly += GAP) P.push({ t: 'line', x1: x - HW - 4, x2: x + HW + 4, y1: ly, y2: ly, w: 1.1 });
    for (let ly = topLine - GAP; ly >= y - 0.1; ly -= GAP) P.push({ t: 'line', x1: x - HW - 4, x2: x + HW + 4, y1: ly, y2: ly, w: 1.1 });
  }
  // seconds inside a chord: alternate noteheads go to the other side of the stem
  const order = e.heads.map((h, i) => ({ i, d: diaHead(h, fifths) })).sort((a, b) => (up ? a.d - b.d : b.d - a.d));
  const side = new Array<number>(e.heads.length).fill(0);
  for (let k = 1; k < order.length; k++) if (Math.abs(order[k]!.d - order[k - 1]!.d) === 1 && side[order[k - 1]!.i] === 0) side[order[k]!.i] = up ? 1 : -1;
  const hw = gw(head) / 2;
  let prevAccX = x - hw - 3 - (side.some(s => s < 0) ? hw * 2 : 0);
  // accidentals from top to bottom, each further left when they would collide
  const byY = e.heads.map((h, i) => ({ h, i, y: ys[i]! })).sort((a, b) => a.y - b.y);
  let lastAccY = -1e9;
  for (const { h, y } of byY) {
    const sp = spellHead(h, fifths), key = sp.step + sp.octave, cur = acc.get(key) ?? keyAlter(sp.step, fifths);
    if (h.tieStop || cur === sp.alter) continue;
    const g = ACC_GLYPH[sp.alter]!, aw = gw(g);
    const ax = Math.abs(y - lastAccY) < GAP * 2.5 ? prevAccX - aw - 2 : x - hw - 3 - aw - (side.some(s => s < 0) ? hw * 2 : 0);
    P.push({ t: 'glyph', g, x: ax, y, size: EM, attr: `data-acc="${sp.alter}"` });
    acc.set(key, sp.alter); prevAccX = ax; lastAccY = y;
  }
  e.heads.forEach((h, i) => {
    const y = ys[i]!, hx = x - hw + side[i]! * (hw * 2 - STEM_W);
    P.push({ t: 'glyph', g: head, x: hx, y, size: EM, attr: 'data-head="1"', ticks: [e.startDiv, e.startDiv + e.durDiv] });
    const onLine = Math.round((bottom - y) / (GAP / 2)) % 2 === 0;
    for (let d = 0; d < e.dots; d++) P.push({ t: 'glyph', g: 'augmentationDot', x: x + hw + 3 + (side.some(s => s > 0) ? hw * 2 : 0) + d * 5, y: y - (onLine ? GAP / 2 : 0), size: EM });
    if (h.tieStart) {
      // a filled tie curving away from the stem, to the next notehead (or past the bar line)
      const dir = up ? 1 : -1, x0 = x + hw + 1, x1 = Math.max(x0 + 12, nextX - hw - 1), y0 = y + dir * (GAP * 0.6), lift = Math.min(10, 3 + (x1 - x0) * 0.08) * dir;
      P.push({ t: 'shape', d: `M ${n(x0)} ${n(y0)} C ${n(x0 + (x1 - x0) * 0.25)} ${n(y0 + lift)} ${n(x0 + (x1 - x0) * 0.75)} ${n(y0 + lift)} ${n(x1)} ${n(y0)} C ${n(x0 + (x1 - x0) * 0.75)} ${n(y0 + lift + dir * 1.6)} ${n(x0 + (x1 - x0) * 0.25)} ${n(y0 + lift + dir * 1.6)} ${n(x0)} ${n(y0)} Z`, attr: 'data-tie="1"' });
    }
  });
  let top = yMin - 6, bot = yMax + 6;
  if (e.type !== 'whole') {
    const sx = up ? x + hw - STEM_W / 2 : x - hw + STEM_W / 2;
    const y1 = up ? yMax : yMin;
    let y2 = beam ? beam.y : up ? yMin - 28 : yMax + 28;
    if (!beam && Math.abs(y2 - mid) > 0 && (up ? y2 > mid : y2 < mid) && (up ? yMin > bottom : yMax < bottom - STAFF_H)) y2 = mid; // ledger notes: stems reach the middle line
    P.push({ t: 'line', x1: sx, x2: sx, y1, y2, w: STEM_W });
    const flag = beam ? undefined : FLAG_GLYPH[e.type];
    if (flag) P.push({ t: 'glyph', g: flag[up ? 0 : 1], x: sx - STEM_W / 2, y: y2, size: EM, attr: 'data-flag="1"' });
    top = Math.min(top, y2 - (up ? 4 : 0)); bot = Math.max(bot, y2 + (up ? 0 : 4));
  }
  return { x, top, bottom: bot, up };
}

/** SVG for one page of the display list (glyphs as vector paths, text as SVG text). */
function toSvg(P: Prim[], pageW: number, pageH: number, index: number): string {
  const out: string[] = [`<rect x="0" y="0" width="${pageW}" height="${pageH}" fill="#fdfcf8"/>`];
  for (const p of P) {
    if (p.t === 'line') out.push(`<line x1="${n(p.x1)}" x2="${n(p.x2)}" y1="${n(p.y1)}" y2="${n(p.y2)}" stroke="${p.grey ? '#888' : INK}" stroke-width="${p.w}"/>`);
    else if (p.t === 'rect') out.push(`<rect x="${n(p.x)}" y="${n(p.y)}" width="${n(p.w)}" height="${n(p.h)}" fill="${INK}"${p.attr ? ' ' + p.attr : ''}/>`);
    else if (p.t === 'glyph') { const k = p.size / 1000; out.push(`<path d="${GLYPHS[p.g]?.d ?? ''}" transform="translate(${n(p.x)} ${n(p.y)}) scale(${k} ${-k})" fill="${INK}" data-glyph="${p.g}"${p.attr ? ' ' + p.attr : ''}/>`); }
    else if (p.t === 'shape') out.push(`<path d="${p.d}" fill="${INK}"${p.attr ? ' ' + p.attr : ''}/>`);
    else out.push(`<text x="${n(p.x)}" y="${n(p.y)}" text-anchor="${p.anchor}" font-family="${p.font === 'serif' ? "Georgia,'Times New Roman',serif" : "Arial,Helvetica,sans-serif"}"${p.bold ? ' font-weight="bold"' : ''} font-size="${p.size}" fill="${p.grey ? '#666' : INK}">${esc(p.s)}</text>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pageW} ${pageH}" width="${pageW}" height="${pageH}" role="img" aria-label="Sheet music page ${index + 1}">${out.join('')}</svg>`;
}
