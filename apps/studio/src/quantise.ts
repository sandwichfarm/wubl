/**
 * Quantise: move note starts toward a grid. Pure math, shared by the QUANT popover, Finder, ROLL and the agent.
 */
import { TICKS_PER_BAR, TICKS_PER_STEP, type Note } from '@wubl/engine';

export interface QuantiseOptions {
  /** Grid in ticks (1/16 = TICKS_PER_STEP). */
  readonly grid?: number;
  /** 0–1: how far each note moves toward the grid (1 = all the way). */
  readonly strength?: number;
  /** keep: a note keeps its length; snap: its end is quantised too. */
  readonly ends?: 'keep' | 'snap';
  /** Triplet grid: two thirds of the straight one. */
  readonly triplet?: boolean;
}

/** The grids the popover offers, as 1/N of a bar. */
export const QUANT_GRIDS = [4, 8, 16, 32] as const;
export const gridTicks = (division: number, triplet = false): number => Math.max(1, Math.round((TICKS_PER_BAR / division) * (triplet ? 2 / 3 : 1)));

export function quantiseNotes(notes: readonly Note[], lengthTicks: number, o: QuantiseOptions = {}): Note[] {
  const base = o.grid ?? TICKS_PER_STEP;
  const g = Math.max(1, Math.round(o.triplet ? (base * 2) / 3 : base));
  const s = Math.min(1, Math.max(0, o.strength ?? 1));
  const toward = (t: number, target = Math.round(t / g) * g) => Math.round(t + (target - t) * s);
  // A start that would round onto the clip's end goes to the last grid line inside the clip.
  const lastLine = Math.max(0, Math.floor((lengthTicks - 1) / g) * g);
  return notes.map((n) => {
    const tick = Math.max(0, toward(n.tick, Math.min(lastLine, Math.round(n.tick / g) * g)));
    if (o.ends !== 'snap') return { ...n, tick };
    const end = toward(n.tick + n.dur);
    return { ...n, tick, dur: Math.max(s >= 1 ? g : 1, end - tick) };
  });
}
