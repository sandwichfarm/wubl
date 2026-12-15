// Spectrogram picture for agents that can look at images: a log-frequency
// spectrogram encoded as an RGB PNG, with no DOM or canvas.

import { fft, hann, toMono } from './dsp.ts';

const N = 4096;
const RANGE_DB = 90;

/** Dark → purple → orange → pale yellow, like "inferno". */
const STOPS: readonly (readonly [number, number, number])[] = [
  [0, 0, 4], [40, 11, 84], [101, 21, 110], [159, 42, 99], [212, 72, 66], [245, 125, 21], [250, 193, 39], [252, 255, 164],
];

function colour(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t)) * (STOPS.length - 1);
  const i = Math.min(STOPS.length - 2, Math.floor(x)), f = x - i;
  const a = STOPS[i]!, b = STOPS[i + 1]!;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/** 3×5 digits for mark labels; other characters are skipped. */
const DIGITS = ['111101101101111', '010110010010111', '111001111100111', '111001111001111', '101101111001001', '111100111001111', '111100111101111', '111001001001001', '111101111101111', '111101111001111'];

/**
 * Log-frequency spectrogram of interleaved stereo (mixed to mono) as a PNG.
 * Default 640×240 over 30 Hz–16 kHz, colour spanning 90 dB below the loudest
 * pixel. Faint gridlines mark 100 Hz, 1 kHz and 10 kHz; `marks` draw
 * vertical lines (e.g. bar lines) with optional digit labels at the top.
 */
export async function spectrogramPng(
  pcm: Float32Array, sr: number,
  opts: { width?: number; height?: number; minHz?: number; maxHz?: number; marks?: readonly { frame: number; label?: string }[] } = {},
): Promise<Uint8Array> {
  const width = Math.max(1, Math.round(opts.width ?? 640)), height = Math.max(2, Math.round(opts.height ?? 240));
  const minHz = opts.minHz ?? 30, maxHz = Math.min(opts.maxHz ?? 16000, sr / 2);
  const mono = toMono(pcm), len = mono.length;
  const bin = sr / N, w = hann(N), re = new Float64Array(N), im = new Float64Array(N);
  const rowHz = (y: number): number => minHz * (maxHz / minHz) ** ((height - 1 - y) / (height - 1));
  // Bin range each row covers (edges halfway to its neighbours, at least one bin).
  const rows = Array.from({ length: height }, (_, y) => {
    const hi = Math.sqrt(rowHz(y) * rowHz(Math.max(0, y - 1))), lo = Math.sqrt(rowHz(y) * rowHz(Math.min(height - 1, y + 1)));
    const k0 = Math.max(1, Math.round(lo / bin)), k1 = Math.max(k0, Math.min(N / 2, Math.round(hi / bin)));
    return [k0, k1] as const;
  });
  const db = new Float64Array(width * height).fill(-Infinity);
  let top = -Infinity;
  for (let x = 0; x < width; x++) {
    const c = Math.round(((x + 0.5) / width) * len) - N / 2;
    for (let i = 0; i < N; i++) { const j = c + i; re[i] = j >= 0 && j < len ? mono[j]! * w[i]! : 0; im[i] = 0; }
    fft(re, im);
    for (let y = 0; y < height; y++) {
      const [k0, k1] = rows[y]!;
      let p = 0;
      for (let k = k0; k <= k1; k++) p = Math.max(p, re[k]! * re[k]! + im[k]! * im[k]!);
      const v = p > 0 ? 10 * Math.log10(p) : -Infinity;
      db[y * width + x] = v;
      if (v > top) top = v;
    }
  }
  const stride = 1 + width * 3, raw = new Uint8Array(stride * height);
  const grid = new Set([100, 1000, 10000].filter((f) => f > minHz && f < maxHz).map((f) => Math.round((height - 1) * (1 - Math.log(f / minHz) / Math.log(maxHz / minHz)))));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let [r, g, b] = colour((db[y * width + x]! - top + RANGE_DB) / RANGE_DB);
      if (grid.has(y)) { r = r * 0.7 + 255 * 0.3; g = g * 0.7 + 255 * 0.3; b = b * 0.7 + 255 * 0.3; }
      const o = y * stride + 1 + x * 3;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
    }
  }
  const plot = (x: number, y: number, rgb: readonly number[], a: number): void => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const o = y * stride + 1 + x * 3;
    for (let i = 0; i < 3; i++) raw[o + i] = raw[o + i]! * (1 - a) + rgb[i]! * a;
  };
  for (const m of opts.marks ?? []) {
    const x = Math.floor((m.frame / Math.max(1, len)) * width);
    for (let y = 0; y < height; y++) plot(x, y, [120, 220, 255], 0.5);
    let cx = x + 2;
    for (const ch of m.label ?? '') {
      const d = DIGITS[ch.charCodeAt(0) - 48];
      if (!d || ch < '0' || ch > '9') continue;
      for (let i = 0; i < 15; i++) if (d[i] === '1') plot(cx + (i % 3), 1 + Math.floor(i / 3), [255, 255, 255], 1);
      cx += 4;
    }
  }
  return encodePng(width, height, await zlib(raw));
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 as used by PNG chunks. */
export function crc32(bytes: Uint8Array, crc = 0xffffffff): number {
  for (let i = 0; i < bytes.length; i++) crc = CRC[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Adler-32 as used by zlib streams. */
export function adler32(bytes: Uint8Array): number {
  let a = 1, b = 0;
  for (let i = 0; i < bytes.length; ) {
    const end = Math.min(bytes.length, i + 5552);
    for (; i < end; i++) { a += bytes[i]!; b += a; }
    a %= 65521; b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** zlib stream of uncompressed (stored) deflate blocks: always valid, never small. */
export function zlibStored(data: Uint8Array): Uint8Array {
  const blocks = Math.max(1, Math.ceil(data.length / 65535));
  const out = new Uint8Array(2 + data.length + blocks * 5 + 4);
  out[0] = 0x78; out[1] = 0x01;
  let o = 2;
  for (let i = 0; i < blocks; i++) {
    const chunk = data.subarray(i * 65535, Math.min(data.length, (i + 1) * 65535));
    out[o++] = i === blocks - 1 ? 1 : 0;
    out[o++] = chunk.length & 0xff; out[o++] = chunk.length >>> 8;
    out[o++] = ~chunk.length & 0xff; out[o++] = (~chunk.length >>> 8) & 0xff;
    out.set(chunk, o); o += chunk.length;
  }
  const ad = adler32(data);
  out[o++] = ad >>> 24; out[o++] = (ad >>> 16) & 0xff; out[o++] = (ad >>> 8) & 0xff; out[o++] = ad & 0xff;
  return out;
}

/** zlib-compress with CompressionStream('deflate') when the platform has it, else stored blocks. */
export async function zlib(data: Uint8Array, stored = false): Promise<Uint8Array> {
  if (stored || typeof CompressionStream === 'undefined') return zlibStored(data);
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Assemble a PNG (8-bit RGB, no interlace) from already-compressed IDAT data. */
export function encodePng(width: number, height: number, idat: Uint8Array): Uint8Array {
  const chunk = (type: string, body: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + body.length), dv = new DataView(out.buffer);
    dv.setUint32(0, body.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(body, 8);
    dv.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
    return out;
  };
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = 2; // bit depth 8, colour type RGB; compression, filter, interlace 0
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Standard base64 with padding, without btoa or Buffer. */
export function toBase64(bytes: Uint8Array): string {
  const out: string[] = [];
  let line = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!, b = bytes[i + 1], c = bytes[i + 2];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    line += B64[n >>> 18]! + B64[(n >>> 12) & 63]! + (b === undefined ? '=' : B64[(n >>> 6) & 63]!) + (c === undefined ? '=' : B64[n & 63]!);
    if (line.length >= 4096) { out.push(line); line = ''; }
  }
  out.push(line);
  return out.join('');
}
