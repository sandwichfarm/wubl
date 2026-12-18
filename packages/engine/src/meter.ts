import { PPQ } from './time.ts';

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

export function validMeter(p: MeterPoint): boolean {
  return !!p && Number.isInteger(p.bar) && p.bar >= 1 && p.bar <= 10_000
    && Number.isInteger(p.beats) && p.beats >= 1 && p.beats <= 32 && METER_UNITS.includes(p.unit)
    && (p.groups === undefined || (Array.isArray(p.groups) && p.groups.length <= p.beats
      && p.groups.every(n => Number.isInteger(n) && n > 0) && p.groups.reduce((a, b) => a + b, 0) === p.beats));
}

export function normalizeMeter(points: readonly MeterPoint[] | undefined): MeterPoint[] {
  return [...new Map((Array.isArray(points) ? points : []).filter(validMeter).map(p => [p.bar, p])).values()]
    .sort((a, b) => a.bar - b.bar);
}

export const meterBeat = (m: Meter): number => PPQ * 4 / m.unit;
export const meterBar = (m: Meter): number => m.beats * meterBeat(m);
export function meterGroups(m: Meter): readonly number[] {
  if (m.groups?.length) return m.groups;
  const pulse = m.unit >= 8 && m.beats >= 6 && m.beats % 3 === 0 ? 3 : 1;
  return Array.from({ length: m.beats / pulse }, () => pulse);
}

export class MeterMap {
  readonly segments: readonly (MeterPoint & { tick: number })[];

  constructor(points?: readonly MeterPoint[]) {
    const changes = normalizeMeter(points);
    if (changes[0]?.bar !== 1) changes.unshift(common);
    let tick = 0;
    this.segments = changes.map((point, i) => {
      const prev = changes[i - 1];
      if (prev) tick += (point.bar - prev.bar) * meterBar(prev);
      return { ...point, tick };
    });
  }

  private at(value: number, coordinate: 'bar' | 'tick') {
    let lo = 0, hi = this.segments.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.segments[mid]![coordinate] <= value) lo = mid;
      else hi = mid;
    }
    return this.segments[lo]!;
  }

  tick(bar: number): number {
    const m = this.at(bar, 'bar');
    return Math.max(0, Math.round(m.tick + (bar - m.bar) * meterBar(m)));
  }

  bar(tick: number): number {
    const m = this.at(tick, 'tick');
    return m.bar + (Math.max(0, tick) - m.tick) / meterBar(m);
  }

  position(tick: number): string {
    const bar = Math.floor(this.bar(tick));
    const step = meterBeat(this.meter(tick));
    const inside = Math.max(0, tick - this.tick(bar));
    return `${String(bar).padStart(3, '0')}.${Math.floor(inside / step) + 1}.${Math.floor(inside % step / (PPQ / 4)) + 1}`;
  }

  meter(tick: number): Meter { return this.at(tick, 'tick'); }
  floor(tick: number): number { return this.tick(Math.floor(this.bar(tick))); }
  snap(tick: number, beat = false): number {
    if (!beat) return this.tick(Math.round(this.bar(tick)));
    const from = this.floor(tick);
    const step = meterBeat(this.meter(tick));
    return from + Math.round((tick - from) / step) * step;
  }

  /** Pulse positions in a half-open tick interval, with the downbeats marked. */
  *pulses(from: number, to: number): Generator<{ tick: number; accent: boolean }> {
    let bar = Math.floor(this.bar(from));
    for (let start = this.tick(bar); start < to; start = this.tick(++bar)) {
      const m = this.meter(start);
      const step = meterBeat(m);
      let tick = start;
      for (const group of meterGroups(m)) {
        if (tick >= from && tick < to) yield { tick, accent: tick === start };
        tick += group * step;
      }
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
