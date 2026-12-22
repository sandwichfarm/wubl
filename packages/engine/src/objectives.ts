/**
 * Production objectives: an agent (or a person) states a musical goal, what must survive it, and what to listen
 * for; then tries up to `max_iterations` changes, measuring each against the starting point. Measurements are
 * evidence for a musical judgement, never targets: nothing here decides which iteration wins.
 *
 * Kept in the project context so the reasoning survives with the song. Each iteration keeps a snapshot of the
 * project (without its context) so any of them can be chosen at the end.
 */
import type { Project } from './project.ts';
import { normalize_objective } from './generated/arrangement.js';
import { snapshotReader } from './project-snapshot.ts';

export const MAX_OBJECTIVES = 6;
export const MAX_ITERATIONS = 12;

/**
 * What a criterion asks of its measure. increase / decrease: move that way by more than the threshold (or the
 * metric's noise floor); preserve: stay within the tolerance of the baseline; target: land within the tolerance of
 * `target`; min / max / range: end at or above `min`, at or below `max`, or between them.
 */
export type Direction = 'increase' | 'decrease' | 'preserve' | 'target' | 'min' | 'max' | 'range';
export const DIRECTIONS: readonly Direction[] = ['increase', 'decrease', 'preserve', 'target', 'min', 'max', 'range'];

/** What a criterion or a preserve item was measured by (`judged`: the agent listens and says). */
export interface Probe {
  readonly text: string;
  readonly probe: string;
  /** Legacy (before directions): which way the measure moves when it gets better. Read as increase / decrease. */
  readonly better?: 'up' | 'down';
  readonly unit?: string;
  readonly direction?: Direction;
  readonly target?: number;
  readonly min?: number;
  readonly max?: number;
  /** preserve / target: how far from the baseline or target still counts (metric units; % for relative metrics). */
  readonly tolerance?: number;
  /** increase / decrease: the smallest change that counts as a real improvement (default: the metric's noise floor). */
  readonly threshold?: number;
  /** How much this criterion counts against the others (default 1). */
  readonly weight?: number;
  /** Where the direction came from: given explicitly, read from the wording, or the metric's default. */
  readonly from?: 'given' | 'wording' | 'default';
}

/** The direction a probe asks for, legacy `better` included. */
export const directionOf = (p: Probe): Direction | undefined => p.direction ?? (p.better === 'up' ? 'increase' : p.better === 'down' ? 'decrease' : undefined);

export interface Measures {
  /** Probe values by criterion / preserve text (null: not measurable here, or judged). */
  readonly values: Readonly<Record<string, number | null>>;
}

export interface Iteration {
  readonly n: number;
  readonly at: number;
  /** What was changed, in the agent's or person's words. */
  readonly note: string;
  readonly measures: Readonly<Record<string, number | null>>;
  /** Preserve items: how far each moved from the baseline. */
  readonly drift: Readonly<Record<string, number | null>>;
  /** Judgements of criteria that are not measured: better / same / worse, with a reason. */
  readonly judged?: Readonly<Record<string, string>>;
  readonly project?: Project;
}

export interface Objective {
  readonly id: string;
  readonly goal: string;
  readonly preserve: readonly string[];
  readonly evaluate: readonly string[];
  readonly max_iterations: number;
  /** What is rendered each time: a section name or bars [from, to]. */
  readonly range?: { readonly section?: string; readonly bars?: readonly [number, number] };
  readonly by: 'you' | 'agent';
  readonly at: number;
  readonly status: 'open' | 'done' | 'abandoned';
  readonly criteria: readonly Probe[];
  readonly keep: readonly Probe[];
  readonly baseline: { readonly measures: Readonly<Record<string, number | null>>; readonly project?: Project };
  readonly iterations: readonly Iteration[];
  /** Advise stopping once this many iterations in a row bring no meaningful change (default 2; 0: never). */
  readonly patience?: number;
  /** At the end: which was kept (0 = the baseline) and why. */
  readonly chosen?: number;
  readonly outcome?: string;
}

/** Validate an untrusted objective; snapshots go through `checkProject` (dropped if bad). */
export function normalizeObjective(o: unknown, checkProject: (p: unknown) => Project | null): Objective | null {
  return normalize_objective(o, snapshotReader(checkProject)) ?? null;
}
