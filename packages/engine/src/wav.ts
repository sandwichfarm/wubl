/** Encode interleaved stereo Float32 as a WAV file: 32-bit float (`f32`) or 16-bit PCM with TPDF dither (`s16`). */
export function encodeWav(pcm: Float32Array, sampleRate: number, format: 'f32' | 's16' = 's16'): Uint8Array {
  const channels = 2;
  const bytesPer = format === 'f32' ? 4 : 2;
  const dataBytes = pcm.length * bytesPer;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + dataBytes, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, format === 'f32' ? 3 : 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * channels * bytesPer, true);
  v.setUint16(32, channels * bytesPer, true);
  v.setUint16(34, bytesPer * 8, true);
  str(36, 'data'); v.setUint32(40, dataBytes, true);
  let o = 44;
  if (format === 'f32') {
    for (let i = 0; i < pcm.length; i++, o += 4) v.setFloat32(o, pcm[i]!, true);
  } else {
    let seed = 22222;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (let i = 0; i < pcm.length; i++, o += 2) {
      const d = (rnd() - rnd()) / 32768;
      const x = Math.max(-1, Math.min(1, pcm[i]! + d));
      v.setInt16(o, Math.round(x * 32767), true);
    }
  }
  return new Uint8Array(buf);
}
