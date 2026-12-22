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
import * as keys from './generated/sample.js';
import { sampleNumber, sampleZone } from './sample-zone.ts';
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

// The Rust keymap editor takes packed numeric rows. Sample indices resolve to
// existing host strings. Invalid rows retain their position for error ordering.
const WIDTH = 11;

function packZones(zones: readonly unknown[], validate = false): Float64Array {
  const rows = new Float64Array(zones.length * WIDTH);
  for (let i = 0; i < zones.length; i++) {
    const item = zones[i];
    const pos = i * WIDTH;
    if (typeof item !== 'object' || item === null) {
      rows[pos] = -2;
      continue;
    }
    const z = item as Record<string, unknown>;
    rows[pos] = validate && (typeof z.sample !== 'string' || !SAMPLE_ID.test(z.sample)) ? -1 : i;
    rows[pos + 1] = sampleNumber(z.frames);
    rows[pos + 2] = sampleNumber(z.root);
    rows[pos + 3] = sampleNumber(z.lo);
    rows[pos + 4] = sampleNumber(z.hi);
    rows[pos + 5] = sampleNumber(z.start, 0);
    rows[pos + 6] = sampleNumber(z.tune, 0);
    rows[pos + 7] = sampleNumber(z.vlo, 0);
    rows[pos + 8] = sampleNumber(z.vhi, 1);
    rows[pos + 9] = sampleNumber(z.gain, 0);
    rows[pos + 10] = z.reverse === true ? 1 : 0;
  }
  return rows;
}

/** Preserve file property order. NaN denotes an omitted optional field. */
function readZones(rows: Float64Array, sources: readonly { readonly sample: string }[]): KeyZone[] {
  const zones: KeyZone[] = [];
  for (let i = 0; i < rows.length; i += WIDTH) {
    zones.push({
      sample: sources[rows[i]!]!.sample, frames: rows[i + 1]!, root: rows[i + 2]!, lo: rows[i + 3]!, hi: rows[i + 4]!,
      ...(!Number.isNaN(rows[i + 5]) ? { start: rows[i + 5]! } : {}),
      ...(!Number.isNaN(rows[i + 6]) ? { tune: rows[i + 6]! } : {}),
      ...(!Number.isNaN(rows[i + 7]) ? { vlo: rows[i + 7]! } : {}),
      ...(!Number.isNaN(rows[i + 8]) ? { vhi: rows[i + 8]! } : {}),
      ...(!Number.isNaN(rows[i + 9]) ? { gain: rows[i + 9]! } : {}),
      ...(rows[i + 10] ? { reverse: true } : {}),
    });
  }
  return zones;
}

/** Validate an untrusted keymap. Returns a reason on failure. */
export function checkKeymap(k: unknown): string | null {
  if (typeof k !== 'object' || k === null) return 'bad keymap';
  const o = k as Record<string, unknown>;
  if (!Array.isArray(o.zones) || o.zones.length > MAX_ZONES) return 'bad keymap zones';
  if (o.rr !== undefined && o.rr !== 'cycle' && o.rr !== 'random') return 'bad keymap rr';
  return keys.check_zones(packZones(o.zones, true)) ?? null;
}

/** Tidy a checked keymap: ranges clamped and ordered, defaults dropped. */
export function normalizeKeymap(k: Keymap): Keymap {
  const zones = readZones(keys.normalize_zones(packZones(k.zones)), k.zones);
  return { zones, ...(k.rr === 'random' ? { rr: 'random' as const } : {}) };
}

/** Indices of the zones a note plays at a velocity, in keymap order. */
export function zonesAt(k: Keymap, pitch: number, vel: number): number[] {
  return Array.from(keys.key_indices(packZones(k.zones), pitch, vel));
}

/** Round-robin position per set of alternatives. Reset it to make playback repeat exactly. */
export type RoundRobin = Map<string, number>;

/** The zone a note plays through a keymap, or null when no zone covers it. */
export function keymapZone(k: Keymap, pitch: number, vel: number, rr: RoundRobin, sampleRate = SAMPLE_RATE): Zone | null {
  const rows = packZones(k.zones);
  const cands = keys.key_indices(rows, pitch, vel);
  if (!cands.length) return null;
  let turn = 0;
  if (cands.length > 1) {
    const key = cands.join(',');
    turn = rr.get(key) ?? 0;
    rr.set(key, turn + 1);
  }
  const zone = keys.key_zone(rows, cands, pitch, turn, k.rr === 'random', sampleRate);
  const z = k.zones[zone[0]!]!;
  return sampleZone(zone, z.sample, z.gain ?? 0, z.reverse);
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
  const rows = new Float64Array(samples.length * 5);
  const pitched: number[] = [];
  samples.forEach((s, i) => {
    rows[i * 5] = s.frames;
    rows[i * 5 + 1] = s.root ?? NaN;
    rows[i * 5 + 2] = s.tune ?? 0;
    rows[i * 5 + 3] = s.level ?? NaN;
    if (s.root !== null) pitched.push(i);
  });
  // Use the host's locale ordering for samples tied in pitch and loudness.
  pitched.sort((a, b) => samples[a]!.sample.localeCompare(samples[b]!.sample));
  pitched.forEach((index, rank) => { rows[index * 5 + 4] = rank; });
  const result = keys.auto_keymap(rows, opts.layerDb ?? 3, opts.spread ?? 12, opts.base ?? 36, opts.layers !== false);
  return { zones: readZones(result, samples) };
}
