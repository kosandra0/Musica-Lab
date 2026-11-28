import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { NoteEvent } from '@musica-lab/core';
import { ContextMenu, type MenuItem } from './ui/kit';
import { noteName, useStudio } from './state/studio';

export const RULER_H = 28;
export const KEYS_W = 68;
export const VEL_H = 88;
const LOW = 21;
const HIGH = 108;
const BLACK = new Set([1, 3, 6, 8, 10]);

export type Tool = 'select' | 'draw';
export interface RollView { pxPerBeat: number; rowH: number; snapTicks: number; tool: Tool; follow: boolean; showVel: boolean }

type DragKind = 'move' | 'resize' | 'band' | 'vel' | 'seek' | 'create' | 'key';
interface Drag {
  kind: DragKind; startX: number; startY: number; x: number; y: number;
  ids: Set<string>; orig: Map<string, NoteEvent>;
  dTick: number; dPitch: number; velId?: string; vel?: number;
  create?: { tick: number; pitch: number; len: number }; keyPitch?: number; moved: boolean; tip?: string;
}

export function PianoRoll({ view }: { view: RollView }) {
  const s = useStudio();
  const wrapRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const heldRef = useRef(new Map<number, () => void>());
  const drawQueued = useRef(false);
  const [size, setSize] = useState({ w: 800, h: 400 });
  const [menu, setMenu] = useState<{ x: number; y: number; tick: number; pitch: number; onNote: boolean } | null>(null);

  const ppq = s.timeline.ppq;
  const ppt = view.pxPerBeat / ppq;
  const showVel = view.showVel;
  const notesH = Math.max(40, size.h - RULER_H - (showVel ? VEL_H : 0));
  const totalRowsH = (HIGH - LOW + 1) * view.rowH;
  const maxTick = s.notes.reduce((m, n) => Math.max(m, n.startTick + n.durationTicks), 0);
  const contentW = KEYS_W + (maxTick + ppq * 16) * ppt;
  const contentH = size.h + Math.max(0, totalRowsH - notesH);
  const sig = s.timeSig;
  const beatTicks = (ppq * 4) / sig.den;
  const barTicks = beatTicks * sig.num;

  const geo = useRef({ ppt, rowH: view.rowH, notesH, showVel, size });
  geo.current = { ppt, rowH: view.rowH, notesH, showVel, size };

  // ----- measure -----
  useLayoutEffect(() => {
    const el = scrollRef.current!;
    const ro = new ResizeObserver(() => setSize({ w: Math.max(200, el.clientWidth), h: Math.max(120, el.clientHeight) }));
    ro.observe(el);
    setSize({ w: Math.max(200, el.clientWidth), h: Math.max(120, el.clientHeight) });
    return () => ro.disconnect();
  }, []);

  // ----- coordinate helpers (viewport = canvas-local) -----
  const sx = () => scrollRef.current?.scrollLeft ?? 0;
  const sy = () => scrollRef.current?.scrollTop ?? 0;
  const tickAtX = (x: number) => ((x - KEYS_W + sx()) / ppt);
  const xOfTick = (t: number) => KEYS_W + t * ppt - sx();
  const pitchAtY = (y: number) => HIGH - Math.floor((y - RULER_H + sy()) / view.rowH);
  const yOfPitch = (p: number) => RULER_H + (HIGH - p) * view.rowH - sy();
  const snap = (t: number) => (view.snapTicks > 0 ? Math.round(t / view.snapTicks) * view.snapTicks : Math.round(t));
  const snapDown = (t: number) => (view.snapTicks > 0 ? Math.floor(t / view.snapTicks) * view.snapTicks : Math.round(t));
  const bbt = (tick: number) => { const bar = Math.floor(tick / barTicks) + 1; const beat = Math.floor((tick % barTicks) / beatTicks) + 1; return `${bar}.${beat}`; };

  /** Notes with any live drag preview applied. */
  const previewNotes = (): NoteEvent[] => {
    const d = dragRef.current;
    if (!d) return s.notes;
    if (d.kind === 'move') return s.notes.map(n => (d.ids.has(n.id) ? { ...n, startTick: n.startTick + d.dTick, pitch: n.pitch + d.dPitch } : n));
    if (d.kind === 'resize') return s.notes.map(n => (d.ids.has(n.id) ? { ...n, durationTicks: Math.max(Math.max(1, view.snapTicks), n.durationTicks + d.dTick) } : n));
    if (d.kind === 'vel' && d.velId) return s.notes.map(n => (n.id === d.velId ? { ...n, velocity: d.vel ?? n.velocity } : n));
    return s.notes;
  };

  // ----- drawing -----
  const draw = useCallback(() => {
    drawQueued.current = false;
    const c = canvasRef.current;
    if (!c) return;
    const { w: W, h: H } = size;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.width = W + 'px'; c.style.height = H + 'px'; }
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cs = getComputedStyle(document.documentElement);
    const col = (n: string) => cs.getPropertyValue(n).trim();
    const rowH = view.rowH, left = sx(), top = sy();
    const notesBottom = RULER_H + notesH;
    const xOf = (t: number) => KEYS_W + t * ppt - left;
    const yOf = (p: number) => RULER_H + (HIGH - p) * rowH - top;
    g.clearRect(0, 0, W, H);
    g.fillStyle = col('--pr-bg'); g.fillRect(0, 0, W, H);

    // note area
    g.save();
    g.beginPath(); g.rect(KEYS_W, RULER_H, W - KEYS_W, notesH); g.clip();
    for (let p = HIGH; p >= LOW; p--) {
      const y = yOf(p);
      if (y + rowH < RULER_H || y > notesBottom) continue;
      g.fillStyle = BLACK.has(p % 12) ? col('--pr-row-black') : col('--pr-row');
      g.fillRect(KEYS_W, y, W - KEYS_W, rowH);
      if (p % 12 === 0) { g.fillStyle = col('--pr-grid-beat'); g.fillRect(KEYS_W, y + rowH - 1, W - KEYS_W, 1); }
    }
    const t0 = Math.max(0, Math.floor(left / ppt / beatTicks) * beatTicks), t1 = (left + W) / ppt;
    const subTicks = view.snapTicks > 0 && view.snapTicks < beatTicks && view.snapTicks * ppt >= 9 ? view.snapTicks : 0;
    for (let t = t0; t <= t1; t += beatTicks) {
      const x = Math.round(xOf(t)) + 0.5;
      if (subTicks) { g.strokeStyle = col('--pr-grid-sub'); g.beginPath(); for (let st = subTicks; st < beatTicks; st += subTicks) { const xx = Math.round(xOf(t + st)) + 0.5; g.moveTo(xx, RULER_H); g.lineTo(xx, notesBottom); } g.stroke(); }
      const isBar = Math.round(t) % barTicks === 0;
      g.strokeStyle = isBar ? col('--pr-grid-bar') : col('--pr-grid-beat');
      g.beginPath(); g.moveTo(x, RULER_H); g.lineTo(x, showVel ? H : notesBottom); g.stroke();
    }
    const list = previewNotes();
    const noteCol = col('--pr-note'), selCol = col('--pr-note-sel');
    const d = dragRef.current;
    for (const n of list) {
      const x = xOf(n.startTick), w = Math.max(4, n.durationTicks * ppt - 1);
      if (x + w < KEYS_W || x > W) continue;
      const y = yOf(n.pitch);
      if (y + rowH < RULER_H || y > notesBottom) continue;
      const sel = s.selected.has(n.id);
      g.globalAlpha = 0.5 + 0.5 * (n.velocity / 127);
      g.fillStyle = sel ? selCol : noteCol;
      roundRect(g, x, y + 1, w, rowH - 2, Math.min(4, (rowH - 2) / 2)); g.fill();
      g.globalAlpha = 1;
      if (sel) { g.strokeStyle = col('--text'); g.lineWidth = 1.2; roundRect(g, x + 0.5, y + 1.5, w - 1, rowH - 3, Math.min(4, (rowH - 3) / 2)); g.stroke(); g.lineWidth = 1; }
      if (w > 34 && rowH >= 14) { g.fillStyle = sel ? '#1b1b1f' : col('--accent-ink'); g.font = '600 10px ' + col('--font'); g.fillText(noteName(n.pitch), x + 5, y + rowH / 2 + 3.5); }
    }
    if (d?.kind === 'create' && d.create) {
      const x = xOf(d.create.tick), w = Math.max(4, d.create.len * ppt), y = yOf(d.create.pitch);
      g.globalAlpha = 0.6; g.fillStyle = selCol; roundRect(g, x, y + 1, w, rowH - 2, 3); g.fill(); g.globalAlpha = 1;
    }
    if (d?.kind === 'band') {
      const x0 = Math.min(d.startX, d.x), y0 = Math.min(d.startY, d.y);
      g.fillStyle = col('--accent-soft'); g.strokeStyle = col('--accent'); g.fillRect(x0, y0, Math.abs(d.x - d.startX), Math.abs(d.y - d.startY)); g.strokeRect(x0 + 0.5, y0 + 0.5, Math.abs(d.x - d.startX), Math.abs(d.y - d.startY));
    }
    g.restore();

    // velocity lane
    if (showVel) {
      const y0 = notesBottom;
      g.fillStyle = col('--pr-ruler'); g.fillRect(KEYS_W, y0, W - KEYS_W, VEL_H);
      g.strokeStyle = col('--pr-grid-beat');
      for (const f of [0, 0.5, 1]) { const yy = Math.round(y0 + 8 + (1 - f) * (VEL_H - 16)) + 0.5; g.beginPath(); g.moveTo(KEYS_W, yy); g.lineTo(W, yy); g.stroke(); }
      for (const n of list) {
        const x = xOf(n.startTick);
        if (x < KEYS_W - 6 || x > W) continue;
        const h = (n.velocity / 127) * (VEL_H - 16);
        const sel = s.selected.has(n.id);
        g.fillStyle = sel ? selCol : noteCol;
        g.globalAlpha = sel ? 1 : 0.8;
        g.fillRect(x, y0 + 8 + (VEL_H - 16 - h), 4, h);
        g.beginPath(); g.arc(x + 2, y0 + 8 + (VEL_H - 16 - h), 3.2, 0, Math.PI * 2); g.fill();
        g.globalAlpha = 1;
      }
      g.fillStyle = col('--pr-ruler'); g.fillRect(0, y0, KEYS_W, VEL_H);
      g.fillStyle = col('--text-3'); g.font = '600 10px ' + col('--font'); g.fillText('VELOCITY', 8, y0 + 16); g.fillText('127', 8, y0 + 30); g.fillText('0', 8, y0 + VEL_H - 8);
      g.fillStyle = col('--border'); g.fillRect(0, y0, W, 1);
    }

    // keys column
    g.save();
    g.beginPath(); g.rect(0, RULER_H, KEYS_W, notesH); g.clip();
    for (let p = HIGH; p >= LOW; p--) {
      const y = yOf(p);
      if (y + rowH < RULER_H || y > notesBottom) continue;
      g.fillStyle = col('--pr-key-w'); g.fillRect(0, y, KEYS_W, rowH);
      g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(0, y + rowH - 1, KEYS_W, 1);
      if (BLACK.has(p % 12)) { g.fillStyle = col('--pr-key-b'); roundRect(g, 0, y + 1, KEYS_W * 0.62, rowH - 2, 2); g.fill(); }
      if (p % 12 === 0) { g.fillStyle = '#4a4a50'; g.font = '600 10px ' + col('--font'); g.fillText('C' + (p / 12 - 1), KEYS_W - 24, y + rowH - 3); }
      if (d?.kind === 'key' && d.keyPitch === p) { g.fillStyle = col('--accent'); g.globalAlpha = 0.55; g.fillRect(0, y, KEYS_W, rowH); g.globalAlpha = 1; }
    }
    g.restore();

    // ruler
    g.fillStyle = col('--pr-ruler'); g.fillRect(0, 0, W, RULER_H);
    g.fillStyle = col('--border'); g.fillRect(0, RULER_H - 1, W, 1);
    g.fillStyle = col('--text-2'); g.font = '600 11px ' + col('--font');
    for (let t = t0; t <= t1; t += beatTicks) {
      const x = Math.round(xOf(t)) + 0.5;
      if (x < KEYS_W) continue;
      const isBar = Math.round(t) % barTicks === 0;
      g.strokeStyle = isBar ? col('--text-3') : col('--pr-grid-bar');
      g.beginPath(); g.moveTo(x, RULER_H - (isBar ? 14 : 6)); g.lineTo(x, RULER_H - 1); g.stroke();
      if (isBar) g.fillText(String(Math.round(t / barTicks) + 1), x + 5, 15);
    }
    g.fillStyle = col('--pr-ruler'); g.fillRect(0, 0, KEYS_W, RULER_H);
    g.fillStyle = col('--text-3'); g.font = '600 10px ' + col('--font'); g.fillText('BAR', 10, 17);

    // drag tooltip
    if (d?.tip) {
      g.font = '600 11px ' + col('--font');
      const tw = g.measureText(d.tip).width + 14;
      const tx = Math.min(W - tw - 6, d.x + 14), ty = Math.max(RULER_H + 4, d.y - 30);
      g.fillStyle = col('--surface-solid'); g.strokeStyle = col('--border-strong'); roundRect(g, tx, ty, tw, 22, 6); g.fill(); g.stroke();
      g.fillStyle = col('--text'); g.fillText(d.tip, tx + 7, ty + 15);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size, view, ppt, notesH, showVel, s.notes, s.selected, beatTicks, barTicks, s.snapshot()]);

  const requestDraw = useCallback(() => { if (drawQueued.current) return; drawQueued.current = true; requestAnimationFrame(draw); }, [draw]);
  useEffect(() => { requestDraw(); });
  useEffect(() => { const t = setTimeout(requestDraw, 60); return () => clearTimeout(t); }, [requestDraw, document.documentElement.dataset.theme]);

  // ----- first-load scroll: centre on the notes' pitch range -----
  const hadNotes = useRef(false);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (s.notes.length && !hadNotes.current) {
      const mid = (s.notes.reduce((m, n) => m + n.pitch, 0) / s.notes.length);
      el.scrollTop = Math.max(0, (HIGH - mid) * view.rowH - notesH / 2);
      el.scrollLeft = 0;
    }
    hadNotes.current = s.notes.length > 0;
  }, [s.notes.length, s.notes, view.rowH, notesH]);

  // ----- playhead + follow (display only; position comes from the audio clock) -----
  useEffect(() => {
    let raf = 0, lastX = NaN;
    const loop = () => {
      const el = headRef.current, sc = scrollRef.current;
      if (el && sc) {
        const tick = s.positionTick();
        if (view.follow && s.playState === 'playing') {
          const x = KEYS_W + tick * ppt - sc.scrollLeft;
          if (x > sc.clientWidth - 60 || x < KEYS_W) sc.scrollLeft = Math.max(0, tick * ppt - 40);
        }
        const x = KEYS_W + tick * ppt - sc.scrollLeft;
        if (x !== lastX) { lastX = x; el.style.transform = `translateX(${x}px)`; el.style.display = x >= KEYS_W - 1 && x <= sc.clientWidth ? 'block' : 'none'; }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [s, ppt, view.follow]);

  // ----- hit testing -----
  const noteRect = (n: NoteEvent) => ({ x: xOfTick(n.startTick), y: yOfPitch(n.pitch), w: Math.max(4, n.durationTicks * ppt - 1), h: view.rowH });
  const hitNote = (lx: number, ly: number): { note: NoteEvent; edge: boolean } | null => {
    const list = s.notes;
    for (let i = list.length - 1; i >= 0; i--) {
      const n = list[i]!, r = noteRect(n);
      if (lx >= r.x && lx <= r.x + r.w && ly >= r.y && ly <= r.y + r.h) return { note: n, edge: r.w > 12 && lx >= r.x + r.w - 6 };
    }
    return null;
  };
  const local = (e: { clientX: number; clientY: number }) => { const r = canvasRef.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const inNotes = (x: number, y: number) => x >= KEYS_W && y >= RULER_H && y < RULER_H + notesH;

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const { x, y } = local(e);
    canvasRef.current!.setPointerCapture(e.pointerId);
    const base = { startX: x, startY: y, x, y, ids: new Set<string>(), orig: new Map<string, NoteEvent>(), dTick: 0, dPitch: 0, moved: false };
    if (y < RULER_H && x >= KEYS_W) { dragRef.current = { ...base, kind: 'seek' }; s.seek(s.playTimeline.ticksToSeconds(Math.max(0, tickAtX(x)))); return; }
    if (x < KEYS_W && y >= RULER_H && y < RULER_H + notesH) {
      const p = pitchAtY(y); dragRef.current = { ...base, kind: 'key', keyPitch: p };
      s.synth.tone(p, 90, true, heldRef.current); requestDraw(); return;
    }
    if (showVel && y >= RULER_H + notesH && x >= KEYS_W) {
      const cand = s.notes.filter(n => Math.abs(xOfTick(n.startTick) + 2 - x) <= 7).sort((a, b) => (s.selected.has(b.id) ? 1 : 0) - (s.selected.has(a.id) ? 1 : 0))[0];
      if (cand) { const v = velFromY(y); dragRef.current = { ...base, kind: 'vel', velId: cand.id, vel: v, tip: `Velocity ${v}` }; requestDraw(); }
      return;
    }
    if (!inNotes(x, y)) return;
    const hit = hitNote(x, y);
    if (hit) {
      let ids = new Set(s.selected);
      if (!ids.has(hit.note.id)) { ids = e.shiftKey ? new Set([...ids, hit.note.id]) : new Set([hit.note.id]); s.select(ids); }
      else if (e.shiftKey && !hit.edge) { ids.delete(hit.note.id); s.select(ids); }
      dragRef.current = { ...base, kind: hit.edge ? 'resize' : 'move', ids, orig: new Map(s.notes.filter(n => ids.has(n.id)).map(n => [n.id, n])) };
      s.synth.tone(hit.note.pitch, hit.note.velocity, true, heldRef.current);
      return;
    }
    if (view.tool === 'draw') {
      const tick = Math.max(0, snapDown(tickAtX(x))); const pitch = Math.max(LOW, Math.min(HIGH, pitchAtY(y)));
      dragRef.current = { ...base, kind: 'create', ids: new Set(), orig: new Map(), create: { tick, pitch, len: view.snapTicks || beatTicks / 4 } };
      s.synth.tone(pitch, 90, true, heldRef.current);
      requestDraw(); return;
    }
    dragRef.current = { ...base, kind: 'band', ids: new Set(e.shiftKey ? s.selected : []) };
    if (!e.shiftKey && s.selected.size) s.select([]);
  };

  const velFromY = (y: number) => Math.max(1, Math.min(127, Math.round(((RULER_H + notesH + VEL_H - 8 - y) / (VEL_H - 16)) * 127)));

  const onPointerMove = (e: React.PointerEvent) => {
    const { x, y } = local(e);
    const d = dragRef.current;
    if (!d) {
      const c = canvasRef.current!;
      if (inNotes(x, y)) { const h = hitNote(x, y); c.style.cursor = h ? (h.edge ? 'ew-resize' : 'grab') : view.tool === 'draw' ? 'crosshair' : 'default'; }
      else c.style.cursor = y < RULER_H || x < KEYS_W ? 'pointer' : 'default';
      return;
    }
    d.x = x; d.y = y;
    if (Math.abs(x - d.startX) + Math.abs(y - d.startY) > 3) d.moved = true;
    if (d.kind === 'seek') { s.seek(s.playTimeline.ticksToSeconds(Math.max(0, tickAtX(x)))); return; }
    if (d.kind === 'key') {
      const p = pitchAtY(y);
      if (p !== d.keyPitch && p >= LOW && p <= HIGH) { s.synth.tone(d.keyPitch!, 0, false, heldRef.current); d.keyPitch = p; s.synth.tone(p, 90, true, heldRef.current); }
    } else if (d.kind === 'move') {
      const minStart = Math.min(...[...d.orig.values()].map(n => n.startTick));
      const minP = Math.min(...[...d.orig.values()].map(n => n.pitch)), maxP = Math.max(...[...d.orig.values()].map(n => n.pitch));
      d.dTick = Math.max(-minStart, snap((x - d.startX) / ppt));
      d.dPitch = Math.max(LOW - minP, Math.min(HIGH - maxP, -Math.round((y - d.startY) / view.rowH)));
      const first = [...d.orig.values()][0]!;
      d.tip = `${noteName(first.pitch + d.dPitch)} · ${bbt(first.startTick + d.dTick)}`;
    } else if (d.kind === 'resize') {
      d.dTick = snap((x - d.startX) / ppt);
      const first = [...d.orig.values()][0]!;
      d.tip = `Length ${Math.max(1, first.durationTicks + d.dTick)} ticks`;
    } else if (d.kind === 'create' && d.create) {
      d.create.len = Math.max(view.snapTicks || 1, snap(tickAtX(x)) - d.create.tick); d.tip = `${noteName(d.create.pitch)} · ${bbt(d.create.tick)}`;
    } else if (d.kind === 'vel') { d.vel = velFromY(y); d.tip = `Velocity ${d.vel}`; }
    requestDraw();
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    canvasRef.current?.releasePointerCapture?.(e.pointerId);
    if (!d) return;
    for (const [p, stop] of heldRef.current) { stop(); heldRef.current.delete(p); }
    if (d.kind === 'move' && d.moved && (d.dTick || d.dPitch)) s.edit('move', n => n.map(x => (d.ids.has(x.id) ? { ...x, startTick: x.startTick + d.dTick, pitch: x.pitch + d.dPitch } : x)));
    else if (d.kind === 'resize' && d.moved && d.dTick) { const minLen = Math.max(1, view.snapTicks); s.edit('resize', n => n.map(x => (d.ids.has(x.id) ? { ...x, durationTicks: Math.max(minLen, x.durationTicks + d.dTick) } : x))); }
    else if (d.kind === 'vel' && d.velId) s.patchNote(d.velId, { velocity: d.vel });
    else if (d.kind === 'create' && d.create) { const id = s.addNote(d.create.tick, d.create.pitch, d.create.len); s.select([id]); }
    else if (d.kind === 'band') {
      const x0 = Math.min(d.startX, d.x), x1 = Math.max(d.startX, d.x), y0 = Math.min(d.startY, d.y), y1 = Math.max(d.startY, d.y);
      if (d.moved) { const ids = new Set(d.ids); for (const n of s.notes) { const r = noteRect(n); if (r.x < x1 && r.x + r.w > x0 && r.y < y1 && r.y + r.h > y0) ids.add(n.id); } s.select(ids); }
    }
    requestDraw();
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const { x, y } = local(e);
    if (!inNotes(x, y) || hitNote(x, y)) return;
    const id = s.addNote(Math.max(0, snapDown(tickAtX(x))), Math.max(LOW, Math.min(HIGH, pitchAtY(y))), view.snapTicks || beatTicks / 2);
    s.select([id]);
  };

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const { x, y } = local(e);
    const hit = inNotes(x, y) ? hitNote(x, y) : null;
    if (hit && !s.selected.has(hit.note.id)) s.select([hit.note.id]);
    setMenu({ x: e.clientX, y: e.clientY, tick: Math.max(0, snapDown(tickAtX(x))), pitch: Math.max(LOW, Math.min(HIGH, pitchAtY(y))), onNote: !!hit });
  };

  const menuItems = useMemo((): MenuItem[] => {
    if (!menu) return [];
    const has = s.selected.size > 0;
    const grid = view.snapTicks || beatTicks / 4;
    return [
      { label: 'Add note here', icon: 'plus', onSelect: () => { const id = s.addNote(menu.tick, menu.pitch, view.snapTicks || beatTicks / 2); s.select([id]); } },
      { label: 'Duplicate', icon: 'copy', shortcut: 'Ctrl+D', disabled: !has, onSelect: () => s.duplicateSelected(), separatorBefore: true },
      { label: 'Delete', icon: 'trash', shortcut: 'Del', disabled: !has, onSelect: () => s.deleteSelected() },
      { label: 'Transpose up', shortcut: '↑', disabled: !s.notes.length, onSelect: () => s.transpose(1), separatorBefore: true },
      { label: 'Transpose down', shortcut: '↓', disabled: !s.notes.length, onSelect: () => s.transpose(-1) },
      { label: 'Up an octave', shortcut: 'Shift+↑', disabled: !s.notes.length, onSelect: () => s.transpose(12) },
      { label: 'Down an octave', shortcut: 'Shift+↓', disabled: !s.notes.length, onSelect: () => s.transpose(-12) },
      { label: 'Louder', disabled: !s.notes.length, onSelect: () => s.velocity(1.1), separatorBefore: true },
      { label: 'Softer', disabled: !s.notes.length, onSelect: () => s.velocity(0.9) },
      { label: `Quantize to grid`, disabled: !s.notes.length, onSelect: () => s.quantize(grid) },
      { label: 'Even velocity…', disabled: !s.notes.length, onSelect: () => s.setEvenOpen(true) },
      { label: 'Select all', shortcut: 'Ctrl+A', disabled: !s.notes.length, onSelect: () => s.selectAll(), separatorBefore: true },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menu, s.selected, s.notes.length, view.snapTicks, beatTicks]);

  return (
    <div className="roll-wrap" ref={wrapRef} style={{ position: 'relative', flex: 1, minHeight: 0 }}>
      <div className="roll-scroll" ref={scrollRef} style={{ position: 'absolute', inset: 0 }} onScroll={requestDraw}
        onWheel={e => { if (e.ctrlKey) e.stopPropagation(); }}>
        <div className="roll-spacer" style={{ width: contentW, height: contentH }}>
          <canvas ref={canvasRef} role="application" aria-label="Piano roll. Double-click to add a note, drag notes to move, drag note ends to resize."
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
            onDoubleClick={onDoubleClick} onContextMenu={onContextMenu} />
        </div>
      </div>
      <div className="playhead" ref={headRef} style={{ top: RULER_H, height: `calc(100% - ${RULER_H}px)`, display: 'none' }} />
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />}
    </div>
  );
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + rr, y); g.arcTo(x + w, y, x + w, y + h, rr); g.arcTo(x + w, y + h, x, y + h, rr); g.arcTo(x, y + h, x, y, rr); g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}
