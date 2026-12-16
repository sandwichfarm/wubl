import type { Instrument } from './models.ts';

/**
 * How a player sounds a written pitch (§12.7): which tube (side of a double horn, valve combination or
 * slide position) and which of its resonances (partial n). A brass note is always a partial of a tube.
 *
 * The choice weighs how far the partial lies from the pitch (what the lips or the slide must correct),
 * how many valves it takes, the partials players avoid (7th, 11th, 13th: badly out of tune), the reach
 * of the slide, and staying on the same tube as the previous note (so a slur stays a lip slur). The
 * natural horn has one tube: it takes the partial at or just above the pitch and lowers it with the hand.
 */
export interface Fingering {
  /** Fundamental of the tube used, Hz (A = 440). */
  readonly tube: number;
  /** Which side (double horn), semitones lowered by valves or slide, valves pressed. */
  readonly side: number;
  readonly semis: number;
  readonly valves: number;
  /** Partial number. */
  readonly n: number;
  /** Cents from the partial to the pitch (+: the pitch is above the partial). */
  readonly cents: number;
}

const AVOID = new Set([7, 11, 13, 14]);

export function finger(inst: Instrument, hz: number, prev: Fingering | null = null): Fingering {
  if (inst.natural) {
    const t = inst.tubes[0]!;
    let n = Math.max(1, Math.ceil(hz / t - 0.03));
    n = Math.min(Math.max(n, 2), 24);
    return { tube: t, side: 0, semis: 0, valves: 0, n, cents: 1200 * Math.log2(hz / (n * t)) };
  }
  let best: Fingering | null = null; let cost = Infinity;
  const [pLo, pHi] = inst.partials;
  for (let s = 0; s < inst.tubes.length; s++) {
    for (const c of inst.combos) {
      const tube = inst.tubes[s]! * Math.pow(2, -c.semis / 12);
      const n = Math.round(hz / tube);
      if (n < 1 || n > 24) continue;
      const cents = 1200 * Math.log2(hz / (n * tube));
      if (Math.abs(cents) > 60) continue;
      let k = Math.abs(cents) * 0.6 + c.valves * 4;
      if (AVOID.has(n)) k += 30;
      if (n < pLo) k += 25 * (pLo - n);
      if (n > pHi) k += 18 * (n - pHi);
      // A double horn: the F side below about written C4, the B♭ side above (shorter tube, safer partials).
      if (inst.tubes.length > 1) k += s === 0 ? (hz > 190 ? 12 : 0) : hz <= 190 ? 12 : 0;
      if (inst.slide) k += c.semis * 0.8;
      if (prev && prev.side === s && prev.semis === c.semis) k -= 6;
      if (k < cost) { cost = k; best = { tube, side: s, semis: c.semis, valves: c.valves, n, cents }; }
    }
  }
  if (best) return best;
  // Outside every combination (far out of range): the nearest partial of the open tube.
  const t = inst.tubes[0]!;
  const n = Math.max(1, Math.round(hz / t));
  return { tube: t, side: 0, semis: 0, valves: 0, n, cents: 1200 * Math.log2(hz / (n * t)) };
}

/** What kind of change moving from one fingering to another is (§12.7). */
export type Change = 'same' | 'slur' | 'valve' | 'slide';

export function change(from: Fingering, to: Fingering, inst: Instrument): Change {
  const sameTube = from.side === to.side && from.semis === to.semis;
  if (sameTube) return from.n === to.n ? 'same' : 'slur';
  return inst.slide ? 'slide' : 'valve';
}
