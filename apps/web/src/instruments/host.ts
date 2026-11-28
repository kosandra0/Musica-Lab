import { useSyncExternalStore } from 'react';
import { RECYCLE_AFTER_RENDERS, bundledBankForBank, userBankForOffset, type BankInspection, type RenderSpec } from '@musica-lab/instruments';

export interface StereoAudio { left: Float32Array; right: Float32Array; sampleRate: number; peak: number }
/** Interleaved 16-bit stereo PCM (left, right, left, ...), as stored in the video's WAV. */
export interface Pcm16Audio { pcm: Int16Array; sampleRate: number; peak: number }
export interface HostStatus { phase: 'idle' | 'loading' | 'rendering'; progress: number; message: string; loadFraction: number }

/**
 * Main-thread side of the instrument worker. One render at a time, with progress; a worker is recycled after a few renders (the synth
 * library keeps some memory per render) and cancelled by terminating it. The sound bank URL is the bundled, locally cached file.
 */
class InstrumentHost {
  private worker: Worker | null = null;
  private seq = 0;
  private rendersInWorker = 0;
  private current: { id: number; resolve: (a: StereoAudio) => void; resolvePcm?: (a: Pcm16Audio) => void; reject: (e: Error) => void } | null = null;
  status: HostStatus = { phase: 'idle', progress: 0, message: '', loadFraction: 0 };
  private listeners = new Set<() => void>();
  subscribe = (cb: () => void): (() => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  getStatus = (): HostStatus => this.status;
  private set(p: Partial<HostStatus>): void { this.status = { ...this.status, ...p }; this.listeners.forEach(l => l()); }
  get busy(): boolean { return this.current !== null; }

  private sfUrl(): string { return new URL('soundfonts/MuseScore_General.sf3', document.baseURI).href; }
  private spawn(): Worker {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent) => {
      const m = e.data as { type: string; id?: number; f?: number; phase?: HostStatus['phase']; message?: string; left?: Float32Array; right?: Float32Array; pcm?: Int16Array; sampleRate?: number; peak?: number; renders?: number };
      const u = m as unknown as { rid?: number; result?: BankInspection; message?: string; id?: string };
      if (m.type === 'userBankInspected') { this.inspects.get(u.rid!)?.(u.result!); this.inspects.delete(u.rid!); return; }
      if (m.type === 'userBankReady') { this.userWait.get(u.id!)?.ok(); return; }
      if (m.type === 'userBankError') { this.userWait.get(u.id!)?.fail(new Error(u.message ?? 'The SoundFont could not be loaded.')); return; }
      if (m.type === 'userBankRemoved') return;
      if (m.type === 'streamError') { this.streamFailed?.((m as { message?: string }).message ?? 'The instrument sound could not be played.'); return; }
      if (m.type === 'liveReady') this.liveReady?.(); else if (m.type === 'liveError') this.liveFailed?.((m as { message?: string }).message ?? 'Live instrument failed');
      else if (m.type === 'status') this.set({ phase: m.phase!, message: m.message ?? '' });
      else if (m.type === 'loadProgress') this.set({ loadFraction: m.f ?? 0 });
      else if (m.type === 'progress' && m.id === this.current?.id) this.set({ progress: m.f ?? 0 });
      else if (m.type === 'done' && m.id === this.current?.id) {
        const cur = this.current!; this.current = null; this.rendersInWorker = m.renders ?? this.rendersInWorker + 1;
        this.set({ phase: 'idle', progress: 1, message: '' });
        cur.resolve({ left: m.left!, right: m.right!, sampleRate: m.sampleRate!, peak: m.peak ?? 0 });
        if (this.rendersInWorker >= RECYCLE_AFTER_RENDERS) this.recycle();
      } else if (m.type === 'donePcm' && m.id === this.current?.id) {
        const cur = this.current!; this.current = null; this.rendersInWorker = m.renders ?? this.rendersInWorker + 1;
        this.set({ phase: 'idle', progress: 1, message: '' });
        cur.resolvePcm?.({ pcm: m.pcm!, sampleRate: m.sampleRate!, peak: m.peak ?? 0 });
        if (this.rendersInWorker >= RECYCLE_AFTER_RENDERS) this.recycle();
      } else if (m.type === 'error' && m.id === this.current?.id) {
        const cur = this.current!; this.current = null; this.set({ phase: 'idle', message: '' }); cur.reject(new Error(m.message ?? 'Instrument rendering failed'));
      }
    };
    w.onerror = ev => { const cur = this.current; this.current = null; this.worker = null; this.set({ phase: 'idle', message: '' }); cur?.reject(new Error(`The instrument engine stopped: ${ev.message || 'unknown error'}`)); };
    return w;
  }
  private recycle(): void { this.worker?.terminate(); this.worker = null; this.rendersInWorker = 0; this.userLoaded.clear(); this.onReset?.(); this.onStreamReset?.(); }
  // ---- imported SoundFonts (desktop). Banks are sent to the worker only when a render or live synth needs them, and again after the worker is replaced.
  private userLoaded = new Set<string>();
  private userWait = new Map<string, { ok: () => void; fail: (e: Error) => void }>();
  private inspects = new Map<number, (r: BankInspection) => void>();
  private inspectSeq = 0;
  /** Supplies a bank's bytes (desktop: read from the library folder). Set by the library service. */
  userBankSource: ((id: string) => Promise<ArrayBuffer>) | null = null;
  async ensureUserBanks(channels: { bank: number }[]): Promise<void> {
    const need = new Map<string, { id: string; offset: number; file?: string }>();
    for (const c of channels) { const b = bundledBankForBank(c.bank) ?? userBankForOffset(c.bank); if (b) need.set(b.id, b); }
    for (const b of need.values()) {
      if (this.userLoaded.has(b.id)) continue;
      let bytes: ArrayBuffer;
      if (b.file) { // bundled piano bank: a local app file (the service worker caches it for offline use on first use)
        const res = await fetch(new URL(b.file, document.baseURI).href).catch(() => null);
        if (!res?.ok) throw new Error('That piano has to be loaded once while online before it can be used offline.');
        bytes = await res.arrayBuffer();
      } else {
        if (!this.userBankSource) throw new Error('Imported SoundFonts are only available in Musica-Lab Desktop.');
        bytes = await this.userBankSource(b.id);
      }
      this.worker ??= this.spawn();
      await new Promise<void>((ok, fail) => { this.userWait.set(b.id, { ok, fail }); this.worker!.postMessage({ type: 'userBankAdd', sfUrl: this.sfUrl(), id: b.id, offset: b.offset, bytes }, [bytes]); }).finally(() => this.userWait.delete(b.id));
      this.userLoaded.add(b.id);
    }
  }
  dropUserBank(id: string): void { this.userLoaded.delete(id); this.worker?.postMessage({ type: 'userBankRemove', id }); }
  /** Parses a bank in the worker (nothing is kept) and lists its presets, or says why it cannot be used. */
  inspectBank(bytes: ArrayBuffer): Promise<BankInspection> {
    this.worker ??= this.spawn(); const rid = ++this.inspectSeq;
    return new Promise(resolve => { this.inspects.set(rid, resolve); this.worker!.postMessage({ type: 'userBankInspect', rid, bytes }, [bytes]); });
  }
  /** Called when the worker was replaced (recycled or cancelled): live monitoring must start again. */
  onReset: (() => void) | null = null;
  liveReady: (() => void) | null = null;
  liveFailed: ((msg: string) => void) | null = null;
  liveStart(sampleRate: number, channels: { bank: number }[], port: MessagePort, effects?: unknown): void {
    this.ensureUserBanks(channels).then(() => { this.worker ??= this.spawn(); this.worker.postMessage({ type: 'liveStart', sfUrl: this.sfUrl(), sampleRate, channels, port, effects }, [port]); }, e => this.liveFailed?.(e instanceof Error ? e.message : String(e)));
  }
  liveStop(): void { this.worker?.postMessage({ type: 'liveStop' }); }
  liveEvent(ev: unknown): void { this.worker?.postMessage({ type: 'liveEvent', ev }); }
  get hasWorker(): boolean { return this.worker !== null; }

  // ---- live playback (see StreamSynth). Messages are queued so that an edit can never overtake the start it belongs to.
  private streamQueue: Promise<void> = Promise.resolve();
  streamFailed: ((msg: string) => void) | null = null;
  /** the worker was replaced while playing: playback must start again */
  onStreamReset: (() => void) | null = null;
  private streamSend(spec: { channels: { bank: number }[] }, message: () => Record<string, unknown>, transfer: Transferable[] = []): void {
    this.streamQueue = this.streamQueue.then(() => this.ensureUserBanks(spec.channels)).then(() => { this.worker ??= this.spawn(); this.worker.postMessage({ ...message(), spec, sfUrl: this.sfUrl() }, transfer); })
      .catch(e => this.streamFailed?.(e instanceof Error ? e.message : String(e)));
  }
  streamStart(spec: { channels: { bank: number }[] }, opts: { position: number; gen: number; sampleRate: number; reset: boolean }, port: MessagePort): void { this.streamSend(spec, () => ({ type: 'streamStart', ...opts, port }), [port]); }
  streamUpdate(spec: { channels: { bank: number }[] }): void { this.streamSend(spec, () => ({ type: 'streamUpdate' })); }
  streamStop(): void { this.streamQueue = this.streamQueue.then(() => { this.worker?.postMessage({ type: 'streamStop' }); }); }

  /** Renders the spec. Rejects with Error('Cancelled') after cancel(). */
  render(spec: RenderSpec): Promise<StereoAudio> {
    if (this.current) return Promise.reject(new Error('The instrument engine is busy.'));
    this.worker ??= this.spawn();
    const id = ++this.seq;
    this.set({ phase: 'loading', progress: 0, message: 'Preparing instruments…' });
    return new Promise<StereoAudio>((resolve, reject) => { this.current = { id, resolve, reject }; this.ensureUserBanks(spec.channels).then(() => this.worker!.postMessage({ type: 'render', id, sfUrl: this.sfUrl(), spec }), e => { this.current = null; this.set({ phase: 'idle', message: '' }); reject(e instanceof Error ? e : new Error(String(e))); }); });
  }
  /** Like render(), but the worker returns 16-bit interleaved PCM (half the memory; used for the audio of exported videos). */
  renderPcm16(spec: RenderSpec): Promise<Pcm16Audio> {
    if (this.current) return Promise.reject(new Error('The instrument engine is busy.'));
    this.worker ??= this.spawn();
    const id = ++this.seq;
    this.set({ phase: 'loading', progress: 0, message: 'Preparing instruments…' });
    return new Promise<Pcm16Audio>((resolve, reject) => { this.current = { id, resolve: () => undefined, resolvePcm: resolve, reject }; this.ensureUserBanks(spec.channels).then(() => this.worker!.postMessage({ type: 'render', id, sfUrl: this.sfUrl(), spec, pcm16: true }), e => { this.current = null; this.set({ phase: 'idle', message: '' }); reject(e instanceof Error ? e : new Error(String(e))); }); });
  }
  cancel(): void {
    const cur = this.current; if (!cur) return;
    this.current = null; this.recycle(); this.set({ phase: 'idle', progress: 0, message: '' }); cur.reject(new Error('Cancelled'));
  }
}
export const instrumentHost = new InstrumentHost();

/** React hook: the instrument engine's status (loading the bank, rendering, progress). */
export function useInstrumentHost(): HostStatus { return useSyncExternalStore(instrumentHost.subscribe, instrumentHost.getStatus); }
