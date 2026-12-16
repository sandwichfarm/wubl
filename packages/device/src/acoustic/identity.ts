/**
 * Identity and stable variation (LI-001 §3.5, §15.1).
 *
 * Everything here is a pure function of integers: a counter-based hash, never a running random
 * sequence. A trait of an instrument is `hash(identity, model, domain, index)`, so it does not depend on
 * block size, on the order notes are processed in, or on any other instrument. Compute traits when a
 * note starts or a parameter changes, not per sample.
 */

/** Integer avalanche (lowbias32, Wellons): every input bit flips about half the output bits. */
export function mix32(x: number): number {
  x = (x ^ (x >>> 16)) >>> 0;
  x = Math.imul(x, 0x7feb352d);
  x = (x ^ (x >>> 15)) >>> 0;
  x = Math.imul(x, 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}

/** Hash up to four integers to a uint32. Non-integers are truncated: quantise positions and amounts first. */
export function hash32(a: number, b = 0, c = 0, d = 0): number {
  let h = mix32((a | 0) ^ 0x9e3779b9);
  h = mix32((h ^ (b | 0)) + 0x85ebca6b);
  h = mix32((h ^ (c | 0)) + 0xc2b2ae35);
  return mix32((h ^ (d | 0)) + 0x27d4eb2f);
}

/** FNV-1a of a string: turns domain names such as `'unison'` into integers. Allocation-free. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** A domain is a name (`'body-mode'`) or an integer already hashed. */
export type Domain = string | number;
const dom = (d: Domain): number => (typeof d === 'string' ? hashString(d) : d | 0);

/** Uniform in [0, 1) from a uint32. */
export const toUnit = (h: number): number => (h >>> 0) / 4294967296;

/** A standard normal from two hashes (Box–Muller), clamped to ±4. */
export function toNormal(h1: number, h2: number): number {
  const u = 1 - toUnit(h1); // (0, 1]
  const v = toUnit(h2);
  const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  return z < -4 ? -4 : z > 4 ? 4 : z;
}

/** Standard normal CDF (Abramowitz–Stegun 7.1.26, error below 1.5e-7). */
export function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

/**
 * One physical instrument: a model plus an identity number (§3.5). The same `(model, seed)` is the same
 * instrument in every session, at every block size and sample rate; another seed is another instrument of
 * the same make.
 *
 * Traits are drawn per `(domain, index)`: `normal('unison', key)` is key's unison detune tendency,
 * `unit('body-mode', 3)` the third body mode's offset. Map them to physical ranges in the device.
 *
 * `member(i)` gives a related but distinct instrument (an ensemble desk, a second horn): its traits
 * correlate with this one's by `kinship` (0 independent, 1 identical) and keep the same distribution.
 */
export class AcousticIdentity {
  readonly seed: number;
  readonly model: number;
  readonly parent: AcousticIdentity | null;
  readonly kinship: number;
  private readonly key: number;

  constructor(seed: number, model: Domain = 0, parent: AcousticIdentity | null = null, kinship = 0) {
    this.seed = Number.isFinite(seed) ? Math.trunc(seed) : 0;
    this.model = dom(model);
    this.parent = parent;
    this.kinship = parent ? Math.min(1, Math.max(0, Number.isFinite(kinship) ? kinship : 0)) : 0;
    this.key = parent ? hash32(parent.key, 0x6d656d62, this.seed) : hash32(this.model, this.seed, 0x1d);
  }

  /** The uint32 behind a trait (for seeding a `Noise` or a `Variation`). */
  hash(domain: Domain, index = 0): number { return hash32(this.key, dom(domain), index); }

  /** This instrument's own normal trait, without the family's share. */
  private own(domain: number, index: number): number {
    return toNormal(hash32(this.key, domain, index, 1), hash32(this.key, domain, index, 2));
  }

  private normalOf(domain: number, index: number): number {
    if (!this.parent) return this.own(domain, index);
    const k = this.kinship;
    return Math.sqrt(k) * this.parent.normalOf(domain, index) + Math.sqrt(1 - k) * this.own(domain, index);
  }

  /** A standard normal trait (mean 0, sd 1, clamped to ±4). */
  normal(domain: Domain, index = 0): number { return this.normalOf(dom(domain), index); }
  /** A uniform trait in [0, 1). Members share it through `normal`, so correlation carries over. */
  unit(domain: Domain, index = 0): number { return this.parent ? normalCdf(this.normal(domain, index)) : toUnit(this.hash(domain, index)); }
  /** A uniform trait in [-1, 1). */
  bipolar(domain: Domain, index = 0): number { return 2 * this.unit(domain, index) - 1; }
  /** `normal` scaled by a spread (for example cents of detune), clamped to ±2.5 spreads. */
  spread(domain: Domain, index: number, amount: number): number {
    const z = this.normal(domain, index);
    return (z < -2.5 ? -2.5 : z > 2.5 ? 2.5 : z) * amount;
  }

  /** Member `i` of a family of related instruments built from this one (an ensemble, §8.8). */
  member(i: number, kinship = 0.6): AcousticIdentity { return new AcousticIdentity(i, 0, this, kinship); }
  /** Another instrument of the same model. */
  with(seed: number): AcousticIdentity { return new AcousticIdentity(seed, this.model); }
}

/**
 * The seed of one event's performance variation (§15.1), from the instrument, the pitch and where the
 * note falls, never from how many notes came before it. `position` is an integer in a sample-rate-free
 * unit (milliseconds into the phrase, or a song position when the host provides one). An explicit
 * seed (`variationSeed`, a per-note fx) wins over position.
 */
export function eventSeed(identity: AcousticIdentity, note: number, position: number, explicit?: number): number {
  if (explicit !== undefined && Number.isFinite(explicit) && explicit !== 0) return hash32(identity.hash('event-explicit'), Math.trunc(explicit));
  return hash32(identity.hash('event'), Math.round(note * 16), Math.max(0, Math.round(position)));
}

/** Draws from one event's seed: `unit('attack')`, `normal('timing')`. Reuse one instance (allocation-free). */
export class Variation {
  seed = 0;
  constructor(seed = 0) { this.seed = seed >>> 0; }
  set(seed: number): this { this.seed = seed >>> 0; return this; }
  unit(domain: Domain, index = 0): number { return toUnit(hash32(this.seed, dom(domain), index, 3)); }
  bipolar(domain: Domain, index = 0): number { return 2 * this.unit(domain, index) - 1; }
  normal(domain: Domain, index = 0): number {
    const d = dom(domain);
    return toNormal(hash32(this.seed, d, index, 4), hash32(this.seed, d, index, 5));
  }
}

/**
 * Per-event seeds that survive edits (§15.1) with only the current device protocol. The position of a
 * note is its time since the start of its phrase (the first onset after `restSeconds` of no onsets), in
 * milliseconds, so editing, adding or removing a note leaves every note in other phrases unchanged and,
 * within a phrase, every note other than the one edited (unless the edit opens or closes a rest).
 *
 * Feed it the absolute frame of each event from `DeviceProcessor.at`, then call `onset(note)` in
 * `noteOn`. A `variationSeed` (per-note fx, or the protocol's note identity once it exists) overrides.
 */
export class StableVariation {
  private frame = 0;
  private phraseStart = -1;
  private last = -1;
  private readonly rest: number;
  constructor(readonly identity: AcousticIdentity, readonly sampleRate: number, restSeconds = 1.5) {
    this.rest = Math.max(1, Math.round(restSeconds * sampleRate));
  }
  /** The absolute frame of the events that follow (from `DeviceProcessor.at`). */
  at(frame: number): void { this.frame = frame; }
  /** Position of an onset now, in ms since its phrase began. Updates the phrase state. */
  position(): number {
    if (this.last < 0 || this.frame - this.last >= this.rest || this.frame < this.last) this.phraseStart = this.frame;
    this.last = this.frame;
    return Math.round(((this.frame - this.phraseStart) * 1000) / this.sampleRate);
  }
  /** The seed of a note-on happening now. */
  onset(note: number, explicit?: number): number { return eventSeed(this.identity, note, this.position(), explicit); }
  /** Forget the phrase (panic, or a jump in the transport). */
  reset(): void { this.phraseStart = -1; this.last = -1; }
}
