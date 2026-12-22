/**
 * A project's creative context: what the music is meant to be, not only what it is. The brief, track roles,
 * notes and decisions (with their reasons), named sections, named motifs, what the musician has locked, and
 * saved variants to compare. It rides in the project file, so an agent picks it up in a later conversation and
 * a musician can read and edit every word of it. All of it is optional: older files have none.
 */
import type { Project } from './project.ts';
import type { Objective } from './objectives.ts';
import { normalize_brief, normalize_context, normalize_targets } from './generated/arrangement.js';
import { snapshotReader } from './project-snapshot.ts';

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

export function normalizeTargets(t: unknown): Targets | undefined {
  return normalize_targets(t);
}

export function normalizeBrief(b: unknown): Brief | undefined {
  return normalize_brief(b);
}

/** Fill in and drop malformed parts of a context; undefined when nothing is left. `checkVariant` validates a saved project. */
export function normalizeContext(c: unknown, checkVariant: (p: unknown) => Project | null): ProjectContext | undefined {
  return normalize_context(c, snapshotReader(checkVariant));
}

/** The project's context, or an empty one. */
export const contextOf = (p: Project): ProjectContext => p.context ?? {};

/** A copy of `p` with its context changed by `fn` (dropped when empty). */
export function withContext(p: Project, fn: (c: ProjectContext) => ProjectContext): Project {
  const fields = Object.entries({ ...fn(contextOf(p)) });
  const next: ProjectContext = Object.fromEntries(fields.filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0)));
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
