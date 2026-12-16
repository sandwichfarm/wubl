import type { Model } from './models.ts';

/**
 * How a note is fingered (§9.5, §9.6), reduced to what the sound needs: which register the bore is
 * working in, how much of the tube the fingers close (where the first open hole is, so where the sound
 * radiates from), whether it is a short "throat" note, and how far the fingers travel between two notes.
 *
 * Each register repeats the same fingering pattern: the lowest note of a register closes every hole, and
 * each semitone up opens one more, so the sounding tube shortens as 2^(−semitones/12). The clarinet's
 * second register starts a twelfth (19 semitones) up, the others an octave up; above two registers,
 * cross-fingerings and half-holes take over.
 */
export interface Fingering {
  /** 0 the fundamental register, 1 the first overblown register, 2 above. */
  readonly register: number;
  /** Semitones above the bottom of this register (0: every hole closed). */
  readonly step: number;
  /** Holes (and pads) closed, out of `keys` (a count, for the key movement between notes). */
  readonly closed: number;
  /** Where the sound leaves the tube, 0 the mouthpiece … 1 the bell (the first open tone hole). */
  readonly x: number;
  /** A short-tube throat note (clarinet G4–B♭4 written): veiled, less stable. */
  readonly throat: boolean;
  /** Below the instrument's natural first register (extension keys, the low joint): every hole closed. */
  readonly extension: boolean;
}

export function finger(m: Model, note: number): Fingering {
  const span = m.overblow;
  const rel = note - m.base;
  const extension = rel < 0;
  let register = 0; let step = Math.max(0, rel);
  if (!extension) {
    if (m.overblow === 19) {
      // Chalumeau (0–18), clarion (19–30), altissimo (31+).
      if (rel >= 31) { register = 2; step = rel - 31; } else if (rel >= 19) { register = 1; step = rel - 19; }
    } else {
      register = Math.min(2, Math.floor(rel / span));
      step = rel - register * span;
    }
  }
  const per = m.overblow === 19 && register === 0 ? 19 : 12;
  const s = Math.min(per - 1, step);
  const holes = Math.max(6, m.keys.count || 7);
  const closed = extension ? holes : Math.max(0, Math.round(holes * (1 - s / per))) + (register > 0 ? 1 : 0);
  // The sounding length shrinks as 2^(−s/12); the first open hole sits where the tube is cut.
  const len = extension ? 1 : Math.pow(2, -s / 12);
  const x = Math.max(0.15, Math.min(1, 0.12 + 0.88 * len));
  const throat = !!m.throat && register === 0 && rel >= m.throat[0] && rel <= m.throat[1];
  return { register, step, closed, x, throat, extension };
}

/**
 * Finger travel from one note to the next, in "keys moved": nothing for a repeated note, a little for a
 * neighbour in the same register, more for a large interval, a register key, or a throat-to-clarion
 * crossing (the clarinet's break), where nearly every finger moves at once.
 */
export function travel(m: Model, from: number, to: number): number {
  if (from === to || from < 0) return 0;
  const a = finger(m, from); const b = finger(m, to);
  let k = Math.abs(a.closed - b.closed);
  if (a.register !== b.register) k += 1.5;
  if ((a.throat && b.register > a.register) || (b.throat && a.register > b.register)) k += 3;
  return k;
}
