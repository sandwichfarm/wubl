/**
 * Sound commissioning (issue #69): the structured brief. A brief joins free creative direction (description,
 * character words, a negative prompt) with machine-readable constraints (root note, duration, attack and decay
 * ranges, dry / isolated …). It is plain JSON, so it can be stored with a commission, shown to the musician before
 * anything leaves the machine, and sent to any provider.
 *
 * `normaliseBrief` accepts both the nested form (musical / constraints / output) and the flat form an agent tends
 * to write (root_note, duration_seconds, dry, isolated at the top), fills defaults and checks units and ranges. It
 * throws a BriefError whose message says what to fix.
 */
import { noteName } from '../analysis/audio.ts';

export const SOUND_TYPES = ['one-shot', 'pitched-one-shot', 'percussion', 'sustained', 'texture', 'foley', 'transition', 'loop', 'drum-kit', 'multisample'] as const;
export type SoundType = (typeof SOUND_TYPES)[number];

/** Types that ask for a pitch by default; the rest are judged without one unless a root is given. */
export const PITCHED_TYPES: ReadonlySet<SoundType> = new Set(['pitched-one-shot', 'sustained', 'multisample']);
/** Types whose many samples are one family: capability-gated (provider must do multisampling natively). */
export const FAMILY_TYPES: ReadonlySet<SoundType> = new Set(['drum-kit', 'multisample']);

export const CONSTRAINTS = ['isolated', 'dry', 'natural_decay', 'no_background_music', 'no_unwanted_vocals', 'no_background_noise'] as const;
export type Constraint = (typeof CONSTRAINTS)[number];

export type Range = readonly [number, number];

export interface Musical {
  /** MIDI note (C4 = 60) and its name, both kept so a person can read it. */
  readonly root?: number;
  readonly root_note?: string;
  readonly tuning_hz: number;
  readonly duration_seconds?: number;
  readonly attack_ms?: Range;
  readonly decay_ms?: Range;
  /** Loops: tempo and length. */
  readonly bpm?: number;
  readonly bars?: number;
  readonly key?: string;
}

export interface Multisample {
  readonly roots: readonly number[];
  /** Velocity of each layer, 0..1, ascending. */
  readonly velocity_layers: readonly number[];
  readonly round_robins: number;
  readonly consistent_timbre: boolean;
}

/** What may be read from the project and sent with the brief (§12). Off unless asked. */
export interface BriefContext {
  readonly include_brief?: boolean;
  readonly include_tempo?: boolean;
  readonly include_key?: boolean;
  readonly section?: string;
  readonly complement_tracks?: readonly number[];
  readonly avoid_masking_tracks?: readonly number[];
  /** Send audio (a reference sample or a rendered excerpt) to the provider. Needs the musician's audio-sharing permission when the provider is remote. */
  readonly reference_audio?: boolean;
}

export interface SoundBrief {
  readonly type: SoundType;
  readonly name: string;
  readonly description: string;
  readonly category?: string;
  readonly character: readonly string[];
  readonly musical: Musical;
  readonly constraints: Readonly<Partial<Record<Constraint, boolean>>>;
  readonly negative_prompt?: string;
  readonly output: { readonly sample_rate: 48000; readonly channels: 1 | 2; readonly format: 'wav' };
  readonly candidates: number;
  readonly seed?: number;
  readonly multisample?: Multisample;
  readonly context?: BriefContext;
  /** A stored sample to condition on (audio-to-audio), when the provider can and sharing is allowed. */
  readonly reference_sample?: string;
}

export class BriefError extends Error {}

export const MAX_CANDIDATES = 8;
export const MAX_DURATION = 30;
/** Upper bound for one family (drum kit or multisample): what a keymap holds. */
export const MAX_FAMILY = 128;

const NOTE = /^([A-Ga-g])([#♯b♭]?)(-?\d)$/;
const PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "D#4", "D♯4", "Eb3", "c-1" → MIDI (C4 = 60), or null. */
export function parseNote(s: string): number | null {
  const m = NOTE.exec(s.trim());
  if (!m) return null;
  const acc = m[2] === '#' || m[2] === '♯' ? 1 : m[2] === 'b' || m[2] === '♭' ? -1 : 0;
  const midi = (Number(m[3]) + 1) * 12 + PC[m[1]!.toUpperCase()]! + acc;
  return midi >= 0 && midi <= 127 ? midi : null;
}

/** Frequency of a MIDI note at a tuning (A4 = tuning_hz). */
export const noteHz = (midi: number, tuning = 440): number => tuning * 2 ** ((midi - 69) / 12);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function num(v: unknown, lo: number, hi: number, what: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new BriefError(`${what} must be a number from ${lo} to ${hi}`);
  return v;
}
function int(v: unknown, lo: number, hi: number, what: string): number {
  const n = num(v, lo, hi, what);
  if (!Number.isInteger(n)) throw new BriefError(`${what} must be a whole number`);
  return n;
}
function text(v: unknown, what: string, max: number): string {
  if (typeof v !== 'string' || !v.trim()) throw new BriefError(`${what} must be a non-empty string`);
  if (v.length > max) throw new BriefError(`${what} is too long (at most ${max} characters)`);
  return v.trim();
}
function range(v: unknown, lo: number, hi: number, what: string): Range {
  if (typeof v === 'number') { const x = num(v, lo, hi, what); return [x, x]; }
  if (!Array.isArray(v) || v.length !== 2) throw new BriefError(`${what} is [min, max] in ms (or one number)`);
  const a = num(v[0], lo, hi, `${what}[0]`), b = num(v[1], lo, hi, `${what}[1]`);
  if (a > b) throw new BriefError(`${what}: min ${a} is above max ${b}`);
  return [a, b];
}
function note(v: unknown, what: string): number {
  if (typeof v === 'number') return int(v, 0, 127, what);
  if (typeof v !== 'string') throw new BriefError(`${what} is a note name such as D#4 (C4 = MIDI 60) or a MIDI number`);
  const m = parseNote(v);
  if (m === null) throw new BriefError(`${what} "${v}" is not a note: write it like D#4, Eb3 or C-1`);
  return m;
}

const KNOWN = new Set(['type', 'name', 'description', 'category', 'character', 'musical', 'constraints', 'negative_prompt', 'output', 'candidates', 'seed',
  'root_note', 'root_notes', 'tuning_hz', 'duration_seconds', 'attack_ms', 'decay_ms', 'bpm', 'bars', 'key', 'velocity_layers', 'round_robins', 'consistent_timbre',
  'context', 'reference_sample', ...CONSTRAINTS]);

/**
 * Check and complete a brief. `extra` names keys the caller handles itself (a tool's action, provider …), so they
 * are not reported as unknown.
 */
export function normaliseBrief(input: unknown, extra: readonly string[] = []): SoundBrief {
  if (!isObj(input)) throw new BriefError('the brief must be an object');
  const unknown = Object.keys(input).filter((k) => !KNOWN.has(k) && !extra.includes(k));
  if (unknown.length) throw new BriefError(`unknown field${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')}`);
  const m = isObj(input.musical) ? input.musical : {};
  const c = isObj(input.constraints) ? input.constraints : {};
  const pick = (k: string) => (input[k] !== undefined ? input[k] : m[k]);

  const type = (input.type ?? 'one-shot') as SoundType;
  if (!SOUND_TYPES.includes(type)) throw new BriefError(`type must be one of ${SOUND_TYPES.join(', ')}`);
  const description = text(input.description, 'description', 2000);
  const name = input.name !== undefined ? text(input.name, 'name', 64) : description.split(/[,.;]/)[0]!.slice(0, 40).trim() || 'sound';

  const character = input.character === undefined ? [] : Array.isArray(input.character)
    ? input.character.map((x, i) => text(x, `character[${i}]`, 40).toLowerCase()).slice(0, 16)
    : (() => { throw new BriefError('character is a list of words, e.g. ["warm", "hollow"]'); })();

  const rootIn = pick('root_note') ?? m.root;
  const root = rootIn !== undefined && rootIn !== null ? note(rootIn, 'root_note') : undefined;
  const tuning = pick('tuning_hz') !== undefined ? num(pick('tuning_hz'), 400, 480, 'tuning_hz') : 440;
  const duration = pick('duration_seconds') !== undefined ? num(pick('duration_seconds'), 0.05, MAX_DURATION * 20, 'duration_seconds') : undefined;
  const attack = pick('attack_ms') !== undefined ? range(pick('attack_ms'), 0, 10_000, 'attack_ms') : undefined;
  const decay = pick('decay_ms') !== undefined ? range(pick('decay_ms'), 0, 60_000, 'decay_ms') : undefined;
  const bpm = pick('bpm') !== undefined ? num(pick('bpm'), 40, 240, 'bpm') : undefined;
  const bars = pick('bars') !== undefined ? int(pick('bars'), 1, 16, 'bars') : undefined;
  const key = pick('key') !== undefined ? text(pick('key'), 'key', 20) : undefined;
  if (type === 'pitched-one-shot' && root === undefined) throw new BriefError('a pitched-one-shot needs root_note (e.g. "D#4")');
  if (type === 'loop' && duration === undefined && !(bpm && bars)) throw new BriefError('a loop needs duration_seconds, or bpm and bars');

  const constraints: Partial<Record<Constraint, boolean>> = {};
  for (const k of CONSTRAINTS) {
    const v = input[k] !== undefined ? input[k] : c[k];
    if (v === undefined) continue;
    if (typeof v !== 'boolean') throw new BriefError(`${k} must be true or false`);
    constraints[k] = v;
  }
  const unknownC = Object.keys(c).filter((k) => !(CONSTRAINTS as readonly string[]).includes(k));
  if (unknownC.length) throw new BriefError(`unknown constraint ${unknownC.join(', ')}: ${CONSTRAINTS.join(', ')}`);

  const o = isObj(input.output) ? input.output : {};
  if (o.sample_rate !== undefined && o.sample_rate !== 48000) throw new BriefError('output.sample_rate: the studio works at 48000 Hz; other rates are converted on arrival');
  if (o.format !== undefined && o.format !== 'wav') throw new BriefError('output.format: only "wav" is stored (providers may deliver other formats; they are decoded on arrival)');
  const channels = o.channels === undefined ? 1 : int(o.channels, 1, 2, 'output.channels') as 1 | 2;

  let multisample: Multisample | undefined;
  let candidates = input.candidates !== undefined ? int(input.candidates, 1, MAX_CANDIDATES, 'candidates') : type === 'drum-kit' ? 4 : FAMILY_TYPES.has(type) ? 1 : 4;
  if (type === 'multisample') {
    const rn = input.root_notes;
    if (!Array.isArray(rn) || !rn.length || rn.length > 32) throw new BriefError('a multisample needs root_notes: 1–32 notes, e.g. ["C3", "F#3", "C4"]');
    const roots = [...new Set(rn.map((x, i) => note(x, `root_notes[${i}]`)))].sort((a, b) => a - b);
    const vl = input.velocity_layers === undefined ? [0.8] : Array.isArray(input.velocity_layers) ? input.velocity_layers.map((x, i) => num(x, 0.01, 1, `velocity_layers[${i}]`)) : (() => { throw new BriefError('velocity_layers is a list of velocities 0..1'); })();
    const layers = [...new Set(vl)].sort((a, b) => a - b);
    if (layers.length > 8) throw new BriefError('at most 8 velocity_layers');
    const rr = input.round_robins === undefined ? 1 : int(input.round_robins, 1, 8, 'round_robins');
    if (roots.length * layers.length * rr > MAX_FAMILY) throw new BriefError(`${roots.length} roots × ${layers.length} layers × ${rr} round robins = ${roots.length * layers.length * rr} samples: a keymap holds at most ${MAX_FAMILY}`);
    multisample = { roots, velocity_layers: layers, round_robins: rr, consistent_timbre: input.consistent_timbre !== false };
    candidates = 1;
  } else if (input.root_notes !== undefined || input.velocity_layers !== undefined || input.round_robins !== undefined) {
    throw new BriefError('root_notes, velocity_layers and round_robins are for type "multisample"');
  }

  let context: BriefContext | undefined;
  if (input.context !== undefined) {
    if (!isObj(input.context)) throw new BriefError('context is an object');
    const x = input.context;
    const tracks = (v: unknown, what: string) => (v === undefined ? undefined : Array.isArray(v) ? v.map((t, i) => int(t, 1, 32, `${what}[${i}]`)) : (() => { throw new BriefError(`${what} is a list of track numbers`); })());
    const flag = (k: string) => (x[k] === undefined ? undefined : typeof x[k] === 'boolean' ? x[k] as boolean : (() => { throw new BriefError(`context.${k} must be true or false`); })());
    context = {
      ...(flag('include_brief') !== undefined ? { include_brief: flag('include_brief') } : {}),
      ...(flag('include_tempo') !== undefined ? { include_tempo: flag('include_tempo') } : {}),
      ...(flag('include_key') !== undefined ? { include_key: flag('include_key') } : {}),
      ...(flag('reference_audio') !== undefined ? { reference_audio: flag('reference_audio') } : {}),
      ...(x.section !== undefined ? { section: text(x.section, 'context.section', 40) } : {}),
      ...(x.complement_tracks !== undefined ? { complement_tracks: tracks(x.complement_tracks, 'context.complement_tracks') } : {}),
      ...(x.avoid_masking_tracks !== undefined ? { avoid_masking_tracks: tracks(x.avoid_masking_tracks, 'context.avoid_masking_tracks') } : {}),
    };
  }

  return {
    type, name, description, character,
    ...(input.category !== undefined ? { category: text(input.category, 'category', 40).toLowerCase() } : {}),
    musical: {
      tuning_hz: tuning,
      ...(root !== undefined ? { root, root_note: noteName(root) } : {}),
      ...(duration !== undefined ? { duration_seconds: duration } : {}),
      ...(attack ? { attack_ms: attack } : {}), ...(decay ? { decay_ms: decay } : {}),
      ...(bpm !== undefined ? { bpm } : {}), ...(bars !== undefined ? { bars } : {}), ...(key ? { key } : {}),
    },
    constraints,
    ...(input.negative_prompt !== undefined ? { negative_prompt: text(input.negative_prompt, 'negative_prompt', 1000) } : {}),
    output: { sample_rate: 48000, channels, format: 'wav' },
    candidates,
    ...(input.seed !== undefined ? { seed: int(input.seed, 0, 2 ** 31 - 1, 'seed') } : {}),
    ...(multisample ? { multisample } : {}),
    ...(context ? { context } : {}),
    ...(input.reference_sample !== undefined ? { reference_sample: text(input.reference_sample, 'reference_sample', 80) } : {}),
  };
}

/** How long one sound of this brief lasts, in seconds (what a provider is asked for and billed on). */
export function durationOf(b: SoundBrief): number {
  const m = b.musical;
  if (m.duration_seconds !== undefined) return m.duration_seconds;
  if (m.bpm && m.bars) return (m.bars * 4 * 60) / m.bpm;
  if (m.decay_ms) return Math.min(MAX_DURATION, (m.decay_ms[1] + (m.attack_ms?.[1] ?? 20)) / 1000 + 0.2);
  return { 'one-shot': 1.5, 'pitched-one-shot': 1.5, percussion: 1, sustained: 4, texture: 8, foley: 2, transition: 4, loop: 4, 'drum-kit': 1, multisample: 2 }[b.type];
}

/** How many sounds the brief asks for in total (a multisample is roots × layers × round robins). */
export function soundsIn(b: SoundBrief): number {
  if (b.multisample) return b.multisample.roots.length * b.multisample.velocity_layers.length * b.multisample.round_robins;
  return b.candidates;
}

/**
 * The words a text-to-audio model reads. Everything that is only requested, never enforced, ends up here, so the
 * musician can see exactly what the provider is told.
 */
export function promptOf(b: SoundBrief, extra: readonly string[] = []): { prompt: string; negative: string | null } {
  const parts: string[] = [b.description.replace(/\s+/g, ' ').replace(/[.\s]+$/, '')];
  if (b.character.length) parts.push(b.character.join(', '));
  const m = b.musical;
  if (m.root_note) parts.push(`single note, pitched at ${m.root_note.replace('#', '♯')}`);
  if (m.attack_ms) parts.push(m.attack_ms[1] <= 15 ? 'sharp attack' : m.attack_ms[0] >= 60 ? 'slow soft attack' : 'gentle attack');
  if (m.decay_ms) parts.push(`decays in about ${(((m.decay_ms[0] + m.decay_ms[1]) / 2) / 1000).toFixed(1)} s`);
  if (m.bpm) parts.push(`${Math.round(m.bpm)} BPM`);
  if (m.key) parts.push(`in ${m.key}`);
  const c = b.constraints;
  if (c.isolated) parts.push('isolated single sound');
  if (c.dry) parts.push('dry, close, no reverb');
  if (c.natural_decay) parts.push('natural decay');
  if (b.type === 'loop') parts.push('seamless loop');
  parts.push(...extra);
  const neg: string[] = [];
  if (b.negative_prompt) neg.push(b.negative_prompt.replace(/[.\s]+$/, ''));
  if (c.no_background_music) neg.push('background music');
  if (c.no_unwanted_vocals) neg.push('vocals, speech');
  if (c.no_background_noise) neg.push('background noise, hiss');
  if (c.dry) neg.push('room reverb');
  return { prompt: parts.join('. ') + '.', negative: neg.length ? neg.join(', ') : null };
}
