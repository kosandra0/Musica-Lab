/// <reference lib="webworker" />
// Unpacks the samples of the live instruments off the audio thread. Unpacking a piano sample takes up to a tenth of a second; done on the
// audio thread (the first time a key and loudness is played) it delayed that key and stopped the sound output meanwhile (crackles).
import { SoundfontEngine, type ChannelSetup, type DecodedSample } from '@musica-lab/instruments';

export interface DecodeJob { bank: ArrayBuffer; extra: { id: string; offset: number; bytes: ArrayBuffer }[]; channels: ChannelSetup[]; skip: string[] }
export type DecodeReply = { type: 'samples'; list: DecodedSample[] } | { type: 'done'; count: number } | { type: 'error'; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
ctx.onmessage = async (e: MessageEvent<DecodeJob>) => {
  try {
    const job = e.data, engine = await SoundfontEngine.fromBytes(job.bank);
    for (const x of job.extra) engine.addUserBank(x.id, x.bytes, x.offset);
    const skip = new Set(job.skip);
    let batch: DecodedSample[] = [], bytes = 0, count = 0;
    const flush = () => { if (!batch.length) return; ctx.postMessage({ type: 'samples', list: batch } satisfies DecodeReply, batch.map(d => d.data.buffer)); batch = []; bytes = 0; };
    for (const s of engine.liveSamples(job.channels)) {
      if (skip.has(`${s.bank}:${s.index}`)) continue;
      const d = engine.decodeSample(s.bank, s.index); if (!d) continue;
      batch.push(d); bytes += d.data.byteLength; count++;
      if (bytes > 4 * 1024 * 1024) flush(); // a few MB at a time: the audio thread installs each batch in a fraction of a millisecond
    }
    flush();
    ctx.postMessage({ type: 'done', count } satisfies DecodeReply);
  } catch (err) {
    ctx.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) } satisfies DecodeReply);
  }
};
