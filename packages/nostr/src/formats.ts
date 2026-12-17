import { check, distinct, hash, isHash, isRecord, isUInt } from './wire.ts';
import { inlineBytes, verifyFile, type FileRef } from './files.ts';

export interface Parameter {
  id: string;
  min: number;
  max: number;
  unit?: string;
  options?: readonly unknown[];
}

export function interfaceHash(params: readonly Parameter[]): string {
  check(distinct(params.map(p => p.id)).length === params.length, 'Duplicate parameter id');
  const tuples = params.map(p => {
    check(p.id && Number.isFinite(p.min) && Number.isFinite(p.max) && p.min <= p.max, 'Invalid parameter');
    return [p.id, p.min, p.max, p.unit ?? '', p.options?.length ?? 0] as const;
  });
  // JCS on an array of finite numbers and strings. Locale order would change the hash.
  return hash(JSON.stringify(tuples.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
}

export interface Preset {
  format: 'wubl.preset/1';
  module: string;
  params: Record<string, number>;
  note?: string;
}

export function adaptPreset(preset: Preset, original: string | undefined, params: readonly Parameter[]) {
  const changed = interfaceHash(params) !== original;
  const values = Object.fromEntries(params.flatMap(p => {
    const v = preset.params[p.id];
    if (!Number.isFinite(v)) return [];
    return [[p.id, Math.min(p.max, Math.max(p.min, v!))]];
  }));
  return { changed, values, ignored: Object.keys(preset.params).filter(k => !Object.hasOwn(values, k)) };
}

export interface Clip {
  format: 'wubl.clip/1';
  ppq: 960;
  name: string;
  lengthTicks: number;
  notes: readonly { tick: number; dur: number; pitch: number; vel: number; fx?: readonly { id: string; value: number }[] }[];
  audio?: {
    sample: string;
    start?: number;
    frames?: number;
    gain?: number;
    reverse?: boolean;
    slices?: readonly number[];
    bpm?: number;
    warp?: boolean;
    stretched?: { sample: string; bpm: number };
  };
  /** Device-specific performance data stays opaque until the host validates it. */
  torus?: unknown;
  bpm?: number;
}
export type ClipInput = Clip | (Omit<Clip, 'format' | 'ppq'> & { id: string; format?: never; ppq?: never });

/** AudioClip stores sha256:<hex>. A file tag stores just the hex digest of the decoded PCM. */
export function pcmHash(sample: unknown) {
  const digest = typeof sample === 'string' && sample.replace(/^sha256:/, '');
  check(isHash(digest), 'Invalid clip sample');
  return digest;
}

// Match the normalized bounds in packages/engine/src/audio.ts without depending on the engine.
function checkAudio(audio: unknown) {
  check(isRecord(audio), 'Invalid clip audio');
  pcmHash(audio.sample);
  const { start = 0, frames, slices, gain, bpm, reverse, warp, stretched } = audio;
  const maxFrames = 10 * 60 * 48000;
  check(isUInt(start) && start < maxFrames, 'Invalid clip start');
  const length = frames === undefined ? maxFrames - start : frames;
  check(isUInt(length) && length > 0 && start + length <= maxFrames, 'Invalid clip region');
  check(gain === undefined || (typeof gain === 'number' && gain >= -70 && gain <= 24), 'Invalid clip gain');
  check([reverse, warp].every(flag => flag === undefined || typeof flag === 'boolean'), 'Invalid clip flag');
  const tempo = (n: unknown) => typeof n === 'number' && n >= 20 && n <= 999;
  check(bpm === undefined || tempo(bpm), 'Invalid clip source tempo');
  if (slices !== undefined) {
    check(Array.isArray(slices) && slices.length <= 64 && slices[0] === 0 && slices.every((n, i) =>
      isUInt(n) && n < length && (i === 0 || n > slices[i - 1])), 'Invalid clip slices');
  }
  if (stretched !== undefined) {
    check(isRecord(stretched) && tempo(stretched.bpm), 'Invalid stretched clip');
    pcmHash(stretched.sample);
  }
}

function validNote(n: unknown, lengthTicks: number) {
  if (!isRecord(n) || !isUInt(n.tick) || n.tick >= lengthTicks || !isUInt(n.dur) || n.dur === 0
    || !isUInt(n.pitch) || n.pitch > 127 || !unit(n.vel)) return false;
  // Notes may ring into the next loop. FX values use their instrument's native units.
  return n.fx === undefined || (Array.isArray(n.fx) && n.fx.every(f => isRecord(f) && typeof f.id === 'string'
    && f.id.trim() && f.id.trim() !== 'p:' && Number.isFinite(f.value)));
}

export const categories = ['kick', 'snare', 'clap', 'hat', 'cymbal', 'perc', 'tom', 'bass', 'lead',
  'keys', 'pad', 'vocal', 'fx', 'drum-loop', 'music-loop', 'texture'] as const;
/** Search fields and optional measurements from the studio's v2 sample analyser. */
export interface Traits {
  format: 'wubl.traits/2';
  version?: number;
  sound_ms: number;
  seconds?: number;
  lead_silence_ms?: number;
  tail_silence_ms?: number;
  peak_dbfs?: number | null;
  lufs?: number | null;
  attack_ms?: number;
  peak_ms?: number;
  decay_ms?: number;
  brightness: number;
  transient: number;
  noisiness: number;
  centroid_hz?: number | null;
  noise_floor?: number;
  bands?: Readonly<Record<string, number | null>>;
  width?: number | null;
  fundamental_hz?: number | null;
  category?: string;
  category_confidence?: number;
  root?: number | null;
  root_note?: string | null;
  cents?: number | null;
  pitch_confidence?: number;
  pitch_source?: 'yin' | 'low-partial' | null;
  key?: string | null;
  key_confidence?: number | null;
  bpm?: number | null;
  bpm_confidence?: number | null;
  onsets?: number;
  tonal?: number;
  kind?: 'one-shot' | 'loop' | 'sustained';
  character?: readonly string[];
  vector?: readonly number[];
}
export type TraitsInput = Traits | (Omit<Traits, 'format'> & { version: number; format?: never });

function unit(n: unknown): n is number {
  return typeof n === 'number' && n >= 0 && n <= 1;
}
function versionTwo(t: TraitsInput) {
  return t.format === undefined ? t.version === 2 : t.format === 'wubl.traits/2' && (t.version === undefined || t.version === 2);
}
function checkTraits(t: TraitsInput) {
  check(versionTwo(t) && [t.noisiness, t.transient, t.brightness].every(unit)
    && Number.isFinite(t.sound_ms) && t.sound_ms >= 0, 'Invalid traits');
  // Width measures side energy divided by mid energy, capped at 99 by the analyser.
  check(t.width == null || (Number.isFinite(t.width) && t.width >= 0 && t.width <= 99), 'Invalid stereo width');
  check([t.seconds, t.lead_silence_ms, t.tail_silence_ms, t.attack_ms, t.peak_ms, t.decay_ms]
    .every(n => n === undefined || (Number.isFinite(n) && n >= 0)), 'Invalid sample duration');
  check([t.centroid_hz, t.fundamental_hz].every(n => n == null || (Number.isFinite(n) && n >= 0)), 'Invalid frequency');
  check([t.noise_floor, t.tonal, t.category_confidence, t.pitch_confidence].every(n => n === undefined || unit(n))
    && [t.bpm_confidence, t.key_confidence].every(n => n == null || unit(n)), 'Invalid normalized measurement');
  check([t.peak_dbfs, t.lufs].every(n => n == null || Number.isFinite(n))
    && (t.bands === undefined || (isRecord(t.bands) && Object.values(t.bands).every(n => n === null || Number.isFinite(n)))),
    'Invalid level measurements');
  check((t.root == null || (isUInt(t.root) && t.root <= 127)) && (t.cents == null || (Number.isFinite(t.cents) && Math.abs(t.cents) <= 50))
    && (t.bpm == null || (Number.isFinite(t.bpm) && t.bpm > 0)) && (t.onsets === undefined || isUInt(t.onsets)), 'Invalid pitch or tempo');
  check([t.root_note, t.key].every(v => v == null || typeof v === 'string')
    && (t.category === undefined || typeof t.category === 'string')
    && (t.kind === undefined || ['one-shot', 'loop', 'sustained'].includes(t.kind))
    && (t.pitch_source == null || ['yin', 'low-partial'].includes(t.pitch_source))
    && (t.character === undefined || (Array.isArray(t.character) && t.character.every(v => typeof v === 'string'))), 'Invalid trait description');
  check(t.vector === undefined || (Array.isArray(t.vector) && t.vector.every(unit)), 'Invalid vector');
}

export function measuredFacets(t: TraitsInput): string[] {
  checkTraits(t);
  const bucket = (n: number, low: string, mid: string, high: string) => n < 0.33 ? low : n < 0.66 ? mid : high;
  const facets = [
    'bright:' + bucket(t.brightness, 'dark', 'mid', 'bright'),
    'attack:' + bucket(t.transient, 'soft', 'medium', 'hard'),
    'tone:' + bucket(t.noisiness, 'tonal', 'mixed', 'noisy'),
    'len:' + (t.sound_ms < 250 ? 'short' : t.sound_ms < 1000 ? 'medium' : t.sound_ms < 4000 ? 'long' : 'very-long'),
  ];
  if (t.width != null) facets.push('width:' + (t.width < 0.05 ? 'mono' : t.width < 0.5 ? 'narrow' : 'wide'));
  if (categories.some(c => c === t.category) && unit(t.category_confidence) && t.category_confidence >= 0.8)
    facets.push('cat:' + t.category);
  if (isUInt(t.root) && t.root <= 127 && unit(t.pitch_confidence) && t.pitch_confidence >= 0.8)
    facets.push('pitch:' + t.root);
  if (typeof t.key === 'string' && unit(t.key_confidence) && t.key_confidence >= 0.6) {
    const key = t.key.toLowerCase().replace(/ ?(minor|min)$/, 'm').replace(/ ?(major|maj)$/, '');
    if (/^[a-g]#?m?$/.test(key)) facets.push('key:' + key);
  }
  if (t.bpm && Number.isFinite(t.bpm) && t.bpm > 0 && unit(t.bpm_confidence) && t.bpm_confidence >= 0.7)
    facets.push('bpm:' + Math.round(t.bpm));
  return facets;
}

// Same feature order and weights as apps/studio/src/analysis/sample.ts distance() for v2.
const weights = [1.2, 1.5, 1.2, 1.3, 0.8, 1, 1, 0.6, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.4];
export function traitDistance(a: TraitsInput, b: TraitsInput): number | undefined {
  if (!versionTwo(a) || !versionTwo(b)) return;
  if (a.vector?.length && a.vector.length === b.vector?.length) {
    return Math.sqrt(a.vector.reduce((sum, n, i) => sum + (weights[i] ?? 0.5) * (n - b.vector![i]!) ** 2, 0));
  }
  const vector = (t: TraitsInput) => [t.brightness, t.transient, t.noisiness, Math.log1p(t.sound_ms) / 10];
  const v = vector(a), w = vector(b);
  return Math.sqrt(v.reduce((sum, n, i) => sum + (n - w[i]!) ** 2, 0) / v.length);
}

// Unknown extension fields survive a round trip. Bound them before a verified event reaches
// structuredClone or the database, including deeply nested arrays inside note effects.
function checkDepth(value: unknown, depth = 0): void {
  if (!value || typeof value !== 'object') return;
  check(depth < 64, 'Payload nesting exceeds 64 levels');
  for (const child of Object.values(value)) checkDepth(child, depth + 1);
}

/** For inline and recovered files alike. Other formats remain opaque to the sharing layer. */
export function payload(f: FileRef, bytes = inlineBytes(f)): Preset | Clip | Traits | undefined {
  if (!bytes) return;
  check(verifyFile(f, bytes), 'Unverified payload');
  check(bytes.byteLength <= 1024 * 1024, 'Payload too large');
  const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  check(isRecord(data), 'Expected a JSON object');
  checkDepth(data);
  switch (f.path) {
    case 'preset.json':
      check(data.format === 'wubl.preset/1' && typeof data.module === 'string' && isRecord(data.params)
        && Object.values(data.params).every(Number.isFinite)
        && (data.note === undefined || (typeof data.note === 'string' && data.note.length <= 120)), 'Invalid preset');
      return data as unknown as Preset;
    case 'clip.json': {
      const { lengthTicks } = data;
      check(data.format === 'wubl.clip/1' && data.ppq === 960 && typeof data.name === 'string'
        && isUInt(lengthTicks) && lengthTicks > 0 && Array.isArray(data.notes)
        && data.notes.every(n => validNote(n, lengthTicks))
        && (data.bpm === undefined || (typeof data.bpm === 'number' && data.bpm > 0 && Number.isFinite(data.bpm))), 'Invalid clip');
      if (data.audio !== undefined) checkAudio(data.audio);
      return data as unknown as Clip;
    }
    case 'traits.json': {
      check(data.format === 'wubl.traits/2', 'Invalid traits format');
      const traits = data as unknown as Traits;
      checkTraits(traits);
      return traits;
    }
  }
}
