import { clampLevel, loadAppVolume, monitorGain, saveAppVolume, type AppVolume } from '../monitor';
import { useSyncExternalStore } from 'react';
import {
  DEFAULT_METRONOME, EditHistory, MidiParseError, MusicalTimeline, ProjectParseError, createProject, notesToEvents, pairNotes, parseMidi, parseProject, quantizeNotes, evenVelocities, serializeProject, writeMidi,
  type MetronomeSettings, type MidiEvent, type NoteEvent, type ProjectFile, type ProjectTake,
} from '@musica-lab/core';
import { BasicSynth } from '../audio';
import { Clicker } from '../metronome';
import { BASIC_VOICE_ID, findInstrument, isSoundfontId, normalizeEffects, type EffectSettings } from '@musica-lab/instruments';
import { instrumentHost } from '../instruments/host';
import { getBranding, restoreBranding, subscribeBranding, updateBranding } from './branding';
import { getEditorView, normalizeView, subscribeEditorView, updateEditorView } from './editorView';
import { StreamPlayer } from '../playback/StreamPlayer';
import { LiveMonitor } from '../instruments/live';
import { nativeFiles, pickSaveNative } from './nativeFiles';
import { download } from '../ui/download';
import { basicVoiceNotes, needsSoundfont, renderComposition, streamSpec, type ComposedAudio, type CompositionAudio } from '../instruments/composition';
import { WebMidiInput, webMidiSupported, type RawMidi } from '../midiInput';
import type { ToastItem } from '../ui/kit';
import { safeName } from '../ui/download';
import { buildTake, PedalState, type HeldPedal } from './recorder';
import { Autosaver, indexedDbStore, type RecoveryRecord, type RecoveryStore } from './recovery';
import { pickProjectFile, saveProjectText, type FsHandle } from './projectFile';
import { getSettings, subscribeSettings, isDesktop, updateSettings } from './settings';

export const PPQ = 480;
export type PlayState = 'stopped' | 'playing' | 'paused';
export interface ConfirmRequest { title: string; body: string; confirmLabel: string; /** text of the other button (default Cancel); when set it is the focused, safe choice */ cancelLabel?: string; danger?: boolean; onConfirm: () => void }
export interface ScoreSettings {
  gridDivisor: number; splitPitch: number; title: string;
  /** key signature in fifths; null = detected from the notes (notation only, the MIDI is unchanged) */ keyFifths?: number | null;
  /** notation-only interpretation choices (saved with the project; the MIDI is unchanged) */
  voices?: 'auto' | 'single'; tuplets?: 'auto' | 'triplets' | 'off'; spelling?: 'key' | 'sharps' | 'flats'; beaming?: 'beat' | 'none';
  /** per-note enharmonic choice by note id: 1 sharp, -1 flat */
  spellOverrides?: Record<string, 1 | -1>;
}
const SCORE_EXTRA = ['keyFifths', 'voices', 'tuplets', 'spelling', 'beaming', 'spellOverrides'] as const;
/** Read the notation-only choices saved in a project's `extra.score`, ignoring anything malformed. */
export function readScoreExtra(x: unknown): Partial<ScoreSettings> {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>, out: Partial<ScoreSettings> = {};
  const k = o.keyFifths; out.keyFifths = typeof k === 'number' && Number.isInteger(k) && k >= -5 && k <= 5 ? k : null;
  if (o.voices === 'auto' || o.voices === 'single') out.voices = o.voices;
  if (o.tuplets === 'auto' || o.tuplets === 'triplets' || o.tuplets === 'off') out.tuplets = o.tuplets;
  if (o.spelling === 'key' || o.spelling === 'sharps' || o.spelling === 'flats') out.spelling = o.spelling;
  if (o.beaming === 'beat' || o.beaming === 'none') out.beaming = o.beaming;
  if (o.spellOverrides && typeof o.spellOverrides === 'object') { const m: Record<string, 1 | -1> = {}; for (const [id, v] of Object.entries(o.spellOverrides as Record<string, unknown>).slice(0, 100000)) if (v === 1 || v === -1) m[id] = v; out.spellOverrides = m; }
  return out;
}

export const noteName = (p: number): string => ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][p % 12]! + (Math.floor(p / 12) - 1);

/** A small real piece so the app can be tried without a file: C - Am - F - G twice, arpeggios, and a re-pedalled CC64. */
export function demoPerformance(): { notes: NoteEvent[]; cc: MidiEvent[] } {
  const roots = [48, 45, 41, 43, 48, 45, 41, 43];
  const minor = [false, true, false, false, false, true, false, false];
  const notes: NoteEvent[] = [];
  let id = 0;
  const add = (pitch: number, start: number, dur: number, velocity: number) => notes.push({ id: 'd' + id++, channel: 0, pitch, velocity, releaseVelocity: 0, startTick: start, durationTicks: dur });
  roots.forEach((root, bar) => {
    const t0 = bar * 1920;
    const tri = [0, minor[bar] ? 3 : 4, 7];
    add(root - 12, t0, 960, 74); add(root, t0 + 960, 960, 62);
    const arp = [0, 1, 2, 3, 2, 1, 2, 1];
    arp.forEach((a, i) => add(root + 24 + tri[a % 3]! + (a === 3 ? 12 : 0), t0 + i * 240, 220, (i % 4 === 0 ? 84 : 66) + (i % 3) * 3));
  });
  const cc: MidiEvent[] = [{ tick: 0, type: 'cc', channel: 0, a: 64, b: 127 }];
  for (let b = 1; b < 8; b++) { cc.push({ tick: b * 1920 - 60, type: 'cc', channel: 0, a: 64, b: 0 }, { tick: b * 1920, type: 'cc', channel: 0, a: 64, b: 127 }); }
  cc.push({ tick: 8 * 1920 - 30, type: 'cc', channel: 0, a: 64, b: 0 });
  return { notes, cc };
}

export class Studio {
  private version = 0;
  private listeners = new Set<() => void>();
  subscribe = (cb: () => void): (() => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  snapshot = (): number => this.version;
  private emit(): void { this.version++; this.listeners.forEach(l => l()); }
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  /** Coalesces bursts of MIDI messages into at most ~20 screen updates per second: capturing and sounding never wait for the screen. */
  private emitSoon(): void { if (this.emitTimer) return; this.emitTimer = setTimeout(() => { this.emitTimer = null; this.emit(); }, 50); }

  // ----- project -----
  history = new EditHistory([]);
  timeline = new MusicalTimeline(PPQ);
  cc: MidiEvent[] = [];
  selected = new Set<string>();
  muted = new Set<number>();
  title = 'Untitled';
  edited = false;
  score: ScoreSettings = { gridDivisor: 4, splitPitch: 60, title: 'Untitled' };
  private idSeq = 0;

  // ----- project file, autosave, takes, metronome -----
  /** Bumped whenever saved content changes (not for playback position). */
  contentRev = 0;
  takes: ProjectTake[] = [];
  metronome: MetronomeSettings = { ...DEFAULT_METRONOME };
  /** Per-channel instrument choices that differ from the project's default instrument. */
  instruments: Record<number, string> = {};
  /** Instrument for every channel without its own choice: a catalog id, or 'basic-voice'. */
  defaultInstrument: string = getSettings().defaultInstrument;
  /** True while a sampled-instrument render is running before playback can start. */
  audioPreparing = false;
  previewing: string | null = null;
  /** the instrument whose audition is sounding right now */
  previewPlaying: string | null = null;
  private previewTimer: ReturnType<typeof setTimeout> | null = null;
  private showPreview(id: string, sec: number): void { if (this.previewTimer) clearTimeout(this.previewTimer); this.previewPlaying = id; this.previewTimer = setTimeout(() => { this.previewPlaying = null; this.emit(); }, sec * 1000); this.emit(); }
  stopPreview(): void { this.synth.stopPreview(); if (this.previewPlaying === BASIC_VOICE_ID) this.stop(); if (this.previewTimer) clearTimeout(this.previewTimer); this.previewPlaying = null; this.emit(); }
  /** Live keyboard monitoring with the selected sampled instrument (see instruments/live.ts). */
  live = new LiveMonitor(() => this.synth.context(), () => this.synth.output());
  private liveWanted(): boolean { return this.midiConnected && [...new Set([this.defaultInstrument, ...Object.values(this.instruments)])].some(id => id === 'auto' || isSoundfontId(id)); }
  /** Starts, restarts or stops the live synthesizer so it matches the current instrument choice. */
  refreshLive(): void {
    if (!this.liveWanted()) { this.live.stop(); return; }
    this.live.start(ch => this.instrumentFor(ch), this.effects).catch(e => { this.toast('error', `Live instrument sound could not start: ${e instanceof Error ? e.message : String(e)}. The built-in tone is used instead.`); });
  }
  /** Master volume (0..1.5) of Studio playback, live keys and the sound of exported videos. */
  volume: number = ((): number => { try { const t = localStorage.getItem('musica-lab.volume'), v = Number(t); return t !== null && v >= 0 && v <= 1.5 ? v : 1; } catch { return 1; } })();
  /** App Master Volume: listening level on this computer only (see monitor.ts). Kept in this device's settings, never in a project. */
  appVolume: AppVolume = loadAppVolume();
  setAppVolume(v: Partial<AppVolume>): void {
    this.appVolume = { level: clampLevel(v.level ?? this.appVolume.level), muted: v.muted ?? this.appVolume.muted };
    this.synth.setMonitorGain(monitorGain(this.appVolume)); saveAppVolume(this.appVolume); this.emit();
  }
  setVolume(v: number): void { this.volume = Math.min(1.5, Math.max(0, v)); this.synth.setVolume(this.volume); try { localStorage.setItem('musica-lab.volume', String(this.volume)); } catch { /* not remembered */ } this.emit(); }
  private audioToken = 0;

  private previews = new Map<string, ComposedAudio>();
  instrumentFor(ch: number): string { return this.instruments[ch] ?? this.defaultInstrument; }
  /** The inputs that decide how the composition sounds: used by live playback AND by the video export. */
  compositionInput(sampleRate: number, tailSec = 1): CompositionAudio {
    return { notes: this.playNotes, controllers: this.cc, timeline: this.playTimeline, channelInstruments: this.instruments, defaultInstrument: this.defaultInstrument, sampleRate, tailSec, pedal: 'respect', effects: this.effects, fineTuneCents: this.fineTuneCents };
  }
  // ----- Sound: mixer effects and fine tuning (saved with the project and remembered on this device) -----
  effects: EffectSettings = (() => { try { return normalizeEffects(JSON.parse(localStorage.getItem('musica-lab.effects') ?? 'null')); } catch { return normalizeEffects(null); } })();
  fineTuneCents = (() => { try { const v = Number(localStorage.getItem('musica-lab.fineTune') ?? 0); return Number.isFinite(v) ? Math.max(-100, Math.min(100, Math.round(v))) : 0; } catch { return 0; } })();
  private saveSound(): void { try { localStorage.setItem('musica-lab.effects', JSON.stringify(this.effects)); localStorage.setItem('musica-lab.fineTune', String(this.fineTuneCents)); } catch { /* not remembered */ } this.projectExtra = { ...this.projectExtra, audio: { effects: this.effects, fineTuneCents: this.fineTuneCents } }; }
  setEffects(next: EffectSettings): void { this.effects = normalizeEffects(next); this.player?.setEffects(this.effects); this.saveSound(); this.edited = this.edited || this.notes.length > 0; this.scheduleLive(); this.emit(); }
  private liveTimer: ReturnType<typeof setTimeout> | null = null;
  /** The live keyboard synthesizer is rebuilt once the slider has stopped moving. */
  private scheduleLive(): void { if (this.liveTimer) clearTimeout(this.liveTimer); this.liveTimer = setTimeout(() => { this.liveTimer = null; this.refreshLive(); }, 250); }
  setFineTune(cents: number): void { this.fineTuneCents = Math.max(-100, Math.min(100, Math.round(cents))); this.saveSound(); this.edited = this.edited || this.notes.length > 0; this.emit(); this.refreshPlayback(); }
  setDefaultInstrument(id: string): void {
    if (id === this.defaultInstrument) return;
    this.defaultInstrument = id; updateSettings({ defaultInstrument: id }); this.refreshLive();
    this.edited = this.edited || this.notes.length > 0; this.bump(); this.emit(); this.refreshPlayback();
  }
  setChannelInstrument(ch: number, id: string | null): void {
    const next = { ...this.instruments }; if (id === null || id === this.defaultInstrument) delete next[ch]; else next[ch] = id;
    this.instruments = next; this.edited = this.edited || this.notes.length > 0; this.bump(); this.refreshLive(); this.emit(); this.refreshPlayback();
  }
  /** Plays a short audition of an instrument. Sampled instruments are rendered by the same engine as playback and export. */
  async previewInstrument(id: string): Promise<void> {
    this.synth.stopPreview(); this.previewPlaying = null;
    if (id === BASIC_VOICE_ID) { this.synth.previewChord([60, 64, 67, 72]); this.showPreview(id, 2); return; }
    if (instrumentHost.busy) { this.toast('info', 'The instrument engine is busy. Try again in a moment.'); return; }
    this.previewing = id; this.emit();
    try {
      let audio = this.previews.get(id);
      if (!audio) {
        const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 600000 }]);
        const mk = (i: number, p: number, t: number, d: number) => ({ id: 'pv' + i, channel: 0, pitch: p, velocity: 90, releaseVelocity: 0, startTick: t, durationTicks: d });
        const notes = [mk(0, 60, 0, 440), mk(1, 64, 480, 440), mk(2, 67, 960, 440), mk(3, 72, 1440, 440), mk(4, 48, 2160, 1500), mk(5, 60, 2160, 1500), mk(6, 64, 2160, 1500), mk(7, 67, 2160, 1500)];
        audio = await renderComposition({ notes, controllers: [], timeline: tl, channelInstruments: { 0: id }, defaultInstrument: id, sampleRate: this.synth.context().sampleRate, tailSec: 1.0, pedal: 'respect' });
        this.previews.set(id, audio); if (this.previews.size > 10) this.previews.delete(this.previews.keys().next().value!);
      }
      this.showPreview(id, this.synth.playPreview(audio));
    } catch (e) { if (!(e instanceof Error && e.message === 'Cancelled')) this.toast('error', `Could not play the instrument: ${e instanceof Error ? e.message : String(e)}`); }
    finally { this.previewing = null; this.emit(); }
  }
  fileName: string | null = null;
  lastSavedAt: number | null = null;
  /** A leftover autosave found at start-up (the project was never saved): offered for recovery. */
  recoverable: RecoveryRecord | null = null;
  private fileHandle: FsHandle | null = null;
  private projectExtra: Record<string, unknown> = {};
  private clicker = new Clicker(() => this.synth.context(), () => this.synth.monitor());
  private autosaver = new Autosaver(() => this.recoveryRecord(), indexedDbStore);
  get autosavedAt(): number | null { return this.autosaver.lastSavedAt; }
  get autosaveError(): string | null { return this.autosaver.lastError; }
  /** For tests: use another store for autosave. */
  useRecoveryStore(store: RecoveryStore, idleMs = 2500): void { this.autosaver.dispose(); this.autosaver = new Autosaver(() => this.recoveryRecord(), store, idleMs); this.autosaver.onChange = () => this.emit(); }
  private bump(): void { this.contentRev++; this.autosaver.notify(); }

  get notes(): NoteEvent[] { return this.history.notes; }
  get tempoEditable(): boolean { return this.timeline.tempos.length <= 1; }
  get bpm(): number { return Math.round(this.timeline.bpmAt(0) * 100) / 100; }
  get timeSig(): { num: number; den: number } { return this.timeline.timeSigs[0] ?? { num: 4, den: 4 }; }
  get channels(): number[] { return [...new Set(this.notes.map(n => n.channel))].sort((a, b) => a - b); }

  private memoPlay: { notes: NoteEvent[]; key: string; out: NoteEvent[] } | null = null;
  /** Notes that are audible and visualised (muted channels excluded). Stable reference while inputs are unchanged. */
  get playNotes(): NoteEvent[] {
    const key = [...this.muted].sort().join(',');
    if (this.memoPlay && this.memoPlay.notes === this.notes && this.memoPlay.key === key) return this.memoPlay.out;
    const out = this.muted.size ? this.notes.filter(n => !this.muted.has(n.channel)) : this.notes;
    this.memoPlay = { notes: this.notes, key, out };
    return out;
  }
  /** Playback and export speed (1 = as recorded). It scales the tempo map used for sound and picture; notes, saving and notation are unchanged. */
  speed: number = ((): number => { try { const v = Number(localStorage.getItem('musica-lab.speed')); return v >= 0.1 && v <= 4 ? v : 1; } catch { return 1; } })();
  private memoSpeed: { tl: MusicalTimeline; speed: number; out: MusicalTimeline } | null = null;
  get playTimeline(): MusicalTimeline {
    if (this.speed === 1) return this.timeline;
    const m = this.memoSpeed;
    if (m && m.tl === this.timeline && m.speed === this.speed) return m.out;
    const out = new MusicalTimeline(this.timeline.ppq, this.timeline.tempos.map(t => ({ tick: t.tick, uspq: Math.round(t.uspq / this.speed) })), this.timeline.timeSigs);
    this.memoSpeed = { tl: this.timeline, speed: this.speed, out };
    return out;
  }
  setSpeed(v: number): void {
    const speed = Math.round(Math.min(4, Math.max(0.1, v)) * 100) / 100;
    if (!Number.isFinite(speed) || speed === this.speed) return;
    const tick = this.playTimeline.secondsToTicks(this.position()), playing = this.playState === 'playing';
    this.speed = speed; try { localStorage.setItem('musica-lab.speed', String(speed)); } catch { /* not remembered */ }
    this.pausedAt = this.playTimeline.ticksToSeconds(tick);
    if (playing) this.startAudio(this.pausedAt, false); // heard immediately, held notes ring on
    this.emit();
  }
  /** Writes the current speed INTO the recording: its tempo is changed, so saved projects and exported MIDI play at this speed. */
  applySpeedToRecording(): void {
    if (this.speed === 1 || !this.notes.length) return;
    const factor = this.speed;
    this.confirm({
      title: 'Save this speed into the recording?', body: `The recording will play at ${factor}× from now on (in saved projects and exported MIDI files too). Notes are not changed. To undo, choose the speed ${Math.round((1 / factor) * 100) / 100}× and apply it again, or close without saving.`,
      confirmLabel: 'Apply', onConfirm: () => {
        this.stop(); this.timeline = this.playTimeline; this.speed = 1; try { localStorage.setItem('musica-lab.speed', '1'); } catch { /* ignore */ }
        this.edited = true; this.bump(); this.emit(); this.toast('success', 'Speed saved into the recording. Save the project to keep it.');
      },
    });
  }
  private memoCc: { cc: MidiEvent[]; out: { tick: number; value: number }[] } | null = null;
  get cc64(): { tick: number; value: number }[] {
    if (this.memoCc && this.memoCc.cc === this.cc) return this.memoCc.out;
    const out = this.cc.filter(e => e.type === 'cc' && e.a === 64).map(e => ({ tick: e.tick, value: e.b ?? 0 })).sort((a, b) => a.tick - b.tick);
    this.memoCc = { cc: this.cc, out };
    return out;
  }
  get durationSec(): number {
    const last = this.notes.reduce((m, n) => Math.max(m, n.startTick + n.durationTicks), 0);
    return this.playTimeline.ticksToSeconds(last);
  }
  newId(): string { return 'u' + Date.now().toString(36) + '_' + this.idSeq++; }

  // ----- notifications -----
  toasts: ToastItem[] = [];
  private toastSeq = 0;
  toast(kind: ToastItem['kind'], text: string): void {
    const id = ++this.toastSeq;
    this.toasts = [...this.toasts, { id, kind, text }].slice(-4);
    this.emit();
    setTimeout(() => this.dismissToast(id), kind === 'error' ? 9000 : 4200);
  }
  dismissToast = (id: number): void => { this.toasts = this.toasts.filter(t => t.id !== id); this.emit(); };
  status = 'Ready';
  setStatus(s: string): void { this.status = s; this.emit(); }
  dialog: ConfirmRequest | null = null;
  confirm(req: ConfirmRequest): void { this.dialog = req; this.emit(); }
  closeDialog = (): void => { this.dialog = null; this.emit(); };

  // ----- playback (audio clock) -----
  synth = ((): BasicSynth => { const y = new BasicSynth(); try { const t = localStorage.getItem('musica-lab.volume'); if (t !== null) y.setVolume(Number(t)); } catch { /* default volume */ } y.setMonitorGain(monitorGain(loadAppVolume())); return y; })();
  playState: PlayState = 'stopped';
  private pausedAt = 0;
  /** Current position in seconds: from the audio clock while playing, else the paused/seek position. */
  /** Preview repeat (the whole piece). It affects playback only, never exports. Remembered on this device. */
  repeat = ((): boolean => { try { return localStorage.getItem('musica-lab.repeat') === '1'; } catch { return false; } })();
  setRepeat(on: boolean): void { this.repeat = on; try { localStorage.setItem('musica-lab.repeat', on ? '1' : '0'); } catch { /* not remembered */ } this.emit(); }

  /** Sampled sound: the player's clock (normal speed) converted to the current speed. */
  private sampled = false;
  private player: StreamPlayer | null = null;
  private get stream(): StreamPlayer { return (this.player ??= new StreamPlayer(() => this.synth.context(), () => this.synth.output())); }
  position(): number { return this.playState === 'playing' ? Math.min(this.sampled ? this.stream.time() : this.synth.position(), this.durationSec + 1) : this.pausedAt; }
  positionTick(): number { return this.playTimeline.secondsToTicks(this.position()); }

  private stopSound(): void { this.synth.stop(); this.player?.stop(); this.clicker.stop(); this.audioPreparing = false; }
  private onPlayEnd: () => void = () => {};
  /** the timeline the live player is using, to notice tempo changes */
  private streamTimeline: MusicalTimeline | null = null;
  private refreshQueued = false;
  /** Notes, instruments, tuning or tempo changed. Playback does not stop: the player takes the change over at once. */
  refreshPlayback(): void {
    if (this.playState !== 'playing' || this.refreshQueued) return;
    this.refreshQueued = true;
    queueMicrotask(() => {
      this.refreshQueued = false;
      if (this.playState !== 'playing') return;
      const input = this.compositionInput(this.synth.context().sampleRate), old = this.streamTimeline;
      if (!this.sampled || !needsSoundfont(input)) { this.startAudio(this.position()); this.emit(); return; }
      if (old && old !== input.timeline) { this.startAudio(input.timeline.ticksToSeconds(old.secondsToTicks(this.position())), false); this.emit(); return; }
      this.stream.update(streamSpec(input));
      this.playBasicPart(input, this.position());
    });
  }
  private playBasicPart(input: CompositionAudio, from: number): void {
    const basic = basicVoiceNotes(input);
    if (basic.length) this.synth.play(basic, input.timeline, from, this.cc64, () => {}); else this.synth.stop();
  }
  private startAudio(from: number, reset = true): void {
    this.synth.stop(); this.clicker.stop();
    const onEnd = () => {
      if (this.playState !== 'playing') return;
      if (this.repeat) { this.startAudio(0); this.emit(); return; }
      this.stopSound(); this.playState = 'stopped'; this.pausedAt = 0; this.emit();
    };
    const input = this.compositionInput(this.synth.context().sampleRate);
    this.onPlayEnd = onEnd; this.sampled = needsSoundfont(input);
    this.playState = 'playing';
    if (!this.sampled) {
      this.player?.stop(); this.audioPreparing = false;
      this.synth.play(this.playNotes, this.playTimeline, from, this.cc64, onEnd);
      if (this.metronome.enabled) this.clicker.run(this.playTimeline, from, this.synth.clockOrigin, { volume: this.metronome.volume, accentFirstBeat: this.metronome.accentFirstBeat });
      return;
    }
    this.streamTimeline = input.timeline;
    this.audioPreparing = true; // only until the first sound arrives (the sound bank is loaded on first use)
    this.stream.setEffects(this.effects);
    this.stream.play(streamSpec(input), from, reset, {
      started: () => { this.audioPreparing = false; this.playBasicPart(input, this.position()); this.restartClick(); this.emit(); },
      ended: () => this.onPlayEnd(),
      restart: () => { if (this.playState === 'playing') this.startAudio(this.position()); },
      failed: message => { this.stopSound(); this.playState = 'stopped'; this.pausedAt = 0; this.toast('error', `The instrument sound could not be played: ${message}`); },
    });
  }
  private restartClick(): void {
    this.clicker.stop();
    if (this.metronome.enabled && this.playState === 'playing') this.clicker.run(this.playTimeline, this.position(), this.synth.context().currentTime + 0.01, { volume: this.metronome.volume, accentFirstBeat: this.metronome.accentFirstBeat });
  }
  /** Changes metronome settings (volume, count-in, countdown ...). They are saved with the project. */
  setMetronome(patch: Partial<MetronomeSettings>): void {
    this.metronome = { ...this.metronome, ...patch };
    this.edited = this.edited || this.notes.length > 0; this.bump();
    if (this.playState === 'playing') {
      this.clicker.stop();
      if (this.metronome.enabled) this.clicker.run(this.playTimeline, this.position(), this.synth.context().currentTime + 0.03, { volume: this.metronome.volume, accentFirstBeat: this.metronome.accentFirstBeat });
    }
    this.emit();
  }
  togglePlay(): void {
    if (this.playState === 'playing') { this.pause(); return; }
    if (!this.notes.length) { this.toast('info', 'Nothing to play yet. Import a MIDI file, load the demo, or record.'); return; }
    const from = this.pausedAt >= this.durationSec ? 0 : this.pausedAt;
    this.startAudio(from);
    this.emit();
  }
  pause(): void { if (this.playState !== 'playing') return; this.pausedAt = this.position(); this.stopSound(); this.playState = 'paused'; this.emit(); }
  stop(): void { this.stopSound(); this.playState = 'stopped'; this.pausedAt = 0; this.emit(); }
  seek(sec: number): void {
    const s = Math.max(0, Math.min(sec, Math.max(this.durationSec, 0)));
    if (this.playState === 'playing') this.startAudio(s); else { this.pausedAt = s; if (this.playState === 'stopped' && s > 0) this.playState = 'paused'; }
    this.emit();
  }
  returnToStart(): void { this.seek(0); }
  private pauseIfPlaying(): void { if (this.playState === 'playing') { this.pausedAt = this.position(); this.stopSound(); this.playState = 'paused'; } }

  // ----- editing -----
  edit(label: string, fn: (n: NoteEvent[]) => NoteEvent[]): void {
    this.history.run({ label, apply: fn });
    this.edited = true; this.bump();
    this.emit();
    this.refreshPlayback();
  }
  undo(): void { if (this.history.undo()) { this.pruneSelection(); this.edited = true; this.bump(); this.emit(); this.refreshPlayback(); } }
  redo(): void { if (this.history.redo()) { this.pruneSelection(); this.edited = true; this.bump(); this.emit(); this.refreshPlayback(); } }
  private pruneSelection(): void { const ids = new Set(this.notes.map(n => n.id)); this.selected = new Set([...this.selected].filter(i => ids.has(i))); }
  select(ids: Iterable<string>): void { this.selected = new Set(ids); this.emit(); }
  selectAll(): void { this.select(this.notes.map(n => n.id)); }
  private target(): Set<string> { return this.selected.size ? this.selected : new Set(this.notes.map(n => n.id)); }
  deleteSelected(): void { if (!this.selected.size) return; const sel = this.selected; this.selected = new Set(); this.edit('delete', n => n.filter(x => !sel.has(x.id))); }
  duplicateSelected(): void {
    if (!this.selected.size) return;
    const sel = this.selected;
    const mine = this.notes.filter(n => sel.has(n.id));
    const start = Math.min(...mine.map(n => n.startTick)), end = Math.max(...mine.map(n => n.startTick + n.durationTicks));
    const copies = mine.map(n => ({ ...n, id: this.newId(), startTick: n.startTick + (end - start) }));
    this.edit('duplicate', n => [...n, ...copies]);
    this.selected = new Set(copies.map(c => c.id)); this.emit();
  }
  transpose(semis: number): void { const t = this.target(); this.edit('transpose', n => n.map(x => (t.has(x.id) ? { ...x, pitch: Math.max(0, Math.min(127, x.pitch + semis)) } : x))); }
  velocity(factor: number): void { const t = this.target(); this.edit('velocity', n => n.map(x => (t.has(x.id) ? { ...x, velocity: Math.max(1, Math.min(127, Math.round(x.velocity * factor))) } : x))); }
  quantize(gridTicks: number): void {
    const t = this.target();
    this.edit('quantize', n => { const q = new Map(quantizeNotes(n.filter(x => t.has(x.id)), { gridTicks }).map(x => [x.id, x] as const)); return n.map(x => q.get(x.id) ?? x); });
  }
  /** the Even velocity window is open */
  evenOpen = false;
  setEvenOpen(on: boolean): void { this.evenOpen = on && this.notes.length > 0; this.emit(); }
  evenVelocity(ids: Set<string>, target: number, strength = 1): void {
    this.edit('even velocity', n => { const q = new Map(evenVelocities(n.filter(x => ids.has(x.id)), target, strength).map(x => [x.id, x] as const)); return n.map(x => q.get(x.id) ?? x); });
    this.toast('success', strength >= 1 ? `${ids.size} notes set to velocity ${Math.round(target)}. Ctrl+Z undoes it.` : `${ids.size} notes moved toward velocity ${Math.round(target)}. Ctrl+Z undoes it.`);
  }
  addNote(tick: number, pitch: number, dur: number): string {
    const id = this.newId();
    this.edit('add note', n => [...n, { id, channel: 0, pitch, velocity: 90, releaseVelocity: 0, startTick: Math.max(0, tick), durationTicks: Math.max(1, dur) }]);
    return id;
  }
  /** Assigns the selected notes to a hand, or back to automatic (null). One undo step; the notes' timing and sound are unchanged. */
  setHand(hand: 'left' | 'right' | null): void {
    if (!this.selected.size) return;
    const t = this.selected;
    this.edit(hand ? `${hand} hand` : 'automatic hand', n => n.map(x => { if (!t.has(x.id)) return x; const { hand: _old, ...rest } = x; return hand ? { ...rest, hand } : rest; }));
  }
  patchNote(id: string, patch: Partial<NoteEvent>): void { this.edit('edit note', n => n.map(x => (x.id === id ? { ...x, ...patch } : x))); }
  toggleMute(ch: number): void { const m = new Set(this.muted); if (m.has(ch)) m.delete(ch); else m.add(ch); this.muted = m; this.edited = true; this.bump(); this.emit(); this.refreshPlayback(); }

  setBpm(bpm: number): void {
    if (!this.tempoEditable) return;
    this.pauseIfPlaying();
    this.timeline = new MusicalTimeline(this.timeline.ppq, [{ tick: 0, uspq: Math.round(6e7 / Math.max(20, Math.min(300, bpm))) }], this.timeline.timeSigs);
    this.edited = true; this.bump();
    this.emit();
  }
  setScore(patch: Partial<ScoreSettings>): void {
    this.score = { ...this.score, ...patch };
    if (SCORE_EXTRA.some(k => k in patch)) this.projectExtra = { ...this.projectExtra, score: Object.fromEntries(SCORE_EXTRA.map(k => [k, this.score[k] ?? null])) }; // saved with the project
    this.bump(); this.emit();
  }
  setTimeSig(num: number, den: number): void {
    this.timeline = new MusicalTimeline(this.timeline.ppq, this.timeline.tempos, [{ tick: 0, num, den }]);
    this.edited = true; this.bump();
    this.emit();
  }

  // ----- project I/O -----
  private load(notes: NoteEvent[], cc: MidiEvent[], tl: MusicalTimeline, title: string): void {
    this.stopSound(); this.playState = 'stopped'; this.pausedAt = 0;
    this.setSongTitle('');
    this.history = new EditHistory(notes); this.cc = cc; this.timeline = tl; this.selected = new Set(); this.muted = new Set();
    this.title = title; this.score = { ...this.score, title }; this.edited = false;
    this.takes = []; this.fileHandle = null; this.fileName = null; this.lastSavedAt = null; this.projectExtra = {};
    this.instruments = {}; this.defaultInstrument = getSettings().defaultInstrument;
    this.emit();
  }
  private guardReplace(what: string, run: () => void): void {
    if (this.notes.length && this.edited) this.confirm({ title: 'Replace the current project?', body: `${what} will replace the notes in the Studio. Your unsaved edits will be lost. Export a MIDI file first if you want to keep them.`, confirmLabel: 'Replace', danger: true, onConfirm: run });
    else run();
  }
  async importMidi(file: File): Promise<void> {
    let parsed: { notes: NoteEvent[]; cc: MidiEvent[]; tl: MusicalTimeline };
    try {
      if (file.size > 20 * 1024 * 1024) throw new MidiParseError('The file is larger than the 20 MB import limit.');
      const doc = parseMidi(new Uint8Array(await file.arrayBuffer()));
      const all = doc.tracks.flatMap(t => t.events);
      const tempos = all.filter(e => e.type === 'tempo').map(e => ({ tick: e.tick, uspq: e.uspq! }));
      const ts = all.find(e => e.type === 'timeSig');
      const tl = new MusicalTimeline(doc.ppq, tempos, ts ? [{ tick: 0, num: ts.num!, den: ts.den! }] : undefined);
      const notes = doc.tracks.flatMap(t => pairNotes(t.events)).map((n, i) => ({ ...n, id: 'i' + i }));
      parsed = { notes, cc: all.filter(e => e.type === 'cc' || e.type === 'pitchBend' || e.type === 'program' || e.type === 'channelPressure' || e.type === 'polyPressure'), tl };
    } catch (e) {
      this.toast('error', e instanceof MidiParseError ? `Could not read that MIDI file: ${e.message}` : `Import failed: ${String(e)}`);
      return;
    }
    this.guardReplace(`Importing "${file.name}"`, () => { this.load(parsed.notes, parsed.cc, parsed.tl, file.name.replace(/\.(mid|midi)$/i, '')); this.toast('success', `Imported ${parsed.notes.length} notes from ${file.name}.`); });
  }
  loadDemo(): void {
    this.guardReplace('The demo piece', () => {
      const d = demoPerformance();
      this.load(d.notes, d.cc, new MusicalTimeline(PPQ, [{ tick: 0, uspq: Math.round(6e7 / 96) }]), 'Demo: C – Am – F – G');
      this.toast('success', 'Demo piece loaded. Press Space to play.');
    });
  }
  /** Export MIDI: writes the notes and controllers as a standard .mid file (never quantized). Desktop: native Save As dialog. */
  async exportMidi(): Promise<void> {
    if (!this.notes.length) { this.toast('info', 'There is nothing to export yet.'); return; }
    try {
      const bytes = this.midiBytes(), name = `${safeName(this.title)}.mid`;
      if (nativeFiles()) {
        const h = await pickSaveNative(name, 'midi'); if (!h) return;
        await h.writeBytes(bytes);
        this.toast('success', `Exported ${h.name} (${this.notes.length} notes).`);
      } else { download(name, bytes as BlobPart, 'audio/midi'); this.toast('success', `Exported ${name} (${this.notes.length} notes).`); }
    } catch (e) { this.toast('error', `Could not export the MIDI file: ${e instanceof Error ? e.message : String(e)}`); }
  }
  midiBytes(): Uint8Array {
    return writeMidi({
      format: 1, ppq: this.timeline.ppq,
      tracks: [
        { name: 'Tempo', events: [...this.timeline.tempos.map(t => ({ tick: t.tick, type: 'tempo' as const, channel: 0, uspq: t.uspq })), { tick: 0, type: 'timeSig' as const, channel: 0, num: this.timeSig.num, den: this.timeSig.den }] },
        { name: this.title.slice(0, 60), events: [...notesToEvents(this.notes), ...this.cc] },
      ],
    });
  }

  // ----- native project files (.mlab), autosave and recovery -----
  toProject(): ProjectFile {
    const st = getSettings();
    return createProject({
      app: { name: 'Musica-Lab', edition: isDesktop() ? 'desktop' : 'web', version: '2.1.0' }, title: this.title, ppq: this.timeline.ppq,
      tempos: this.timeline.tempos.map(t => ({ tick: t.tick, uspq: t.uspq })), timeSigs: this.timeline.timeSigs.map(t => ({ tick: t.tick, num: t.num, den: t.den })),
      notes: this.notes.map(n => ({ ...n })), controllers: this.cc.map(e => ({ ...e })),
      tracks: this.channels.map(ch => ({ channel: ch, muted: this.muted.has(ch), instrument: { id: this.instrumentFor(ch) } })),
      editing: { gridDivisor: this.score.gridDivisor, splitPitch: this.score.splitPitch, positionSec: this.playState === 'stopped' ? 0 : Math.max(0, this.position()), metronome: { ...this.metronome }, defaultInstrument: this.defaultInstrument },
      visualization: { mode: st.vizMode, viz: { ...st.viz }, viz2d: { ...st.viz2d }, customThemes2d: [...st.customThemes2d] },
      takes: this.takes, extra: { ...this.projectExtra, audio: { effects: this.effects, fineTuneCents: this.fineTuneCents }, songTitle: getBranding().settings.songTitle },
    });
  }
  /** Replaces the Studio with a project. Visual settings are applied only for keys the app knows, with matching types. */
  loadProject(p: ProjectFile, source: { name?: string | null; handle?: FsHandle | null } = {}): void {
    this.stopSound(); this.playState = 'stopped';
    const tl = new MusicalTimeline(p.timing.ppq, p.timing.tempos, p.timing.timeSigs.length ? p.timing.timeSigs : undefined);
    this.history = new EditHistory(p.notes); this.cc = p.controllers; this.timeline = tl; this.selected = new Set();
    this.muted = new Set(p.tracks.filter(t => t.muted).map(t => t.channel));
    this.defaultInstrument = p.editing.defaultInstrument;
    this.instruments = Object.fromEntries(p.tracks.filter(t => t.instrument.id !== p.editing.defaultInstrument).map(t => [t.channel, t.instrument.id]));
   
    { this.title = p.title; this.score = { title: p.title, gridDivisor: p.editing.gridDivisor, splitPitch: p.editing.splitPitch, ...readScoreExtra(p.extra.score) }; }
    this.metronome = { ...p.editing.metronome }; this.takes = p.takes; this.projectExtra = p.extra;
    this.setSongTitle(typeof p.extra.songTitle === 'string' ? p.extra.songTitle : '');
    { const a = (p.extra.audio ?? {}) as { effects?: unknown; fineTuneCents?: unknown }; this.effects = normalizeEffects(a.effects); this.fineTuneCents = typeof a.fineTuneCents === 'number' && Number.isFinite(a.fineTuneCents) ? Math.max(-100, Math.min(100, Math.round(a.fineTuneCents))) : 0; } // older projects: dry, untuned (as they sounded)
    this.pausedAt = p.editing.positionSec > 0 ? Math.min(p.editing.positionSec, this.durationSec) : 0;
    if (this.pausedAt > 0) this.playState = 'paused';
    const merge = <T extends object>(base: T, incoming: Record<string, unknown>): T => {
      const out = { ...base } as Record<string, unknown>;
      for (const k of Object.keys(base)) { const v = incoming[k], b = (base as Record<string, unknown>)[k]; if (v !== undefined && typeof v === typeof b && (typeof v !== 'number' || Number.isFinite(v)) && Array.isArray(v) === Array.isArray(b)) out[k] = v; }
      return out as T;
    };
    const cur = getSettings();
    updateSettings({ vizMode: p.visualization.mode, viz: merge(cur.viz, p.visualization.viz), viz2d: merge(cur.viz2d, p.visualization.viz2d), customThemes2d: p.visualization.customThemes2d.filter((t): t is typeof cur.customThemes2d[number] => typeof t === 'object' && t !== null && typeof (t as { id?: unknown }).id === 'string') });
    this.refreshLive();
    this.fileHandle = source.handle ?? null; this.fileName = source.name ?? null; this.lastSavedAt = null;
    this.edited = false; if (this.visualBase !== null) this.markVisualSaved();
    this.emit();
  }
  /** Saves the project as a .mlab file (in place when it was saved or opened before; `saveAs` always asks). */
  async saveProject(saveAs = false): Promise<boolean> {
    if (!this.notes.length && !this.takes.length) { this.toast('info', 'There is nothing to save yet.'); return false; }
    try {
      const r = await saveProjectText(serializeProject(this.toProject()), `${safeName(this.title)}.mlab`, this.fileHandle, saveAs);
      if (!r) return false;
      this.fileHandle = r.handle; this.fileName = r.name; this.lastSavedAt = Date.now(); this.edited = false; if (this.visualBase !== null) this.markVisualSaved();
      await this.autosaver.discard();
      this.toast('success', `Saved ${r.name}.`); this.emit();
      return true;
    } catch (e) { this.toast('error', `Could not save the project: ${e instanceof Error ? e.message : String(e)}`); return false; }
  }
  /** Opens a project from text (a picked or dropped .mlab file). Invalid files are refused with a clear message and change nothing. */
  openProjectText(text: string, name: string, handle: FsHandle | null = null): void {
    let p: ProjectFile;
    try { p = parseProject(text); }
    catch (e) { this.toast('error', e instanceof ProjectParseError ? `Could not open ${name}: ${e.message}` : `Could not open ${name}: ${String(e)}`); return; }
    this.guardReplace(`Opening "${name}"`, () => { this.loadProject(p, { name, handle }); this.toast('success', `Opened ${name} (${p.notes.length} notes).`); });
  }
  async openProjectDialog(): Promise<void> {
    try { const f = await pickProjectFile(); if (f) this.openProjectText(f.text, f.name, f.handle); }
    catch (e) { this.toast('error', `Could not open the file: ${e instanceof Error ? e.message : String(e)}`); }
  }
  /** The song name belongs to the music: it changes with the project, without counting as an unsaved visual change. */
  private setSongTitle(songTitle: string): void {
    if (getBranding().settings.songTitle === songTitle) return;
    const clean = !this.visualUnsaved;
    updateBranding({ songTitle });
    if (clean && this.visualBase !== null) this.markVisualSaved();
  }
  // ----- unsaved work: what counts, and what goes into the recovery backup -----
  /** Visualizer and video-branding settings as they were when the project was last started, opened or saved. */
  private visualBase: string | null = null;
  private visualSignature(): string { const st = getSettings(), b = getBranding(); return JSON.stringify([st.vizMode, st.viz, st.viz2d, st.customThemes2d, b.settings, b.logoId, getEditorView().themeDraft]); }
  private markVisualSaved(): void { this.visualBase = this.visualSignature(); }
  get visualUnsaved(): boolean { return this.visualBase !== null && this.visualBase !== this.visualSignature(); }
  get projectUnsaved(): boolean { return this.edited && (this.notes.length > 0 || this.takes.length > 0); }
  get hasUnsaved(): boolean { return this.projectUnsaved || this.visualUnsaved || this.recording; }
  private recoveryRecord(): RecoveryRecord | null {
    const visual = this.visualUnsaved;
    if (!this.projectUnsaved && !visual) return null;
    if (this.recoverable && !this.projectUnsaved) return null; // a backup that has not been claimed is not replaced by a settings change alone
    return {
      savedAt: Date.now(), title: this.title, noteCount: this.notes.length, text: serializeProject(this.toProject()),
      session: { speed: this.speed, volume: this.volume, branding: getBranding().settings, logo: getBranding().logo?.startsWith('data:') ? getBranding().logo : null, view: getEditorView() }, // a video logo stays in this device's storage
    };
  }
  /** Before closing: finishes a recording and writes the backup now. Returns an error message if the backup could not be written. */
  async backupForClose(): Promise<string | null> {
    if (this.recording) this.finishRecording();
    await this.autosaver.flush();
    return this.autosaver.lastError;
  }
  /** Looks for an autosave left by an earlier session. Call once at start-up. */
  async checkRecovery(store: RecoveryStore = indexedDbStore): Promise<void> {
    try {
      const rec = await store.read();
      if (!rec) return;
      this.recoverable = rec; this.emit();
      if (!this.notes.length) this.confirm({
        title: 'Recover your unsaved project?', confirmLabel: 'Recover',
        body: `Musica-Lab found a backup of "${rec.title}" (${rec.noteCount} notes, ${new Date(rec.savedAt).toLocaleString()}). The app was closed, or crashed, before it was saved. Recovering brings back your notes and your Studio, Sound and Visualizer settings. You can also decide later in Projects.`,
        onConfirm: () => void this.recoverNow(),
      });
    } catch { /* no storage: nothing to recover */ }
  }
  async recoverNow(): Promise<void> {
    const rec = this.recoverable; if (!rec) return;
    try { const p = parseProject(rec.text); this.loadProject(p); this.edited = true; this.recoverable = null;
      const x = rec.session;
      if (x) { updateEditorView(normalizeView(x.view)); restoreBranding(x.branding, x.logo); this.setSpeed(x.speed); this.setVolume(x.volume); }
      this.visualBase = ''; // recovered settings are still unsaved
      this.bump(); this.toast('success', `Recovered "${p.title}". Save it to keep it.`); this.emit(); }
    catch (e) { this.toast('error', `The autosaved copy could not be opened: ${e instanceof Error ? e.message : String(e)}`); }
  }
  async discardRecovery(): Promise<void> { this.recoverable = null; await this.autosaver.discard(); this.emit(); }
  private lifecycleStarted = false;
  /** Once per app start: autosave notifications reach the UI, and a leftover autosave is offered for recovery. */
  startLifecycle(): void {
    if (this.lifecycleStarted) return;
    this.lifecycleStarted = true;
    this.autosaver.onChange = () => this.emit();
    this.markVisualSaved();
    const changed = () => { if (this.visualUnsaved) this.autosaver.notify(); this.emit(); };
    subscribeSettings(changed); subscribeBranding(changed); subscribeEditorView(changed);
    void this.checkRecovery();
  }
  /** Writes the autosave now (used when the window is hidden or closing). */
  flushAutosave(): Promise<void> { return this.autosaver.flush(); }

  // ----- MIDI input / recording -----
  midi = new WebMidiInput();
  midiSupported = webMidiSupported();
  inputs: { id: string; name: string }[] = [];
  midiConnected = false;
  midiBusy = false;
  lastEvent = '—';
  recording = false;
  /** Ports the user chose (remembered). Only these are listened to and recorded. */
  selectedInputs: string[] = (() => { try { return JSON.parse(localStorage.getItem('musica-lab.midiInputs') ?? '[]') as string[]; } catch { return []; } })();
  /** Local monitoring: Musica-Lab plays the notes you play. Turn it off when the keyboard makes its own sound. */
  monitor = (() => { try { return localStorage.getItem('musica-lab.monitor') !== '0'; } catch { return true; } })();
  setMonitor(on: boolean): void { this.monitor = on; try { localStorage.setItem('musica-lab.monitor', on ? '1' : '0'); } catch { /* ignore */ } if (!on) { this.live.allOff(); this.tonesOff(); } this.emit(); }
  /** the last few received messages, for the live monitor and for checking a keyboard by eye */
  eventLog: { seq: number; type: string; ch: number; a: number; b: number; src: string }[] = [];
  /** per-port counters for the "compare ports" view (these ports are listened to for counting only: nothing from them is recorded or played) */
  portStats: Record<string, { name: string; noteOn: number; noteOff: number; cc: number; clock: number; sense: number; other: number; last: string }> = {};
  comparePorts = false;
  setComparePorts(on: boolean): void { this.comparePorts = on; if (!on) this.portStats = {}; this.midi.setDiagnostic(on); this.emit(); }
  /** diagnostics of the current/last take (local only) */
  diag = { clock: 0, sense: 0, total: 0, noteOn: 0, noteOff: 0, velZeroOn: 0, cc: 0, other: 0, bySource: {} as Record<string, number>, firstMs: 0, lastMs: 0, gaps: [] as number[], maxQueue: 0 };
  /** recording clock: monotonic (performance.now) anchor in ms; elapsed advances with the clock, never with MIDI traffic */
  private recAnchorMs = 0; private recFinalSec: number | null = null;
  private tonesOff(): void { for (const f of this.held.values()) f(); this.held.clear(); }
  recElapsedSec(): number { return this.recFinalSec !== null ? this.recFinalSec : this.recording ? Math.max(0, (performance.now() - this.recAnchorMs) / 1000) : 0; }
  get recPhase(): 'ready' | 'countdown' | 'countin' | 'recording' { return this.countdown !== null ? 'countdown' : this.recording ? (performance.now() < this.recAnchorMs ? 'countin' : 'recording') : 'ready'; }
  selectInputs(ids: string[]): void {
    if (this.recording) { this.toast('warn', 'Stop recording before changing the MIDI input.'); return; }
    this.selectedInputs = ids; try { localStorage.setItem('musica-lab.midiInputs', JSON.stringify(ids)); } catch { /* ignore */ }
    this.midi.select(ids); this.emit();
  }
  private rec: { origin: number | null; raw: RawMidi[]; held?: HeldPedal[] } = { origin: null, raw: [] };
  private pedals = new PedalState();
  private held = new Map<number, () => void>();

  async connectMidi(): Promise<void> {
    if (this.midiBusy) return;
    this.midiBusy = true; this.emit();
    this.midi.onState = list => {
      this.inputs = list;
      const known = new Set(list.map(i => i.id));
      const keep = this.selectedInputs.filter(id => known.has(id));
      if (!keep.length && list.length === 1) { this.selectedInputs = [list[0]!.id]; try { localStorage.setItem('musica-lab.midiInputs', JSON.stringify(this.selectedInputs)); } catch { /* ignore */ } }
      else if (keep.length !== this.selectedInputs.length) this.selectedInputs = keep;
      this.pedals.keepOnly(this.selectedInputs);
      const cur = this.midi.selectedIds;
      if (cur.length !== this.selectedInputs.length || cur.some(id => !this.selectedInputs.includes(id))) { this.midi.select(this.selectedInputs); return; }   // select() reports the list again, which lands here with equal sets
      if (this.recording && this.selectedInputs.length === 0) this.toast('warn', 'The MIDI input was disconnected. What was captured so far is kept.');
      this.emit();
    };
    this.midi.onDiag = (m, pid, pname) => {
      const p = (this.portStats[pid] ??= { name: pname, noteOn: 0, noteOff: 0, cc: 0, clock: 0, sense: 0, other: 0, last: '' }), k = m.status & 0xf0;
      if (m.status === 0xf8) p.clock++; else if (m.status === 0xfe) p.sense++; else if (k === 0x90 && m.d2 > 0) { p.noteOn++; p.last = `on ${m.d1}`; } else if (k === 0x80 || k === 0x90) p.noteOff++; else if (k === 0xb0) p.cc++; else p.other++;
      this.emitSoon();
    };
    this.midi.onMessage = m => {
      // System real-time messages (timing clock 0xF8, active sensing 0xFE) are not notes and have no channel: count them, show them, never record or sound them
      if (m.status >= 0xf8) { if (m.status === 0xf8) this.diag.clock++; else if (m.status === 0xfe) this.diag.sense++; this.emitSoon(); return; }
      const kind = m.status & 0xf0;
      { const d = this.diag, ms = m.micros / 1000; d.total++; if (kind === 0x90) { if (m.d2 > 0) d.noteOn++; else d.velZeroOn++; } else if (kind === 0x80) d.noteOff++; else if (kind === 0xb0) d.cc++; else d.other++;
        d.bySource[m.src ?? '?'] = (d.bySource[m.src ?? '?'] ?? 0) + 1; if (d.total === 1) d.firstMs = ms; else if (d.gaps.length < 5000) d.gaps.push(ms - d.lastMs); d.lastMs = ms;
        this.eventLog = [...this.eventLog.slice(-11), { seq: m.seq ?? 0, type: kind === 0x90 && m.d2 ? 'Note On' : kind === 0x80 || kind === 0x90 ? 'Note Off' : kind === 0xb0 ? 'CC' : kind === 0xe0 ? 'Bend' : kind === 0xc0 ? 'Program' : kind === 0xd0 || kind === 0xa0 ? 'Pressure' : m.status >= 0xf0 ? 'System 0x' + m.status.toString(16) : '0x' + m.status.toString(16), ch: (m.status & 15) + 1, a: m.d1, b: m.d2, src: this.inputs.find(i => i.id === m.src)?.name ?? m.src ?? '?' }]; }
      this.pedals.see(m);
      // capture first: storing the message is bounded work and never waits for sound or screen
      if (this.recording) { if (this.rec.origin === null) this.rec.origin = m.micros; this.rec.raw.push(m); }
      if (!this.monitor) { this.emitSoon(); return; }
      this.lastEvent = `${kind === 0x90 && m.d2 ? 'Note On' : kind === 0x80 || kind === 0x90 ? 'Note Off' : kind === 0xb0 ? `CC ${m.d1}` : '0x' + m.status.toString(16)} · ${m.d1} · ${m.d2}`;
      const ch = m.status & 15, wantId = this.instrumentFor(ch), sampled = (wantId === 'auto' || isSoundfontId(wantId)) && this.live.active;
      if (sampled) {
        if ((kind === 0x80 || kind === 0x90 && m.d2 === 0) && this.held.has(m.d1)) this.synth.tone(m.d1, 0, false, this.held); // a key first heard on the built-in tone (the sampled sound was still starting)
        if (kind === 0x90 && m.d2 > 0) this.live.noteOn(ch, m.d1, m.d2);
        else if (kind === 0x80 || kind === 0x90) this.live.noteOff(ch, m.d1);
        else if (kind === 0xb0) this.live.cc(ch, m.d1, m.d2);
        else if (kind === 0xe0) this.live.bend(ch, m.d1 | (m.d2 << 7));
        else if (kind === 0xd0) this.live.pressure(ch, m.d1);
        else if (kind === 0xc0 && this.instrumentFor(ch) === 'auto') this.live.program(ch, m.d1);
      } else if (kind === 0x90 || kind === 0x80) this.synth.tone(m.d1, m.d2, kind === 0x90 && m.d2 > 0, this.held); // basic voice, or the live synthesizer is still starting
      this.emitSoon();
    };
    try { await this.midi.connect(); this.midiConnected = true; this.toast('success', 'MIDI connected.'); this.refreshLive(); }
    catch (e) { this.toast('error', e instanceof Error ? e.message : String(e)); }
    this.midiBusy = false; this.emit();
  }
  /** Seconds left in the recording countdown, or null when no countdown is running. */
  countdown: number | null = null;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private recTimeline = new MusicalTimeline(PPQ, [{ tick: 0, uspq: 500000 }]);
  private clickOptions() { return { volume: this.metronome.volume, accentFirstBeat: this.metronome.accentFirstBeat }; }
  private beep(): void { const ctx = this.synth.context(); void ctx.resume(); this.clicker.click(ctx.currentTime + 0.01, false, this.metronome.volume); }
  toggleRecord(): void {
    if (this.countdown !== null) { this.cancelCountdown(); this.toast('info', 'Recording cancelled.'); return; }
    if (this.recording) { this.finishRecording(); return; }
    if (!this.inputs.length) { this.toast('warn', 'Connect a MIDI keyboard first.'); return; }
    if (!this.selectedInputs.length) { this.toast('warn', 'Choose your MIDI input first (the "MIDI input" list next to the record button).'); return; }
    this.stop();
    const secs = this.metronome.countdownSec;
    if (secs <= 0) { this.startCapture(); return; }
    this.countdown = secs; this.beep(); this.emit();
    this.countdownTimer = setInterval(() => {
      if (this.countdown === null) return;
      this.countdown -= 1;
      if (this.countdown > 0) this.beep();
      else { this.cancelCountdown(); this.startCapture(); return; }
      this.emit();
    }, 1000);
  }
  private cancelCountdown(): void { if (this.countdownTimer) clearInterval(this.countdownTimer); this.countdownTimer = null; this.countdown = null; this.emit(); }
  /** Starts capturing. With a count-in or an active metronome, time zero is the audio-clock moment the count-in ends, so clicks and notes share one grid. */
  private startCapture(): void {
    const tl = new MusicalTimeline(PPQ, [{ tick: 0, uspq: Math.round(6e7 / this.bpm) }], this.timeline.timeSigs);
    this.recTimeline = tl;
    let origin: number | null = null, anchor = performance.now();   // anchor: the display clock's zero, in the page's monotonic (performance.now) domain
    if (this.metronome.enabled || this.metronome.countInBars > 0) {
      const ctx = this.synth.context(); void ctx.resume();
      const lead = Clicker.countInSeconds(tl, this.metronome.countInBars);
      const originCtx = ctx.currentTime + 0.12 + lead;
      anchor = performance.now() + (originCtx - ctx.currentTime) * 1000;
      if (lead > 0) this.clicker.countIn(tl, this.metronome.countInBars, originCtx, this.clickOptions());
      if (this.metronome.enabled) this.clicker.run(tl, 0, originCtx, this.clickOptions());
      // The player follows the click they HEAR, so time zero is when the click leaves the speakers: map the audio clock to the
      // performance clock (the clock MIDI timestamps use) with getOutputTimestamp, which includes the output latency.
      // Only DIFFERENCES between audio-clock readings are used, never the output timestamp's own performance-clock reading: in some WebView2/Chromium
      // builds that reading is not in the same time domain as MIDI timestamps, which put time zero seconds too late and piled early notes at tick 0.
      const ts = typeof ctx.getOutputTimestamp === 'function' ? ctx.getOutputTimestamp() : null;
      const latency = ts && ts.contextTime !== undefined && ts.contextTime > 0 ? Math.min(0.5, Math.max(0, ctx.currentTime - ts.contextTime)) : (ctx.outputLatency || ctx.baseLatency || 0);
      origin = performance.now() * 1000 + (originCtx - ctx.currentTime + latency) * 1e6;
    }
    this.rec = { origin, raw: [], held: this.pedals.down() };
    this.recFinalSec = null; this.diag = { clock: 0, sense: 0, total: 0, noteOn: 0, noteOff: 0, velZeroOn: 0, cc: 0, other: 0, bySource: {}, firstMs: 0, lastMs: 0, gaps: [], maxQueue: 0 };
    // the clock starts when the performance clock starts: at the end of the count-in, or now
    this.recAnchorMs = anchor;
    this.recording = true;
    this.toast('info', origin === null ? 'Recording. Time starts at your first key press.' : 'Recording. Time zero is the end of the count-in.');
    this.emit();
  }
  private sameNotes(a: readonly NoteEvent[], b: readonly NoteEvent[]): boolean {
    return a.length === b.length && a.every((n, i) => { const m = b[i]!; return n.pitch === m.pitch && n.startTick === m.startTick && n.durationTicks === m.durationTicks && n.velocity === m.velocity && n.channel === m.channel; });
  }
  /** Before the Studio content is replaced by a take, the current content is kept as a take unless an identical take already exists. */
  private preserveCurrentAsTake(): void {
    if (!this.notes.length || this.takes.some(t => this.sameNotes(t.notes, this.notes))) return;
    const end = this.notes.reduce((m, n) => Math.max(m, n.startTick + n.durationTicks), 0);
    this.takes = [...this.takes, { id: 't' + Date.now().toString(36) + '_p', name: `Before ${new Date().toLocaleTimeString()}`, createdAt: new Date().toISOString(), notes: this.notes.map(n => ({ ...n })), controllers: this.cc.map(e => ({ ...e })), durationTicks: end, uspq: this.timeline.tempos[0]?.uspq }];
  }
  private finishRecording(): void {
    this.recFinalSec = Math.max(0, (performance.now() - this.recAnchorMs) / 1000);
    this.recording = false; this.clicker.stop(); this.live.allOff(); this.tonesOff();
    const { origin, raw, held } = this.rec;
    if (origin === null && !raw.length) { this.toast('warn', 'Nothing was recorded.'); this.emit(); return; }
    const uspq = this.recTimeline.tempos[0]?.uspq ?? 500000;
    const built = raw.length ? buildTake(raw, origin ?? raw[0]!.micros, PPQ, uspq, 'r' + Date.now().toString(36), held) : null;
    if (!built) { this.toast('warn', 'No notes were played.'); this.emit(); return; }
    this.preserveCurrentAsTake();
    const take: ProjectTake = { id: 't' + Date.now().toString(36), name: `Take ${this.takes.filter(t => !t.name.startsWith('Before ')).length + 1}`, createdAt: new Date().toISOString(), notes: built.notes, controllers: built.controllers, durationTicks: built.durationTicks, uspq };
    this.takes = [...this.takes, take];
    this.applyTake(take);
    this.toast('success', `Recorded ${built.notes.length} notes as "${take.name}". Earlier content is kept under Takes.`);
  }
  private applyTake(t: ProjectTake): void {
    this.stopSound(); this.playState = 'stopped'; this.pausedAt = 0;
    this.history = new EditHistory(t.notes.map(n => ({ ...n }))); this.cc = t.controllers.map(e => ({ ...e })); this.selected = new Set();
    if (t.uspq && this.tempoEditable) this.timeline = new MusicalTimeline(this.timeline.ppq, [{ tick: 0, uspq: t.uspq }], this.timeline.timeSigs);
    if (this.title === 'Untitled') { this.title = 'Recording'; this.score = { ...this.score, title: 'Recording' }; }
    this.edited = true; this.bump(); this.emit();
  }
  /** Loads a take into the Studio. The current content is kept as a take first, so nothing is lost. */
  loadTake(id: string): void {
    const t = this.takes.find(x => x.id === id); if (!t) return;
    if (!this.sameNotes(t.notes, this.notes)) this.preserveCurrentAsTake();
    this.applyTake(t);
    this.toast('info', `Loaded "${t.name}".`);
  }
  renameTake(id: string, name: string): void { const n = name.trim().slice(0, 120); if (!n) return; this.takes = this.takes.map(t => (t.id === id ? { ...t, name: n } : t)); this.edited = true; this.bump(); this.emit(); }
  deleteTake(id: string): void { this.takes = this.takes.filter(t => t.id !== id); this.edited = true; this.bump(); this.emit(); }

  dispose(): void { this.live.stop(); this.stopSound(); this.autosaver.dispose(); if (this.countdownTimer) clearInterval(this.countdownTimer); this.midi.disconnect(); }
}

export const studio = new Studio();
export function useStudio(): Studio {
  useSyncExternalStore(studio.subscribe, studio.snapshot);
  return studio;
}

// Read-only meter of the live instrument output (peak and spectral centroid): used by the automated tests, exposes nothing else.
if (typeof window !== 'undefined') (window as unknown as { __musicaLive?: () => unknown }).__musicaLive = () => ({ ...studio.live.spectrum(), active: studio.live.active, lastPeakAt: studio.live.stats.lastPeakAt });
