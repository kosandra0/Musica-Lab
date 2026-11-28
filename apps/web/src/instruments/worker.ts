/// <reference lib="webworker" />
// Instrument worker: loads the bundled SoundFont once and renders compositions off the UI thread. Cancelling = terminating this worker.
import { SoundfontEngine, type ChannelSetup, type LiveSynth, type StreamSynth, type RenderSpec, normalizeEffects } from '@musica-lab/instruments';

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
let live: { synth: LiveSynth; timer: ReturnType<typeof setInterval>; port: MessagePort } | null = null;
function stopLive(): void { if (!live) return; clearInterval(live.timer); live.port.close(); live.synth.dispose(); live = null; }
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
  const port = m.port, sr = m.sampleRate, LEAD = Math.round(sr * 0.03), BLOCK = 128;
  const t0 = performance.now(); let produced = 0;
  const timer = setInterval(() => {
    const want = Math.round(((performance.now() - t0) * sr) / 1000) + LEAD;
    if (want - produced > sr / 4) produced = want - LEAD; // the worker was busy (an offline render): skip the stale gap instead of flooding the output
    while (produced < want) { const l = new Float32Array(BLOCK), r = new Float32Array(BLOCK); synth.block(l, r, BLOCK); port.postMessage({ l, r }, [l.buffer, r.buffer]); produced += BLOCK; }
  }, 4);
  live = { synth, timer, port };
  ctx.postMessage({ type: 'liveReady' });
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
