import type { Invoke } from './frameSender';
import { composedToWav, renderComposition, renderCompositionPcm16, sampledOnly, type CompositionAudio } from '../instruments/composition';

const CHUNK = 4 * 1024 * 1024;

function wavHeader(dataBytes: number, sampleRate: number, channels: number): Uint8Array {
  const b = new ArrayBuffer(44), v = new DataView(b);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + dataBytes, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * channels * 2, true); v.setUint16(32, channels * 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, dataBytes, true);
  return new Uint8Array(b);
}

async function sendParts(invoke: Invoke, parts: Iterable<Uint8Array>, isCancelled: () => boolean): Promise<void> {
  for (const part of parts) {
    if (isCancelled()) throw new Error('Cancelled');
    await invoke('render_audio_chunk', part);
  }
  if (isCancelled()) throw new Error('Cancelled');
  await invoke('render_audio_finish');
}
function* slices(bytes: Uint8Array): Generator<Uint8Array> { for (let o = 0; o < bytes.length; o += CHUNK) yield bytes.subarray(o, Math.min(bytes.length, o + CHUNK)); }

/**
 * Renders the audio of a video and streams it to the native side in 4 MB pieces, so neither this page nor the native app ever holds the whole
 * WAV (a 20-minute stereo WAV is 230 MB; sending it in one piece pushed a 8 GB PC to 100 MB free). Sampled instruments stay 16-bit end to end.
 * The length is fixed by the video plan (`lengthSamples`): the audio is cut or padded with silence to match, exactly like the frame count.
 */
export async function sendExportAudio(invoke: Invoke, c: CompositionAudio, lengthSamples: number, isCancelled: () => boolean): Promise<void> {
  if (sampledOnly(c)) {
    const r = await renderCompositionPcm16(c);
    let pcm = r.pcm;
    const g = c.volume ?? 1;
    if (g !== 1) { const o = new Int16Array(pcm.length); for (let i = 0; i < pcm.length; i++) o[i] = Math.max(-32768, Math.min(32767, Math.round(pcm[i]! * g))); pcm = o; }
    if (pcm.length !== lengthSamples * 2) { const o = new Int16Array(lengthSamples * 2); o.set(pcm.subarray(0, Math.min(pcm.length, o.length))); pcm = o; }
    const data = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    await sendParts(invoke, (function* () { yield wavHeader(data.length, r.sampleRate, 2); yield* slices(data); })(), isCancelled);
    return;
  }
  const composed = await renderComposition(c);
  const g = c.volume ?? 1;
  if (g !== 1) for (const ch of composed.mono ? [composed.left] : [composed.left, composed.right]) for (let i = 0; i < ch.length; i++) ch[i] = Math.max(-1, Math.min(1, ch[i]! * g));
  await sendParts(invoke, slices(await composedToWav(composed, lengthSamples)), isCancelled);
}
