import { TICKS_PER_STEP, frameAt, type TempoSegment } from './time.ts';

/**
 * A tempo point on the timeline, in song ticks. Without `ramp` it is a jump:
 * from `tick` on the song plays at `bpm`. With `ramp` (ticks, > 0) the tempo
 * moves from the one in effect just before `tick` to `bpm`, in steps every
 * 1/16, reaching `bpm` at the last step before `tick + ramp`. A following point
 * cuts a ramp short. Before the first point the song plays at the project bpm.
 */
export interface TempoPoint { readonly tick: number; readonly bpm: number; readonly ramp?: number }

/** One step of a compiled tempo map: from song tick `tick` on, `bpm`. */
export interface TempoStep { readonly tick: number; readonly bpm: number }

export const MIN_BPM = 20;
export const MAX_BPM = 300;

const clampBpm = (b: number) => Math.min(MAX_BPM, Math.max(MIN_BPM, b));
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Compile tempo points into sorted steps (ramps expanded to 1/16 steps). `base` is the tempo before the first point. */
export function compileTempo(points: readonly TempoPoint[], base: number): TempoStep[] {
  const pts = [...points].sort((a, b) => a.tick - b.tick);
  const out: TempoStep[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const to = clampBpm(p.bpm);
    const limit = pts[i + 1]?.tick ?? Infinity;
    if (!p.ramp || p.ramp <= 0) { out.push({ tick: p.tick, bpm: to }); continue; }
    const from = tempoAt(out, base, p.tick - 1);
    const n = Math.ceil(p.ramp / TICKS_PER_STEP);
    for (let k = 0; k < n; k++) {
      const tick = p.tick + k * TICKS_PER_STEP;
      if (tick >= limit) break;
      out.push({ tick, bpm: clampBpm(round2(from + ((to - from) * (k + 1)) / n)) });
    }
  }
  return out;
}

/** The tempo at song tick `songTick`: the last step at or before it, else `base`. */
export function tempoAt(steps: readonly TempoStep[], base: number, songTick: number): number {
  let lo = 0;
  let hi = steps.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (steps[m]!.tick <= songTick) lo = m + 1; else hi = m; }
  return lo > 0 ? steps[lo - 1]!.bpm : base;
}

/** The first step tick after `songTick`, else Infinity. */
export function nextTempoStep(steps: readonly TempoStep[], songTick: number): number {
  let lo = 0;
  let hi = steps.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (steps[m]!.tick <= songTick) lo = m + 1; else hi = m; }
  return lo < steps.length ? steps[lo]!.tick : Infinity;
}

/**
 * The frame at which song tick `endTick` sounds when the song plays from tick 0
 * at frame `frame0` through the tempo map, switching segments exactly as the
 * scheduler does (so export lengths match playback).
 */
export function songFrame(steps: readonly TempoStep[], base: number, endTick: number, sampleRate: number, frame0: number): number {
  let seg: TempoSegment = { tick0: 0, frame0, bpm: base };
  for (const st of steps) {
    if (st.tick >= endTick) break;
    if (st.bpm === seg.bpm) continue;
    seg = { tick0: st.tick, frame0: frameAt(seg, st.tick, sampleRate), bpm: st.bpm };
  }
  return frameAt(seg, endTick, sampleRate);
}
