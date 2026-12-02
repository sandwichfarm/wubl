/**
 * Mixer math shared by the realtime AudioWorklet and the offline exporter, so
 * export is bit-identical to what the worklet would play (rule 07).
 */

export interface Strip {
  /** dB; ≤ -70 is silence. */
  readonly volume: number;
  /** -1..1, balance law (no centre dip). */
  readonly pan: number;
  readonly mute: boolean;
  readonly solo: boolean;
}

export function dbToGain(db: number): number {
  return db <= -70 ? 0 : Math.pow(10, db / 20);
}

/** Per-track [left, right] gains, honouring mute and solo. */
export function stripGains(strips: readonly Strip[]): Float32Array {
  const anySolo = strips.some((s) => s.solo);
  const out = new Float32Array(strips.length * 2);
  strips.forEach((s, i) => {
    const audible = !s.mute && (!anySolo || s.solo);
    const g = audible ? dbToGain(s.volume) : 0;
    const p = Math.min(1, Math.max(-1, s.pan));
    out[i * 2] = g * Math.min(1, 1 - p);
    out[i * 2 + 1] = g * Math.min(1, 1 + p);
  });
  return out;
}

/**
 * Add `frames` of interleaved stereo `src` (from offset `srcOff` frames) into
 * `dst` (from `dstOff`) with gains. Returns the block's peak after gain.
 */
export function mixInto(dst: Float32Array, dstOff: number, src: Float32Array, srcOff: number, frames: number, gl: number, gr: number): number {
  let peak = 0;
  for (let i = 0; i < frames; i++) {
    const l = src[(srcOff + i) * 2]! * gl;
    const r = src[(srcOff + i) * 2 + 1]! * gr;
    dst[(dstOff + i) * 2] = dst[(dstOff + i) * 2]! + l;
    dst[(dstOff + i) * 2 + 1] = dst[(dstOff + i) * 2 + 1]! + r;
    const a = l < 0 ? -l : l;
    const b = r < 0 ? -r : r;
    if (a > peak) peak = a;
    if (b > peak) peak = b;
  }
  return peak;
}

export function gainToDb(g: number): number {
  return g <= 1e-6 ? -120 : 20 * Math.log10(g);
}

// ---------------------------------------------------------------- metronome

/** Length of a metronome click: 25 ms. */
export function clickFrames(sampleRate: number): number {
  return Math.round(sampleRate * 0.025);
}

/**
 * Sample `i` (0 ≤ i < clickFrames) of the metronome click: a decaying sine
 * blip, higher and louder on the bar accent. Pure, so the worklet's click is
 * deterministic.
 */
export function clickSample(i: number, accent: boolean, sampleRate: number): number {
  if (i < 0 || i >= clickFrames(sampleRate)) return 0;
  const f = accent ? 1760 : 1320;
  const env = Math.exp(-i / (sampleRate * 0.0035));
  return Math.sin((2 * Math.PI * f * i) / sampleRate) * env * (accent ? 0.5 : 0.32);
}
