/**
 * Multisampling (issue #47): a sampler instrument's keymap. Each zone is a stored sample (or a region of
 * one) recorded at `root`, played over a key range and a velocity range. Zones that share a key and a
 * velocity are round-robin alternatives. The scheduler turns a note into the existing protocol 0.4 `zone`
 * event, so no module changes: any device that declares `samples` plays a keymap.
 *
 * Note clips, timeline regions and the live keyboard all play through the keymap. An audio clip on the
 * same track plays its own sample, as before.
 */
import { SAMPLE_ID, SAMPLE_RATE } from './audio.ts';
import type { Zone } from '@wubl/protocol';

export interface KeyZone {
  /** Content address of the sample. */
  readonly sample: string;
  /** Region of the sample in 48 kHz frames: from `start` (default 0), `frames` long. */
  readonly start?: number;
  readonly frames: number;
  /** MIDI note the sample was recorded at; plays untransposed there. */
  readonly root: number;
  /** Fine tune in cents (−100..100), e.g. to correct a detected pitch that sits between notes. */
  readonly tune?: number;
  /** Key range, inclusive, MIDI 0..127. */
  readonly lo: number;
  readonly hi: number;
  /** Velocity range, inclusive, 0..1 (default the whole range). */
  readonly vlo?: number;
  readonly vhi?: number;
  /** Zone gain in dB. */
  readonly gain?: number;
  readonly reverse?: boolean;
}

export interface Keymap {
  readonly zones: readonly KeyZone[];
  /** How alternatives that share a key and velocity take turns: cycle in order (default) or shuffle (seeded). */
  readonly rr?: 'cycle' | 'random';
}

export const MAX_ZONES = 128;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clampN = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Validate an untrusted keymap. Returns a reason on failure. */
export function checkKeymap(k: unknown): string | null {
  if (typeof k !== 'object' || k === null) return 'bad keymap';
  const o = k as Record<string, unknown>;
  if (!Array.isArray(o.zones) || o.zones.length > MAX_ZONES) return 'bad keymap zones';
  if (o.rr !== undefined && o.rr !== 'cycle' && o.rr !== 'random') return 'bad keymap rr';
  for (const z of o.zones as Record<string, unknown>[]) {
    if (typeof z !== 'object' || z === null) return 'bad keymap zone';
    if (typeof z.sample !== 'string' || !SAMPLE_ID.test(z.sample)) return 'bad keymap sample';
    if (!finite(z.root) || !finite(z.lo) || !finite(z.hi) || !finite(z.frames) || z.frames < 1) return 'bad keymap zone range';
    for (const f of ['start', 'tune', 'vlo', 'vhi', 'gain'] as const) if (z[f] !== undefined && !finite(z[f])) return `bad keymap zone ${f}`;
  }
  return null;
}

/** Tidy a checked keymap: ranges clamped and ordered, defaults dropped. */
export function normalizeKeymap(k: Keymap): Keymap {
  const zones = k.zones.map((z): KeyZone => {
    const lo = clampN(Math.round(Math.min(z.lo, z.hi)), 0, 127), hi = clampN(Math.round(Math.max(z.lo, z.hi)), 0, 127);
    const vlo = clampN(Math.min(z.vlo ?? 0, z.vhi ?? 1), 0, 1), vhi = clampN(Math.max(z.vlo ?? 0, z.vhi ?? 1), 0, 1);
    return {
      sample: z.sample, frames: Math.max(1, Math.round(z.frames)), root: clampN(Math.round(z.root), 0, 127), lo, hi,
      ...(z.start !== undefined && z.start > 0 ? { start: Math.round(z.start) } : {}),
      ...(z.tune ? { tune: clampN(Math.round(z.tune), -100, 100) } : {}),
      ...(vlo > 0 ? { vlo: Math.round(vlo * 1000) / 1000 } : {}),
      ...(vhi < 1 ? { vhi: Math.round(vhi * 1000) / 1000 } : {}),
      ...(z.gain ? { gain: clampN(z.gain, -70, 24) } : {}),
      ...(z.reverse === true ? { reverse: true } : {}),
    };
  });
  return { zones, ...(k.rr === 'random' ? { rr: 'random' as const } : {}) };
}

/** Indices of the zones a note plays at a velocity, in keymap order. */
export function zonesAt(k: Keymap, pitch: number, vel: number): number[] {
  const out: number[] = [];
  k.zones.forEach((z, i) => { if (pitch >= z.lo && pitch <= z.hi && vel >= (z.vlo ?? 0) && vel <= (z.vhi ?? 1)) out.push(i); });
  return out;
}

/** Round-robin position per set of alternatives. Reset it to make playback repeat exactly. */
export type RoundRobin = Map<string, number>;

/** A small deterministic hash (for `rr: 'random'`). */
function mix(a: number, b: number): number {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/** The zone a note plays through a keymap, or null when no zone covers it. */
export function keymapZone(k: Keymap, pitch: number, vel: number, rr: RoundRobin, sampleRate = SAMPLE_RATE): Zone | null {
  const cands = zonesAt(k, pitch, vel);
  if (!cands.length) return null;
  let pick = cands[0]!;
  if (cands.length > 1) {
    const key = cands.join(',');
    const n = rr.get(key) ?? 0;
    rr.set(key, n + 1);
    pick = k.rr === 'random' ? cands[mix(n, pitch) % cands.length]! : cands[n % cands.length]!;
  }
  const z = k.zones[pick]!;
  const r = sampleRate / SAMPLE_RATE;
  return {
    sample: z.sample,
    start: Math.round((z.start ?? 0) * r),
    frames: Math.max(1, Math.round(z.frames * r)),
    semis: pitch - z.root - (z.tune ?? 0) / 100,
    gain: Math.pow(10, (z.gain ?? 0) / 20),
    ...(z.reverse ? { reverse: true } : {}),
  };
}

/** Samples a keymap uses. */
export function keymapSamples(k: Keymap | undefined): string[] {
  return k ? [...new Set(k.zones.map((z) => z.sample))] : [];
}

export interface AutoSample {
  readonly sample: string;
  readonly frames: number;
  /** Detected root (MIDI); null = unpitched (placed by order from `base`). */
  readonly root: number | null;
  readonly tune?: number;
  /** Loudness for ordering velocity layers (LUFS or peak dB); higher = louder. */
  readonly level: number | null;
}

/**
 * Build a keymap from samples. Samples with the same root (±0) are grouped: within a group, distinct loudness
 * levels (more than `layerDb` apart) become velocity layers, quietest lowest; samples within `layerDb` of each
 * other are round-robin alternatives in the same layer. Key ranges split halfway between neighbouring roots;
 * the lowest group reaches down `spread` keys, the highest up `spread`. Unpitched samples (a drum kit) get one
 * key each from `base` upward.
 */
export function autoKeymap(samples: readonly AutoSample[], opts: { layerDb?: number; spread?: number; base?: number; layers?: boolean } = {}): Keymap {
  const layerDb = opts.layerDb ?? 3, spread = opts.spread ?? 12, base = opts.base ?? 36;
  const pitched = samples.filter((s) => s.root !== null);
  const unpitched = samples.filter((s) => s.root === null);
  const groups = new Map<number, AutoSample[]>();
  for (const s of pitched) { const g = groups.get(s.root!) ?? []; g.push(s); groups.set(s.root!, g); }
  const roots = [...groups.keys()].sort((a, b) => a - b);
  const zones: KeyZone[] = [];
  roots.forEach((root, i) => {
    const lo = i === 0 ? Math.max(0, root - spread) : Math.floor((roots[i - 1]! + root) / 2) + 1;
    const hi = i === roots.length - 1 ? Math.min(127, root + spread) : Math.floor((root + roots[i + 1]!) / 2);
    const g = [...groups.get(root)!].sort((a, b) => (a.level ?? -999) - (b.level ?? -999) || a.sample.localeCompare(b.sample));
    // Layers: runs of samples within layerDb of the run's first.
    const layers: AutoSample[][] = [];
    for (const s of g) {
      const last = layers.at(-1);
      if (last && (opts.layers === false || s.level === null || last[0]!.level === null || s.level - last[0]!.level! <= layerDb)) last.push(s);
      else layers.push([s]);
    }
    layers.forEach((layer, j) => {
      const vlo = j === 0 ? 0 : Math.round((j / layers.length) * 1000) / 1000;
      const vhi = j === layers.length - 1 ? 1 : Math.round(((j + 1) / layers.length) * 1000) / 1000 - 0.001;
      for (const s of layer) zones.push({ sample: s.sample, frames: s.frames, root, lo, hi, ...(s.tune ? { tune: s.tune } : {}), ...(vlo > 0 ? { vlo } : {}), ...(vhi < 1 ? { vhi } : {}) });
    });
  });
  unpitched.forEach((s, i) => { const key = Math.min(127, base + i); zones.push({ sample: s.sample, frames: s.frames, root: key, lo: key, hi: key }); });
  return normalizeKeymap({ zones });
}
