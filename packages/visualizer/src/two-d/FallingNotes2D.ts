import { isBlackKey, layerScale } from '../layout';
import { RELEASE_SEC, keyDepths, pedalDown, velocityIntensity, type PreparedNote, type PreparedScene } from '../state';
import { mixHex, shade } from '../themes';
import type { VisualizerRenderer } from '../core/types';
import { layoutKeys, resolveRange, type Key2D, type Layout2D } from './layout2d';
import { DEFAULT_2D, PERF, effective, type Viz2DSettings } from './settings2d';
import { THEMES_2D, type Theme2D } from './themes2d';

/**
 * Canvas 2D "falling notes" renderer. Works on any CanvasRenderingContext2D (browser canvas or a Node Skia canvas),
 * so the live preview and exported video use the SAME drawing code.
 *
 * Every pixel is a pure function of (scene, settings, theme, t): no timers, no random state, no accumulation.
 * Effects (particles, ripples, trails, ambient motion) are derived from note onset times and from t itself.
 */
type Ctx = CanvasRenderingContext2D;

const EMPTY_SCENE: PreparedScene = { notes: [], durationSec: 0, pedalSpans: [] };
const GLOW_FADE = 0.45;       // seconds a key keeps a soft afterglow once released
const PARTICLE_LIFE = 0.9;
const RIPPLE_LIFE = 0.65;
const FLASH_LIFE = 0.14;

const rgbCache = new Map<string, [number, number, number]>();
function rgb(hex: string): [number, number, number] {
  let v = rgbCache.get(hex);
  if (!v) { const n = parseInt(hex.slice(1), 16); v = [(n >> 16) & 255, (n >> 8) & 255, n & 255]; rgbCache.set(hex, v); }
  return v;
}
export const rgba = (hex: string, a: number): string => { const [r, g, b] = rgb(hex); return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a)).toFixed(3)})`; };
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** Deterministic hash in [0,1) from a string and an integer salt (FNV-1a + xorshift). */
export function hash01(s: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h ^= h << 13; h ^= h >>> 17; h ^= h << 5;
  return ((h >>> 0) % 100000) / 100000;
}

function paletteAt(palette: string[], f: number): string {
  if (palette.length === 1) return palette[0]!;
  const pos = clamp01(f) * (palette.length - 1), i = Math.min(palette.length - 2, Math.floor(pos));
  return mixHex(palette[i]!, palette[i + 1]!, pos - i);
}

function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k); ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k); ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}

interface KeyState { color: string; glow: number; held: 'playing' | 'pedal' | 'released' }

/**
 * Every falling note gets its name (sharps are written as sharps). Wide notes show name and octave; narrow notes drop the octave first.
 * A note too short to hold the text still gets it, centred on the note (`inside` false), at a size that stays readable.
 */
export function noteNameLabel(pitch: number, width: number, height: number, scale: number): { text: string; size: number; inside: boolean } {
  const name = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][((pitch % 12) + 12) % 12]!;
  const base = Math.round(Math.min(width * 0.7, 13 * scale * Math.max(1, width / 22)));
  const fit = (t: string) => Math.min(base, Math.floor((width + 2) / (t.length * 0.62))); // shrink to the note's width, never grow past the setting
  const full = name + (Math.floor(pitch / 12) - 1);
  const a = fit(full), b = fit(name);
  const pick = a >= 9 ? { text: full, size: a } : { text: name, size: Math.max(8, b) };
  return { ...pick, inside: height >= pick.size + 4 };
}

export class FallingNotes2D implements VisualizerRenderer {
  private w = 640; private h = 360; private dpr = 1;
  private scene: PreparedScene = EMPTY_SCENE;
  private settings: Viz2DSettings = { ...DEFAULT_2D };
  private theme: Theme2D = THEMES_2D[0]!;
  private lookahead = 2.5;
  private layout!: Layout2D;
  private hitY = 0; private kbH = 0; private fallTop = 0; private pps = 1;
  private maxSpan = 0;
  private disposed = false;

  constructor(private readonly ctx: Ctx) { this.relayout(); }

  // ----- configuration -----
  setScene(scene: PreparedScene): void {
    this.scene = scene;
    this.maxSpan = scene.notes.reduce((m, p) => Math.max(m, p.visualEndSec - p.startSec), 0);
    this.relayout();
  }
  private hands = { on: false, left: '#5aa9ff', right: '#ffa04d' };
  setSettings(s: Viz2DSettings, shared?: { lookaheadSec?: number; handColors?: boolean; leftColor?: string; rightColor?: string }): void {
    this.settings = s;
    if (shared?.lookaheadSec) this.lookahead = shared.lookaheadSec;
    if (shared) this.hands = { on: !!shared.handColors, left: shared.leftColor ?? '#5aa9ff', right: shared.rightColor ?? '#ffa04d' };
    this.relayout();
  }
  setTheme(t: Theme2D): void { this.theme = t; }
  resize(cssWidth: number, cssHeight: number, dpr = 1): void {
    this.w = Math.max(64, Math.floor(cssWidth)); this.h = Math.max(48, Math.floor(cssHeight));
    this.dpr = Math.max(1, Math.min(dpr, PERF[this.settings.performance].dprCap));
    const c = this.ctx.canvas as { width: number; height: number };
    c.width = Math.round(this.w * this.dpr); c.height = Math.round(this.h * this.dpr);
    this.relayout();
  }
  get size(): { width: number; height: number; dpr: number } { return { width: this.w, height: this.h, dpr: this.dpr }; }

  private relayout(): void {
    const s = this.settings;
    const range = resolveRange(s.range, this.scene.notes.map(p => p.note.pitch));
    this.layout = layoutKeys(this.w, range);
    this.kbH = s.showKeyboard ? Math.round(this.h * s.keyboardHeight) : 0;
    this.hitY = this.h - this.kbH - (s.showKeyboard ? 0 : 4);
    this.fallTop = this.hitY * (1 - s.fallSpan);
    this.pps = (this.hitY - this.fallTop) / this.lookahead;
  }

  /** Pixel rectangle of a key's playing surface (for tests and tooling). */
  keyRect(pitch: number): { x: number; y: number; w: number; h: number; black: boolean } | null {
    const k = this.layout.keys.get(pitch);
    if (!k) return null;
    return { x: k.x, y: this.hitY, w: k.w, h: k.black ? this.kbH * 0.62 : this.kbH, black: k.black };
  }
  /** Pixel where a key's colour reliably changes when it is pressed: mid-key, clear of octave labels and of neighbouring black keys. */
  keyProbe(pitch: number): { x: number; y: number } | null {
    const r = this.keyRect(pitch);
    if (!r) return null;
    return { x: Math.round(r.x + r.w / 2), y: Math.round(r.black ? r.y + r.h * 0.45 : r.y + this.kbH * 0.5) };
  }
  get keyboardTop(): number { return this.hitY; }
  get visibleRange(): { low: number; high: number } { return { low: this.layout.low, high: this.layout.high }; }

  // ----- scene helpers -----
  private lowerBound(sec: number): number {
    const n = this.scene.notes; let lo = 0, hi = n.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (n[m]!.startSec < sec) lo = m + 1; else hi = m; }
    return lo;
  }
  private noteColor(p: PreparedNote, s: Viz2DSettings): string {
    const th = this.theme, inten = velocityIntensity(p.note.velocity);
    let c: string;
    if (this.hands.on) c = p.hand === 'left' ? this.hands.left : this.hands.right;
    else switch (s.colorMode) {
      case 'velocity': c = mixHex(th.noteSoft, th.noteLoud, inten); break;
      case 'channel': c = th.palette[p.note.channel % th.palette.length]!; break;
      case 'single': c = th.palette[0]!; break;
      default: c = paletteAt(th.palette, (p.note.pitch - this.layout.low) / Math.max(1, this.layout.high - this.layout.low));
    }
    if (s.velocityIntensity && s.colorMode !== 'velocity') c = mixHex(shade(c, -0.45), shade(c, 0.12), inten);
    return c;
  }

  // ----- drawing -----
  renderAt(t: number, opts: { fps?: number } = {}): { notes: number } {
    if (this.disposed) return { notes: 0 };
    const tt = opts.fps ? Math.round(t * opts.fps) / opts.fps : t;
    const s = effective(this.settings);
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';

    this.drawBackground(tt, s);
    if (s.gridVisible) this.drawGrid(s);
    const states = this.keyStates(tt, s);
    if (s.lightBeams > 0) this.drawBeams(s, states);
    const n = this.drawNotes(tt, s);
    if (s.showKeyboard) this.drawKeyboard(tt, s, states);
    this.drawImpact(tt, s, states);
    this.drawPedal(tt, s);
    return { notes: n };
  }
  renderFrame(frameIndex: number, fps: number): { notes: number } { return this.renderAt(frameIndex / fps); }

  private drawBackground(tt: number, s: Viz2DSettings): void {
    const { ctx, w, h } = this, th = this.theme;
    const style = s.background === 'theme' ? th.bgStyle : s.background;
    let top = th.bgTop, bottom = th.bgBottom;
    if (style === 'charcoal') { top = '#17181c'; bottom = '#0c0d10'; }
    else if (style === 'black') { top = '#000000'; bottom = '#000000'; }
    else if (style === 'blue') { top = '#071221'; bottom = '#02050b'; }
    else if (style === 'purple') { top = '#130b20'; bottom = '#05030a'; }
    else if (style === 'aurora') { top = '#06101a'; bottom = '#03060b'; }
    else if (style === 'custom') { top = s.bgCustom; bottom = shade(s.bgCustom, -0.55); }
    const anim = s.gradientAnim ? 0.5 + 0.22 * Math.sin(tt * 0.18) : 0.5;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, top); g.addColorStop(anim, mixHex(top, bottom, 0.55)); g.addColorStop(1, bottom);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);

    const phase = s.ambient ? tt : 0; // ambient animation is a function of time only
    if (style === 'blue' || style === 'purple') {
      const col = style === 'blue' ? '#2a5ac8' : '#7a3ad0';
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 3; i++) {
        const cx = w * (0.2 + 0.3 * i) + Math.sin(phase * 0.05 + i * 2.1) * w * 0.08, cy = h * (0.25 + 0.15 * i) + Math.cos(phase * 0.04 + i) * h * 0.05;
        const r = Math.max(w, h) * 0.45;
        const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        rg.addColorStop(0, rgba(col, 0.15)); rg.addColorStop(1, rgba(col, 0));
        ctx.fillStyle = rg; ctx.fillRect(0, 0, w, h);
      }
      ctx.globalCompositeOperation = 'source-over';
    } else if (style === 'aurora') {
      const cols = ['#2fd6a0', '#3aa0e0', '#9a6af0'];
      const step = PERF[s.performance].auroraStep;
      ctx.globalCompositeOperation = 'lighter';
      cols.forEach((c, i) => {
        const base = h * (0.16 + 0.13 * i), band = h * 0.3;
        const curve = (x: number) => base + Math.sin(x * 0.006 + phase * 0.06 + i * 1.9) * h * 0.07 + Math.sin(x * 0.013 - phase * 0.04 + i) * h * 0.03;
        const gr = ctx.createLinearGradient(0, base - h * 0.1, 0, base + band);
        gr.addColorStop(0, rgba(c, 0)); gr.addColorStop(0.35, rgba(c, 0.13)); gr.addColorStop(1, rgba(c, 0));
        ctx.fillStyle = gr; ctx.beginPath(); ctx.moveTo(0, curve(0));
        for (let x = step; x <= w + step; x += step) ctx.lineTo(Math.min(x, w), curve(x));
        for (let x = w + step; x >= 0; x -= step) ctx.lineTo(Math.min(x, w), curve(x) + band);
        ctx.closePath(); ctx.fill();
      });
      ctx.globalCompositeOperation = 'source-over';
    } else if (style === 'grid') {
      ctx.strokeStyle = rgba(th.grid, 0.07); ctx.lineWidth = 1; ctx.beginPath();
      for (let x = 0; x <= w; x += 40) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); }
      for (let y = 0; y <= h; y += 40) { ctx.moveTo(0, y + 0.5); ctx.lineTo(w, y + 0.5); }
      ctx.stroke();
    }
    if (th.spot) {
      const sg = ctx.createRadialGradient(w / 2, -h * 0.1, 0, w / 2, -h * 0.1, w * 0.85);
      sg.addColorStop(0, rgba(th.spot, 0.16)); sg.addColorStop(1, rgba(th.spot, 0));
      ctx.fillStyle = sg; ctx.fillRect(0, 0, w, h);
    }
    if (th.vignette) {
      const vg = ctx.createRadialGradient(w / 2, h * 0.45, Math.min(w, h) * 0.35, w / 2, h * 0.45, Math.max(w, h) * 0.8);
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, `rgba(0,0,0,${th.vignette})`);
      ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);
    }
  }

  /** Light beams: a soft column of the note's colour rising from each sounding key (additive, a pure function of the key states). */
  private drawBeams(s: Viz2DSettings, states: Map<number, KeyState>): void {
    const { ctx, hitY, fallTop } = this, L = this.layout;
    const len = (hitY - fallTop) * (0.35 + 0.45 * s.lightBeams);
    ctx.globalCompositeOperation = 'lighter';
    for (const [pitch, st] of states) {
      const k = L.keys.get(pitch); if (!k || st.glow <= 0) continue;
      const a = 0.26 * s.lightBeams * st.glow, wBeam = k.w * 1.3, x = k.x + k.w / 2 - wBeam / 2;
      const g = ctx.createLinearGradient(0, hitY, 0, hitY - len);
      g.addColorStop(0, rgba(st.color, a)); g.addColorStop(0.6, rgba(st.color, a * 0.35)); g.addColorStop(1, rgba(st.color, 0));
      ctx.fillStyle = g; ctx.fillRect(x, hitY - len, wBeam, len);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawGrid(s: Viz2DSettings): void {
    const { ctx, hitY } = this, L = this.layout, th = this.theme;
    ctx.lineWidth = 1;
    for (let p = L.low; p <= L.high; p++) {
      if (isBlackKey(p)) continue;
      const k = L.keys.get(p)!;
      const octave = p % 12 === 0, f = p % 12 === 5;
      const a = (octave ? 0.2 : f ? 0.09 : 0.04) * s.gridOpacity * 2;
      if (a <= 0.003) continue;
      ctx.strokeStyle = rgba(th.grid, a);
      const x = Math.round(k.x) + 0.5;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, hitY); ctx.stroke();
    }
  }

  /** Per-key colour, glow and hold state at time tt (held / pedal-held / just released). */
  private keyStates(tt: number, s: Viz2DSettings): Map<number, KeyState> {
    const out = new Map<number, KeyState>();
    const from = this.lowerBound(tt - this.maxSpan - GLOW_FADE - 0.05);
    const notes = this.scene.notes;
    for (let i = from; i < notes.length; i++) {
      const p = notes[i]!;
      if (p.startSec > tt) break;
      let g = 0, held: KeyState['held'] = 'released';
      if (tt < p.endSec) { g = 0.55 + 0.45 * velocityIntensity(p.note.velocity); held = 'playing'; }
      else if (tt < p.visualEndSec) { g = 0.5 * (0.55 + 0.45 * velocityIntensity(p.note.velocity)); held = 'pedal'; }
      else if (tt < p.visualEndSec + GLOW_FADE) { const f = 1 - (tt - p.visualEndSec) / GLOW_FADE; g = f * f * 0.55; }
      if (g <= 0) continue;
      const cur = out.get(p.note.pitch);
      if (!cur || g > cur.glow) out.set(p.note.pitch, { color: this.noteColor(p, s), glow: g, held });
    }
    return out;
  }

  private drawNotes(tt: number, s: Viz2DSettings): number {
    const { ctx, hitY, fallTop, pps } = this, L = this.layout, th = this.theme;
    const perf = PERF[s.performance];
    const notes = this.scene.notes;
    const i0 = this.lowerBound(tt - this.maxSpan - 0.001), i1 = this.lowerBound(tt + this.lookahead);
    let count = 0;
    const bodies: { p: PreparedNote; key: Key2D; x: number; w: number; yTop: number; yBot: number; color: string; playing: boolean }[] = [];

    for (let i = i0; i < i1; i++) {
      const p = notes[i]!;
      if (p.visualEndSec <= tt) continue;
      const key = L.keys.get(p.note.pitch);
      if (!key) continue;
      const inten = velocityIntensity(p.note.velocity);
      const wf = key.w * s.noteWidth * layerScale(p.layer) * (s.velocityWidth ? 0.6 + 0.4 * inten : 1);
      const x = key.x + key.w / 2 - wf / 2;
      const near = Math.max(0, p.startSec - tt);
      const far = Math.min(this.lookahead, p.visualEndSec - tt);
      const writtenFar = Math.max(near, Math.min(this.lookahead, p.endSec - tt));
      const color = this.noteColor(p, s);
      const playing = p.startSec <= tt && tt < p.endSec;

      // sustain extension (after the written end, while the visual pedal holds it)
      if (far > writtenFar + 1e-4) {
        const yb = hitY - writtenFar * pps, yt = Math.max(fallTop, hitY - far * pps);
        if (yb > yt) this.drawTail(x, wf, yt, yb, color, s);
      }
      const yBot = hitY - near * pps, yTop = Math.max(fallTop, hitY - writtenFar * pps);
      if (yBot <= fallTop || yBot - yTop < 0.5) continue;
      bodies.push({ p, key, x, w: wf, yTop, yBot, color, playing });
      count++;
    }

    // trails and motion blur are drawn under the bodies
    for (const b of bodies) {
      if (s.trails > 0 && b.yTop > fallTop + 2) {
        const len = Math.min(b.yTop - fallTop, s.trails * pps * 0.9);
        const g = ctx.createLinearGradient(0, b.yTop, 0, b.yTop - len);
        g.addColorStop(0, rgba(b.color, 0.3 * s.trails)); g.addColorStop(1, rgba(b.color, 0));
        ctx.fillStyle = g; ctx.fillRect(b.x + b.w * 0.1, b.yTop - len, b.w * 0.8, len);
      }
      if (s.motionBlur > 0) {
        const d = pps * 0.014 * s.motionBlur;
        for (let k = 1; k <= perf.blurSamples; k++) {
          ctx.fillStyle = rgba(b.color, 0.16 * s.motionBlur * (1 - (k - 1) / perf.blurSamples));
          const yt = Math.max(fallTop, b.yTop - d * k * 2);
          ctx.fillRect(b.x + 1, yt, b.w - 2, b.yBot - yt);
        }
      }
    }
    // glow underlay (additive) and bloom around notes that are sounding
    if (s.glow > 0) {
      ctx.globalCompositeOperation = 'lighter';
      for (const b of bodies) {
        for (let j = 1; j <= perf.glowLayers; j++) {
          const e = j * 2.4 * (0.5 + s.glow);
          ctx.fillStyle = rgba(b.color, (b.playing ? 0.17 : 0.1) * s.glow / j);
          rr(ctx, b.x - e, b.yTop - e, b.w + e * 2, b.yBot - b.yTop + e * 2, s.cornerRadius + e);
          ctx.fill();
        }
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    for (const b of bodies) this.drawBody(b, s);
    if (s.noteNames) for (const b of bodies) this.drawNoteName(b.p.note.pitch, b, s);
    return count;
  }

  private drawBody(b: { x: number; w: number; yTop: number; yBot: number; color: string; playing: boolean }, s: Viz2DSettings): void {
    const { ctx } = this;
    const h = b.yBot - b.yTop, r = Math.min(s.cornerRadius, b.w / 2, h / 2);
    const color = b.playing ? shade(b.color, 0.12) : b.color;
    const x = b.x + 0.5, w = b.w - 1;
    if (PERF[s.performance].glowLayers >= 3) { // soft contact shadow on higher presets
      ctx.fillStyle = 'rgba(0,0,0,0.22)'; rr(ctx, x + 1.5, b.yTop + 2, w, h, r); ctx.fill();
    }
    ctx.globalAlpha = s.noteOpacity;
    if (s.noteStyle === 'glass') {
      ctx.fillStyle = rgba(color, 0.32); rr(ctx, x, b.yTop, w, h, r); ctx.fill();
      ctx.strokeStyle = rgba(shade(color, 0.5), 0.85); ctx.lineWidth = 1; rr(ctx, x + 0.5, b.yTop + 0.5, w - 1, h - 1, r); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.16)'; rr(ctx, x + 2, b.yTop + 2, Math.max(1, w * 0.28), Math.max(1, h - 4), r); ctx.fill();
    } else {
      if (s.noteStyle === 'gradient') {
        const g = ctx.createLinearGradient(0, b.yTop, 0, b.yBot);
        g.addColorStop(0, shade(color, -0.18)); g.addColorStop(1, shade(color, 0.22)); // brighter leading edge
        ctx.fillStyle = g;
      } else ctx.fillStyle = color;
      rr(ctx, x, b.yTop, w, h, r); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.2)'; ctx.lineWidth = 1; rr(ctx, x + 0.5, b.yTop + 0.5, w - 1, h - 1, r); ctx.stroke(); // soft edge highlight
    }
    ctx.globalAlpha = 1;
  }

  /** The pitch name at the leading (lower) edge of a falling note, or centred on a note too short to hold it. */
  private drawNoteName(pitch: number, b: { x: number; w: number; yTop: number; yBot: number }, s: Viz2DSettings): void {
    const label = noteNameLabel(pitch, b.w, b.yBot - b.yTop, s.noteNameSize);
    const { ctx } = this;
    ctx.font = `700 ${label.size}px 'Segoe UI', system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    const x = b.x + b.w / 2, y = label.inside ? b.yBot - 3 : (b.yTop + b.yBot) / 2 + label.size * 0.36;
    ctx.lineWidth = Math.max(2, label.size / 5); ctx.strokeStyle = 'rgba(0,0,0,0.65)'; ctx.strokeText(label.text, x, y);
    ctx.fillStyle = '#ffffff'; ctx.fillText(label.text, x, y);
  }

  /** The pedal-held part of a note. Every look stays inside the same time span; width, size and strength are the user's. */
  private drawTail(x: number, w: number, yt: number, yb: number, color: string, s: Viz2DSettings): void {
    const { ctx } = this, ww = Math.max(1, w * Math.min(1.4, Math.max(0.2, s.sustainWidth ?? 1))), size = Math.min(2.5, Math.max(0.5, s.sustainSize ?? 1));
    const k = Math.min(1.5, Math.max(0.2, s.sustainOpacity ?? 1)), A = (a: number) => rgba(color, Math.min(1, a * k)), cx = x + w / 2, left = cx - ww / 2;
    yt = yb - (yb - yt) * Math.min(1, Math.max(0.05, s.sustainLength ?? 1)); // shorter tails end earlier; the note itself is unchanged
    const h = yb - yt;
    if (h <= 0) return;
    const r = Math.min(s.cornerRadius, ww / 2);
    const fade = (a0: number, a1: number) => { const g = ctx.createLinearGradient(0, yb, 0, yt); g.addColorStop(0, A(a0)); g.addColorStop(1, A(a1)); return g; };
    ctx.save();
    switch (s.sustainStyle) {
      case 'outline': ctx.strokeStyle = A(0.6); ctx.lineWidth = size; ctx.setLineDash([4 * size, 3 * size]); rr(ctx, left + 0.5, yt + 0.5, ww - 1, h - 1, r); ctx.stroke(); ctx.setLineDash([]); break;
      case 'dim': ctx.fillStyle = A(0.28); rr(ctx, left, yt, ww, h, r); ctx.fill(); break;
      case 'solid': ctx.fillStyle = A(0.62); rr(ctx, left, yt, ww, h, r); ctx.fill(); break;
      case 'glow': for (const [f, a] of [[1, 0.1], [0.66, 0.18], [0.3, 0.45]] as const) { const gw = ww * f * (0.6 + 0.4 * size); ctx.fillStyle = fade(a, 0.02); rr(ctx, cx - gw / 2, yt, gw, h, Math.min(gw / 2, r + 2)); ctx.fill(); } break;
      case 'ribbon': { const lw = Math.max(1.5, ww * 0.16 * size); ctx.fillStyle = fade(0.75, 0.15); rr(ctx, cx - lw / 2, yt, lw, h, lw / 2); ctx.fill(); break; }
      case 'rails': { const lw = Math.max(1, 1.6 * size); ctx.fillStyle = fade(0.7, 0.12); ctx.fillRect(left, yt, lw, h); ctx.fillRect(left + ww - lw, yt, lw, h); ctx.fillStyle = fade(0.12, 0.02); ctx.fillRect(left, yt, ww, h); break; }
      case 'stripes': { const step = 7 * size; ctx.fillStyle = A(0.5); for (let y = yb - step / 2; y > yt; y -= step) ctx.fillRect(left, Math.max(yt, y - step * 0.22), ww, Math.min(step * 0.44, y + step * 0.22 - yt)); break; }
      case 'dots': { const rad = Math.max(1.2, Math.min(ww * 0.3, 2.4 * size)), step = rad * 3.2; ctx.fillStyle = A(0.7); for (let y = yb - rad; y - rad >= yt - 0.5; y -= step) { ctx.beginPath(); ctx.arc(cx, y, rad, 0, Math.PI * 2); ctx.fill(); } break; }
      case 'beads': { const bh = Math.max(4, 8 * size), step = bh * 1.35; for (let y = yb; y - 2 > yt; y -= step) { const top = Math.max(yt, y - bh); ctx.fillStyle = A(0.2 + 0.45 * ((top - yt) / h)); rr(ctx, left + ww * 0.14, top, ww * 0.72, y - top, Math.min(r + 3, (y - top) / 2)); ctx.fill(); } break; }
      case 'wave': { ctx.strokeStyle = A(0.75); ctx.lineWidth = Math.max(1, 1.8 * size); ctx.beginPath(); const len = 14 * size; for (let y = yb; y >= yt; y -= 2) { const px = cx + Math.sin(((yb - y) / len) * Math.PI * 2) * ww * 0.34; if (y === yb) ctx.moveTo(px, y); else ctx.lineTo(px, y); } ctx.stroke(); break; }
      case 'comet': ctx.fillStyle = fade(0.7, 0); ctx.beginPath(); ctx.moveTo(left, yb); ctx.lineTo(left + ww, yb); ctx.lineTo(cx + 0.6 * size, yt); ctx.lineTo(cx - 0.6 * size, yt); ctx.closePath(); ctx.fill(); break;
      default: { const tw = ww * Math.min(1, 0.56 * size); ctx.fillStyle = fade(0.42, 0.04); rr(ctx, cx - tw / 2, yt, tw, h, Math.min(r, tw / 2)); ctx.fill(); } // 'tail': narrower, fading
    }
    ctx.restore();
  }

  private drawKeyboard(tt: number, s: Viz2DSettings, states: Map<number, KeyState>): void {
    const { ctx, hitY, kbH, h } = this, L = this.layout, th = this.theme;
    const depths = keyDepths(this.scene, tt);
    const travel = kbH * 0.06 * s.keyDepth;
    // backing bar
    ctx.fillStyle = shade(th.blackKey, -0.2); ctx.fillRect(0, hitY - 3, this.w, 3);
    const pressedWhite = (p: number) => states.get(p);
    for (let p = L.low; p <= L.high; p++) { // white keys first
      const k = L.keys.get(p)!; if (k.black) continue;
      const d = depths.get(p) ?? 0, st = pressedWhite(p);
      const y = hitY + d * travel;
      const col = st && d > 0 ? mixHex(th.whiteKey, st.color, 0.5 * d) : th.whiteKey;
      const g = ctx.createLinearGradient(0, y, 0, h);
      g.addColorStop(0, shade(col, -0.05)); g.addColorStop(0.8, col); g.addColorStop(1, shade(col, -0.1));
      ctx.fillStyle = g; rr(ctx, k.x + 0.5, y, k.w - 1, h - y + 6, 3); ctx.fill();
      if (s.keyGlow && st) { ctx.fillStyle = rgba(st.color, 0.34 * st.glow); rr(ctx, k.x + 0.5, y, k.w - 1, (h - y) * 0.75, 3); ctx.fill(); }
      this.drawLabel(p, k, s, y);
    }
    for (let p = L.low; p <= L.high; p++) { // black keys on top
      const k = L.keys.get(p)!; if (!k.black) continue;
      const d = depths.get(p) ?? 0, st = states.get(p);
      const y = hitY + d * travel * 0.7, bh = kbH * 0.62;
      const col = st && d > 0 ? mixHex(th.blackKey, st.color, 0.55 * d) : th.blackKey;
      const g = ctx.createLinearGradient(0, y, 0, y + bh);
      g.addColorStop(0, shade(col, 0.1)); g.addColorStop(0.85, col); g.addColorStop(1, shade(col, -0.2));
      ctx.fillStyle = g; rr(ctx, k.x, y - 2, k.w, bh + 2, 2); ctx.fill();
      if (s.keyGlow && st) { ctx.fillStyle = rgba(st.color, 0.3 * st.glow); rr(ctx, k.x, y, k.w, bh * 0.8, 2); ctx.fill(); }
      if (s.labels === 'allkeys') this.drawBlackLabel(p, k, y + bh);
    }
  }

  /** "C#" near the bottom of a black key; on narrow keys the letter and the sharp are stacked so both stay readable. */
  private drawBlackLabel(p: number, k: Key2D, bottom: number): void {
    const { ctx } = this, name = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][p % 12]!;
    const fs = Math.max(7, Math.min(11, k.w * 0.6)), x = k.x + k.w / 2, y = bottom - 4;
    ctx.fillStyle = '#ffffff'; ctx.font = `600 ${fs}px 'Segoe UI', system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    if (ctx.measureText(name).width <= k.w - 1) ctx.fillText(name, x, y);
    else { ctx.fillText(name[0]!, x, y - fs); ctx.fillText('#', x, y); }
  }

  private drawLabel(p: number, k: Key2D, s: Viz2DSettings, y: number): void {
    if (s.labels === 'off') return;
    const isC = p % 12 === 0;
    if (s.labels === 'octaves' && !isC) return;
    if (s.labels === 'all' && this.layout.whiteW < 14) { if (!isC) return; } // 'allkeys' names every key, however small
    const { ctx } = this;
    const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const text = names[p % 12]! + ((s.labels === 'all' || s.labels === 'allkeys') && !isC ? '' : String(Math.floor(p / 12) - 1));
    const fs = Math.max(s.labels === 'allkeys' ? 7 : 8, Math.min(12, k.w * (s.labels === 'allkeys' && isC ? 0.48 : 0.55)));
    ctx.fillStyle = this.theme.text; ctx.font = `600 ${fs}px 'Segoe UI', system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(text, k.x + k.w / 2, Math.max(y + fs + 2, this.h - 6));
  }

  /** Impact glow, ripples, particles and bloom: all derived from note onsets and t. */
  private drawImpact(tt: number, s: Viz2DSettings, states: Map<number, KeyState>): void {
    if (!s.showKeyboard && !s.ripple && s.particles <= 0) return;
    const { ctx, hitY } = this, L = this.layout, perf = PERF[s.performance];
    ctx.globalCompositeOperation = 'lighter';
    if (s.impactGlow || s.bloom > 0) {
      for (const [p, st] of states) {
        const k = L.keys.get(p); if (!k) continue;
        const cx = k.x + k.w / 2;
        if (s.impactGlow) {
          const r = k.w * 2.2 + 6, g = ctx.createRadialGradient(cx, hitY, 0, cx, hitY, r);
          g.addColorStop(0, rgba(st.color, 0.42 * st.glow)); g.addColorStop(1, rgba(st.color, 0));
          ctx.fillStyle = g; ctx.fillRect(cx - r, hitY - r, r * 2, r);
        }
        if (s.bloom > 0) {
          const r = k.w * 6 * (0.6 + s.bloom), g = ctx.createRadialGradient(cx, hitY, 0, cx, hitY, r);
          g.addColorStop(0, rgba(st.color, 0.18 * s.bloom * st.glow)); g.addColorStop(1, rgba(st.color, 0));
          ctx.fillStyle = g; ctx.fillRect(cx - r, hitY - r, r * 2, r * 1.3);
        }
      }
    }
    // onset-based effects
    if (s.ripple || s.particles > 0) {
      const life = Math.max(s.ripple ? RIPPLE_LIFE : 0, s.particles > 0 ? PARTICLE_LIFE : 0);
      const notes = this.scene.notes;
      let budget = perf.particleCap;
      for (let i = this.lowerBound(tt - life); i < notes.length; i++) {
        const p = notes[i]!;
        if (p.startSec > tt) break;
        const dt = tt - p.startSec;
        const k = L.keys.get(p.note.pitch); if (!k) continue;
        const cx = k.x + k.w / 2, inten = velocityIntensity(p.note.velocity), col = this.noteColor(p, s);
        if (s.ripple && dt < RIPPLE_LIFE) {
          const f = dt / RIPPLE_LIFE;
          ctx.strokeStyle = rgba(col, 0.5 * inten * (1 - f) * (1 - f)); ctx.lineWidth = 2 - f * 1.4;
          ctx.beginPath(); ctx.ellipse(cx, hitY, k.w * (0.7 + f * 2.6), k.w * (0.22 + f * 0.7), 0, 0, Math.PI * 2); ctx.stroke();
        }
        if (s.particles > 0 && dt < PARTICLE_LIFE && budget > 0) {
          const n = Math.min(budget, Math.round(s.particles * 9 * (0.5 + inten)));
          budget -= n;
          for (let j = 0; j < n; j++) {
            const a = (hash01(p.note.id, j * 3) - 0.5) * 2.1, sp = (0.4 + hash01(p.note.id, j * 3 + 1) * 0.9) * (40 + this.h * 0.25);
            const f = dt / PARTICLE_LIFE;
            const px = cx + Math.sin(a) * sp * dt, py = hitY - Math.cos(a) * sp * dt * 0.8 + 90 * dt * dt;
            const size = 0.8 + hash01(p.note.id, j * 3 + 2) * 1.8;
            ctx.fillStyle = rgba(col, 0.75 * (1 - f) * (1 - f) * (0.5 + inten * 0.5));
            ctx.beginPath(); ctx.arc(px, py, size, 0, Math.PI * 2); ctx.fill();
          }
        }
        if (s.impactGlow && dt < FLASH_LIFE) {
          const f = 1 - dt / FLASH_LIFE, r = k.w * 1.2 + 4, g = ctx.createRadialGradient(cx, hitY, 0, cx, hitY, r);
          g.addColorStop(0, rgba(shade(col, 0.4), 0.7 * f * inten)); g.addColorStop(1, rgba(col, 0));
          ctx.fillStyle = g; ctx.fillRect(cx - r, hitY - r, r * 2, r * 1.2);
        }
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawPedal(tt: number, s: Viz2DSettings): void {
    void s;
    if (!this.scene.pedalSpans.length || !pedalDown(this.scene, tt)) return;
    const { ctx } = this, th = this.theme;
    const text = 'SUSTAIN', fs = 10;
    ctx.font = `700 ${fs}px 'Segoe UI', system-ui, sans-serif`;
    const w = ctx.measureText(text).width + 16, x = this.w - w - 10, y = sustainBadgeY(x, w, 20, this.reserved, this.h);
    ctx.fillStyle = rgba(th.accent, 0.22); rr(ctx, x, y, w, 20, 10); ctx.fill();
    ctx.strokeStyle = rgba(th.accent, 0.7); ctx.lineWidth = 1; rr(ctx, x + 0.5, y + 0.5, w - 1, 19, 10); ctx.stroke();
    ctx.fillStyle = rgba(th.accent, 0.95); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(text, x + 8, y + 10.5);
    ctx.textBaseline = 'alphabetic';
  }

  /** Screen areas taken by overlays drawn on top (performer name, song title, logo): the SUSTAIN badge moves out of their way. */
  private reserved: readonly BadgeRect[] = [];
  setReserved(rects: readonly BadgeRect[]): void { this.reserved = rects; }

  /** Fraction of the key press ramp (0..1) for a pitch at t. Exposed for tests. */
  keyDepthAt(pitch: number, t: number): number { return keyDepths(this.scene, t).get(pitch) ?? 0; }
  static readonly RELEASE_SEC = RELEASE_SEC;

  dispose(): void { this.disposed = true; this.scene = EMPTY_SCENE; }
}

export interface BadgeRect { x: number; y: number; w: number; h: number }
/**
 * Top of the SUSTAIN badge (top right, 10 px from the edge). When an overlay drawn on top of the picture (branding) would cover it, the badge
 * moves just below that overlay, so both stay readable; the preview and the exported video pass the same rectangles, so they match.
 */
export function sustainBadgeY(x: number, w: number, h: number, reserved: readonly BadgeRect[], frameH: number): number {
  let y = 10;
  for (let moved = true, n = 0; moved && n < 8; n++) {
    moved = false;
    for (const r of reserved) if (x < r.x + r.w && x + w > r.x && y < r.y + r.h && y + h > r.y) { y = Math.ceil(r.y + r.h + 6); moved = true; }
  }
  return Math.min(y, Math.max(10, frameH - h - 10));
}
