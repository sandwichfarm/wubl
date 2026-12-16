/**
 * A project's creative context: what the music is meant to be, not only what it is. The brief, track roles,
 * notes and decisions (with their reasons), named sections, named motifs, what the musician has locked, and
 * saved variants to compare. It rides in the project file, so an agent picks it up in a later conversation and
 * a musician can read and edit every word of it. All of it is optional: older files have none.
 */
import type { Project } from './project.ts';
import { MAX_OBJECTIVES, normalizeObjective, type Objective } from './objectives.ts';

/** The musical brief. Every field is free text the musician (or an agent, asked to) writes. */
export interface Brief {
  readonly title?: string;
  readonly genre?: readonly string[];
  readonly key?: string;
  readonly bpm?: number;
  readonly mood?: readonly string[];
  /** Production intentions by area, e.g. { low_end: 'warm and controlled' }. */
  readonly production?: Readonly<Record<string, string>>;
  /** Things to keep or avoid, e.g. 'Keep the original bass motif'. */
  readonly constraints?: readonly string[];
  /** Reference recordings: names, links or stored sample ids. */
  readonly references?: readonly string[];
  /** Anything else, in prose. */
  readonly text?: string;
  /** What the musician wants the mix measured against, instead of a genre's rough norms. */
  readonly targets?: Targets;
}

/** A range a measurement should fall in; either end may be open. */
export interface TargetRange { readonly min?: number; readonly max?: number }

/**
 * The musician's own reference targets for the master. `profile` names a built-in genre profile to judge against
 * (instead of guessing one from the genre); every range set here overrides that profile's. `from` says where the
 * numbers came from (e.g. the reference recording they were measured on). Band groups are each one's share of the
 * whole spectrum in dB: low 20–250 Hz, low_mid 250–500, mid 500–2k, high 2k–20k.
 */
export interface Targets {
  readonly profile?: string;
  readonly from?: string;
  readonly lufs?: TargetRange;
  readonly true_peak?: TargetRange;
  readonly lra?: TargetRange;
  readonly crest?: TargetRange;
  readonly tilt?: TargetRange;
  readonly width?: TargetRange;
  readonly low?: TargetRange;
  readonly low_mid?: TargetRange;
  readonly mid?: TargetRange;
  readonly high?: TargetRange;
}

export const TARGET_KEYS = ['lufs', 'true_peak', 'lra', 'crest', 'tilt', 'width', 'low', 'low_mid', 'mid', 'high'] as const;
export type TargetKey = (typeof TARGET_KEYS)[number];

export type Author = 'you' | 'agent';

/** A note, an annotation or a decision with its reason. `about` names what it concerns (a track, section, clip…). */
export interface ContextNote {
  readonly id: string;
  readonly at: number;
  readonly by: Author;
  readonly kind: 'note' | 'decision' | 'preference';
  readonly text: string;
  readonly why?: string;
  readonly about?: string;
}

/** A named stretch of the song, laid end to end from `startTick`. `energy` is the intended energy, 0..1. */
export interface Section {
  readonly id: string;
  readonly name: string;
  readonly startTick: number;
  readonly lengthTicks: number;
  readonly energy?: number;
  readonly description?: string;
}

/** A named musical idea that should survive across sections: where it lives and what it is. */
export interface Motif { readonly name: string; readonly track: string; readonly clip?: string; readonly description?: string }

/** A saved alternative version of the whole project (its own context left out). */
export interface Variant {
  readonly id: string;
  readonly name: string;
  readonly at: number;
  readonly by: Author;
  readonly note?: string;
  readonly project: Project;
}

export interface ProjectContext {
  readonly brief?: Brief;
  /** Track id → role ('bass', 'lead', 'drums', 'pad'…). */
  readonly roles?: Readonly<Record<string, string>>;
  readonly notes?: readonly ContextNote[];
  readonly sections?: readonly Section[];
  readonly motifs?: readonly Motif[];
  /**
   * What agents may not change: a track id, a clip id, a module (device) id, `<device id>:<param>` for one
   * parameter, or the words `tempo`, `arrangement`, `brief` or `info` (the project info: title, authors, tags, about). The musician sets locks; an agent can only read them.
   */
  readonly locks?: readonly string[];
  readonly variants?: readonly Variant[];
  /** Production objectives and their iterations (objectives.ts). */
  readonly objectives?: readonly Objective[];
}

export const MAX_NOTES = 500;
export const MAX_VARIANTS = 12;
export const LOCK_WORDS = ['tempo', 'arrangement', 'brief', 'info'] as const;

const strs = (v: unknown, max = 40, len = 200): string[] | undefined =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, max).map((x) => x.slice(0, len)) : undefined;
const text = (v: unknown, len = 4000): string | undefined => (typeof v === 'string' && v.trim() ? v.slice(0, len) : undefined);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function clean<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0))) as T;
}

function normalizeRange(v: unknown): TargetRange | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  let min = finite(o.min) ? o.min : undefined, max = finite(o.max) ? o.max : undefined;
  if (min !== undefined && max !== undefined && min > max) [min, max] = [max, min];
  return min === undefined && max === undefined ? undefined : clean<TargetRange>({ min, max });
}

export function normalizeTargets(t: unknown): Targets | undefined {
  if (!t || typeof t !== 'object') return undefined;
  const o = t as Record<string, unknown>;
  const out: Record<string, unknown> = { profile: text(o.profile, 40), from: text(o.from, 200) };
  for (const k of TARGET_KEYS) out[k] = normalizeRange(o[k]);
  const c = clean(out) as Targets;
  return Object.keys(c).length ? c : undefined;
}

export function normalizeBrief(b: unknown): Brief | undefined {
  if (!b || typeof b !== 'object') return undefined;
  const o = b as Record<string, unknown>;
  const production = o.production && typeof o.production === 'object'
    ? Object.fromEntries(Object.entries(o.production as Record<string, unknown>).filter(([, v]) => typeof v === 'string').slice(0, 20).map(([k, v]) => [k.slice(0, 40), (v as string).slice(0, 200)]))
    : undefined;
  const out = clean<Brief>({
    title: text(o.title, 120), genre: strs(o.genre, 8, 60), key: text(o.key, 40), bpm: finite(o.bpm) ? Math.min(300, Math.max(20, o.bpm)) : undefined,
    mood: strs(o.mood, 12, 60), production: production && Object.keys(production).length ? production : undefined,
    constraints: strs(o.constraints, 40, 300), references: strs(o.references, 20, 400), text: text(o.text),
    targets: normalizeTargets(o.targets),
  });
  return Object.keys(out).length ? out : undefined;
}

function normalizeNote(n: unknown): ContextNote | null {
  if (!n || typeof n !== 'object') return null;
  const o = n as Record<string, unknown>;
  const t = text(o.text, 2000);
  if (!t || typeof o.id !== 'string') return null;
  return clean<ContextNote>({
    id: o.id, at: finite(o.at) ? o.at : 0, by: o.by === 'agent' ? 'agent' : 'you',
    kind: o.kind === 'decision' || o.kind === 'preference' ? o.kind : 'note', text: t, why: text(o.why, 2000), about: text(o.about, 120),
  });
}

function normalizeSection(s: unknown): Section | null {
  if (!s || typeof s !== 'object') return null;
  const o = s as Record<string, unknown>;
  const name = text(o.name, 40);
  if (!name || typeof o.id !== 'string' || !finite(o.startTick) || !finite(o.lengthTicks) || o.startTick < 0 || o.lengthTicks <= 0) return null;
  return clean<Section>({
    id: o.id, name, startTick: Math.round(o.startTick), lengthTicks: Math.round(o.lengthTicks),
    energy: finite(o.energy) ? Math.min(1, Math.max(0, o.energy)) : undefined, description: text(o.description, 400),
  });
}

/** Fill in and drop malformed parts of a context; undefined when nothing is left. `checkVariant` validates a saved project. */
export function normalizeContext(c: unknown, checkVariant: (p: unknown) => Project | null): ProjectContext | undefined {
  if (!c || typeof c !== 'object') return undefined;
  const o = c as Record<string, unknown>;
  const roles = o.roles && typeof o.roles === 'object'
    ? Object.fromEntries(Object.entries(o.roles as Record<string, unknown>).filter(([, v]) => typeof v === 'string' && v.trim()).slice(0, 64).map(([k, v]) => [k, (v as string).slice(0, 40)]))
    : undefined;
  const motifs = Array.isArray(o.motifs)
    ? o.motifs.flatMap((m: Record<string, unknown> | null) => (m && typeof m === 'object' && text(m.name, 40) && typeof m.track === 'string'
      ? [clean<Motif>({ name: text(m.name, 40)!, track: m.track, clip: typeof m.clip === 'string' ? m.clip : undefined, description: text(m.description, 400) })] : [])).slice(0, 32)
    : undefined;
  const variants = Array.isArray(o.variants)
    ? o.variants.flatMap((v: Record<string, unknown> | null) => {
      if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !text(v.name, 40)) return [];
      const p = checkVariant(v.project);
      if (!p) return [];
      const { context: _drop, ...project } = p;
      return [clean<Variant>({ id: v.id, name: text(v.name, 40)!, at: finite(v.at) ? v.at : 0, by: v.by === 'agent' ? 'agent' : 'you', note: text(v.note, 400), project: project as Project })];
    }).slice(0, MAX_VARIANTS)
    : undefined;
  const sections = Array.isArray(o.sections) ? o.sections.map(normalizeSection).filter((s): s is Section => !!s).sort((a, b) => a.startTick - b.startTick).slice(0, 64) : undefined;
  const out = clean<ProjectContext>({
    brief: normalizeBrief(o.brief),
    roles: roles && Object.keys(roles).length ? roles : undefined,
    notes: Array.isArray(o.notes) ? o.notes.map(normalizeNote).filter((n): n is ContextNote => !!n).slice(-MAX_NOTES) : undefined,
    sections,
    motifs,
    locks: strs(o.locks, 256, 200),
    variants,
    objectives: Array.isArray(o.objectives) ? o.objectives.map((x) => normalizeObjective(x, checkVariant)).filter((x): x is Objective => !!x).slice(-MAX_OBJECTIVES) : undefined,
  });
  return Object.keys(out).length ? out : undefined;
}

/** The project's context, or an empty one. */
export const contextOf = (p: Project): ProjectContext => p.context ?? {};

/** A copy of `p` with its context changed by `fn` (dropped when empty). */
export function withContext(p: Project, fn: (c: ProjectContext) => ProjectContext): Project {
  const next = clean<ProjectContext>({ ...fn(contextOf(p)) });
  const { context: _old, ...rest } = p;
  return Object.keys(next).length ? { ...rest, context: next } : rest;
}

/** A project without its context: what a variant saves, and what variants are compared on. */
export function withoutContext(p: Project): Project {
  const { context: _drop, ...rest } = p;
  return rest;
}

/** The section that holds song tick `tick`, if any. */
export function sectionAt(p: Project, tick: number): Section | undefined {
  return contextOf(p).sections?.find((s) => tick >= s.startTick && tick < s.startTick + s.lengthTicks);
}
