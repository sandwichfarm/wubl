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

/** Peak of `frames` of interleaved stereo `src` after gain, without mixing it anywhere (a metered-only ring). */
export function peakOf(src: Float32Array, srcOff: number, frames: number, gl: number, gr: number): number {
  let peak = 0;
  for (let i = 0; i < frames; i++) {
    const l = src[(srcOff + i) * 2]! * gl;
    const r = src[(srcOff + i) * 2 + 1]! * gr;
    const a = l < 0 ? -l : l;
    const b = r < 0 ? -r : r;
    if (a > peak) peak = a;
    if (b > peak) peak = b;
  }
  return peak;
}

// ---------------------------------------------------------------- routing

/** Return buses (A, B). */
export const RETURNS = 2;

/** A track's send to one return: level in dB (≤ -70 is off), post-fader unless `pre`. */
export interface SendLevel {
  readonly db: number;
  readonly pre?: boolean;
}

export interface RoutedStrip extends Strip {
  /** One per return; missing means off. */
  readonly sends?: readonly (SendLevel | null | undefined)[];
}

/**
 * Gains for one routing state. The mixer has one ring per track, one per
 * return and one for the master chain's output, in that order, so with `n`
 * tracks: tracks 0..n-1, returns n..n+RETURNS-1, master chain n+RETURNS.
 */
export interface RoutingGains {
  /** [left, right] per ring. The master chain ring is always unity. */
  readonly rings: Float32Array;
  /** Mono send gain per (track, return), at `track * RETURNS + return`. 0 = no send. */
  readonly sends: Float32Array;
}

/**
 * Strip and send gains, honouring mute and solo. Sends tap the chain output
 * before pan; a post-fader send follows the track's volume. Mute or another
 * track's solo silences a track's sends as well as its direct output. Returns
 * are solo-safe: a track solo never silences them. Soloing a return plays
 * only the soloed returns (every track still feeds them).
 */
export function routingGains(tracks: readonly RoutedStrip[], returns: readonly Strip[]): RoutingGains {
  const n = tracks.length;
  const rings = new Float32Array((n + RETURNS + 1) * 2);
  const sends = new Float32Array(n * RETURNS);
  const trackSolo = tracks.some((s) => s.solo);
  const returnSolo = returns.some((s) => s.solo);
  const pan = (out: Float32Array, i: number, g: number, p0: number) => {
    const p = Math.min(1, Math.max(-1, p0));
    out[i * 2] = g * Math.min(1, 1 - p);
    out[i * 2 + 1] = g * Math.min(1, 1 + p);
  };
  tracks.forEach((s, i) => {
    const feeds = !s.mute && (!trackSolo || s.solo);
    pan(rings, i, feeds && !returnSolo ? dbToGain(s.volume) : 0, s.pan);
    for (let r = 0; r < RETURNS; r++) {
      const send = s.sends?.[r];
      if (!feeds || !send || send.db <= -70) continue;
      sends[i * RETURNS + r] = dbToGain(send.db) * (send.pre ? 1 : dbToGain(s.volume));
    }
  });
  for (let r = 0; r < RETURNS; r++) {
    const s = returns[r];
    if (s) pan(rings, n + r, !s.mute && (!returnSolo || s.solo) ? dbToGain(s.volume) : 0, s.pan);
  }
  rings[(n + RETURNS) * 2] = 1;
  rings[(n + RETURNS) * 2 + 1] = 1;
  return { rings, sends };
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
