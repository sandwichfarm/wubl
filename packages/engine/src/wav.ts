/**
 * A RIFF `LIST`/`INFO` chunk (RIFF INFO: four-letter fields such as `ICOP`, the copyright notice), each value a
 * NUL-terminated string padded to an even size. UTF-8, which readers that expect ASCII show as-is for ASCII text.
 */
function infoChunk(fields: Readonly<Record<string, string>>): Uint8Array {
  const enc = new TextEncoder();
  const subs = Object.entries(fields).filter(([id, text]) => /^[A-Z0-9]{4}$/.test(id) && text).map(([id, text]) => {
    const body = enc.encode(text + '\0');
    const out = new Uint8Array(8 + body.length + (body.length & 1));
    out.set(enc.encode(id), 0);
    new DataView(out.buffer).setUint32(4, body.length, true);
    out.set(body, 8);
    return out;
  });
  if (!subs.length) return new Uint8Array(0);
  const size = 4 + subs.reduce((n, b) => n + b.length, 0);
  const out = new Uint8Array(8 + size);
  out.set(enc.encode('LIST'), 0);
  new DataView(out.buffer).setUint32(4, size, true);
  out.set(enc.encode('INFO'), 8);
  let o = 12;
  for (const b of subs) { out.set(b, o); o += b.length; }
  return out;
}

/**
 * Encode interleaved stereo Float32 as a WAV file: 32-bit float (`f32`) or 16-bit PCM with TPDF dither (`s16`).
 * `info` adds a LIST/INFO chunk after the audio (`{ ICOP: 'licence…' }`); readers that don't know it skip it.
 */
export function encodeWav(pcm: Float32Array, sampleRate: number, format: 'f32' | 's16' = 's16', info?: Readonly<Record<string, string>>): Uint8Array {
  const channels = 2;
  const bytesPer = format === 'f32' ? 4 : 2;
  const dataBytes = pcm.length * bytesPer;
  const list = info ? infoChunk(info) : new Uint8Array(0);
  const buf = new ArrayBuffer(44 + dataBytes + list.length);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + dataBytes + list.length, true); str(8, 'WAVE');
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
  const out = new Uint8Array(buf);
  out.set(list, 44 + dataBytes);
  return out;
}
