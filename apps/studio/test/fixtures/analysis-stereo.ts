import { SAMPLE_RATE as SR } from '@wubl/engine';

/** Interleaved stereo from two per-frame functions. */
export function stereoOf(seconds: number, l: (i: number) => number, r: (i: number) => number = l): Float32Array {
  const n = Math.round(seconds * SR), out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { out[i * 2] = l(i); out[i * 2 + 1] = r(i); }
  return out;
}
export const sine = (hz: number, amp: number, phase = 0) => (i: number): number => amp * Math.sin((2 * Math.PI * hz * i) / SR + phase);
/** Deterministic uniform noise in −1..1. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { // mulberry32
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 31 - 1;
  };
}

export function analysisClip(): Float32Array {
  const r = rng(9);
  const left = sine(110, 1), right = sine(165, 1);
  return stereoOf(30, i => 0.4 * left(i) + 0.2 * r(), i => 0.4 * right(i) + 0.2 * r());
}
