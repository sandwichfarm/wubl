/**
 * Musical time. Ticks are integers (PPQ per quarter note); frames are integer
 * sample positions. Conversion is anchored at a tempo segment and computed from
 * the anchor every time, so there is no accumulated rounding: tick T always maps
 * to the same frame for the same segment, however long the song runs.
 */

export const PPQ = 960;
export const TICKS_PER_BAR = PPQ * 4;
export const TICKS_PER_STEP = PPQ / 4; // a 1/16 step

export interface TempoSegment {
  /** Tick at which this segment starts. */
  readonly tick0: number;
  /** Frame at which `tick0` sounds. */
  readonly frame0: number;
  readonly bpm: number;
}

/** Frames per tick for a tempo. */
export function framesPerTick(bpm: number, sampleRate: number): number {
  return (sampleRate * 60) / (bpm * PPQ);
}

/** The frame at which tick `t` sounds: floor of the exact rational position. */
export function frameAt(seg: TempoSegment, t: number, sampleRate: number): number {
  return seg.frame0 + Math.floor(((t - seg.tick0) * sampleRate * 60) / (seg.bpm * PPQ));
}

/** The smallest tick whose frame is ≥ `f`. Exact inverse of `frameAt` for window splitting. */
export function firstTickAtOrAfter(seg: TempoSegment, f: number, sampleRate: number): number {
  let t = seg.tick0 + Math.ceil(((f - seg.frame0) * seg.bpm * PPQ) / (sampleRate * 60));
  while (frameAt(seg, t, sampleRate) < f) t++;
  while (frameAt(seg, t - 1, sampleRate) >= f) t--;
  return t;
}

/** The tick sounding at frame `f` (floor). */
export function tickAt(seg: TempoSegment, f: number, sampleRate: number): number {
  return firstTickAtOrAfter(seg, f + 1, sampleRate) - 1;
}

/** Next multiple of `quantum` at or after `t`. */
export function quantizeUp(t: number, quantum: number): number {
  if (quantum <= 0) return t;
  return Math.ceil(t / quantum) * quantum;
}

/**
 * Swing: delays every odd 1/16 step by `amount` × half a step (0 = straight,
 * 1 = a full 16th-triplet-ish shuffle). Only notes that start exactly on an odd
 * step are moved, so off-grid notes keep their timing.
 */
export function swingTick(t: number, amount: number): number {
  if (amount <= 0) return t;
  if (t % TICKS_PER_STEP !== 0) return t;
  const step = t / TICKS_PER_STEP;
  return step % 2 === 1 ? t + Math.round(amount * TICKS_PER_STEP * 0.5) : t;
}

/** "bar.beat.sixteenth", 1-based, for the transport readout. */
export function formatPosition(t: number): string {
  const tt = Math.max(0, t);
  const bar = Math.floor(tt / TICKS_PER_BAR) + 1;
  const beat = Math.floor((tt % TICKS_PER_BAR) / PPQ) + 1;
  const six = Math.floor((tt % PPQ) / TICKS_PER_STEP) + 1;
  return `${String(bar).padStart(3, '0')}.${beat}.${six}`;
}
