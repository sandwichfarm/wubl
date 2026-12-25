/**
 * Musical time. Ticks are integers (PPQ per quarter note), frames are integer
 * sample positions. Use the same anchored conversion as the Rust planner.
 */
import { first_tick_at_or_after, frame_at, tick_at } from './generated/engine.js';

export {
  AdaptiveHorizon, RenderLead, StartupWindow,
  format_position as formatPosition, frames_per_tick as framesPerTick,
  quantize_up as quantizeUp, swing_tick as swingTick,
} from './generated/engine.js';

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

/** The frame at which tick `t` sounds, rounded down from the segment anchor. */
export function frameAt(seg: TempoSegment, t: number, sampleRate: number): number {
  return frame_at(seg.tick0, seg.frame0, seg.bpm, t, sampleRate);
}

/** The smallest tick whose frame is ≥ `f`. Exact inverse of `frameAt` for window splitting. */
export function firstTickAtOrAfter(seg: TempoSegment, f: number, sampleRate: number): number {
  return first_tick_at_or_after(seg.tick0, seg.frame0, seg.bpm, f, sampleRate);
}

/** The tick sounding at frame `f` (floor). */
export function tickAt(seg: TempoSegment, f: number, sampleRate: number): number {
  return tick_at(seg.tick0, seg.frame0, seg.bpm, f, sampleRate);
}
