/**
 * Mixer math shared by the realtime AudioWorklet and the offline exporter, so
 * export is bit-identical to what the worklet would play (rule 07).
 */

import { GainMatrix, signal_memory } from './generated/signal.js';
import { signalBlock } from './signal-block.ts';

export {
  click_frames as clickFrames, click_sample as clickSample, db_to_gain as dbToGain, gain_to_db as gainToDb,
} from './generated/signal.js';

export interface Strip {
  /** dB; ≤ -70 is silence. */
  readonly volume: number;
  /** -1..1, balance law (no centre dip). */
  readonly pan: number;
  readonly mute: boolean;
  readonly solo: boolean;
}

// Same packed control layout as rust/signal/src/gains.rs. Keep faders and
// send levels in f64 until Rust writes the final channel gains.
const STRIP_FIELDS = 5;

function packStrips(dst: Float64Array, start: number, strips: readonly RoutedStrip[]): number {
  let index = start;
  for (const strip of strips) {
    dst[index++] = strip.volume;
    dst[index++] = strip.pan;
    dst[index++] = strip.mute ? 1 : 0;
    dst[index++] = strip.solo ? 1 : 0;
    dst[index++] = strip.parent ?? -1;
  }
  return index;
}

/** Per-track [left, right] gains, honouring mute and solo. */
export function stripGains(strips: readonly Strip[]): Float32Array {
  gains ??= new GainBuffer();
  return gains.direct(strips);
}

/**
 * Add `frames` of interleaved stereo `src` (from offset `srcOff` frames) into
 * `dst` (from `dstOff`) with gains. Returns the block's peak after gain.
 */
export function mixInto(dst: Float32Array, dstOff: number, src: Float32Array, srcOff: number, frames: number, gl: number, gr: number): number {
  return mixRamp(dst, dstOff, src, srcOff, frames, gl, gr, gl, gr);
}

/** Peak after gain without mixing the source anywhere (a metered-only ring). */
export function peakOf(src: Float32Array, srcOff: number, frames: number, gl: number, gr: number): number {
  return frames > 0 ? signalBlock(src, frames, srcOff).kernel.peak(gl, gr) : 0;
}

// ---------------------------------------------------------------- routing

/**
 * The mixer's ring layout, by capacity (projects hold fewer): one ring per
 * track (groups are tracks), one per return, and the master chain's output
 * last. The shell, the worklet, the native mixer and the exporter all use it.
 */
export const RING_TRACKS = 64;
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

/** Cache only the working storage. Each caller gets two independently transferable arrays. */
class GainBuffer {
  private readonly matrix = new GainMatrix();
  private readonly memory = signal_memory();
  private readonly ringsPtr = this.matrix.rings_ptr();
  private readonly sendsPtr = this.matrix.sends_ptr();
  private controls = new Float64Array(0);
  private rings = new Float32Array(0);
  private sends = new Float32Array(0);

  private prepare(capacity: number): Float64Array {
    if (this.controls.length < capacity) {
      const ptr = this.matrix.prepare(capacity);
      this.controls = new Float64Array(this.memory.buffer, ptr, capacity);
    }
    return this.controls;
  }

  direct(strips: readonly Strip[]): Float32Array {
    const controls = this.prepare(strips.length * STRIP_FIELDS);
    const ptr = this.matrix.direct(packStrips(controls, 0, strips));
    return new Float32Array(this.memory.buffer, ptr, strips.length * 2).slice();
  }

  compute(tracks: readonly RoutedStrip[], returns: readonly Strip[]): RoutingGains {
    const n = Math.min(tracks.length, RING_TRACKS);
    const capacity = (tracks.length + returns.length) * STRIP_FIELDS + n * (1 + RING_RETURNS);
    const controls = this.prepare(capacity);
    const split = packStrips(controls, 0, tracks);
    let at = packStrips(controls, split, returns);
    for (let i = 0; i < n; i++) {
      const row = tracks[i]!.sends;
      if (!row?.length) continue;
      const header = at++;
      let flags = i << RING_RETURNS;
      for (let r = 0; r < RING_RETURNS; r++) {
        const send = row[r];
        controls[at++] = send ? send.db : -Infinity;
        if (send?.pre) flags |= 1 << r;
      }
      controls[header] = flags;
    }
    this.matrix.compute(at, tracks.length, returns.length);
    if (!this.rings.length) {
      this.rings = new Float32Array(this.memory.buffer, this.ringsPtr, RINGS * 2);
      this.sends = new Float32Array(this.memory.buffer, this.sendsPtr, RING_TRACKS * RING_RETURNS);
    }
    return { rings: new Float32Array(this.rings), sends: new Float32Array(this.sends) };
  }
}

let gains: GainBuffer | undefined;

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
  gains ??= new GainBuffer();
  return gains.compute(tracks, returns);
}

/**
 * Like `mixInto`, with gains that move linearly from (gl0, gr0) at the first
 * frame to (gl1, gr1) after the last: a fader or pan automated across a block.
 * Equal ends are exactly `mixInto`.
 */
export function mixRamp(dst: Float32Array, dstOff: number, src: Float32Array, srcOff: number, frames: number, gl0: number, gr0: number, gl1: number, gr1: number): number {
  if (!(frames > 0)) return 0;
  const block = signalBlock(dst, frames, dstOff);
  block.input(src, srcOff);
  block.overlap(dst, src, dstOff, srcOff);
  const peak = block.kernel.mix(gl0, gr0, gl1, gr1);
  block.write(dst, dstOff);
  return peak;
}
