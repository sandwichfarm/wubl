import { TempoTimeline } from './generated/engine.js';
import type { Project } from './project.ts';
import type { BlockPlan, SongAnchor } from './scheduler.ts';
import { frameAt } from './time.ts';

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

interface Compiled { timeline: TempoTimeline; pairs: Float64Array; boundary: number }
interface Source { base: number; triples: Float64Array; timeline: TempoTimeline; result?: Compiled }
const sources = new WeakMap<readonly TempoPoint[], Source>();
const compiled = new WeakMap<readonly TempoStep[], Compiled>();

function samePoints(points: readonly TempoPoint[], triples: Float64Array): boolean {
  if (points.length * 3 !== triples.length) return false;
  let i = 0;
  for (const point of points) {
    if (!Object.is(triples[i++], point.tick) || triples[i++] !== point.bpm || triples[i++] !== (point.ramp ?? 0)) return false;
  }
  return true;
}

// Frozen tracks can ask for the same map once per block. Reuse its expanded ramps.
function prepare(points: readonly TempoPoint[], base: number): Source {
  const saved = sources.get(points);
  if (saved && saved.base === base && samePoints(points, saved.triples)) return saved;
  const triples = new Float64Array(points.length * 3);
  let i = 0;
  for (const point of points) {
    triples[i++] = point.tick;
    triples[i++] = point.bpm;
    triples[i++] = point.ramp ?? 0;
  }
  const source = { base, triples, timeline: new TempoTimeline(triples, base) };
  sources.set(points, source);
  return source;
}

/** Expand ramps once and preserve the public API's independent arrays and step objects. */
export function compileTempo(points: readonly TempoPoint[], base: number): TempoStep[] {
  if (!points.length) return [];
  const source = prepare(points, base);
  const result = source.result ??= { timeline: source.timeline, pairs: source.timeline.steps(), boundary: 0 };
  const { pairs } = result;
  const steps = new Array<TempoStep>(pairs.length / 2);
  for (let k = 0; k < steps.length; k++) steps[k] = { tick: pairs[2 * k]!, bpm: pairs[2 * k + 1]! };
  compiled.set(steps, result);
  return steps;
}

/** The package also accepts manually assembled and edited arrays. */
function syncSteps(steps: readonly TempoStep[]): TempoTimeline {
  const pairs = new Float64Array(steps.length * 2);
  let i = 0;
  for (const step of steps) {
    pairs[i++] = step.tick;
    pairs[i++] = step.bpm;
  }
  const timeline = TempoTimeline.from_steps(pairs);
  compiled.set(steps, { timeline, pairs, boundary: 0 });
  return timeline;
}

// A caller can edit the sorted array. Validate the neighbours of a cached boundary.
function contains(steps: readonly TempoStep[], i: number, tick: number): boolean {
  return (!i || steps[i - 1]!.tick <= tick) && (i === steps.length || steps[i]!.tick > tick);
}

function after(steps: readonly TempoStep[], tick: number): number {
  if (!steps.length) return 0;
  const saved = compiled.get(steps);
  if (saved && saved.pairs.length === steps.length * 2) {
    if (contains(steps, saved.boundary, tick)) return saved.boundary;
    saved.boundary = saved.timeline.after(tick);
    if (contains(steps, saved.boundary, tick)) return saved.boundary;
  }
  return syncSteps(steps).after(tick);
}

/** The tempo at song tick `songTick`: the last step at or before it, else `base`. */
export function tempoAt(steps: readonly TempoStep[], base: number, songTick: number): number {
  const i = after(steps, songTick);
  return i ? steps[i - 1]!.bpm : base;
}

/** The first step tick after `songTick`, else Infinity. */
export function nextTempoStep(steps: readonly TempoStep[], songTick: number): number {
  return steps[after(steps, songTick)]?.tick ?? Infinity;
}

function unchanged(steps: readonly TempoStep[], pairs: Float64Array, end: number): boolean {
  if (steps.length * 2 !== pairs.length) return false;
  let i = 0;
  for (const step of steps) {
    if (pairs[i++] !== step.tick) return false;
    if (step.tick >= end) break;
    if (pairs[i++] !== step.bpm) return false;
  }
  return true;
}

/** Render from tick 0 through the tempo map using the same rounding as playback. */
export function songFrame(steps: readonly TempoStep[], base: number, endTick: number, sampleRate: number, frame0: number): number {
  if (!steps.length) return frameAt({ tick0: 0, frame0, bpm: base }, endTick, sampleRate);
  const saved = compiled.get(steps);
  const timeline = saved && unchanged(steps, saved.pairs, endTick) ? saved.timeline : syncSteps(steps);
  return timeline.frame(base, endTick, sampleRate, frame0);
}

const noTempo: readonly TempoPoint[] = [];
type FrozenPlan = Pick<BlockPlan, 't0' | 'frames' | 'song'>;

function packAnchors(song: readonly SongAnchor[], carry: SongAnchor | null): Float64Array {
  const pairs = new Float64Array((song.length + (carry ? 1 : 0)) * 2);
  let k = 0;
  if (carry) {
    pairs[k++] = carry.frame;
    pairs[k++] = carry.tick;
  }
  for (const anchor of song) {
    pairs[k++] = anchor.frame;
    pairs[k++] = anchor.tick;
  }
  return pairs;
}

/**
 * Plan source ranges once when the first loaded timeline track needs them.
 * The PCM stays in the host. Each chain gets an independent, transferable block.
 */
export function frozenBlockReader(project: Pick<Project, 'bpm' | 'arrangement'>, plan: FrozenPlan, carry: SongAnchor | null, rate: number) {
  let spans: Float64Array | undefined;
  return (pcm: Float32Array | undefined): Float32Array => {
    const block = new Float32Array(plan.frames * 2);
    if (!pcm || (!carry && !plan.song.length)) return block;
    if (!spans) {
      const { timeline } = prepare(project.arrangement?.tempo ?? noTempo, project.bpm);
      spans = timeline.frozen_spans(project.bpm, rate, plan.t0, plan.frames, packAnchors(plan.song, carry));
    }
    const limit = pcm.length - pcm.length % 2;
    for (let i = 0; i < spans.length; i += 3) {
      const src = spans[i]!;
      const end = Math.min(src + spans[i + 2]!, limit);
      if (src < end) block.set(pcm.subarray(src, end), spans[i + 1]!);
    }
    return block;
  };
}
