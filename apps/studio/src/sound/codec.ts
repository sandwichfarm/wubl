/**
 * Sound commissioning (issue #69): turning what a provider delivered into the studio's PCM (interleaved stereo
 * f32 at 48 kHz). Provider output is untrusted: a WAV is parsed strictly here (any rate, 8/16/24/32-bit integer or
 * 32/64-bit float, 1–8 channels), resampled and checked for NaN, silence and size. Compressed formats (mp3, flac,
 * ogg, opus) go to the browser's decoder, which is passed in so tests run without one.
 */
import { MAX_SAMPLE_FRAMES, SAMPLE_RATE } from '@wubl/engine';

export class DecodeError extends Error {}

/** At most this many bytes per delivered file (a 30 s 96 kHz 32-bit stereo WAV is ~23 MB). */
export const MAX_DELIVERY_BYTES = 64 * 1024 * 1024;

const tag = (d: DataView, at: number) => String.fromCharCode(d.getUint8(at), d.getUint8(at + 1), d.getUint8(at + 2), d.getUint8(at + 3));

/** Parse a RIFF/WAVE file into per-channel float arrays and its rate. Throws DecodeError on anything malformed. */
export function parseWav(bytes: Uint8Array): { channels: Float32Array[]; rate: number } {
  if (bytes.byteLength < 44) throw new DecodeError('not a WAV file (too short)');
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (tag(d, 0) !== 'RIFF' || tag(d, 8) !== 'WAVE') throw new DecodeError('not a WAV file (no RIFF/WAVE header)');
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null;
  let data: { at: number; len: number } | null = null;
  for (let at = 12; at + 8 <= bytes.byteLength;) {
    const id = tag(d, at), len = d.getUint32(at + 4, true);
    const body = at + 8;
    if (id === 'fmt ') {
      if (len < 16 || body + 16 > bytes.byteLength) throw new DecodeError('WAV fmt chunk is truncated');
      let format = d.getUint16(body, true);
      const channels = d.getUint16(body + 2, true), rate = d.getUint32(body + 4, true), bits = d.getUint16(body + 14, true);
      if (format === 0xfffe && len >= 40) format = d.getUint16(body + 24, true); // WAVE_FORMAT_EXTENSIBLE: the sub-format's first two bytes
      fmt = { format, channels, rate, bits };
    } else if (id === 'data') {
      // Some streaming writers leave the data length at 0 or 0xFFFFFFFF: take what is there.
      const real = len === 0 || len === 0xffffffff || body + len > bytes.byteLength ? bytes.byteLength - body : len;
      data = { at: body, len: real };
      if (fmt) break;
    }
    at = body + len + (len & 1);
    if (len === 0xffffffff) break;
  }
  if (!fmt) throw new DecodeError('WAV has no fmt chunk');
  if (!data) throw new DecodeError('WAV has no data chunk');
  const { format, channels, rate, bits } = fmt;
  if (channels < 1 || channels > 8) throw new DecodeError(`WAV has ${channels} channels (1–8 supported)`);
  if (rate < 8000 || rate > 384000) throw new DecodeError(`WAV sample rate ${rate} Hz is out of range`);
  const float = format === 3;
  if (format !== 1 && !float) throw new DecodeError(`WAV encoding ${format} is not supported (PCM or float only)`);
  if (float ? bits !== 32 && bits !== 64 : ![8, 16, 24, 32].includes(bits)) throw new DecodeError(`WAV with ${bits}-bit ${float ? 'float' : 'integer'} samples is not supported`);
  const bps = bits / 8, frame = bps * channels;
  const frames = Math.floor(data.len / frame);
  if (frames < 1) throw new DecodeError('WAV has no audio');
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const p = data.at + i * frame + c * bps;
      let v: number;
      if (float) v = bits === 32 ? d.getFloat32(p, true) : d.getFloat64(p, true);
      else if (bits === 8) v = (d.getUint8(p) - 128) / 128;
      else if (bits === 16) v = d.getInt16(p, true) / 32768;
      else if (bits === 24) { const x = d.getUint8(p) | (d.getUint8(p + 1) << 8) | (d.getInt8(p + 2) << 16); v = x / 8388608; }
      else v = d.getInt32(p, true) / 2147483648;
      out[c]![i] = v;
    }
  }
  return { channels: out, rate };
}

/** Raw little-endian f32 interleaved PCM (format "pcm_f32" or "pcm_s16" at a stated rate and channel count). */
export function parseRaw(bytes: Uint8Array, kind: 'f32' | 's16', rate: number, channels: number): { channels: Float32Array[]; rate: number } {
  const bps = kind === 'f32' ? 4 : 2;
  const frames = Math.floor(bytes.byteLength / (bps * channels));
  if (frames < 1) throw new DecodeError('no audio in the delivered PCM');
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) for (let c = 0; c < channels; c++) {
    const p = (i * channels + c) * bps;
    out[c]![i] = kind === 'f32' ? d.getFloat32(p, true) : d.getInt16(p, true) / 32768;
  }
  return { channels: out, rate };
}

/** Resample one channel by windowed-sinc interpolation (8 zero crossings, lowpassed when going down). */
export function resample(x: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return x;
  const ratio = to / from, n = Math.max(1, Math.round(x.length * ratio));
  const out = new Float32Array(n);
  const cut = Math.min(1, ratio), taps = 8;
  const half = Math.ceil(taps / cut);
  for (let i = 0; i < n; i++) {
    const t = i / ratio, c = Math.floor(t);
    let s = 0, w = 0;
    for (let k = c - half + 1; k <= c + half; k++) {
      if (k < 0 || k >= x.length) continue;
      const u = (t - k) * cut;
      const sinc = u === 0 ? 1 : Math.sin(Math.PI * u) / (Math.PI * u);
      const win = 0.5 + 0.5 * Math.cos((Math.PI * (t - k)) / (half + 1));
      const g = sinc * win;
      s += x[k]! * g; w += g;
    }
    out[i] = w > 0 ? s / w : 0;
  }
  return out;
}

/** Channels at any rate → interleaved stereo at 48 kHz (mono is copied to both sides; more than two keep the first two). */
export function toStudio(chs: readonly Float32Array[], rate: number): Float32Array {
  const l = resample(chs[0]!, rate, SAMPLE_RATE);
  const r = chs.length > 1 ? resample(chs[1]!, rate, SAMPLE_RATE) : l;
  const n = Math.min(l.length, r.length);
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { out[i * 2] = l[i]!; out[i * 2 + 1] = r[i]!; }
  return out;
}

/** Problems that make delivered audio unusable (not taste: a quiet or noisy sound is still a sound). */
export function checkPcm(pcm: Float32Array): string | null {
  const frames = pcm.length >> 1;
  if (frames < 64) return 'the audio is shorter than 2 ms';
  if (frames > MAX_SAMPLE_FRAMES) return 'the audio is longer than 10 minutes';
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) {
    const v = pcm[i]!;
    if (!Number.isFinite(v)) return 'the audio contains invalid samples (NaN or infinity)';
    const a = Math.abs(v);
    if (a > peak) peak = a;
  }
  if (peak < 1e-5) return 'the audio is silent';
  return null;
}

export type BrowserDecode = (bytes: ArrayBuffer, name: string) => Promise<Float32Array>;

/**
 * Decode one delivered file to studio PCM. WAV and raw PCM are parsed here; anything else goes to `browser`
 * (the page's decodeAudioData), which accepts what the browser can play.
 */
export async function decodeDelivered(bytes: Uint8Array, format: string, browser?: BrowserDecode): Promise<Float32Array> {
  if (bytes.byteLength > MAX_DELIVERY_BYTES) throw new DecodeError(`the delivered file is ${(bytes.byteLength / 1048576).toFixed(0)} MB (at most ${MAX_DELIVERY_BYTES / 1048576} MB)`);
  const f = format.toLowerCase();
  let pcm: Float32Array;
  const raw = /^pcm_(f32|s16)_(\d+)(?:_(\d))?$/.exec(f);
  const isWav = f === 'wav' || f.startsWith('wav_') || (bytes.byteLength > 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF');
  if (raw) {
    const p = parseRaw(bytes, raw[1] as 'f32' | 's16', Number(raw[2]), Number(raw[3] ?? 1));
    pcm = toStudio(p.channels, p.rate);
  } else if (isWav) {
    const p = parseWav(bytes);
    pcm = toStudio(p.channels, p.rate);
  } else if (['mp3', 'flac', 'ogg', 'opus', 'aac', 'm4a'].some((x) => f === x || f.startsWith(`${x}_`))) {
    if (!browser) throw new DecodeError(`${f} needs the browser's decoder, which is not available here`);
    try { pcm = await browser(bytes.slice().buffer, `delivered.${f.split('_')[0]}`); } catch (e) { throw new DecodeError(e instanceof Error ? e.message : String(e)); }
  } else {
    throw new DecodeError(`format "${format}" is not supported (wav, flac, mp3, ogg, opus or raw pcm)`);
  }
  const bad = checkPcm(pcm);
  if (bad) throw new DecodeError(bad);
  return pcm;
}

/** Mono or stereo float PCM at `rate` → a 32-bit float WAV (what local providers hand over, and what is sent for conditioning). */
export function wavBytes(chs: readonly Float32Array[], rate: number): Uint8Array {
  const channels = chs.length, frames = chs[0]!.length;
  const data = frames * channels * 4;
  const buf = new ArrayBuffer(44 + data);
  const d = new DataView(buf);
  const w = (at: number, s: string) => { for (let i = 0; i < 4; i++) d.setUint8(at + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); d.setUint32(4, 36 + data, true); w(8, 'WAVE');
  w(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 3, true); d.setUint16(22, channels, true);
  d.setUint32(24, rate, true); d.setUint32(28, rate * channels * 4, true); d.setUint16(32, channels * 4, true); d.setUint16(34, 32, true);
  w(36, 'data'); d.setUint32(40, data, true);
  let p = 44;
  for (let i = 0; i < frames; i++) for (let c = 0; c < channels; c++) { d.setFloat32(p, chs[c]![i]!, true); p += 4; }
  return new Uint8Array(buf);
}
