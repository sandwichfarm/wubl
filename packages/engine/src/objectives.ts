/**
 * Production objectives: an agent (or a person) states a musical goal, what must survive it, and what to listen
 * for; then tries up to `max_iterations` changes, measuring each against the starting point. Measurements are
 * evidence for a musical judgement, never targets: nothing here decides which iteration wins.
 *
 * Kept in the project context so the reasoning survives with the song. Each iteration keeps a snapshot of the
 * project (without its context) so any of them can be chosen at the end.
 */
import type { Project } from './project.ts';

export const MAX_OBJECTIVES = 6;
export const MAX_ITERATIONS = 12;

/** What a criterion or a preserve item was measured by (`judged`: the agent listens and says). */
export interface Probe {
  readonly text: string;
  readonly probe: string;
  /** For criteria: which way the measure moves when it gets better (in the goal's sense). */
  readonly better?: 'up' | 'down';
  readonly unit?: string;
}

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
  /** At the end: which was kept (0 = the baseline) and why. */
  readonly chosen?: number;
  readonly outcome?: string;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown, n: number): string | undefined => (typeof v === 'string' && v.trim() ? v.slice(0, n) : undefined);
const strs = (v: unknown, max: number, len: number): string[] => (Array.isArray(v) ? v.flatMap((x) => (typeof x === 'string' && x.trim() ? [x.slice(0, len)] : [])).slice(0, max) : []);
const nums = (v: unknown): Record<string, number | null> => {
  const out: Record<string, number | null> = {};
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 32)) out[k.slice(0, 200)] = finite(x) ? x : null;
  return out;
};
const probes = (v: unknown): Probe[] => (Array.isArray(v) ? v.flatMap((p: Record<string, unknown> | null) => {
  if (!p || typeof p !== 'object' || !str(p.text, 200) || !str(p.probe, 40)) return [];
  return [{ text: str(p.text, 200)!, probe: str(p.probe, 40)!, ...(p.better === 'up' || p.better === 'down' ? { better: p.better as 'up' | 'down' } : {}), ...(str(p.unit, 12) ? { unit: str(p.unit, 12) } : {}) }];
}).slice(0, 16) : []);

/** Validate an untrusted objective; snapshots go through `checkProject` (dropped if bad). */
export function normalizeObjective(o: unknown, checkProject: (p: unknown) => Project | null): Objective | null {
  if (!o || typeof o !== 'object') return null;
  const x = o as Record<string, unknown>;
  const id = str(x.id, 40), goal = str(x.goal, 400);
  if (!id || !goal) return null;
  const snap = (p: unknown): Project | undefined => {
    if (!p) return undefined;
    const q = checkProject(p);
    if (!q) return undefined;
    const { context: _c, ...rest } = q;
    return rest as Project;
  };
  const b = (x.baseline ?? {}) as Record<string, unknown>;
  const range = x.range && typeof x.range === 'object' ? x.range as Record<string, unknown> : null;
  const bars = range && Array.isArray(range.bars) && range.bars.length === 2 && range.bars.every(finite) ? [Math.round(range.bars[0] as number), Math.round(range.bars[1] as number)] as const : undefined;
  const iterations = Array.isArray(x.iterations) ? x.iterations.flatMap((it: Record<string, unknown> | null, i) => {
    if (!it || typeof it !== 'object') return [];
    const judged = it.judged && typeof it.judged === 'object' ? Object.fromEntries(Object.entries(it.judged as Record<string, unknown>).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k.slice(0, 200), (v as string).slice(0, 400)])) : undefined;
    const project = snap(it.project);
    return [{ n: finite(it.n) ? it.n : i + 1, at: finite(it.at) ? it.at : 0, note: str(it.note, 600) ?? '', measures: nums(it.measures), drift: nums(it.drift), ...(judged && Object.keys(judged).length ? { judged } : {}), ...(project ? { project } : {}) }];
  }).slice(0, MAX_ITERATIONS) : [];
  const base = snap(b.project);
  return {
    id, goal, preserve: strs(x.preserve, 12, 200), evaluate: strs(x.evaluate, 12, 200),
    max_iterations: finite(x.max_iterations) ? Math.min(MAX_ITERATIONS, Math.max(1, Math.round(x.max_iterations))) : 4,
    ...(range && (str(range.section, 40) || bars) ? { range: { ...(str(range.section, 40) ? { section: str(range.section, 40) } : {}), ...(bars ? { bars } : {}) } } : {}),
    by: x.by === 'you' ? 'you' : 'agent', at: finite(x.at) ? x.at : 0,
    status: x.status === 'done' || x.status === 'abandoned' ? x.status : 'open',
    criteria: probes(x.criteria), keep: probes(x.keep),
    baseline: { measures: nums(b.measures), ...(base ? { project: base } : {}) },
    iterations,
    ...(finite(x.chosen) ? { chosen: x.chosen } : {}), ...(str(x.outcome, 600) ? { outcome: str(x.outcome, 600) } : {}),
  };
}
