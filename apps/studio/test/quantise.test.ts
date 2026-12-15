import { describe, expect, it } from 'vitest';
import { TICKS_PER_BAR, TICKS_PER_STEP, type Note } from '@wubl/engine';
import { gridTicks, quantiseNotes } from '../src/quantise.ts';

const S = TICKS_PER_STEP;
const BAR = TICKS_PER_BAR;
const n = (tick: number, dur = S): Note => ({ tick, dur, pitch: 60, vel: 0.8 });

describe('quantiseNotes', () => {
  it('snaps starts to 1/16 by default and keeps lengths', () => {
    const out = quantiseNotes([n(S + 10, 50), n(2 * S - 10, 70)], BAR);
    expect(out.map((x) => x.tick)).toEqual([S, 2 * S]);
    expect(out.map((x) => x.dur)).toEqual([50, 70]);
  });
  it('moves part of the way with strength', () => {
    const [half] = quantiseNotes([n(S + 20)], BAR, { strength: 0.5 });
    expect(half!.tick).toBe(S + 10);
    const [q] = quantiseNotes([n(S + 20)], BAR, { strength: 0.75 });
    expect(q!.tick).toBe(S + 5);
  });
  it('uses a triplet grid of two thirds the straight one', () => {
    const g = gridTicks(8, true);
    expect(g).toBe(Math.round((BAR / 8) * 2 / 3));
    const [a] = quantiseNotes([n(g + 3)], BAR, { grid: BAR / 8, triplet: true });
    expect(a!.tick).toBe(g);
  });
  it('snaps note ends too with ends: snap', () => {
    const [a] = quantiseNotes([n(S + 4, S + 30)], BAR, { ends: 'snap' });
    expect(a!.tick).toBe(S);
    expect(a!.tick + a!.dur).toBe(2 * S);
    // A note shorter than half a step snaps to at least one grid step.
    const [b] = quantiseNotes([n(S, 5)], BAR, { ends: 'snap' });
    expect(b!.dur).toBe(S);
  });
  it('keeps a note that would round onto the clip end inside the clip', () => {
    const [a] = quantiseNotes([n(BAR - 3)], BAR);
    expect(a!.tick).toBe(BAR - S);
  });
});
