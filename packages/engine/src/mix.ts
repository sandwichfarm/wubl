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

/**
 * The mixer's ring layout, by capacity (projects hold fewer): one ring per
 * track (groups are tracks), one per return, and the master chain's output
 * last. The shell, the worklet, the native mixer and the exporter all use it.
 */
export const RING_TRACKS = 32;
export const RING_RETURNS = 8;
export const MASTER_RING = RING_TRACKS + RING_RETURNS;
export const RINGS = MASTER_RING + 1;

/** A track's send to one return: level in dB (≤ -70 is off), post-fader unless `pre`. */
export interface SendLevel {
  readonly db: number;
  readonly pre?: boolean;
}

export interface RoutedStrip extends Strip {
  /** One per return; missing means off. */
  readonly sends?: readonly (SendLevel | null | undefined)[];
  /** Index of the group track this strip feeds (-1 or absent: the master). Used for solo. */
  readonly parent?: number;
}

/**
 * Gains for one routing state, in ring layout: tracks at 0.., returns at
 * RING_TRACKS.., the master chain's output at MASTER_RING.
 */
export interface RoutingGains {
  /** [left, right] per ring. The master chain ring is always unity. */
  readonly rings: Float32Array;
  /** Mono send gain per (track, return), at `track * RING_RETURNS + return`. 0 = no send. */
  readonly sends: Float32Array;
}

/**
 * Strip and send gains, honouring mute and solo. Sends tap the chain output
 * before pan; a post-fader send follows the track's volume. Mute or another
 * track's solo silences a track's sends as well as its direct output. Returns
 * are solo-safe: a track solo never silences them. Soloing a return plays
 * only the soloed returns (every track still feeds them).
 *
 * Groups (`parent`): a soloed group lets everything inside it play, and a
 * soloed track keeps the groups it plays through open.
 */
export function routingGains(tracks: readonly RoutedStrip[], returns: readonly Strip[]): RoutingGains {
  const rings = new Float32Array(RINGS * 2);
  const sends = new Float32Array(RING_TRACKS * RING_RETURNS);
  const n = Math.min(tracks.length, RING_TRACKS);
  const trackSolo = tracks.some((s) => s.solo);
  const returnSolo = returns.some((s) => s.solo);
  const pan = (out: Float32Array, i: number, g: number, p0: number) => {
    const p = Math.min(1, Math.max(-1, p0));
    out[i * 2] = g * Math.min(1, 1 - p);
    out[i * 2 + 1] = g * Math.min(1, 1 + p);
  };
  // Solo through groups: a strip is open when it, a group above it or a strip below it is soloed.
  const open = new Uint8Array(n);
  if (trackSolo) {
    const up = (i: number) => { const j = tracks[i]?.parent; return j !== undefined && j >= 0 && j < n && j !== i ? j : -1; };
    for (let i = 0; i < n; i++) {
      if (!tracks[i]!.solo) continue;
      open[i] = 1;
      for (let j = up(i), guard = 0; j >= 0 && guard < n; j = up(j), guard++) open[j] = 1;
    }
    for (let i = 0; i < n; i++) {
      for (let j = up(i), guard = 0; j >= 0 && guard < n; j = up(j), guard++) if (tracks[j]!.solo) { open[i] = 1; break; }
    }
  }
  for (let i = 0; i < n; i++) {
    const s = tracks[i]!;
    const feeds = !s.mute && (!trackSolo || open[i] === 1);
    pan(rings, i, feeds && !returnSolo ? dbToGain(s.volume) : 0, s.pan);
    for (let r = 0; r < RING_RETURNS; r++) {
      const send = s.sends?.[r];
      if (!feeds || !send || send.db <= -70) continue;
      sends[i * RING_RETURNS + r] = dbToGain(send.db) * (send.pre ? 1 : dbToGain(s.volume));
    }
  }
  for (let r = 0; r < Math.min(returns.length, RING_RETURNS); r++) {
    const s = returns[r]!;
    pan(rings, RING_TRACKS + r, !s.mute && (!returnSolo || s.solo) ? dbToGain(s.volume) : 0, s.pan);
  }
  rings[MASTER_RING * 2] = 1;
  rings[MASTER_RING * 2 + 1] = 1;
  return { rings, sends };
}

/**
 * Like `mixInto`, with gains that move linearly from (gl0, gr0) at the first
 * frame to (gl1, gr1) after the last: a fader or pan automated across a block.
 * Equal ends are exactly `mixInto`.
 */
export function mixRamp(dst: Float32Array, dstOff: number, src: Float32Array, srcOff: number, frames: number, gl0: number, gr0: number, gl1: number, gr1: number): number {
  if (gl0 === gl1 && gr0 === gr1) return mixInto(dst, dstOff, src, srcOff, frames, gl0, gr0);
  let peak = 0;
  const dl = (gl1 - gl0) / frames;
  const dr = (gr1 - gr0) / frames;
  for (let i = 0; i < frames; i++) {
    const l = src[(srcOff + i) * 2]! * (gl0 + dl * i);
    const r = src[(srcOff + i) * 2 + 1]! * (gr0 + dr * i);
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
