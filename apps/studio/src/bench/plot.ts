// Small line plots as PNG for agents that look at images: a spectrum or frequency response on a log-frequency
// axis, or a waveform. No DOM or canvas (the same raw RGB + zlib path as the spectrogram).

import { encodePng, zlib } from '../analysis/png.ts';

const BG = [12, 12, 16], GRID = [44, 44, 54], AXIS = [90, 90, 104];
const LINES = [[255, 92, 57], [80, 170, 255], [120, 220, 140]];

class Canvas {
  readonly raw: Uint8Array;
  readonly stride: number;
  constructor(readonly w: number, readonly h: number) {
    this.stride = 1 + w * 3;
    this.raw = new Uint8Array(this.stride * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) this.set(x, y, BG, 1);
  }
  set(x: number, y: number, rgb: readonly number[], a: number): void {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || x >= this.w || y < 0 || y >= this.h) return;
    const o = y * this.stride + 1 + x * 3;
    for (let i = 0; i < 3; i++) this.raw[o + i] = this.raw[o + i]! * (1 - a) + rgb[i]! * a;
  }
  hline(y: number, rgb: readonly number[]): void { for (let x = 0; x < this.w; x++) this.set(x, y, rgb, 1); }
  vline(x: number, rgb: readonly number[]): void { for (let y = 0; y < this.h; y++) this.set(x, y, rgb, 1); }
  line(x0: number, y0: number, x1: number, y1: number, rgb: readonly number[]): void {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n, y = y0 + ((y1 - y0) * i) / n;
      this.set(x, y, rgb, 1); this.set(x, y + 1, rgb, 0.5);
    }
  }
  async png(): Promise<Uint8Array> { return encodePng(this.w, this.h, await zlib(this.raw)); }
}

/**
 * Curves over 20 Hz–20 kHz (log x) and [lo, hi] dB: gridlines at 100 Hz, 1 kHz, 10 kHz and every 12 dB, a brighter
 * line at 0 dB.
 */
export async function curvePng(series: readonly { readonly hz: readonly number[]; readonly db: readonly number[] }[], lo: number, hi: number, w = 640, h = 240): Promise<Uint8Array> {
  const c = new Canvas(w, h);
  const X = (f: number) => ((Math.log(Math.max(20, f) / 20) / Math.log(1000)) * (w - 1));
  const Y = (db: number) => (h - 1) * (1 - (Math.max(lo, Math.min(hi, db)) - lo) / (hi - lo));
  for (const f of [100, 1000, 10000]) c.vline(X(f), GRID);
  for (let d = Math.ceil(lo / 12) * 12; d <= hi; d += 12) c.hline(Y(d), d === 0 ? AXIS : GRID);
  series.forEach((s, j) => {
    for (let i = 1; i < s.hz.length; i++) c.line(X(s.hz[i - 1]!), Y(s.db[i - 1]!), X(s.hz[i]!), Y(s.db[i]!), LINES[j % LINES.length]!);
  });
  return c.png();
}

/** A waveform from per-column min/max (−1..1), with lines at 0 and ±1. */
export async function wavePng(min: readonly number[], max: readonly number[], w = 640, h = 200): Promise<Uint8Array> {
  const c = new Canvas(w, h);
  const Y = (v: number) => (h - 1) * (0.5 - Math.max(-1.2, Math.min(1.2, v)) / 2.4);
  c.hline(Y(0), AXIS); c.hline(Y(1), GRID); c.hline(Y(-1), GRID);
  for (let x = 0; x < w; x++) {
    const i = Math.min(min.length - 1, Math.floor((x / w) * min.length));
    const a = Y(max[i]!), b = Y(min[i]!);
    for (let y = Math.floor(a); y <= Math.ceil(b); y++) c.set(x, y, LINES[0]!, 0.9);
  }
  return c.png();
}
