import { MeterGrid, default_group, meter_bar, meter_beat, normalize_meter, valid_meter } from './generated/engine.js';

export const METER_UNITS = [2, 4, 8, 16, 32] as const;
export type MeterUnit = (typeof METER_UNITS)[number];

export interface Meter {
  readonly beats: number;
  readonly unit: MeterUnit;
  /** Accented groups of denominator notes, e.g. [2, 2, 3] in 7/8. */
  readonly groups?: readonly number[];
}

/** One-based bar. Meter edits change the grid and leave recorded ticks untouched. */
export interface MeterPoint extends Meter { readonly bar: number }
const common: MeterPoint = { bar: 1, beats: 4, unit: 4 };

// Preserve invalid JSON fields as NaN. Typed array conversion would accept e.g. "4" as a number.
const field = (value: unknown) => typeof value === 'number' ? value : NaN;

function meterData(points: readonly MeterPoint[] | undefined): number[] {
  const data: number[] = [];
  if (!Array.isArray(points)) return data;
  for (const point of points) {
    data.push(field(point?.bar), field(point?.beats), field(point?.unit));
    const groups = point?.groups;
    if (groups === undefined) data.push(-1);
    else if (!Array.isArray(groups) || groups.length > 32) data.push(0);
    else {
      data.push(groups.length);
      for (const n of groups) data.push(field(n));
    }
  }
  return data;
}

export function validMeter(p: MeterPoint): boolean {
  const groups = p?.groups;
  if (groups !== undefined && (!Array.isArray(groups) || groups.length > 32)) return false;
  return valid_meter(field(p?.bar), field(p?.beats), field(p?.unit), groups?.map(field));
}

export function normalizeMeter(points: readonly MeterPoint[] | undefined): MeterPoint[] {
  if (!points?.length) return [];
  return Array.from(normalize_meter(meterData(points)), i => points[i]!);
}

export const meterBeat = (m: Meter): number => meter_beat(m.unit);
export const meterBar = (m: Meter): number => meter_bar(m.beats, m.unit);
export function meterGroups(m: Meter): readonly number[] {
  if (m.groups?.length) return m.groups;
  const pulse = default_group(m.beats, m.unit);
  return Array.from({ length: m.beats / pulse }, () => pulse);
}

export class MeterMap {
  readonly segments: readonly (MeterPoint & { tick: number })[];
  readonly #grid: MeterGrid;

  constructor(points?: readonly MeterPoint[]) {
    this.#grid = new MeterGrid(meterData(points));
    const anchors = this.#grid.anchors();
    const segments = [];
    for (let i = 0; i < anchors.length; i += 2) {
      const index = anchors[i]!;
      const point = index < 0 ? common : points![index]!;
      segments.push({ ...point, tick: anchors[i + 1]! });
    }
    this.segments = segments;
  }

  tick(bar: number): number { return this.#grid.tick(bar); }
  bar(tick: number): number { return this.#grid.bar(tick); }
  position(tick: number): string { return this.#grid.position(tick); }
  meter(tick: number): Meter { return this.segments[this.#grid.index_at(tick)]!; }
  floor(tick: number): number { return this.#grid.floor(tick); }
  snap(tick: number, beat = false): number { return this.#grid.snap(tick, beat); }

  /** Pulse positions in a half-open tick interval, with the downbeats marked. */
  *pulses(from: number, to: number): Generator<{ tick: number; accent: boolean }> {
    const limit = 128;
    while (from < to) {
      const chunk = this.#grid.pulses(from, to, limit);
      for (let i = 0; i < chunk.length; i += 2) {
        yield { tick: chunk[i]!, accent: chunk[i + 1] === 1 };
      }
      if (chunk.length < limit * 2) return;
      from = chunk[chunk.length - 2]! + 1;
    }
  }
}

export const commonMeter = new MeterMap();
const maps = new WeakMap<readonly MeterPoint[], MeterMap>();
export function meterMap(points?: readonly MeterPoint[]): MeterMap {
  if (!points?.length) return commonMeter;
  const cached = maps.get(points);
  if (cached) return cached;
  const map = new MeterMap(points);
  maps.set(points, map);
  return map;
}
