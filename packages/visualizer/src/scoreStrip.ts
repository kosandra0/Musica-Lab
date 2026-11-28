import { GLYPHS, buildNotation, engraveStrip, type MusicalTimeline, type NoteEvent, type NotationOptions, type Prim } from '@musica-lab/core';

/**
 * Scrolling score for the 3D "Score + keyboard" view: the project's own notation (same model as the Sheet Music page) engraved as
 * ONE long grand-staff line, followed in time. Pure data + a pure Canvas 2D draw, so the live preview and the 3D video export draw
 * the same picture for the same time and size. Times come from the project's tempo map (tempo changes included).
 */
export interface ScoreStrip {
  prims: Prim[];
  /** strip size in engraver pixels */
  width: number; height: number;
  /** staff system top and bottom (engraver pixels) */
  staffTop: number; staffBottom: number;
  measures: { x: number; w: number; startSec: number; endSec: number }[];
  /** onset positions in time order: the playhead moves linearly between them */
  anchors: { sec: number; x: number }[];
  /** for each glyph prim with timing (noteheads, rests): [startSec, endSec) */
  times: Map<Prim, [number, number]>;
}
export interface ScoreStripLook {
  /** paper opacity over the theme background, 0.3 .. 1 */
  opacity: number;
  /** highlight the bar being played */
  staffHighlight: boolean;
  /** colours */
  background: string; highlight: string; playhead: string;
  /** where the playhead sits across the panel (0..1) */
  playheadAt?: number;
}

export function buildScoreStrip(notes: readonly NoteEvent[], timeline: MusicalTimeline, opts: Omit<NotationOptions, 'ppq' | 'beatsPerBar' | 'beatUnit'> & { beatsPerBar?: number; beatUnit?: number }): ScoreStrip | null {
  if (!notes.length) return null;
  const sig = timeline.timeSigs?.[0];
  const model = buildNotation([...notes], { ...opts, ppq: timeline.ppq, beatsPerBar: opts.beatsPerBar ?? sig?.num ?? 4, beatUnit: opts.beatUnit ?? sig?.den ?? 4, title: '' });
  const e = engraveStrip(model);
  const prims = e.display[0]!;
  const sec = (tick: number) => timeline.ticksToSeconds(tick);
  const times = new Map<Prim, [number, number]>();
  for (const p of prims) if (p.t === 'glyph' && p.ticks) times.set(p, [sec(p.ticks[0]), sec(p.ticks[1])]);
  const boxes = e.measureBoxes.filter(Boolean);
  const anchors = e.anchors.map(a => ({ sec: sec(a.tick), x: a.x }));
  const last = boxes[boxes.length - 1];
  if (last) anchors.push({ sec: sec(last.endTick), x: last.x + last.w });
  return {
    prims, width: e.pageWidth, height: e.pageHeight,
    staffTop: boxes[0]?.top ?? 0, staffBottom: (boxes[0]?.top ?? 0) + 32 * 2 + 78,
    measures: boxes.map(b => ({ x: b.x, w: b.w, startSec: sec(b.startTick), endSec: sec(b.endTick) })),
    anchors, times,
  };
}

/** x (engraver pixels) of the music at time `t`: linear between neighbouring onsets, so the playhead reaches each note as it sounds. */
export function stripX(strip: ScoreStrip, t: number): number {
  const a = strip.anchors;
  if (!a.length) return 0;
  if (t <= a[0]!.sec) return a[0]!.x - Math.max(0, a[0]!.sec - t) * 60;
  let lo = 0, hi = a.length - 1;
  if (t >= a[hi]!.sec) return a[hi]!.x;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (a[mid]!.sec <= t) lo = mid; else hi = mid; }
  const p = a[lo]!, q = a[hi]!;
  return p.x + ((t - p.sec) / Math.max(1e-9, q.sec - p.sec)) * (q.x - p.x);
}

/** Minimal 2D context surface used here (browser CanvasRenderingContext2D and @napi-rs/canvas both satisfy it). */
type Ctx = Pick<CanvasRenderingContext2D, 'save' | 'restore' | 'translate' | 'scale' | 'fillRect' | 'beginPath' | 'moveTo' | 'lineTo' | 'stroke' | 'fill' | 'fillText' | 'setTransform'> & { fillStyle: unknown; strokeStyle: unknown; lineWidth: number; globalAlpha: number; font: string; textAlign: string };
const pathCache = new Map<string, Path2D>();
const glyphPath = (g: string, P2D: typeof Path2D): Path2D | null => { const d = GLYPHS[g]?.d; if (!d) return null; let p = pathCache.get(g); if (!p) { p = new P2D(d); pathCache.set(g, p); } return p; };
const shapeX = (d: string) => Number(/M\s*(-?[\d.]+)/.exec(d)?.[1] ?? 0);

/**
 * Draws the score panel for time `t` into a `w` x `h` pixel area at (0, 0). The music scrolls so the playhead stays at `playheadAt`
 * of the width; notes sounding at `t` are drawn in the highlight colour. Deterministic for a given strip, time, size and look.
 */
export function drawScoreStrip(ctx: Ctx, strip: ScoreStrip, t: number, w: number, h: number, look: ScoreStripLook, P2D: typeof Path2D = Path2D): void {
  const ink = '#1b1b1f';
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1; ctx.fillStyle = look.background; ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = Math.min(1, Math.max(0.3, look.opacity)); ctx.fillStyle = '#fdfcf8'; ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = 1;
  // vertical fit: the system (with room for ledger notes) fills the panel height
  const top = strip.staffTop - 44, bottom = strip.staffBottom + 44;
  const k = h / (bottom - top);
  const viewW = w / k, playX = (look.playheadAt ?? 0.3) * viewW;
  const x0 = stripX(strip, t) - playX; // strip x at the panel's left edge
  ctx.scale(k, k); ctx.translate(-x0, -top);
  const visible = (a: number, b: number) => b >= x0 - 20 && a <= x0 + viewW + 20;
  if (look.staffHighlight) {
    const m = strip.measures.find(mm => t >= mm.startSec && t < mm.endSec);
    if (m) { ctx.globalAlpha = 0.14; ctx.fillStyle = look.highlight; ctx.fillRect(m.x, strip.staffTop - 6, m.w, strip.staffBottom - strip.staffTop + 12); ctx.globalAlpha = 1; }
  }
  for (const p of strip.prims) {
    switch (p.t) {
      case 'line': if (!visible(Math.min(p.x1, p.x2), Math.max(p.x1, p.x2))) break; ctx.strokeStyle = p.grey ? '#888' : ink; ctx.lineWidth = p.w; ctx.beginPath(); ctx.moveTo(p.x1, p.y1); ctx.lineTo(p.x2, p.y2); ctx.stroke(); break;
      case 'rect': if (!visible(p.x, p.x + p.w)) break; ctx.fillStyle = ink; ctx.fillRect(p.x, p.y, p.w, p.h); break;
      case 'glyph': {
        if (!visible(p.x - 10, p.x + 30)) break;
        const path = glyphPath(p.g, P2D); if (!path) break;
        const tm = strip.times.get(p), on = !!tm && t >= tm[0] && t < tm[1] && p.attr?.includes('data-head');
        ctx.fillStyle = on ? look.highlight : ink;
        ctx.save(); ctx.translate(p.x, p.y); ctx.scale(p.size / 1000, -p.size / 1000); (ctx as unknown as CanvasRenderingContext2D).fill(path); ctx.restore();
        break;
      }
      case 'shape': { const sx = shapeX(p.d); if (!visible(sx - 10, sx + 300)) break; ctx.fillStyle = ink; (ctx as unknown as CanvasRenderingContext2D).fill(new P2D(p.d)); break; }
      case 'text': if (!visible(p.x - 200, p.x + 200)) break; ctx.fillStyle = p.grey ? '#666' : ink; ctx.font = `${p.bold ? 'bold ' : ''}${p.size}px ${p.font === 'serif' ? 'Georgia, serif' : 'Arial, sans-serif'}`; ctx.textAlign = p.anchor === 'middle' ? 'center' : p.anchor === 'end' ? 'right' : 'left'; ctx.fillText(p.s, p.x, p.y); break;
    }
  }
  // once the start has scrolled away, the clefs and key signature stay pinned at the left edge
  const head = strip.prims.filter(p => p.t === 'glyph' && (p.g === 'gClef' || p.g === 'fClef' || !!p.attr?.includes('data-key')));
  const clefX = Math.min(...head.map(p => (p.t === 'glyph' ? p.x : 0)));
  if (head.length && x0 > clefX - 6) {
    const headW = Math.max(...head.map(p => (p.t === 'glyph' ? p.x : 0))) - clefX + 30;
    ctx.fillStyle = '#fdfcf8'; ctx.fillRect(x0, strip.staffTop - 30, headW, strip.staffBottom - strip.staffTop + 60);
    for (const b of [strip.staffTop + 32, strip.staffBottom]) for (let i = 0; i < 5; i++) { ctx.strokeStyle = ink; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(x0, b - i * 8); ctx.lineTo(x0 + headW, b - i * 8); ctx.stroke(); }
    for (const p of head) {
      if (p.t !== 'glyph') continue; const path = glyphPath(p.g, P2D); if (!path) continue;
      ctx.fillStyle = ink; ctx.save(); ctx.translate(x0 + 6 + (p.x - clefX), p.y); ctx.scale(p.size / 1000, -p.size / 1000); (ctx as unknown as CanvasRenderingContext2D).fill(path); ctx.restore();
    }
  }
  // playhead
  ctx.strokeStyle = look.playhead; ctx.lineWidth = 2 / k; ctx.globalAlpha = 0.85;
  ctx.beginPath(); ctx.moveTo(x0 + playX, top + 10); ctx.lineTo(x0 + playX, bottom - 10); ctx.stroke();
  ctx.restore();
}
