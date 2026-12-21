/**
 * The rendered mix as the files a published track carries: the export's 16-bit stereo WAV, an MP3 of it for players,
 * and the peaks its cover is drawn from. Pure (bytes in, bytes out), so it runs in a worker (mix.worker.ts) or here.
 */
import { BINS } from './preview-hints.ts';

export interface Pcm16 { readonly rate: number; readonly channels: number; readonly samples: Int16Array }

/** The PCM of a 16-bit WAV, wherever its `data` chunk sits. */
export function readWav16(wav: Uint8Array): Pcm16 {
  const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const tag = (o: number) => String.fromCharCode(wav[o]!, wav[o + 1]!, wav[o + 2]!, wav[o + 3]!);
  if (wav.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a WAV file');
  let rate = 0, channels = 0, bits = 0;
  for (let o = 12; o + 8 <= wav.byteLength;) {
    const id = tag(o), size = v.getUint32(o + 4, true), body = o + 8;
    if (id === 'fmt ') { channels = v.getUint16(body + 2, true); rate = v.getUint32(body + 4, true); bits = v.getUint16(body + 14, true); }
    if (id === 'data') {
      if (bits !== 16 || !channels) throw new Error('expected 16-bit PCM');
      const end = Math.min(wav.byteLength, body + size);
      const copy = wav.slice(body, end - ((end - body) % 2));
      return { rate, channels, samples: new Int16Array(copy.buffer) };
    }
    o = body + size + (size % 2);
  }
  throw new Error('the WAV file has no audio');
}

/** Loudest absolute sample per bin, 0..1, over every channel: what the cover draws. */
export function peaksOf(pcm: Pcm16, bins = 160): number[] {
  const frames = Math.floor(pcm.samples.length / pcm.channels), per = Math.max(1, Math.floor(frames / bins));
  const out: number[] = [];
  for (let b = 0; b < bins; b++) {
    let peak = 0;
    const from = b * per * pcm.channels, to = Math.min(pcm.samples.length, (b + 1) * per * pcm.channels);
    for (let i = from; i < to; i++) { const s = Math.abs(pcm.samples[i]!); if (s > peak) peak = s; }
    out.push(Math.round((peak / 32768) * 1000) / 1000);
  }
  return out;
}

/** The published waveform hint, binned as site/dev/nostr/discovery.md says: 192 bins, at least one frame each, 0..255. */
function waveOf(pcm: Pcm16): Uint8Array {
  const ch = pcm.channels, frames = Math.floor(pcm.samples.length / ch), out = new Uint8Array(BINS);
  if (!frames) return out;
  for (let b = 0; b < BINS; b++) {
    const start = Math.floor(b * frames / BINS), end = Math.max(start + 1, Math.floor((b + 1) * frames / BINS));
    let peak = 0;
    for (let i = start * ch; i < Math.min(end, frames) * ch; i++) peak = Math.max(peak, Math.abs(pcm.samples[i]!));
    out[b] = Math.round(Math.min(1, peak / 32768) * 255);
  }
  return out;
}

/** CBR MP3 (320 kbps unless asked), the one encoding every music player opens. LAME is loaded on first use. */
export async function encodeMp3(pcm: Pcm16, kbps = 320): Promise<Uint8Array> {
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const stereo = pcm.channels >= 2, frames = Math.floor(pcm.samples.length / pcm.channels);
  const left = new Int16Array(frames), right = new Int16Array(stereo ? frames : 0);
  for (let i = 0; i < frames; i++) {
    left[i] = pcm.samples[i * pcm.channels]!;
    if (stereo) right[i] = pcm.samples[i * pcm.channels + 1]!;
  }
  const enc = new Mp3Encoder(stereo ? 2 : 1, pcm.rate, kbps), parts: Uint8Array[] = [], BLOCK = 1152 * 20;
  for (let i = 0; i < frames; i += BLOCK) {
    const out = stereo ? enc.encodeBuffer(left.subarray(i, i + BLOCK), right.subarray(i, i + BLOCK)) : enc.encodeBuffer(left.subarray(i, i + BLOCK));
    if (out.length) parts.push(out.slice());
  }
  const tail = enc.flush();
  if (tail.length) parts.push(tail.slice());
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { bytes.set(p, o); o += p.length; }
  return bytes;
}

export const sha256Hex = async (bytes: Uint8Array): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))].map(b => b.toString(16).padStart(2, '0')).join('');

/** Everything the track needs from one rendered mix. `wave` is its waveform hint, so a feed can draw it before Play. */
export async function mixFiles(wav: Uint8Array, mp3: boolean): Promise<{ seconds: number; peaks: number[]; wave: Uint8Array; wavSha: string; mp3?: { bytes: Uint8Array; sha256: string } }> {
  const pcm = readWav16(wav);
  const seconds = pcm.samples.length / pcm.channels / pcm.rate;
  const out = { seconds, peaks: peaksOf(pcm), wave: waveOf(pcm), wavSha: await sha256Hex(wav) };
  if (!mp3) return out;
  const bytes = await encodeMp3(pcm);
  return { ...out, mp3: { bytes, sha256: await sha256Hex(bytes) } };
}
