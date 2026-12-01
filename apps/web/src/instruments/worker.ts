/// <reference lib="webworker" />
// Instrument worker: loads the bundled SoundFont once and renders compositions off the UI thread. Cancelling = terminating this worker.
import { SoundfontEngine, type ChannelSetup, type LiveSynth, type StreamSynth, type RenderSpec, normalizeEffects } from '@musica-lab/instruments';
import { pumpLive } from './livePump';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
let engine: Promise<SoundfontEngine> | null = null;

async function load(url: string): Promise<SoundfontEngine> {
  ctx.postMessage({ type: 'status', phase: 'loading', message: 'Loading the instrument bank…' });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`The instrument bank could not be loaded (${res.status}).`);
  const total = Number(res.headers.get('content-length') ?? 0);
  let bytes: ArrayBuffer;
  if (res.body && total > 0) {
    const reader = res.body.getReader(); const chunks: Uint8Array[] = []; let got = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; ctx.postMessage({ type: 'loadProgress', f: got / total }); }
    const all = new Uint8Array(got); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
    bytes = all.buffer;
  } else bytes = await res.arrayBuffer();
  return SoundfontEngine.fromBytes(bytes);
}

type LiveMsg =
  | { type: 'liveStart'; sfUrl: string; sampleRate: number; channels: ChannelSetup[]; port: MessagePort; effects?: unknown }
  | { type: 'liveStop' }
  | { type: 'liveEvent'; ev: { k: 'on' | 'off' | 'cc' | 'bend' | 'pressure' | 'program'; ch: number; a?: number; b?: number; bank?: number; lsb?: number } };
let live: { synth: LiveSynth; port: MessagePort } | null = null;
function stopLive(): void { if (!live) return; live.port.close(); live.synth.dispose(); live = null; }
/**
 * Unpacks the samples of the instruments in use in the background, one key at a time between the audio requests, so that first key presses
 * are not late. Middle keys and normal playing strength come first. A key pressed before its turn is simply unpacked then.
 */
function warmSamples(warmer: LiveSynth, channels: ChannelSetup[], wanted: () => boolean): void {
  const heard = [...new Map(channels.filter(c => c.channel !== 9).map(c => [`${c.bank}:${c.bankLsb ?? 0}:${c.program}`, c.channel])).values()];
  const pitches = Array.from({ length: 88 }, (_, i) => 21 + i).sort((a, b) => Math.abs(a - 64) - Math.abs(b - 64));
  const jobs = [72, 96, 48, 120, 24].flatMap(v => pitches.flatMap(p => heard.map(ch => [ch, p, v] as const)));
  let next = 0;
  const step = (): void => {
    const job = jobs[next++];
    if (!job || !wanted()) { warmer.dispose(); return; }
    warmer.warm(...job); setTimeout(step, 0);
  };
  setTimeout(step, 0);
}
async function onLive(m: LiveMsg): Promise<void> {
  if (m.type === 'liveStop') { stopLive(); return; }
  if (m.type === 'liveEvent') {
    const s = live?.synth; if (!s) return; const e = m.ev;
    if (e.k === 'on') s.noteOn(e.ch, e.a!, e.b!); else if (e.k === 'off') s.noteOff(e.ch, e.a!);
    else if (e.k === 'cc') s.cc(e.ch, e.a!, e.b!); else if (e.k === 'bend') s.bend(e.ch, e.a!); else if (e.k === 'pressure') s.channelPressure(e.ch, e.a!);
    else if (e.k === 'program') s.setProgram(e.ch, e.bank ?? 0, e.lsb ?? 0, e.a!);
    return;
  }
  stopLive();
  engine ??= load(m.sfUrl).catch(err => { engine = null; throw err; });
  const eng = await engine;
  const synth = eng.createLive(m.sampleRate, m.channels);
  synth.setEffects(normalizeEffects(m.effects)); // the same mixer chain as playback and export
  const port = m.port;
  const pump = pumpLive((l, r) => synth.block(l, r, l.length), (l, r) => port.postMessage({ l, r }, [l.buffer, r.buffer]));
  port.onmessage = e => { if (live?.port === port) pump((e.data as { want: number }).want); }; // the audio worklet asks for what it needs
  live = { synth, port };
  ctx.postMessage({ type: 'liveReady' });
  warmSamples(eng.createLive(m.sampleRate, m.channels), m.channels, () => live?.synth === synth);
}

// ---- live playback: blocks are synthesized just ahead of what the audio worklet has played (it reports its position), so edits are heard at once.
const STREAM_BLOCK = 512;
type StreamMsg =
  | { type: 'streamStart'; sfUrl: string; spec: RenderSpec; position: number; gen: number; sampleRate: number; reset: boolean; port: MessagePort }
  | { type: 'streamUpdate'; sfUrl: string; spec: RenderSpec }
  | { type: 'streamStop' };
let stream: StreamSynth | null = null;
let streamPort: MessagePort | null = null;
let streamQueue: Promise<void> = Promise.resolve();
async function onStream(m: StreamMsg): Promise<void> {
  if (m.type === 'streamStop') { streamPort?.close(); streamPort = null; stream?.silence(); return; }
  if (m.type === 'streamUpdate') { stream?.load(m.spec, stream.position, false); return; }
  const wasLoading = !engine;
  engine ??= load(m.sfUrl).catch(err => { engine = null; throw err; });
  const eng = await engine;
  if (wasLoading) ctx.postMessage({ type: 'status', phase: 'idle', message: '' });
  streamPort?.close();
  if (stream && stream.sampleRate !== m.sampleRate) { stream.dispose(); stream = null; }
  const fresh = !stream; stream ??= eng.createStream(m.sampleRate);
  stream.load(m.spec, m.position, fresh || m.reset);
  const port = m.port, gen = m.gen, ahead = Math.round(m.sampleRate * 0.18); // enough to ride out a busy two-core computer, short enough to feel immediate
  streamPort = port;
  const pump = (played: number) => {
    if (streamPort !== port || !stream) return;
    while (stream.position - played < ahead) {
      const l = new Float32Array(STREAM_BLOCK), r = new Float32Array(STREAM_BLOCK), start = stream.position;
      stream.render(l, r); port.postMessage({ gen, start, l, r }, [l.buffer, r.buffer]);
    }
  };
  port.onmessage = e => { const d = e.data as { gen: number; at: number }; if (d.gen === gen) pump(d.at); };
  pump(stream.position);
}

type UserMsg =
  | { type: 'userBankAdd'; sfUrl: string; id: string; offset: number; bytes: ArrayBuffer }
  | { type: 'userBankRemove'; id: string }
  | { type: 'userBankInspect'; rid: number; bytes: ArrayBuffer };
async function onUser(m: UserMsg): Promise<void> {
  if (m.type === 'userBankInspect') { ctx.postMessage({ type: 'userBankInspected', rid: m.rid, result: await SoundfontEngine.inspect(m.bytes) }); return; }
  if (m.type === 'userBankRemove') { if (engine) (await engine).removeUserBank(m.id); ctx.postMessage({ type: 'userBankRemoved', id: m.id }); return; }
  try {
    engine ??= load(m.sfUrl).catch(err => { engine = null; throw err; });
    const eng = await engine;
    eng.addUserBank(m.id, m.bytes, m.offset);
    ctx.postMessage({ type: 'userBankReady', id: m.id });
  } catch (err) { ctx.postMessage({ type: 'userBankError', id: m.id, message: err instanceof Error ? err.message : String(err) }); }
}

ctx.onmessage = async (e: MessageEvent<UserMsg | LiveMsg | StreamMsg | { type: 'render'; id: number; sfUrl: string; spec: RenderSpec; pcm16?: boolean }>) => {
  const m = e.data;
  if (m.type === 'userBankAdd' || m.type === 'userBankRemove' || m.type === 'userBankInspect') { await onUser(m); return; }
  if (m.type === 'liveStart' || m.type === 'liveStop' || m.type === 'liveEvent') { try { await onLive(m); } catch (err) { ctx.postMessage({ type: 'liveError', message: err instanceof Error ? err.message : String(err) }); } return; }
  if (m.type === 'streamStart' || m.type === 'streamUpdate' || m.type === 'streamStop') {
    streamQueue = streamQueue.then(() => onStream(m)).catch(err => { ctx.postMessage({ type: 'streamError', message: err instanceof Error ? err.message : String(err) }); });
    return;
  }
  if (m.type !== 'render') return;
  try {
    engine ??= load(m.sfUrl).catch(err => { engine = null; throw err; });
    const eng = await engine;
    ctx.postMessage({ type: 'status', phase: 'rendering', message: 'Rendering instruments…' });
    if (m.pcm16) {
      const p = eng.renderPcm16(m.spec, f => ctx.postMessage({ type: 'progress', id: m.id, f }));
      if (!p) { ctx.postMessage({ type: 'error', id: m.id, message: 'Cancelled' }); return; }
      ctx.postMessage({ type: 'donePcm', id: m.id, pcm: p.pcm, sampleRate: p.sampleRate, peak: p.peak, renders: eng.renders }, [p.pcm.buffer]);
      return;
    }
    const r = eng.render(m.spec, f => ctx.postMessage({ type: 'progress', id: m.id, f }));
    if (!r) { ctx.postMessage({ type: 'error', id: m.id, message: 'Cancelled' }); return; }
    ctx.postMessage({ type: 'done', id: m.id, left: r.left, right: r.right, sampleRate: r.sampleRate, peak: r.peak, renders: eng.renders }, [r.left.buffer, r.right.buffer]);
  } catch (err) {
    ctx.postMessage({ type: 'error', id: m.id, message: err instanceof Error ? err.message : String(err) });
  }
};
