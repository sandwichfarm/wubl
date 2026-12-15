/**
 * Seeded randomness for the music tools: the same seed always gives the same
 * notes, so an agent can re-run a pattern or a variation and get it back exactly.
 */

/** A mulberry32 generator: returns floats in [0, 1). */
export function rng(seed: number): () => number {
  let a = Math.trunc(seed) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A sub-seed for one named use of a seed (a drum row, humanise, …), so streams don't share draws. */
export function subSeed(seed: number, label: string): number {
  let h = (Math.trunc(seed) ^ 0x9e3779b9) >>> 0;
  for (let i = 0; i < label.length; i++) h = Math.imul(h ^ label.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}
