/** 16-bit PCM stereo WAV encoder (the video pipeline hands this to FFmpeg). */
export function encodeWavStereo(left: Float32Array, right: Float32Array, sampleRate: number): Uint8Array {
  const n = left.length, bytes = n * 4;
  const buf = new ArrayBuffer(44 + bytes);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, bytes, true);
  const q = (x: number) => Math.max(-32768, Math.min(32767, Math.round(x * 32767)));
  for (let i = 0; i < n; i++) { v.setInt16(44 + i * 4, q(left[i]!), true); v.setInt16(46 + i * 4, q(right[i]!), true); }
  return new Uint8Array(buf);
}
